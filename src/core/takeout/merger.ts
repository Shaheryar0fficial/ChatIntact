/** Matching Takeout prompts/files to saved Gemini chats and orchestrating completion. */
import { takeoutPrompts } from './activity-log';
import { adjacentMinutes } from './clock';
import { readActivity, readTakeoutFiles } from './intake';
import { cleanName, fileStem } from './markers';
import type {
  ChatCompletion,
  CompletionProgress,
  CompletionResult,
  CopiedFile,
  PlannedPrompt,
  SavedChat,
  TakeoutPrompt,
  TakeoutSource,
} from './types';
import { chatAlreadyHasFile, placeFileInChat, readArchive } from './vault-scan';

export interface CandidateFile {
  prompt: TakeoutPrompt;
  takeoutName: string;
}

export interface CompletionPlan {
  chat: SavedChat;
  missing: TakeoutPrompt[];
  candidates: CandidateFile[];
}

export interface CompleteOptions {
  dryRun?: boolean;
  onProgress?: (progress: CompletionProgress) => void;
  timeZone?: string;
  writeNotes?: (completion: ChatCompletion) => Promise<void> | void;
}

/** Plan which prompts are missing and which Takeout files are candidates per saved chat. */
export function planCompletion(
  chats: readonly SavedChat[],
  prompts: readonly TakeoutPrompt[],
  timeZone?: string,
): CompletionPlan[] {
  const byChat = new Map<string, TakeoutPrompt[]>();
  for (const prompt of prompts) {
    let bucket = byChat.get(prompt.chatId);
    if (!bucket) {
      bucket = [];
      byChat.set(prompt.chatId, bucket);
    }
    bucket.push(prompt);
  }

  const plans: CompletionPlan[] = [];
  for (const chat of chats) {
    const own = byChat.get(chat.id);
    if (!own || own.length === 0) continue;

    const knownStems = new Set(chat.files.map(fileStem));
    const missing: TakeoutPrompt[] = [];
    const candidates: CandidateFile[] = [];

    for (const prompt of own) {
      const [prev, exact, next] = adjacentMinutes(prompt.time, chat.offset, timeZone);
      if (
        !chat.userMinutes.has(prev) &&
        !chat.userMinutes.has(exact) &&
        !chat.userMinutes.has(next)
      ) {
        missing.push(prompt);
      }
      for (const file of prompt.files) {
        if (!knownStems.has(fileStem(cleanName(file)))) {
          candidates.push({ prompt, takeoutName: file });
        }
      }
    }

    if (missing.length > 0 || candidates.length > 0) {
      plans.push({ chat, missing, candidates });
    }
  }
  return plans;
}

function resolveChatLink(
  chat: SavedChat,
  copied: ReadonlyMap<string, string> | undefined,
  takeoutName: string,
): string | null {
  const placed = copied?.get(takeoutName);
  if (placed !== undefined) return placed;
  const targetStem = fileStem(cleanName(takeoutName));
  return chat.files.find((f) => fileStem(f) === targetStem) ?? null;
}

function buildCompletion(
  plan: CompletionPlan,
  copied: ReadonlyMap<string, string> | undefined,
): ChatCompletion | null {
  const missingSet = new Set(plan.missing);
  let prompts: PlannedPrompt[] = plan.missing.map((prompt) => ({
    ...prompt,
    links: prompt.files.map((takeoutName) => ({
      takeoutName,
      path: resolveChatLink(plan.chat, copied, takeoutName),
    })),
  }));

  const files: CopiedFile[] = [];
  for (const { prompt, takeoutName } of plan.candidates) {
    if (missingSet.has(prompt)) continue;
    const path = copied?.get(takeoutName);
    if (path !== undefined) files.push({ time: prompt.time, takeoutName, path });
  }

  const supportsSection = plan.chat.notes.some(
    (note) => note.format === 'markdown' || note.format === 'html',
  );
  if (!supportsSection) {
    for (const prompt of prompts) {
      for (const link of prompt.links) {
        if (link.path !== null && copied?.get(link.takeoutName) === link.path) {
          files.push({ time: prompt.time, takeoutName: link.takeoutName, path: link.path });
        }
      }
    }
    prompts = [];
  }

  return prompts.length > 0 || files.length > 0 ? { chat: plan.chat, prompts, files } : null;
}

/** Complete saved Gemini chats under `root` from a Google Takeout `source`. */
export async function completeFromTakeout(
  root: FileSystemDirectoryHandle,
  source: TakeoutSource,
  options: CompleteOptions = {},
): Promise<CompletionResult> {
  const { dryRun = false, onProgress, timeZone, writeNotes } = options;

  onProgress?.({ phase: 'activity', done: 0 });
  const activities = await readActivity(source);
  const allPrompts = activities.flatMap((entry) => takeoutPrompts(entry));

  onProgress?.({ phase: 'archive', done: 0 });
  const chats = await readArchive(
    root,
    (done) => onProgress?.({ phase: 'archive', done }),
    timeZone,
  );

  const plans = planCompletion(chats, allPrompts, timeZone);

  const wantedByName = new Map<string, Set<CompletionPlan>>();
  for (const plan of plans) {
    for (const { takeoutName } of plan.candidates) {
      let receivers = wantedByName.get(takeoutName);
      if (!receivers) {
        receivers = new Set();
        wantedByName.set(takeoutName, receivers);
      }
      receivers.add(plan);
    }
  }

  const totalWanted = wantedByName.size;
  onProgress?.({ phase: 'files', done: 0, total: totalWanted });

  const copiedByPlan = new Map<CompletionPlan, Map<string, string>>(
    plans.map((plan) => [plan, new Map<string, string>()]),
  );
  const diskCache = new Map<string, Uint8Array | null>();
  let filesSeen = 0;

  await readTakeoutFiles(
    source,
    (name) => wantedByName.has(name),
    async (name, bytes) => {
      const targetPlans = wantedByName.get(name)!;
      for (const plan of targetPlans) {
        if (await chatAlreadyHasFile(plan.chat, name, bytes, diskCache)) continue;
        const planMap = copiedByPlan.get(plan)!;
        if (planMap.has(name)) continue;
        const cleaned = cleanName(name);
        const storedName = dryRun ? cleaned : await placeFileInChat(plan.chat.dir, cleaned, bytes);
        if (!planMap.has(name)) planMap.set(name, `files/${storedName}`);
      }
      filesSeen += 1;
      onProgress?.({ phase: 'files', done: filesSeen, total: totalWanted });
    },
  );

  const completions: ChatCompletion[] = [];
  for (const plan of plans) {
    const completion = buildCompletion(plan, copiedByPlan.get(plan));
    if (completion !== null) completions.push(completion);
  }

  if (!dryRun && writeNotes) {
    let written = 0;
    for (const completion of completions) {
      await writeNotes(completion);
      written += 1;
      onProgress?.({ phase: 'writing', done: written, total: completions.length });
    }
  }

  const promptCountByChat = new Map<string, number>();
  for (const prompt of allPrompts) {
    promptCountByChat.set(prompt.chatId, (promptCountByChat.get(prompt.chatId) ?? 0) + 1);
  }
  const matchedPromptTotal = chats.reduce(
    (sum, chat) => sum + (promptCountByChat.get(chat.id) ?? 0),
    0,
  );
  const unmatchedTotal = plans.reduce((sum, plan) => sum + plan.missing.length, 0);

  return {
    chats: completions,
    prompts: matchedPromptTotal,
    unmatched: unmatchedTotal,
  };
}
