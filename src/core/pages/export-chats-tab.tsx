/** Chats tab of the bulk export page: list loading, filtering, sorting, selection, and launch. */
import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { ConversationSummary } from '../../model/conversation';
import { errorText } from '../../shared/error-text';
import { isJobActive, type JobItem, type JobItemStatus, type JobState } from '../../shared/job';
import { listKey, loadList, loadTakeoutUntil, mergeList, saveList } from '../../shared/list-cache';
import { send, sendToTab } from '../../shared/messages';
import { PLATFORM_LABEL, type Platform } from '../../shared/platform';
import { foundKey, loadFound, mergeFound, rememberFound } from '../../shared/search-cache';
import type { Settings } from '../../shared/settings';
import { localDateTime } from '../../util/dates';
import {
  chatSource,
  DEFAULT_FILTER,
  filterConversations,
  keptFilter,
  projectCounts,
  savedStatus,
  withKept,
  type ChatSource,
  type ListFilter,
  type SavedRecord,
  type SavedStatus,
  type SortKey,
} from './chat-filter';
import { watchStorageKeys, watchUiMessage } from './chrome-events';
import { GeminiExtras } from './export-gemini-extras';
import { startExportJob } from './hooks';
import {
  ChoiceSelect,
  ExternalLink,
  FieldBox,
  fmt,
  InlineAction,
  PushButton,
  type SelectOption,
} from './ui-kit';
import { FailedFiles, FilesCheckbox } from './widgets';

type CatalogState =
  | { stage: 'loading' }
  | { stage: 'failed'; message: string }
  | {
      stage: 'ready';
      chats: ConversationSummary[];
      incomplete?: { loaded: number; stopped?: boolean };
      reachedKnown?: { changed: number };
    };

interface SavedChatRow extends SavedRecord {
  id: string;
  title: string;
}

const DAY_MS = 86_400_000;

export const JOB_STATUS_GLYPH: Record<JobItemStatus, string> = {
  pending: '',
  running: '…',
  done: '✓',
  warning: '!',
  error: '×',
  skipped: '–',
};

function storageKeyForFilter(platform: Platform): string {
  return `exportFilter:${platform}`;
}

function storeFilter(platform: Platform, filter: ListFilter): void {
  void chrome.storage.local
    .set({ [storageKeyForFilter(platform)]: keptFilter(filter) })
    .catch(() => {});
}

export function SortHeader<K extends string>({
  column,
  label,
  current,
  descending,
  onToggle,
}: {
  column: K;
  label: string;
  current: K;
  descending: boolean;
  onToggle: (column: K) => void;
}) {
  const isCurrent = current === column;
  const sortAttr = isCurrent ? (descending ? 'descending' : 'ascending') : 'none';
  const indicator = isCurrent ? (descending ? ' ↓' : ' ↑') : '';
  return (
    <th aria-sort={sortAttr}>
      <button class="sort" type="button" onClick={() => onToggle(column)}>
        {`${label}${indicator}`}
      </button>
    </th>
  );
}

function rowHintBadges(chat: ConversationSummary, jobItem: JobItem | undefined): string[] {
  const keys: string[] = [];
  if (chat.foundBySearch) keys.push('exportFoundBySearch');
  if (chat.fromTakeout) keys.push('exportFromTakeout');
  if (chat.savedBefore) keys.push('exportSavedBefore');
  if (chat.archived) keys.push('exportArchived');
  if (jobItem?.incomplete) keys.push('exportIncomplete');
  return keys;
}

function ChatRow({
  chat,
  isGemini,
  checked,
  jobItem,
  showStatus,
  onToggle,
}: {
  chat: ConversationSummary;
  isGemini: boolean;
  checked: boolean;
  jobItem: JobItem | undefined;
  showStatus: boolean;
  onToggle: (id: string) => void;
}) {
  const label = chat.title || fmt('untitledChat');
  const badges = rowHintBadges(chat, jobItem);
  return (
    <tr class={checked ? 'selected' : undefined}>
      <td>
        <input
          aria-label={label}
          checked={checked}
          type="checkbox"
          onChange={() => onToggle(chat.id)}
        />
      </td>
      <td>
        <ExternalLink href={chat.url} text={label} />
        {badges.map((key) => (
          <>
            {' '}
            <small class="hint" key={key}>
              {fmt(key)}
            </small>
          </>
        ))}
        <FailedFiles failures={jobItem?.failures} total={jobItem?.failedFiles} />
      </td>
      {!isGemini && <td class="date">{chat.createdAt ? localDateTime(chat.createdAt) : ''}</td>}
      <td class="date">{chat.updatedAt ? localDateTime(chat.updatedAt) : ''}</td>
      <td>{chat.project ?? ''}</td>
      {showStatus && (
        <td
          class={jobItem ? `status ${jobItem.status}` : 'status'}
          title={jobItem ? fmt(`jobStatus_${jobItem.status}`) : undefined}
        >
          {jobItem ? JOB_STATUS_GLYPH[jobItem.status] : ''}
        </td>
      )}
    </tr>
  );
}

function FilterBar({
  isGemini,
  filter,
  statusCounts,
  sourceCounts,
  projects,
  hasNamedProjects,
  onChange,
}: {
  isGemini: boolean;
  filter: ListFilter;
  statusCounts: Record<SavedStatus, number>;
  sourceCounts: Record<ChatSource, number>;
  projects: readonly [string, number][];
  hasNamedProjects: boolean;
  onChange: (patch: Partial<ListFilter>) => void;
}) {
  const statusOptions: SelectOption<ListFilter['status']>[] = [
    { value: 'all', label: fmt('exportStatusAll') },
    { value: 'new', label: fmt('exportStatusNew', statusCounts.new) },
    { value: 'changed', label: fmt('exportStatusChanged', statusCounts.changed) },
    { value: 'saved', label: fmt('exportStatusSaved', statusCounts.saved) },
  ];

  const sourceOptions: SelectOption<ListFilter['source']>[] = [
    { value: 'all', label: fmt('exportSourceAll') },
    { value: 'list', label: fmt('exportSourceList', sourceCounts.list) },
    { value: 'search', label: fmt('exportSourceSearch', sourceCounts.search) },
    { value: 'takeout', label: fmt('exportSourceTakeout', sourceCounts.takeout) },
    { value: 'saved', label: fmt('exportSourceSaved', sourceCounts.saved) },
  ];

  const projectOptions: SelectOption[] = [{ value: '*', label: fmt('exportProjectAll') }];
  for (const [name, count] of projects) {
    if (name !== '') projectOptions.push({ value: `=${name}`, label: `${name} (${count})` });
  }
  const untagged = projects.find(([name]) => name === '');
  if (untagged) {
    projectOptions.push({
      value: '=',
      label: fmt(isGemini ? 'exportGemNone' : 'exportProjectNone', untagged[1]),
    });
  }

  return (
    <div class="filters">
      <FieldBox caption={fmt('exportSearch')} extraClass="search">
        <input
          placeholder={fmt('exportSearchPlaceholder')}
          type="search"
          value={filter.query}
          onInput={(ev) => onChange({ query: ev.currentTarget.value })}
        />
      </FieldBox>

      <FieldBox caption={fmt('exportStatusFilter')}>
        <ChoiceSelect
          options={statusOptions}
          value={filter.status}
          onSelect={(status) => onChange({ status })}
        />
      </FieldBox>

      {isGemini && (
        <FieldBox caption={fmt('exportSourceFilter')}>
          <ChoiceSelect
            options={sourceOptions}
            value={filter.source}
            onSelect={(source) => onChange({ source })}
          />
        </FieldBox>
      )}

      {hasNamedProjects && (
        <FieldBox caption={fmt(isGemini ? 'exportColGem' : 'exportColProject')}>
          <ChoiceSelect
            options={projectOptions}
            value={filter.project === null ? '*' : `=${filter.project}`}
            onSelect={(val) => onChange({ project: val === '*' ? null : val.slice(1) })}
          />
        </FieldBox>
      )}

      <FieldBox caption={fmt(isGemini ? 'exportUpdatedFrom' : 'exportFrom')}>
        <input
          type="date"
          value={filter.from}
          onChange={(ev) => onChange({ from: ev.currentTarget.value })}
        />
      </FieldBox>

      <FieldBox caption={fmt('exportTo')}>
        <input
          type="date"
          value={filter.to}
          onChange={(ev) => onChange({ to: ev.currentTarget.value })}
        />
      </FieldBox>
    </div>
  );
}

interface ChatsTabProps {
  platform: Platform;
  settings: Settings | null;
  updateSettings: (patch: Partial<Settings>) => Promise<Settings>;
  job: JobState | null | undefined;
  showJob: boolean;
  onJobStarted: () => void;
}

export function ChatsTab({
  platform,
  settings,
  updateSettings,
  job,
  showJob,
  onJobStarted,
}: ChatsTabProps) {
  const isGemini = platform === 'gemini';

  const [catalog, setCatalog] = useState<CatalogState>({ stage: 'loading' });
  const [progressCount, setProgressCount] = useState<number | null>(null);
  const [stopping, setStopping] = useState(false);
  const [extraChats, setExtraChats] = useState<ConversationSummary[]>([]);
  const [goneSet, setGoneSet] = useState<Set<string>>(() => new Set());
  const [savedRows, setSavedRows] = useState<SavedChatRow[]>([]);
  const [filter, setFilter] = useState<ListFilter>(() => ({ ...DEFAULT_FILTER }));
  const [picked, setPicked] = useState<Set<string>>(() => new Set());
  const [launchError, setLaunchError] = useState<string | null>(null);

  const loadTabRef = useRef<number | null>(null);
  const selectAllBox = useRef<HTMLInputElement>(null);
  const requestSeqRef = useRef(0);
  const registryDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const applyFilter = useCallback(
    (delta: Partial<ListFilter> | ((prev: ListFilter) => ListFilter)): void => {
      setFilter((prev) => {
        const next = typeof delta === 'function' ? delta(prev) : { ...prev, ...delta };
        storeFilter(platform, next);
        return next;
      });
    },
    [platform],
  );

  useEffect(() => {
    let active = true;
    const key = storageKeyForFilter(platform);
    void chrome.storage.local.get(key).then(
      (bag) => {
        if (active) setFilter((prev) => withKept(prev, bag[key]));
      },
      () => {},
    );
    return () => {
      active = false;
    };
  }, [platform]);

  const reloadRegistry = useCallback((): void => {
    void send('background', 'registry:chats', { platform }).then(
      (rows) => {
        if (Array.isArray(rows)) setSavedRows(rows);
      },
      () => {},
    );
  }, [platform]);

  useEffect(() => {
    reloadRegistry();
  }, [reloadRegistry]);

  useEffect(() => {
    if (!isGemini) return;
    let active = true;
    void loadFound('gemini').then((stored) => {
      if (active) setExtraChats(stored);
    });
    return () => {
      active = false;
    };
  }, [isGemini]);

  useEffect(() => {
    const handlers: Record<string, (change: chrome.storage.StorageChange) => void> = {
      registry: () => {
        if (registryDebounceRef.current !== null) clearTimeout(registryDebounceRef.current);
        registryDebounceRef.current = setTimeout(() => {
          registryDebounceRef.current = null;
          reloadRegistry();
        }, 1000);
      },
    };

    if (isGemini) {
      handlers[listKey('gemini')] = (change) => {
        const updated = change.newValue as { conversations?: unknown; gone?: unknown } | undefined;
        if (!updated || !Array.isArray(updated.conversations)) return;
        const fresh = updated.conversations as ConversationSummary[];
        const removed = new Set(
          Array.isArray(updated.gone)
            ? (updated.gone as unknown[]).filter((v): v is string => typeof v === 'string')
            : [],
        );
        setGoneSet(removed);
        const byId = new Map(fresh.map((c) => [c.id, c]));
        setCatalog((prev) =>
          prev.stage !== 'ready'
            ? prev
            : {
                ...prev,
                chats: prev.chats.filter((c) => !removed.has(c.id)).map((c) => byId.get(c.id) ?? c),
              },
        );
      };

      handlers[foundKey('gemini')] = (change) => {
        if (!Array.isArray(change.newValue)) {
          setExtraChats([]);
          return;
        }
        const stored = change.newValue as ConversationSummary[];
        const keptIds = new Set(stored.map((c) => c.id));
        setExtraChats((prev) =>
          mergeFound(
            prev.filter((c) => keptIds.has(c.id)),
            stored,
          ),
        );
      };
    }

    const unwatch = watchStorageKeys('local', handlers);
    return () => {
      unwatch();
      if (registryDebounceRef.current !== null) clearTimeout(registryDebounceRef.current);
    };
  }, [isGemini, reloadRegistry]);

  useEffect(
    () =>
      watchUiMessage<{ platform?: string; loaded?: number }>(
        'list:progress',
        (payload) => payload?.platform === platform,
        (payload) => {
          if (typeof payload.loaded === 'number') setProgressCount(payload.loaded);
        },
      ),
    [platform],
  );

  const fetchCatalog = useCallback(
    async (fullRead: boolean): Promise<void> => {
      const token = ++requestSeqRef.current;
      setCatalog({ stage: 'loading' });
      setProgressCount(null);
      setStopping(false);

      let lease: { tabId: number; opened: boolean } | null = null;
      try {
        const cached = isGemini ? await loadList('gemini') : null;
        if (requestSeqRef.current !== token) return;

        const args: { known?: [string, string | null][]; until?: string } = {};
        if (isGemini && !fullRead && cached && cached.conversations.length > 0) {
          args.known = cached.conversations.map((c) => [c.id, c.updatedAt]);
        }
        if (isGemini && fullRead) {
          const untilIso = await loadTakeoutUntil('gemini');
          if (untilIso) {
            const stamp = Date.parse(untilIso);
            if (Number.isFinite(stamp)) args.until = new Date(stamp - DAY_MS).toISOString();
          }
        }

        lease = await send('background', 'platform:tab', { platform });
        if (requestSeqRef.current !== token) return;
        loadTabRef.current = lease.tabId;

        const reply = await sendToTab(lease.tabId, 'conversations:list', args);
        if (requestSeqRef.current !== token) return;

        if (!isGemini) {
          const next: CatalogState = { stage: 'ready', chats: reply.conversations };
          if (reply.incomplete) next.incomplete = reply.incomplete;
          setCatalog(next);
          return;
        }

        const combined = mergeList(reply, cached);
        await saveList('gemini', combined);
        if (requestSeqRef.current !== token) return;
        setGoneSet(new Set(combined.gone ?? []));

        const priorStamp = new Map((cached?.conversations ?? []).map((c) => [c.id, c.updatedAt]));
        const changedCount = reply.conversations.filter(
          (c) => !priorStamp.has(c.id) || priorStamp.get(c.id) !== c.updatedAt,
        ).length;

        const next: CatalogState = { stage: 'ready', chats: combined.conversations };
        if (reply.incomplete) next.incomplete = reply.incomplete;
        if (reply.reachedKnown) next.reachedKnown = { changed: changedCount };
        setCatalog(next);
      } catch (err) {
        if (requestSeqRef.current === token) {
          setCatalog({ stage: 'failed', message: errorText(err) });
        }
      } finally {
        if (requestSeqRef.current === token) loadTabRef.current = null;
        if (lease) void send('background', 'platform:tab-done', lease).catch(() => {});
      }
    },
    [isGemini, platform],
  );

  useEffect(() => {
    void fetchCatalog(false);
    return () => {
      requestSeqRef.current += 1;
    };
  }, [fetchCatalog]);

  const stopLoading = (): void => {
    setStopping(true);
    if (loadTabRef.current !== null) {
      void sendToTab(loadTabRef.current, 'conversations:list-stop', {}).catch(() => {});
    }
  };

  const appendFound = useCallback((more: ConversationSummary[]): void => {
    setExtraChats((prev) => mergeFound(prev, more));
    void rememberFound('gemini', more);
  }, []);

  const wipeFound = useCallback((): void => {
    setExtraChats([]);
  }, []);

  const savedLookup = useMemo(
    () => new Map<string, SavedRecord>(savedRows.map((row) => [row.id, row])),
    [savedRows],
  );

  const primaryList = useMemo(() => (catalog.stage === 'ready' ? catalog.chats : []), [catalog]);
  const primaryIds = useMemo(() => new Set(primaryList.map((c) => c.id)), [primaryList]);

  const combinedChats = useMemo((): ConversationSummary[] => {
    if (catalog.stage !== 'ready') return [];
    if (!isGemini) return primaryList;

    const extras = extraChats.filter((c) => !primaryIds.has(c.id) && !goneSet.has(c.id));
    const seen = new Set<string>(primaryIds);
    for (const c of extras) seen.add(c.id);

    const historical: ConversationSummary[] = savedRows
      .filter((r) => !seen.has(r.id) && !goneSet.has(r.id))
      .map((r) => ({
        id: r.id,
        platform: 'gemini',
        title: r.title,
        updatedAt: r.updatedAt,
        createdAt: null,
        url: `https://gemini.google.com/app/${r.id}`,
        savedBefore: true,
      }));
    return [...primaryList, ...extras, ...historical];
  }, [catalog.stage, isGemini, primaryList, primaryIds, extraChats, goneSet, savedRows]);

  const projectTally = useMemo(() => projectCounts(combinedChats), [combinedChats]);
  const hasNamedProjects = useMemo(
    () => projectTally.some(([name]) => name !== ''),
    [projectTally],
  );

  useEffect(() => {
    if (catalog.stage !== 'ready' || filter.project === null) return;
    const valid = hasNamedProjects && projectTally.some(([name]) => name === filter.project);
    if (!valid) applyFilter({ project: null });
  }, [catalog.stage, filter.project, hasNamedProjects, projectTally, applyFilter]);

  const statusCounts = useMemo(() => {
    const out: Record<SavedStatus, number> = { new: 0, changed: 0, saved: 0 };
    for (const c of combinedChats) out[savedStatus(c, savedLookup.get(c.id))] += 1;
    return out;
  }, [combinedChats, savedLookup]);

  const sourceCounts = useMemo(() => {
    const out: Record<ChatSource, number> = { list: 0, search: 0, takeout: 0, saved: 0 };
    for (const c of combinedChats) out[chatSource(c)] += 1;
    return out;
  }, [combinedChats]);

  const shownChats = useMemo(
    () => filterConversations(combinedChats, filter, undefined, savedLookup),
    [combinedChats, filter, savedLookup],
  );

  const shownPickedCount = useMemo(
    () => shownChats.reduce((n, c) => n + (picked.has(c.id) ? 1 : 0), 0),
    [shownChats, picked],
  );
  const allShownPicked = shownChats.length > 0 && shownPickedCount === shownChats.length;
  const partialPicked = shownPickedCount > 0 && shownPickedCount < shownChats.length;

  useEffect(() => {
    if (selectAllBox.current) selectAllBox.current.indeterminate = partialPicked;
  }, [partialPicked]);

  const jobItemMap = useMemo(() => {
    const map = new Map<string, JobItem>();
    if (!job || !showJob) return map;
    for (const item of job.items) {
      if (item.kind !== 'project') map.set(item.id, item);
    }
    return map;
  }, [job, showJob]);

  const changeSort = (column: SortKey): void => {
    applyFilter((prev) =>
      prev.sort === column
        ? { ...prev, descending: !prev.descending }
        : { ...prev, sort: column, descending: column !== 'title' },
    );
  };

  const toggleAll = (): void => {
    setPicked((prev) => {
      const next = new Set(prev);
      for (const c of shownChats) {
        if (allShownPicked) next.delete(c.id);
        else next.add(c.id);
      }
      return next;
    });
  };

  const toggleSingle = (id: string): void => {
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const jobRunning = isJobActive(job);

  const launch = async (): Promise<void> => {
    if (!settings || picked.size === 0) return;
    setLaunchError(null);
    const items = combinedChats
      .filter((c) => picked.has(c.id))
      .map((c) => ({ id: c.id, title: c.title, updatedAt: c.updatedAt }));
    const problem = await startExportJob(settings, items, platform);
    if (problem) setLaunchError(problem);
    else onJobStarted();
  };

  return (
    <>
      <FilterBar
        filter={filter}
        hasNamedProjects={hasNamedProjects}
        isGemini={isGemini}
        projects={projectTally}
        sourceCounts={sourceCounts}
        statusCounts={statusCounts}
        onChange={applyFilter}
      />

      {catalog.stage === 'loading' && (
        <p class="muted">
          {`${progressCount !== null ? fmt('exportLoadingCount', progressCount) : fmt('exportLoading')} `}
          {stopping ? (
            fmt('exportListStopping')
          ) : (
            <InlineAction label={fmt('exportListStop')} onPress={stopLoading} />
          )}
        </p>
      )}

      {catalog.stage === 'failed' && (
        <p class="error">
          {`${catalog.message} `}
          <InlineAction label={fmt('exportRetry')} onPress={() => void fetchCatalog(false)} />
        </p>
      )}

      {catalog.stage === 'ready' && catalog.incomplete && (
        <p class="warn">
          {`${
            catalog.incomplete.stopped
              ? fmt('exportListStopped', catalog.incomplete.loaded)
              : fmt('exportListIncomplete', PLATFORM_LABEL[platform], catalog.incomplete.loaded)
          } `}
          <InlineAction
            label={fmt(catalog.incomplete.stopped ? 'exportListLoadAll' : 'exportRetry')}
            onPress={() => void fetchCatalog(true)}
          />
        </p>
      )}

      {catalog.stage === 'ready' && catalog.reachedKnown && (
        <p class="muted">
          {`${fmt('exportListKept', PLATFORM_LABEL[platform], catalog.reachedKnown.changed)} `}
          <InlineAction label={fmt('exportListReadAll')} onPress={() => void fetchCatalog(true)} />
        </p>
      )}

      {catalog.stage === 'ready' && isGemini && (
        <GeminiExtras
          allChats={combinedChats}
          hasFoundChats={extraChats.length > 0}
          listCount={primaryList.length}
          listedIds={primaryIds}
          savedOnlyCount={sourceCounts.saved}
          searchCount={sourceCounts.search}
          takeoutCount={sourceCounts.takeout}
          onAddFound={appendFound}
          onForgetFound={wipeFound}
        />
      )}

      {catalog.stage === 'ready' && (
        <div class="table-wrap">
          {shownChats.length === 0 ? (
            <p class="muted empty">{fmt('exportNothingFound')}</p>
          ) : (
            <table>
              <thead>
                <tr>
                  <th class="select">
                    <input
                      aria-label={fmt('exportSelectAll')}
                      checked={allShownPicked}
                      disabled={shownChats.length === 0}
                      ref={selectAllBox}
                      type="checkbox"
                      onChange={toggleAll}
                    />
                  </th>
                  <SortHeader
                    column="title"
                    current={filter.sort}
                    descending={filter.descending}
                    label={fmt('exportColTitle')}
                    onToggle={changeSort}
                  />
                  {!isGemini && (
                    <SortHeader
                      column="createdAt"
                      current={filter.sort}
                      descending={filter.descending}
                      label={fmt('exportColCreated')}
                      onToggle={changeSort}
                    />
                  )}
                  <SortHeader
                    column="updatedAt"
                    current={filter.sort}
                    descending={filter.descending}
                    label={fmt('exportColUpdated')}
                    onToggle={changeSort}
                  />
                  <SortHeader
                    column="project"
                    current={filter.sort}
                    descending={filter.descending}
                    label={fmt(isGemini ? 'exportColGem' : 'exportColProject')}
                    onToggle={changeSort}
                  />
                  {showJob && <th class="status">{fmt('exportColStatus')}</th>}
                </tr>
              </thead>
              <tbody>
                {shownChats.map((chat) => (
                  <ChatRow
                    chat={chat}
                    checked={picked.has(chat.id)}
                    isGemini={isGemini}
                    jobItem={jobItemMap.get(chat.id)}
                    key={chat.id}
                    showStatus={showJob}
                    onToggle={toggleSingle}
                  />
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      <div class="actions">
        <p class="muted">{fmt('exportSelected', picked.size, combinedChats.length)}</p>
        {settings && <FilesCheckbox settings={settings} update={updateSettings} />}
        <PushButton
          disabled={picked.size === 0 || jobRunning || !settings}
          label={fmt('exportStart', picked.size)}
          variant="primary"
          onPress={() => void launch()}
        />
        {launchError && <p class="error">{launchError}</p>}
        {jobRunning && <p class="muted">{fmt('exportBusy')}</p>}
      </div>
    </>
  );
}
