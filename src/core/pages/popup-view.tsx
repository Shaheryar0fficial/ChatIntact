/** Toolbar popup: inspect active tab, save/copy the open chat or project, and open bulk tools. */
import { useEffect, useState } from 'preact/hooks';
import { chatgptConversationId, chatgptProjectId } from '../../adapters/chatgpt/urls';
import { conversationIdFromUrl, projectIdFromUrl } from '../../adapters/claude/urls';
import { deepseekConversationId } from '../../adapters/deepseek/urls';
import { geminiConversationId, geminiNotebookId } from '../../adapters/gemini/urls';
import { grokConversationId, grokProjectId } from '../../adapters/grok/urls';
import { codeText } from '../../shared/error-text';
import { userMessage } from '../../shared/errors';
import { isJobActive, jobCounts, type JobState } from '../../shared/job';
import { locationLabel } from '../../shared/location';
import { send, type ExportResult } from '../../shared/messages';
import { detectPlatform, PLATFORM_LABEL, type Platform } from '../../shared/platform';
import { obsidianMode, type NoteFormat } from '../../shared/settings';
import { Logo } from '../../ui/logo';
import {
  ensureFolderAccess,
  openExportPage,
  startExportJob,
  useJob,
  usePlatformAccess,
  useSettings,
  useShortcut,
} from './hooks';
import {
  ChoiceSelect,
  fmt,
  InlineAction,
  PathBadge,
  PushButton,
  type SelectOption,
} from './ui-kit';
import { AccessRequest, ExportResultView, FilesCheckbox } from './widgets';

interface ActiveTabInfo {
  id: number;
  platform: Platform | null;
  isChat: boolean;
  isProject: boolean;
}

type ChatOp =
  | { stage: 'idle' }
  | { stage: 'working'; copying: boolean }
  | { stage: 'done'; result: ExportResult }
  | { stage: 'copied'; count: number };

const CHAT_PARSERS: Partial<Record<Platform, (url: string) => string | null>> = {
  claude: conversationIdFromUrl,
  gemini: geminiConversationId,
  grok: grokConversationId,
  chatgpt: chatgptConversationId,
  deepseek: deepseekConversationId,
};

const PROJECT_PARSERS: Partial<Record<Platform, (url: string) => string | null>> = {
  claude: projectIdFromUrl,
  gemini: geminiNotebookId,
  chatgpt: chatgptProjectId,
  grok: grokProjectId,
};

const NOTE_FORMAT_KEYS: readonly [NoteFormat, string][] = [
  ['markdown', 'noteFormatMarkdown'],
  ['html', 'noteFormatHtml'],
  ['json', 'noteFormatJson'],
  ['docx', 'noteFormatDocx'],
];

function inspectTab(raw: chrome.tabs.Tab | undefined): ActiveTabInfo | null {
  if (!raw || raw.id === undefined) return null;
  const href = raw.url ?? '';
  const platform = detectPlatform(href);
  if (!platform) return { id: raw.id, platform: null, isChat: false, isProject: false };
  const isChat = Boolean(CHAT_PARSERS[platform]?.(href));
  const isProject = !isChat && Boolean(PROJECT_PARSERS[platform]?.(href));
  return { id: raw.id, platform, isChat, isProject };
}

function describeTabStatus(info: ActiveTabInfo | null): string {
  if (!info || !info.platform) return fmt('popupUnsupported');
  if (info.isProject) {
    return fmt(info.platform === 'gemini' ? 'popupNotebookPage' : 'popupProjectPage');
  }
  if (info.isChat) return fmt('popupDetected', PLATFORM_LABEL[info.platform]);
  return fmt('popupNotAChat');
}

function SvgIcon({
  paths,
  circles,
}: {
  paths?: readonly string[];
  circles?: readonly [number, number, number][];
}) {
  return (
    <svg
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      stroke-width="1.5"
      viewBox="0 0 16 16"
    >
      {circles?.map(([cx, cy, r], i) => (
        <circle cx={cx} cy={cy} key={i} r={r} />
      ))}
      {paths?.map((d, i) => (
        <path d={d} key={i} stroke-linecap="round" stroke-linejoin="round" />
      ))}
    </svg>
  );
}

const ICONS = {
  copy: (
    <SvgIcon
      paths={[
        'M6 5.5h6.5a1 1 0 0 1 1 1v6.5a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V6.5a1 1 0 0 1 1-1Z',
        'M10.5 5.5v-2a1 1 0 0 0-1-1H3.5a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h1.5',
      ]}
    />
  ),
  list: <SvgIcon paths={['M3 4.5h10', 'M3 8h10', 'M3 11.5h7']} />,
  folder: (
    <SvgIcon
      paths={[
        'M2 4.5A1.5 1.5 0 0 1 3.5 3h2.8l1.4 1.5h4.8A1.5 1.5 0 0 1 14 6v5.5A1.5 1.5 0 0 1 12.5 13h-9A1.5 1.5 0 0 1 2 11.5v-7Z',
      ]}
    />
  ),
  book: (
    <SvgIcon
      paths={[
        'M3.5 2.5h8A1.5 1.5 0 0 1 13 4v9.5l-1.5-.8H3.5A1 1 0 0 1 2.5 11.7V3.5a1 1 0 0 1 1-1Z',
        'M5.5 2.5v10.2',
      ]}
    />
  ),
  search: <SvgIcon circles={[[7, 7, 4.5]]} paths={['m10.5 10.5 3 3']} />,
  gear: (
    <SvgIcon
      circles={[[8, 8, 2.2]]}
      paths={[
        'M8 2v1.6M8 12.4V14M2 8h1.6M12.4 8H14M3.8 3.8l1.1 1.1M11.1 11.1l1.1 1.1M12.2 3.8l-1.1 1.1M4.9 11.1l-1.1 1.1',
      ]}
    />
  ),
};

function ProjectJobStatus({ job }: { job: JobState }) {
  const tally = jobCounts(job);
  const doneCount = tally.total - tally.pending;
  if (job.status === 'running' || job.status === 'cancelling') {
    return <p class="muted">{fmt('popupJobRunning', doneCount, tally.total)}</p>;
  }
  const clean = job.status === 'finished' && tally.error === 0 && tally.warning === 0;
  const line = job.stopReason
    ? job.stopReason.message
    : fmt(
        'jobCounts',
        doneCount,
        tally.total,
        tally.done,
        tally.warning,
        tally.error,
        tally.skipped,
      );
  return (
    <p class={clean ? 'result ok' : 'result warn'}>
      {line}
      {job.location && (
        <>
          <br />
          {locationLabel(job.location)}
          <br />
          <PathBadge path={job.location.path} />
        </>
      )}
    </p>
  );
}

function BulkNavigation({
  job,
  platform,
}: {
  job: JobState | null | undefined;
  platform: Platform;
}) {
  if (isJobActive(job)) {
    const tally = jobCounts(job);
    return (
      <div class="bulk">
        <p class="muted">
          {`${fmt('popupJobRunning', tally.total - tally.pending, tally.total)} `}
          <InlineAction
            label={fmt('popupJobOpen')}
            onPress={() => void openExportPage({ platform: job.platform })}
          />
        </p>
      </div>
    );
  }

  const isGemini = platform === 'gemini';
  return (
    <div class="bulk">
      <PushButton
        icon={ICONS.list}
        label={fmt('popupChooseChats')}
        onPress={() => void openExportPage({ platform })}
      />
      <PushButton
        icon={isGemini ? ICONS.book : ICONS.folder}
        label={fmt(isGemini ? 'popupChooseNotebooks' : 'popupChooseProjects')}
        onPress={() => void openExportPage({ projects: true, platform })}
      />
      <PushButton
        icon={ICONS.search}
        label={fmt('popupSearchArchive')}
        variant="search"
        onPress={() =>
          void chrome.tabs.create({ url: chrome.runtime.getURL('src/ui/search/index.html') })
        }
      />
    </div>
  );
}

export function Popup() {
  const [settings, updateSettings] = useSettings();
  const job = useJob();
  const shortcut = useShortcut();

  const [tabInfo, setTabInfo] = useState<ActiveTabInfo | null | undefined>(undefined);
  const [projectRef, setProjectRef] = useState<{ id: string; name: string } | null>(null);
  const [op, setOp] = useState<ChatOp>({ stage: 'idle' });
  const [projErr, setProjErr] = useState<string | null>(null);
  const [startedProjectId, setStartedProjectId] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void chrome.tabs.query({ active: true, currentWindow: true }).then((list) => {
      if (active) setTabInfo(inspectTab(list[0]));
    });
    return () => {
      active = false;
    };
  }, []);

  const access = usePlatformAccess(tabInfo?.platform);
  const locked = access === false;

  useEffect(() => {
    if (!tabInfo || (!tabInfo.isChat && !tabInfo.isProject) || access !== true) {
      setProjectRef(null);
      return;
    }
    let active = true;
    void send('background', 'project:of-tab', { tabId: tabInfo.id }).then(
      (res) => {
        if (active) setProjectRef(res);
      },
      () => {
        if (active) setProjectRef(null);
      },
    );
    return () => {
      active = false;
    };
  }, [tabInfo, access]);

  const busy = op.stage === 'working';
  const savingNow = busy && !op.copying;
  const copyingNow = busy && op.copying;
  const readyForAction = Boolean(tabInfo?.isChat && settings && !locked && !busy);
  const bulkPlatform: Platform = tabInfo?.platform ?? 'claude';
  const isGemini = tabInfo?.platform === 'gemini';

  const failChat = (err: unknown): void => {
    setOp({
      stage: 'done',
      result: { ok: false, code: 'failed', message: fmt('error_failed', userMessage(err)) },
    });
  };

  const triggerSave = async (): Promise<void> => {
    if (!tabInfo || !settings) return;
    setOp({ stage: 'working', copying: false });
    if (settings.destination === 'folder') {
      const problem = await ensureFolderAccess();
      if (problem) {
        setOp({ stage: 'done', result: { ok: false, code: problem, message: codeText(problem) } });
        return;
      }
    }
    try {
      const result = await send('background', 'export:current', { tabId: tabInfo.id });
      setOp({ stage: 'done', result });
    } catch (err) {
      failChat(err);
    }
  };

  const triggerCopy = async (): Promise<void> => {
    if (!tabInfo) return;
    setOp({ stage: 'working', copying: true });
    try {
      const reply = await send('background', 'export:copy', { tabId: tabInfo.id });
      if (!reply.ok) {
        setOp({ stage: 'done', result: reply });
        return;
      }
      await navigator.clipboard.writeText(reply.markdown);
      setOp({ stage: 'copied', count: reply.messageCount });
    } catch (err) {
      failChat(err);
    }
  };

  const openPicker = (): void => {
    if (!tabInfo) return;
    void send('background', 'messages:open', { tabId: tabInfo.id }).then(
      () => window.close(),
      () => {},
    );
  };

  const saveProject = async (): Promise<void> => {
    if (!projectRef || !settings || !tabInfo) return;
    setProjErr(null);
    const problem = await startExportJob(
      settings,
      [
        {
          kind: 'project',
          id: projectRef.id,
          title: projectRef.name,
          updatedAt: null,
          withChats: true,
        },
      ],
      bulkPlatform,
      tabInfo.id,
    );
    if (problem) setProjErr(problem);
    else setStartedProjectId(projectRef.id);
  };

  const trackedProjectJob =
    startedProjectId && job?.items[0]?.kind === 'project' && job.items[0].id === startedProjectId
      ? job
      : null;

  const formatOptions: SelectOption<NoteFormat>[] = NOTE_FORMAT_KEYS.map(([val, key]) => ({
    value: val,
    label: fmt(key),
  }));

  return (
    <main>
      <header class="app-header">
        <Logo class="logo" />
        <div class="titles">
          <h1>{fmt('extName')}</h1>
          {tabInfo !== undefined && (
            <p class={tabInfo?.isChat && !locked ? 'status is-ready' : 'status'}>
              {describeTabStatus(tabInfo)}
            </p>
          )}
        </div>
      </header>

      {locked && tabInfo?.platform && <AccessRequest platform={tabInfo.platform} />}

      <section class="card this-chat">
        {settings && <FilesCheckbox settings={settings} update={updateSettings} />}
        <div class="chat-actions">
          <PushButton
            busy={savingNow}
            disabled={!readyForAction}
            label={fmt(savingNow ? 'popupSaving' : 'popupSaveChat')}
            variant="primary"
            onPress={() => void triggerSave()}
          />
          <PushButton
            busy={copyingNow}
            disabled={!readyForAction}
            icon={ICONS.copy}
            label={fmt(copyingNow ? 'popupCopying' : 'popupCopyChat')}
            title={fmt('popupCopyHint')}
            variant="copy"
            onPress={() => void triggerCopy()}
          />
        </div>

        {tabInfo?.isChat && !locked && (
          <p class="choose">
            <InlineAction label={fmt('pageMenuChoose')} onPress={openPicker} />
          </p>
        )}

        {op.stage === 'done' && <ExportResultView result={op.result} />}
        {op.stage === 'copied' && <p class="result ok">{fmt('popupCopied', op.count)}</p>}
      </section>

      {projectRef && settings && (
        <section class="project">
          <p class="muted">
            {fmt(
              isGemini ? 'popupNotebook' : 'popupProject',
              projectRef.name || fmt(isGemini ? 'untitledNotebook' : 'untitledProject'),
            )}
          </p>
          <PushButton
            disabled={isJobActive(job)}
            label={fmt(isGemini ? 'popupSaveNotebook' : 'popupSaveProject')}
            onPress={() => void saveProject()}
          />
          {projErr && <p class="error result">{projErr}</p>}
          {trackedProjectJob && <ProjectJobStatus job={trackedProjectJob} />}
        </section>
      )}

      <BulkNavigation job={job} platform={bulkPlatform} />

      {settings && (
        <label class="note-format">
          <span>{fmt('noteFormat')}</span>
          <ChoiceSelect
            disabled={obsidianMode(settings)}
            options={formatOptions}
            value={obsidianMode(settings) ? 'markdown' : settings.noteFormat}
            onSelect={(noteFormat) => void updateSettings({ noteFormat })}
          />
        </label>
      )}

      <footer>
        <PushButton
          icon={ICONS.gear}
          label={fmt('openSettings')}
          variant="ghost settings"
          onPress={() => void chrome.runtime.openOptionsPage()}
        />
        {shortcut && <p class="muted hint">{fmt('popupShortcut', shortcut)}</p>}
      </footer>
    </main>
  );
}
