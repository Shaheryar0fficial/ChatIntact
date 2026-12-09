/** Gemini-only tools on the export page: search sweep, Takeout file lookup, sources, and coverage. */
import { useEffect, useRef, useState } from 'preact/hooks';
import { searchCoverage, type SweepState } from '../../adapters/gemini/search';
import type { ConversationSummary } from '../../model/conversation';
import { errorText } from '../../shared/error-text';
import { rememberTakeoutUntil } from '../../shared/list-cache';
import { send, sendToTab } from '../../shared/messages';
import { forgetFound, loadSearchState, saveSearchState } from '../../shared/search-cache';
import { watchUiMessage } from './chrome-events';
import { lookupAll, readTakeout, type LookupProgress } from './takeout-lookup';
import { ExternalLink, fmt, InlineAction, PushButton } from './ui-kit';

type SweepRun =
  | { stage: 'idle' }
  | { stage: 'running'; found: number; queries: number }
  | { stage: 'done'; found: number; queries: number }
  | { stage: 'error'; message: string };

type TakeoutImport =
  | { stage: 'idle' }
  | { stage: 'reading' }
  | { stage: 'running'; progress: LookupProgress }
  | { stage: 'done'; added: number; alreadyKnown: number; missing: number; failed: number }
  | { stage: 'error'; message: string };

interface GeminiExtrasProps {
  allChats: readonly ConversationSummary[];
  listedIds: ReadonlySet<string>;
  listCount: number;
  searchCount: number;
  takeoutCount: number;
  savedOnlyCount: number;
  hasFoundChats: boolean;
  onAddFound: (conversations: ConversationSummary[]) => void;
  onForgetFound: () => void;
}

interface SearchProgressPayload {
  platform?: string;
  found?: number;
  queries?: number;
  conversations?: ConversationSummary[];
  state?: SweepState;
}

const PAUSE_QUANTUM_MS = 250;
const TAKEOUT_ACTIVITY_URL = 'https://takeout.google.com/settings/takeout/custom/my_activity';

function formatTakeoutProgress(progress: LookupProgress): string {
  if (progress.phase === 'first') {
    return fmt('exportTakeoutRunning', progress.done, progress.total);
  }
  return progress.waiting
    ? fmt('exportTakeoutWaiting', progress.total)
    : fmt('exportTakeoutAgain', progress.done, progress.total);
}

async function sleepCancellable(ms: number, cancelled: () => boolean): Promise<void> {
  for (let left = ms; left > 0 && !cancelled(); left -= PAUSE_QUANTUM_MS) {
    const chunk = Math.min(left, PAUSE_QUANTUM_MS);
    await new Promise<void>((resolve) => setTimeout(resolve, chunk));
  }
}

export function GeminiExtras({
  allChats,
  listedIds,
  listCount,
  searchCount,
  takeoutCount,
  savedOnlyCount,
  hasFoundChats,
  onAddFound,
  onForgetFound,
}: GeminiExtrasProps) {
  const [sweep, setSweep] = useState<SweepRun>({ stage: 'idle' });
  const [takeout, setTakeout] = useState<TakeoutImport>({ stage: 'idle' });
  const [savedSweep, setSavedSweep] = useState<SweepState | null>(null);

  const activeSearchTab = useRef<number | null>(null);
  const sweepActiveRef = useRef(false);
  const abortTakeoutRef = useRef(false);
  const filePickerRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let active = true;
    void loadSearchState('gemini').then((stored) => {
      if (active) setSavedSweep(stored);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    sweepActiveRef.current = sweep.stage === 'running';
  }, [sweep.stage]);

  useEffect(
    () =>
      watchUiMessage<SearchProgressPayload>(
        'search:progress',
        (payload) => payload?.platform === 'gemini',
        (payload) => {
          if (payload.conversations?.length) onAddFound(payload.conversations);
          if (payload.state) {
            setSavedSweep(payload.state);
            void saveSearchState('gemini', payload.state);
          }
          if (sweepActiveRef.current) {
            setSweep({
              stage: 'running',
              found: payload.found ?? 0,
              queries: payload.queries ?? 0,
            });
          }
        },
      ),
    [onAddFound],
  );

  const runSearchSweep = async (): Promise<void> => {
    setSweep({ stage: 'running', found: 0, queries: 0 });
    sweepActiveRef.current = true;
    let lease: { tabId: number; opened: boolean } | null = null;
    try {
      lease = await send('background', 'platform:tab', { platform: 'gemini' });
      activeSearchTab.current = lease.tabId;
      const resume = await loadSearchState('gemini');
      const knownIds = allChats.map((c) => c.id);
      const reply = await sendToTab(
        lease.tabId,
        'conversations:search',
        resume ? { knownIds, resume } : { knownIds },
      );
      if (reply.conversations.length > 0) onAddFound(reply.conversations);
      setSavedSweep(reply.state);
      await saveSearchState('gemini', reply.state);
      setSweep({ stage: 'done', found: reply.conversations.length, queries: reply.queries });
    } catch (err) {
      setSweep({ stage: 'error', message: errorText(err) });
    } finally {
      activeSearchTab.current = null;
      sweepActiveRef.current = false;
      if (lease) void send('background', 'platform:tab-done', lease).catch(() => {});
    }
  };

  const stopSearchSweep = (): void => {
    if (activeSearchTab.current !== null) {
      void sendToTab(activeSearchTab.current, 'conversations:search-stop', {}).catch(() => {});
    }
  };

  const importTakeout = async (file: File): Promise<void> => {
    setTakeout({ stage: 'reading' });
    let lease: { tabId: number; opened: boolean } | null = null;
    try {
      const { ids, newest } = await readTakeout(file);
      if (ids.length === 0) {
        setTakeout({ stage: 'error', message: fmt('exportTakeoutNone') });
        return;
      }

      const present = new Set(allChats.map((c) => c.id));
      const pending = ids.filter((id) => !present.has(id));
      const alreadyKnown = ids.length - pending.length;

      if (pending.length === 0) {
        if (newest) await rememberTakeoutUntil('gemini', newest);
        setTakeout({ stage: 'done', added: 0, alreadyKnown, missing: 0, failed: 0 });
        return;
      }

      abortTakeoutRef.current = false;
      setTakeout({
        stage: 'running',
        progress: { phase: 'first', done: 0, total: pending.length },
      });

      lease = await send('background', 'platform:tab', { platform: 'gemini' });
      const targetTab = lease.tabId;
      const summary = await lookupAll(
        pending,
        (batch, atOnce) => sendToTab(targetTab, 'conversations:lookup', { ids: batch, atOnce }),
        {
          onFound: (found) => {
            if (found.length > 0) onAddFound(found);
          },
          onProgress: (progress) => setTakeout({ stage: 'running', progress }),
          stopped: () => abortTakeoutRef.current,
          sleep: (ms) => sleepCancellable(ms, () => abortTakeoutRef.current),
        },
      );

      if (newest) await rememberTakeoutUntil('gemini', newest);
      setTakeout({
        stage: 'done',
        added: summary.added,
        alreadyKnown,
        missing: summary.missing,
        failed: summary.failed,
      });
    } catch (err) {
      setTakeout({ stage: 'error', message: errorText(err) });
    } finally {
      if (lease) void send('background', 'platform:tab-done', lease).catch(() => {});
    }
  };

  const clearFound = async (): Promise<void> => {
    await forgetFound('gemini');
    setSavedSweep(null);
    onForgetFound();
  };

  const sweepBusy = sweep.stage === 'running';
  const takeoutBusy = takeout.stage === 'reading' || takeout.stage === 'running';
  const hasExtraRows = searchCount + takeoutCount + savedOnlyCount > 0;
  const estimate =
    savedSweep && takeoutCount === 0 ? searchCoverage(savedSweep.seen, listedIds) : null;

  return (
    <div class="search-more">
      {sweep.stage === 'running' ? (
        <p class="muted">
          {`${fmt('exportSearchRunning', sweep.found, sweep.queries)} `}
          <InlineAction label={fmt('exportSearchStop')} onPress={stopSearchSweep} />
        </p>
      ) : (
        <p class="muted">
          {sweep.stage === 'done' && `${fmt('exportSearchDone', sweep.found, sweep.queries)} `}
          {sweep.stage === 'error' && (
            <>
              <span class="error">{sweep.message}</span>{' '}
            </>
          )}
          <PushButton
            disabled={takeoutBusy}
            label={fmt(
              sweep.stage === 'idle' && !savedSweep ? 'exportSearchMore' : 'exportSearchAgain',
            )}
            onPress={() => void runSearchSweep()}
          />
          {sweep.stage === 'idle' && (
            <small class="hint">
              {fmt(takeoutCount > 0 ? 'exportSearchAfterTakeout' : 'exportSearchHint')}
            </small>
          )}
        </p>
      )}

      {takeout.stage === 'running' ? (
        <p class="muted">
          {`${formatTakeoutProgress(takeout.progress)} `}
          <InlineAction
            label={fmt('exportSearchStop')}
            onPress={() => {
              abortTakeoutRef.current = true;
            }}
          />
        </p>
      ) : (
        <p class="muted">
          {takeout.stage === 'reading' && `${fmt('exportTakeoutReading')} `}
          {takeout.stage === 'done' && (
            <>
              {`${fmt('exportTakeoutDone', takeout.added, takeout.alreadyKnown, takeout.missing)} `}
              {takeout.failed > 0 && (
                <>
                  <span class="warn">{fmt('exportTakeoutFailed', takeout.failed)}</span>{' '}
                </>
              )}
            </>
          )}
          {takeout.stage === 'error' && (
            <>
              <span class="error">{takeout.message}</span>{' '}
            </>
          )}
          <input
            accept=".json,.zip,application/json,application/zip"
            hidden
            ref={filePickerRef}
            type="file"
            onChange={(ev) => {
              const file = ev.currentTarget.files?.[0];
              ev.currentTarget.value = '';
              if (file) void importTakeout(file);
            }}
          />
          <PushButton
            disabled={takeout.stage === 'reading' || sweepBusy}
            label={fmt('exportTakeoutAdd')}
            onPress={() => filePickerRef.current?.click()}
          />
          {takeout.stage === 'idle' && (
            <small class="hint">
              {`${fmt('exportTakeoutHint')} `}
              <ExternalLink href={TAKEOUT_ACTIVITY_URL} text={fmt('exportTakeoutOpen')} />
            </small>
          )}
        </p>
      )}

      <p class="muted">
        <ExternalLink
          href={chrome.runtime.getURL('src/ui/takeout/index.html')}
          text={fmt('exportTakeoutComplete')}
        />
      </p>

      {hasExtraRows && (
        <p class="muted">
          {fmt('exportSources', listCount, searchCount, takeoutCount, savedOnlyCount)}
          {hasFoundChats && !sweepBusy && !takeoutBusy && (
            <>
              {' '}
              <InlineAction label={fmt('exportSearchForget')} onPress={() => void clearFound()} />
            </>
          )}
        </p>
      )}

      {estimate && (
        <p class="muted">
          {fmt(
            'exportSearchCoverage',
            Math.round(estimate.share * 100),
            Math.max(estimate.older, searchCount + savedOnlyCount),
          )}
        </p>
      )}
    </div>
  );
}
