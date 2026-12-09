/** Archive search page: pick an export folder, index saved notes locally, filter and view hits. */
import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { clearIndex, scanArchive, type ScanProgress } from '../../search/archive';
import {
  search,
  searchCounts,
  type IndexedNote,
  type SearchCounts,
  type SearchFilters,
  type SearchHit,
} from '../../search/query';
import { userMessage } from '../../shared/errors';
import { PLATFORM_LABEL, type Platform } from '../../shared/platform';
import {
  canUseFolders,
  loadFolderHandle,
  loadSearchFolder,
  saveSearchFolder,
} from '../../sinks/folder-handle';
import { wasPickerCancelled } from './chrome-events';
import { loadViewerDocument, SearchViewer, type LoadedViewerDoc } from './search-viewer';
import { ChoiceSelect, fmt, PushButton, type SelectOption } from './ui-kit';

type ArchiveAccess =
  | { status: 'loading' }
  | { status: 'empty'; suggestedDir: FileSystemDirectoryHandle | null }
  | { status: 'prompt'; dir: FileSystemDirectoryHandle }
  | { status: 'granted'; dir: FileSystemDirectoryHandle };

const SERVICE_LIST = Object.keys(PLATFORM_LABEL) as Platform[];

function keyForHit(hit: SearchHit): string {
  return `${hit.note.key}#${hit.message ?? '-'}#${hit.file ?? '-'}`;
}

function labelWithFacet(text: string, count: number | undefined, active: boolean): string {
  return active ? `${text} (${count ?? 0})` : text;
}

function buildMetaLine(hit: SearchHit): string {
  const segments: string[] = [];
  if (hit.note.platform) segments.push(PLATFORM_LABEL[hit.note.platform]);
  if (hit.note.created) segments.push(hit.note.created.slice(0, 10));
  if (hit.note.project) segments.push(hit.note.project);
  if (hit.message !== null && hit.note.messages[hit.message]?.role === 'user') {
    segments.push(fmt('mdUser'));
  }
  if (hit.file !== null) {
    const file = hit.note.files[hit.file];
    if (file) segments.push(`📎 ${file.name}`);
  }
  return segments.join(' · ');
}

function QueryControls({
  noteCount,
  query,
  filters,
  facets,
  onQuery,
  onFilter,
}: {
  noteCount: number;
  query: string;
  filters: SearchFilters;
  facets: SearchCounts | null;
  onQuery: (next: string) => void;
  onFilter: (patch: Partial<SearchFilters>) => void;
}) {
  const showCounts = facets !== null;

  const platformOptions: SelectOption[] = [
    {
      value: '',
      label: labelWithFacet(fmt('searchAllPlatforms'), facets?.platforms.all, showCounts),
    },
    ...SERVICE_LIST.map((svc) => ({
      value: svc,
      label: labelWithFacet(PLATFORM_LABEL[svc], facets?.platforms[svc], showCounts),
    })),
  ];

  const roleOptions: SelectOption[] = [
    { value: '', label: labelWithFacet(fmt('searchEveryone'), facets?.roles.all, showCounts) },
    { value: 'user', label: labelWithFacet(fmt('messagesMine'), facets?.roles.user, showCounts) },
    {
      value: 'assistant',
      label: labelWithFacet(fmt('messagesReplies'), facets?.roles.assistant, showCounts),
    },
  ];

  const whereOptions: SelectOption[] = [
    { value: '', label: labelWithFacet(fmt('searchWhereAll'), facets?.where.all, showCounts) },
    {
      value: 'messages',
      label: labelWithFacet(fmt('searchWhereMessages'), facets?.where.messages, showCounts),
    },
    {
      value: 'files',
      label: labelWithFacet(fmt('searchWhereFiles'), facets?.where.files, showCounts),
    },
  ];

  const sortOptions: SelectOption<'newest' | 'oldest' | 'matches'>[] = [
    { value: 'newest', label: fmt('searchSortNewest') },
    { value: 'oldest', label: fmt('searchSortOldest') },
    { value: 'matches', label: fmt('searchSortMatches') },
  ];

  return (
    <>
      <div class="query">
        <input
          aria-label={fmt('searchTitle')}
          autoFocus
          placeholder={fmt('searchPlaceholder', noteCount)}
          type="search"
          value={query}
          onInput={(ev) => onQuery(ev.currentTarget.value)}
        />
        <ChoiceSelect
          ariaLabel={fmt('searchPlatform')}
          options={platformOptions}
          value={filters.platform ?? ''}
          onSelect={(val) => onFilter({ platform: val ? (val as Platform) : null })}
        />
        <ChoiceSelect
          ariaLabel={fmt('searchWho')}
          options={roleOptions}
          value={filters.role ?? ''}
          onSelect={(val) => onFilter({ role: val ? (val as 'user' | 'assistant') : null })}
        />
        <input
          aria-label={fmt('searchProject')}
          placeholder={fmt('searchProject')}
          type="text"
          value={filters.project ?? ''}
          onInput={(ev) => onFilter({ project: ev.currentTarget.value })}
        />
        <input
          aria-label={fmt('searchFrom')}
          title={fmt('searchFrom')}
          type="date"
          value={filters.from ?? ''}
          onChange={(ev) => onFilter({ from: ev.currentTarget.value })}
        />
        <input
          aria-label={fmt('searchTo')}
          title={fmt('searchTo')}
          type="date"
          value={filters.to ?? ''}
          onChange={(ev) => onFilter({ to: ev.currentTarget.value })}
        />
      </div>

      <div class="query refine">
        <input
          aria-label={fmt('searchWithin')}
          placeholder={fmt('searchWithin')}
          title={fmt('searchWithinHint')}
          type="search"
          value={filters.within ?? ''}
          onInput={(ev) => onFilter({ within: ev.currentTarget.value })}
        />
        <ChoiceSelect
          ariaLabel={fmt('searchWhere')}
          options={whereOptions}
          value={filters.where ?? ''}
          onSelect={(val) => onFilter({ where: val ? (val as 'messages' | 'files') : null })}
        />
        <ChoiceSelect
          ariaLabel={fmt('searchSort')}
          options={sortOptions}
          value={filters.sort ?? 'newest'}
          onSelect={(sort) => onFilter({ sort })}
        />
        <label class="check" title={fmt('searchFormsHint')}>
          <input
            checked={filters.forms !== false}
            type="checkbox"
            onChange={(ev) => onFilter({ forms: ev.currentTarget.checked })}
          />
          <span>{fmt('searchForms')}</span>
        </label>
      </div>
    </>
  );
}

export function SearchPage() {
  const [access, setAccess] = useState<ArchiveAccess>({ status: 'loading' });
  const [scanState, setScanState] = useState<ScanProgress | null>(null);
  const [indexed, setIndexed] = useState<IndexedNote[] | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);

  const [query, setQuery] = useState('');
  const [filters, setFilters] = useState<SearchFilters>({ sort: 'newest', forms: true });
  const [selectedHitKey, setSelectedHitKey] = useState<string | null>(null);
  const [openedDoc, setOpenedDoc] = useState<LoadedViewerDoc | null>(null);

  const loadTokenRef = useRef(0);

  useEffect(() => {
    document.title = `${fmt('searchTitle')} · ${fmt('extName')}`;
    let active = true;
    const bootstrap = async (): Promise<void> => {
      try {
        const stored = await loadSearchFolder();
        if (!active) return;
        if (!stored) {
          const fallback = await loadFolderHandle().catch(() => null);
          if (active) setAccess({ status: 'empty', suggestedDir: fallback });
          return;
        }
        const perm = await stored.queryPermission({ mode: 'read' });
        if (!active) return;
        setAccess(
          perm === 'granted'
            ? { status: 'granted', dir: stored }
            : { status: 'prompt', dir: stored },
        );
      } catch {
        if (active) setAccess({ status: 'empty', suggestedDir: null });
      }
    };
    void bootstrap();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (access.status !== 'granted') return;
    let active = true;
    setErrorText(null);
    setScanState(null);
    void scanArchive(access.dir, (progress) => {
      if (active) setScanState(progress);
    }).then(
      (list) => {
        if (!active) return;
        setIndexed(list);
        setScanState(null);
      },
      (err) => {
        if (!active) return;
        setScanState(null);
        setErrorText(fmt('searchReadError', userMessage(err)));
      },
    );
    return () => {
      active = false;
    };
  }, [access]);

  const bindFolder = useCallback(async (dir: FileSystemDirectoryHandle): Promise<void> => {
    try {
      const current = await loadSearchFolder().catch(() => null);
      const unchanged = current ? await current.isSameEntry(dir).catch(() => false) : false;
      if (!unchanged) {
        await clearIndex();
        setIndexed(null);
        setSelectedHitKey(null);
        setOpenedDoc(null);
      }
      await saveSearchFolder(dir);
      const perm = await dir.requestPermission({ mode: 'read' });
      setErrorText(null);
      setAccess(perm === 'granted' ? { status: 'granted', dir } : { status: 'prompt', dir });
    } catch (err) {
      if (!wasPickerCancelled(err)) {
        setErrorText(fmt('searchReadError', userMessage(err)));
      }
    }
  }, []);

  const pickFolder = async (): Promise<void> => {
    try {
      const picked = await window.showDirectoryPicker({ id: 'search-folder', mode: 'read' });
      await bindFolder(picked);
    } catch (err) {
      if (!wasPickerCancelled(err)) {
        setErrorText(fmt('searchReadError', userMessage(err)));
      }
    }
  };

  const activeQuery = query.trim().length > 0;

  const outcome = useMemo(
    () => (indexed ? search(indexed, query, filters) : { hits: [], total: 0, chats: 0 }),
    [indexed, query, filters],
  );

  const facets = useMemo(
    () => (indexed && activeQuery ? searchCounts(indexed, query, filters) : null),
    [indexed, activeQuery, query, filters],
  );

  const selectHit = async (hit: SearchHit): Promise<void> => {
    if (access.status !== 'granted') return;
    const hitKey = keyForHit(hit);
    const token = ++loadTokenRef.current;
    setSelectedHitKey(hitKey);
    setErrorText(null);
    try {
      const rendered = await loadViewerDocument(access.dir, hit);
      if (loadTokenRef.current === token) setOpenedDoc(rendered);
    } catch (err) {
      if (loadTokenRef.current === token) {
        setErrorText(fmt('searchReadError', userMessage(err)));
      }
    }
  };

  const foldersSupported = canUseFolders();

  return (
    <main>
      <h1>{fmt('searchTitle')}</h1>
      <p class="muted">{fmt('searchHint')}</p>

      {!foldersSupported && (
        <p class="warn">
          {fmt('searchUnsupported')}
          {'brave' in navigator ? ` ${fmt('optionsFolderBrave')}` : ''}
        </p>
      )}

      <div class="folder">
        {access.status === 'empty' && <p>{fmt('searchNoFolder')}</p>}
        {(access.status === 'granted' || access.status === 'prompt') && (
          <p>{fmt('searchFolder', access.dir.name)}</p>
        )}
        {access.status === 'prompt' && (
          <PushButton
            label={fmt('searchAllow')}
            variant="primary"
            onPress={() => void bindFolder(access.dir)}
          />
        )}
        {access.status === 'empty' && access.suggestedDir && (
          <PushButton
            label={fmt('searchUseExportFolder', access.suggestedDir.name)}
            variant="primary"
            onPress={() => void bindFolder(access.suggestedDir!)}
          />
        )}
        {access.status !== 'loading' && foldersSupported && (
          <PushButton
            label={fmt(access.status === 'empty' ? 'searchChoose' : 'searchChooseOther')}
            onPress={() => void pickFolder()}
          />
        )}
      </div>

      {access.status === 'empty' && <p class="muted">{fmt('searchZipHint')}</p>}

      {scanState && (
        <p class="muted">
          {fmt('searchReading', scanState.done, scanState.total, scanState.notes)}
        </p>
      )}

      {errorText && <p class="error">{errorText}</p>}

      {indexed !== null && (
        <>
          <QueryControls
            facets={facets}
            filters={filters}
            noteCount={indexed.length}
            query={query}
            onFilter={(patch) => setFilters((prev) => ({ ...prev, ...patch }))}
            onQuery={setQuery}
          />

          {activeQuery && (
            <p class="muted">
              {outcome.total > 0
                ? fmt('searchFound', outcome.total, outcome.chats)
                : fmt('searchNothing')}
              {outcome.total > outcome.hits.length
                ? ` ${fmt('searchFirst', outcome.hits.length)}`
                : ''}
            </p>
          )}

          <div class="layout">
            <ul class="hits">
              {outcome.hits.map((hit) => {
                const hitKey = keyForHit(hit);
                return (
                  <li
                    class={selectedHitKey === hitKey ? 'open' : undefined}
                    key={hitKey}
                    onClick={() => void selectHit(hit)}
                  >
                    <div class="title">{hit.note.title || fmt('untitledChat')}</div>
                    <div class="meta muted">{buildMetaLine(hit)}</div>
                    <p class="snippet">
                      {hit.snippet.map((seg, i) =>
                        seg.match ? <mark key={i}>{seg.text}</mark> : seg.text,
                      )}
                    </p>
                  </li>
                );
              })}
            </ul>

            {openedDoc && access.status === 'granted' && (
              <SearchViewer
                doc={openedDoc}
                handle={access.dir}
                query={query}
                useForms={filters.forms !== false}
              />
            )}
          </div>
        </>
      )}
    </main>
  );
}
