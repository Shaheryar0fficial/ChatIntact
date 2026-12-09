/** Reading the "My Activity" JSON of Gemini Apps: which chats it links to, and its prompts. */
import type { TakeoutPrompt } from './types';

const CHAT_URL = /^https:\/\/gemini\.google\.com\/(?:u\/\d+\/)?app\/([0-9a-f]{16})(?:[/?#]|$)/;

type Fields = Record<string, unknown>;

const isRecord = (value: unknown): value is Fields => typeof value === 'object' && value !== null;

function chatIdIn(link: unknown): string | null {
  return typeof link === 'string' ? (CHAT_URL.exec(link)?.[1] ?? null) : null;
}

/** The chat ids a record links to: its own address first, then each detail's. */
function chatIdsOf(record: Fields): string[] {
  const found = [chatIdIn(record.titleUrl)];
  if (Array.isArray(record.details)) {
    for (const detail of record.details as unknown[]) {
      found.push(isRecord(detail) ? chatIdIn(detail.url) : null);
    }
  }
  return found.filter((id): id is string => id !== null);
}

/** Chat ids in an activity file, the most recently used first. */
export function takeoutChatIds(activity: unknown): string[] {
  if (!Array.isArray(activity)) return [];
  const lastUse = new Map<string, string>();
  for (const record of activity as unknown[]) {
    if (!isRecord(record)) continue;
    const when = typeof record.time === 'string' ? record.time : '';
    for (const id of chatIdsOf(record)) {
      const known = lastUse.get(id);
      if (known === undefined || known <= when) lastUse.set(id, when);
    }
  }
  return [...lastUse].sort(([, a], [, b]) => (a === b ? 0 : a < b ? 1 : -1)).map(([id]) => id);
}

function textList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return (value as unknown[]).filter((v): v is string => typeof v === 'string' && v !== '');
}

function answerOf(record: Fields): string {
  if (!Array.isArray(record.safeHtmlItem)) return '';
  return (record.safeHtmlItem as unknown[])
    .map((item) => (isRecord(item) && typeof item.html === 'string' ? item.html : ''))
    .join('\n');
}

/** One record as a prompt, or null when it is not a prompt of a single chat. */
function promptOf(record: unknown): TakeoutPrompt | null {
  if (!isRecord(record) || typeof record.time !== 'string') return null;
  const chats = new Set(chatIdsOf(record));
  if (chats.size !== 1) return null;
  const answer = answerOf(record);
  const files = textList(record.attachedFiles);
  if (typeof record.imageFile === 'string' && record.imageFile !== '') files.push(record.imageFile);
  if (answer === '' && files.length === 0) return null;
  const [chatId] = chats;
  return {
    chatId: chatId!,
    time: record.time,
    text: typeof record.title === 'string' ? record.title : '',
    answer,
    files,
  };
}

/** The word most titles begin with ("Prompted" in English), if there is one. */
function leadingWord(prompts: readonly TakeoutPrompt[]): string | null {
  const counts = new Map<string, number>();
  for (const { text } of prompts) {
    const cut = text.search(/\s/);
    const word = cut < 0 ? text : text.slice(0, cut);
    if (word) counts.set(word, (counts.get(word) ?? 0) + 1);
  }
  let top: string | null = null;
  let topCount = 0;
  for (const [word, count] of counts) {
    if (count > topCount) [top, topCount] = [word, count];
  }
  if (top !== null && prompts.length >= 5 && topCount >= prompts.length * 0.8) return top;
  return counts.has('Prompted') ? 'Prompted' : null;
}

/** The prompts of an activity file, oldest first, without the word that leads each title. */
export function takeoutPrompts(activity: unknown): TakeoutPrompt[] {
  if (!Array.isArray(activity)) return [];
  const prompts = (activity as unknown[]).flatMap((record) => promptOf(record) ?? []);
  const lead = leadingWord(prompts);
  if (lead !== null) {
    for (const prompt of prompts) {
      if (prompt.text === lead || prompt.text.startsWith(`${lead} `)) {
        prompt.text = prompt.text.slice(lead.length).trimStart();
      }
    }
  }
  return prompts.sort((a, b) => (a.time === b.time ? 0 : a.time < b.time ? -1 : 1));
}
