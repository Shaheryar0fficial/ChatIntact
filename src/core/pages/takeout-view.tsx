/** Takeout completion page: add missing Gemini prompts and files to already-saved chats. */
import { useEffect, useRef, useState } from 'preact/hooks';
import { userMessage } from '../../shared/errors';
import { canUseFolders, loadFolderHandle } from '../../sinks/folder-handle';
import {
  completeFromTakeout,
  type ChatCompletion,
  type CompletionProgress,
} from '../../takeout/complete';
import {
  filesAdded,
  reportMarkdown,
  writeReport,
  writeSections,
  type ReportLabels,
  type SectionLabels,
} from '../../takeout/section';
import type { TakeoutSource } from '../../takeout/source';
import { wasPickerCancelled } from './chrome-events';
import { fmt, PushButton } from './ui-kit';

type Workflow =
  | { stage: 'idle' }
  | { stage: 'working'; progress: CompletionProgress | null }
  | { stage: 'checked'; items: ChatCompletion[]; timezoneMismatch: boolean }
  | { stage: 'completed'; items: ChatCompletion[]; reportFile: string };

function formatProgressText(progress: CompletionProgress | null): string {
  if (!progress || progress.phase === 'activity') return fmt('takeoutReadingActivity');
  switch (progress.phase) {
    case 'archive':
      return fmt('takeoutReadingArchive', progress.done);
    case 'files':
      return fmt('takeoutReadingFiles', progress.done, progress.total ?? 0);
    case 'writing':
      return fmt('takeoutWriting', progress.done, progress.total ?? 0);
  }
}

function makeTakeoutLabels(): { section: SectionLabels; report: ReportLabels } {
  return {
    section: {
      heading: fmt('takeoutSectionHeading'),
      intro: (date) => fmt('takeoutSectionIntro', date),
      files: fmt('takeoutSectionFiles'),
      user: fmt('mdUser'),
      assistant: 'Gemini',
      attachments: fmt('mdAttachments'),
      notInTakeout: fmt('takeoutNotInTakeout'),
    },
    report: {
      title: fmt('takeoutReportTitle'),
      summary: (date, chats, files, prompts) =>
        fmt('takeoutReportSummary', date, chats, files, prompts),
      chat: (files, prompts) => fmt('takeoutChat', files, prompts),
      filesOnly: fmt('takeoutFilesOnly'),
    },
  };
}

function buildStamp(moment: Date): string {
  return moment.toLocaleString('sv-SE').slice(0, 16).replace(/[ :]/g, '-');
}

function summarizeTotals(items: readonly ChatCompletion[]) {
  let files = 0;
  let prompts = 0;
  let lacksTextNote = false;
  for (const entry of items) {
    files += filesAdded(entry);
    prompts += entry.prompts.length;
    const editable = entry.chat.notes.some((n) => n.format === 'markdown' || n.format === 'html');
    if (!editable) lacksTextNote = true;
  }
  return { files, prompts, lacksTextNote };
}

function CompletionSummary({ workflow }: { workflow: Workflow }) {
  if (workflow.stage !== 'checked' && workflow.stage !== 'completed') return null;
  const { items } = workflow;
  const { files, prompts, lacksTextNote } = summarizeTotals(items);
  const headline =
    items.length === 0
      ? fmt('takeoutNothing')
      : workflow.stage === 'completed'
        ? fmt('takeoutDone', items.length, files, prompts, workflow.reportFile)
        : fmt('takeoutFound', items.length, files, prompts);

  return (
    <>
      {workflow.stage === 'checked' && workflow.timezoneMismatch && (
        <p class="warn">{fmt('takeoutTimeWarning')}</p>
      )}
      <p>{headline}</p>
      {items.length > 0 && (
        <ul class="chats">
          {items.map((entry) => (
            <li key={`${entry.chat.path}/${entry.chat.id}`}>
              {`${entry.chat.title || fmt('untitledChat')} `}
              <span class="muted">
                {`· ${fmt('takeoutChat', filesAdded(entry), entry.prompts.length)}`}
              </span>
            </li>
          ))}
        </ul>
      )}
      {lacksTextNote && <p class="muted">{fmt('takeoutFilesOnlyHint')}</p>}
    </>
  );
}

export function TakeoutPage() {
  const [savedExportDir, setSavedExportDir] = useState<FileSystemDirectoryHandle | null>(null);
  const [archiveDir, setArchiveDir] = useState<FileSystemDirectoryHandle | null>(null);
  const [inputSource, setInputSource] = useState<TakeoutSource | null>(null);
  const [workflow, setWorkflow] = useState<Workflow>({ stage: 'idle' });
  const [failure, setFailure] = useState<string | null>(null);

  const filePickerRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    document.title = `${fmt('takeoutTitle')} · ${fmt('extName')}`;
    let active = true;
    void loadFolderHandle().then(
      (dir) => {
        if (active) setSavedExportDir(dir);
      },
      () => {},
    );
    return () => {
      active = false;
    };
  }, []);

  const adoptArchive = async (dir: FileSystemDirectoryHandle): Promise<void> => {
    try {
      const state = await dir.queryPermission({ mode: 'readwrite' });
      const granted =
        state === 'granted' ? state : await dir.requestPermission({ mode: 'readwrite' });
      if (granted !== 'granted') return;
      setArchiveDir(dir);
      setWorkflow({ stage: 'idle' });
      setFailure(null);
    } catch (err) {
      if (!wasPickerCancelled(err)) setFailure(userMessage(err));
    }
  };

  const browseArchive = async (): Promise<void> => {
    try {
      const picked = await window.showDirectoryPicker({
        id: 'takeout-archive',
        mode: 'readwrite',
      });
      await adoptArchive(picked);
    } catch (err) {
      if (!wasPickerCancelled(err)) setFailure(userMessage(err));
    }
  };

  const browseSourceFolder = async (): Promise<void> => {
    try {
      const picked = await window.showDirectoryPicker({
        id: 'takeout-source',
        mode: 'read',
      });
      setInputSource({ kind: 'folder', handle: picked });
      setWorkflow({ stage: 'idle' });
      setFailure(null);
    } catch (err) {
      if (!wasPickerCancelled(err)) setFailure(userMessage(err));
    }
  };

  const execute = async (commitChanges: boolean): Promise<void> => {
    if (!archiveDir || !inputSource) return;
    setFailure(null);
    setWorkflow({ stage: 'working', progress: null });
    try {
      const now = new Date();
      const isoDay = now.toLocaleDateString('sv-SE');
      const labels = makeTakeoutLabels();

      const result = await completeFromTakeout(archiveDir, inputSource, {
        dryRun: !commitChanges,
        onProgress: (progress) => setWorkflow({ stage: 'working', progress }),
        writeNotes: (chat) => writeSections(chat, labels.section, isoDay),
      });

      if (!commitChanges) {
        const timezoneMismatch = result.prompts >= 20 && result.unmatched * 2 > result.prompts;
        setWorkflow({ stage: 'checked', items: result.chats, timezoneMismatch });
        return;
      }

      const reportFile =
        result.chats.length > 0
          ? await writeReport(
              archiveDir,
              reportMarkdown(result.chats, labels.report, isoDay),
              buildStamp(now),
            )
          : '';
      setWorkflow({ stage: 'completed', items: result.chats, reportFile });
    } catch (err) {
      setWorkflow({ stage: 'idle' });
      if (!wasPickerCancelled(err)) setFailure(userMessage(err));
    }
  };

  const foldersAllowed = canUseFolders();
  const working = workflow.stage === 'working';
  const sourceCaption =
    inputSource === null
      ? fmt('takeoutSourceNone')
      : fmt(
          'takeoutSource',
          inputSource.kind === 'files'
            ? inputSource.files.map((f) => f.name).join(', ')
            : inputSource.handle.name,
        );

  return (
    <main>
      <h1>{fmt('takeoutTitle')}</h1>
      <p class="muted">{fmt('takeoutHint')}</p>
      <p class="muted">{fmt('takeoutReexportHint')}</p>

      {!foldersAllowed && (
        <p class="warn">
          {fmt('searchUnsupported')}
          {'brave' in navigator ? ` ${fmt('optionsFolderBrave')}` : ''}
        </p>
      )}

      <div class="step">
        <p>{archiveDir ? fmt('takeoutArchive', archiveDir.name) : fmt('takeoutArchiveNone')}</p>
        {!archiveDir && savedExportDir && (
          <PushButton
            disabled={working}
            label={fmt('takeoutUseExportFolder', savedExportDir.name)}
            variant="primary"
            onPress={() => void adoptArchive(savedExportDir)}
          />
        )}
        {foldersAllowed && (
          <PushButton
            disabled={working}
            label={fmt(archiveDir ? 'searchChooseOther' : 'takeoutChooseArchive')}
            onPress={() => void browseArchive()}
          />
        )}
      </div>

      <div class="step">
        <p>{sourceCaption}</p>
        <input
          accept=".zip,.json,application/zip,application/json"
          hidden
          multiple
          ref={filePickerRef}
          type="file"
          onChange={(ev) => {
            const list = Array.from(ev.currentTarget.files ?? []);
            ev.currentTarget.value = '';
            if (list.length === 0) return;
            setInputSource({ kind: 'files', files: list });
            setWorkflow({ stage: 'idle' });
            setFailure(null);
          }}
        />
        <PushButton
          disabled={working}
          label={fmt('takeoutChooseZip')}
          onPress={() => filePickerRef.current?.click()}
        />
        {foldersAllowed && (
          <PushButton
            disabled={working}
            label={fmt('takeoutChooseFolder')}
            onPress={() => void browseSourceFolder()}
          />
        )}
      </div>

      <div class="step">
        <PushButton
          disabled={!archiveDir || !inputSource || working}
          label={fmt('takeoutCheck')}
          variant={workflow.stage === 'checked' ? undefined : 'primary'}
          onPress={() => void execute(false)}
        />
        {workflow.stage === 'checked' && workflow.items.length > 0 && (
          <PushButton
            disabled={working}
            label={fmt('takeoutAdd')}
            variant="primary"
            onPress={() => void execute(true)}
          />
        )}
      </div>

      {working && <p class="muted">{formatProgressText(workflow.progress)}</p>}
      {failure && <p class="error">{failure}</p>}

      <CompletionSummary workflow={workflow} />
    </main>
  );
}
