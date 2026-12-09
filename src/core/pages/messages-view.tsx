/** Message picker page: select specific turns from an open chat to export or copy. */
import { useEffect, useRef, useState } from 'preact/hooks';
import { codeText, errorText } from '../../shared/error-text';
import { send, type ChatOutline, type ExportResult } from '../../shared/messages';
type OutlineMessage = ChatOutline['messages'][number];
import { PLATFORM_LABEL, type Platform } from '../../shared/platform';
import { localDateTime } from '../../util/dates';
import { ensureFolderAccess, useSettings } from './hooks';
import { fmt, PushButton } from './ui-kit';
import { ExportResultView, FilesCheckbox } from './widgets';

type ScreenState =
  | { stage: 'loading' }
  | { stage: 'failed'; message: string }
  | { stage: 'loaded'; outline: ChatOutline };

type ActionOutcome =
  | { mode: 'saved'; result: ExportResult }
  | { mode: 'copied'; count: number }
  | { mode: 'error'; message: string };

function parseTabParam(): number {
  const raw = new URLSearchParams(window.location.search).get('tab');
  return raw ? Number(raw) : Number.NaN;
}

function applySelectionToggle(
  prev: ReadonlySet<string>,
  messages: readonly OutlineMessage[],
  targetIdx: number,
  anchorIdx: number | null,
  isRange: boolean,
): Set<string> {
  const clicked = messages[targetIdx];
  if (!clicked) return new Set(prev);
  const next = new Set(prev);
  const turnOn = !prev.has(clicked.id);
  const from = isRange && anchorIdx !== null ? Math.min(anchorIdx, targetIdx) : targetIdx;
  const to = isRange && anchorIdx !== null ? Math.max(anchorIdx, targetIdx) : targetIdx;
  for (let i = from; i <= to; i += 1) {
    const id = messages[i]?.id;
    if (!id) continue;
    if (turnOn) next.add(id);
    else next.delete(id);
  }
  return next;
}

function MessageRow({
  message,
  index,
  platform,
  selected,
  onToggle,
}: {
  message: OutlineMessage;
  index: number;
  platform: Platform;
  selected: boolean;
  onToggle: (index: number, shift: boolean) => void;
}) {
  const shiftFromBox = useRef(false);
  const whoLabel = message.role === 'user' ? fmt('mdUser') : PLATFORM_LABEL[platform];
  const rowClass = selected ? `${message.role} chosen` : message.role;

  return (
    <li class={rowClass} onClick={(ev) => onToggle(index, ev.shiftKey)}>
      <input
        aria-label={fmt('messagesChoose', index + 1)}
        checked={selected}
        type="checkbox"
        onClick={(ev) => {
          ev.stopPropagation();
          shiftFromBox.current = ev.shiftKey;
        }}
        onChange={() => {
          const shift = shiftFromBox.current;
          shiftFromBox.current = false;
          onToggle(index, shift);
        }}
      />
      <div class="body">
        <span class="who">{whoLabel}</span>
        {message.createdAt && <span class="muted">{localDateTime(message.createdAt)}</span>}
        <p class={message.preview ? 'text' : 'text muted'}>
          {message.preview || fmt('messagesNoText')}
        </p>
        {message.files.length > 0 && (
          <p class="files muted">{fmt('messagesFiles', message.files.join(', '))}</p>
        )}
      </div>
    </li>
  );
}

function OutcomeBanner({ outcome }: { outcome: ActionOutcome | null }) {
  if (!outcome) return null;
  if (outcome.mode === 'saved') {
    return (
      <div class="outcome">
        <ExportResultView result={outcome.result} />
      </div>
    );
  }
  const cls = outcome.mode === 'copied' ? 'outcome ok' : 'outcome error';
  const text = outcome.mode === 'copied' ? fmt('panelCopied', outcome.count) : outcome.message;
  return <p class={cls}>{text}</p>;
}

export function MessagesPage() {
  const [tabId] = useState(parseTabParam);
  const [settings, updateSettings] = useSettings();
  const [screen, setScreen] = useState<ScreenState>({ stage: 'loading' });
  const [picked, setPicked] = useState<Set<string>>(() => new Set());
  const [running, setRunning] = useState<'save' | 'copy' | null>(null);
  const [outcome, setOutcome] = useState<ActionOutcome | null>(null);

  const anchorRef = useRef<number | null>(null);

  useEffect(() => {
    let active = true;
    void send('background', 'messages:list', { tabId }).then(
      (outline) => {
        if (!active) return;
        setScreen({ stage: 'loaded', outline });
        document.title = `${outline.title || fmt('untitledChat')} · ${fmt('extName')}`;
      },
      (err) => {
        if (active) setScreen({ stage: 'failed', message: errorText(err) });
      },
    );
    return () => {
      active = false;
    };
  }, [tabId]);

  if (screen.stage !== 'loaded') {
    return (
      <main>
        <h1>{fmt('messagesTitle')}</h1>
        {screen.stage === 'loading' ? (
          <p class="muted">{fmt('messagesLoading')}</p>
        ) : (
          <>
            <p class="error">{screen.message}</p>
            <p class="muted">{fmt('messagesReopen')}</p>
          </>
        )}
      </main>
    );
  }

  const { outline } = screen;

  const handleToggle = (index: number, shift: boolean): void => {
    setPicked((prev) =>
      applySelectionToggle(prev, outline.messages, index, anchorRef.current, shift),
    );
    anchorRef.current = index;
  };

  const setExactSelection = (filterFn: (msg: OutlineMessage) => boolean): void => {
    setPicked(new Set(outline.messages.filter(filterFn).map((msg) => msg.id)));
    anchorRef.current = null;
  };

  const quickChips: readonly [string, () => void][] = [
    [fmt('messagesAll'), () => setExactSelection(() => true)],
    [fmt('messagesNone'), () => setExactSelection(() => false)],
    [fmt('messagesMine'), () => setExactSelection((m) => m.role === 'user')],
    [fmt('messagesReplies'), () => setExactSelection((m) => m.role === 'assistant')],
  ];

  const chosenIds = (): string[] =>
    outline.messages.filter((m) => picked.has(m.id)).map((m) => m.id);

  const runSave = async (): Promise<void> => {
    if (!settings || picked.size === 0) return;
    setOutcome(null);
    setRunning('save');
    try {
      if (settings.destination === 'folder') {
        const problem = await ensureFolderAccess();
        if (problem) {
          setOutcome({ mode: 'error', message: codeText(problem) });
          return;
        }
      }
      const result = await send('background', 'messages:export', {
        tabId,
        ids: chosenIds(),
        withFiles: settings.saveAttachments,
      });
      setOutcome({ mode: 'saved', result });
    } catch (err) {
      setOutcome({ mode: 'error', message: errorText(err) });
    } finally {
      setRunning(null);
    }
  };

  const runCopy = async (): Promise<void> => {
    if (picked.size === 0) return;
    setOutcome(null);
    setRunning('copy');
    try {
      const reply = await send('background', 'messages:copy', { tabId, ids: chosenIds() });
      if (!reply.ok) {
        setOutcome({ mode: 'error', message: reply.message });
        return;
      }
      await navigator.clipboard.writeText(reply.markdown);
      setOutcome({ mode: 'copied', count: reply.messageCount });
    } catch (err) {
      setOutcome({ mode: 'error', message: errorText(err) });
    } finally {
      setRunning(null);
    }
  };

  const busy = running !== null;
  const noneChosen = picked.size === 0;

  return (
    <main>
      <h1>{outline.title || fmt('untitledChat')}</h1>
      <p class="muted">{fmt('messagesHint')}</p>

      <div class="tools">
        {quickChips.map(([label, handler]) => (
          <PushButton key={label} label={label} onPress={handler} />
        ))}
      </div>

      <ul class="messages">
        {outline.messages.map((msg, idx) => (
          <MessageRow
            index={idx}
            key={msg.id}
            message={msg}
            platform={outline.platform}
            selected={picked.has(msg.id)}
            onToggle={handleToggle}
          />
        ))}
      </ul>

      <OutcomeBanner outcome={outcome} />

      <div class="actions">
        <p class="count muted">{fmt('messagesCount', picked.size, outline.messages.length)}</p>
        {settings && <FilesCheckbox settings={settings} update={updateSettings} />}
        <PushButton
          disabled={noneChosen || busy}
          label={fmt('messagesCopy')}
          onPress={() => void runCopy()}
        />
        <PushButton
          disabled={noneChosen || busy || !settings}
          label={running === 'save' ? fmt('popupSaving') : fmt('messagesSave', picked.size)}
          variant="primary"
          onPress={() => void runSave()}
        />
      </div>
    </main>
  );
}
