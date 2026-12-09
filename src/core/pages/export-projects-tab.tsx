/** Projects / notebooks tab of the bulk export page. */
import { useCallback, useEffect, useMemo, useState } from 'preact/hooks';
import type { ProjectSummary } from '../../model/project';
import { errorText } from '../../shared/error-text';
import { isJobActive, type JobItem, type JobState } from '../../shared/job';
import { send } from '../../shared/messages';
import type { Platform } from '../../shared/platform';
import type { Settings } from '../../shared/settings';
import { localDateTime } from '../../util/dates';
import {
  DEFAULT_PROJECT_FILTER,
  filterProjects,
  type ProjectFilter,
  type ProjectSortKey,
} from './chat-filter';
import { JOB_STATUS_GLYPH, SortHeader } from './export-chats-tab';
import { startExportJob } from './hooks';
import { ExternalLink, FieldBox, fmt, InlineAction, PushButton } from './ui-kit';
import { FailedFiles, FilesCheckbox } from './widgets';

type LoadResult =
  | { stage: 'loading' }
  | { stage: 'failed'; message: string }
  | { stage: 'ready'; items: ProjectSummary[] };

interface ProjectsTabProps {
  platform: Platform;
  settings: Settings | null;
  updateSettings: (patch: Partial<Settings>) => Promise<Settings>;
  job: JobState | null | undefined;
  showJob: boolean;
  onJobStarted: () => void;
}

function ProjectRow({
  project,
  isGemini,
  checked,
  jobItem,
  showStatus,
  onToggle,
}: {
  project: ProjectSummary;
  isGemini: boolean;
  checked: boolean;
  jobItem: JobItem | undefined;
  showStatus: boolean;
  onToggle: (id: string) => void;
}) {
  const title = project.name || fmt(isGemini ? 'untitledNotebook' : 'untitledProject');
  const fileCount = project.knowledgeCount !== undefined ? String(project.knowledgeCount) : '';
  const updatedText = project.updatedAt ? localDateTime(project.updatedAt) : '';

  return (
    <tr class={checked ? 'selected' : undefined}>
      <td>
        <input
          aria-label={title}
          checked={checked}
          type="checkbox"
          onChange={() => onToggle(project.id)}
        />
      </td>
      <td>
        <ExternalLink href={project.url} text={title} />
        {project.description && (
          <>
            {' '}
            <small class="hint">{project.description}</small>
          </>
        )}
        <FailedFiles failures={jobItem?.failures} total={jobItem?.failedFiles} />
      </td>
      <td class="date">{fileCount}</td>
      <td class="date">{updatedText}</td>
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

export function ProjectsTab({
  platform,
  settings,
  updateSettings,
  job,
  showJob,
  onJobStarted,
}: ProjectsTabProps) {
  const isGemini = platform === 'gemini';
  const [loaded, setLoaded] = useState<LoadResult>({ stage: 'loading' });
  const [filter, setFilter] = useState<ProjectFilter>(() => ({ ...DEFAULT_PROJECT_FILTER }));
  const [picked, setPicked] = useState<Set<string>>(() => new Set());
  const [launchError, setLaunchError] = useState<string | null>(null);

  const fetchList = useCallback((): void => {
    setLoaded({ stage: 'loading' });
    void send('background', 'projects:list', { platform }).then(
      (items) => setLoaded({ stage: 'ready', items }),
      (err) => setLoaded({ stage: 'failed', message: errorText(err) }),
    );
  }, [platform]);

  useEffect(() => {
    fetchList();
  }, [fetchList]);

  const catalog = useMemo(() => (loaded.stage === 'ready' ? loaded.items : []), [loaded]);
  const rows = useMemo(() => filterProjects(catalog, filter), [catalog, filter]);
  const allShownPicked = rows.length > 0 && rows.every((entry) => picked.has(entry.id));

  const statusById = useMemo(() => {
    const table = new Map<string, JobItem>();
    if (!job || !showJob) return table;
    for (const item of job.items) {
      if (item.kind === 'project') table.set(item.id, item);
    }
    return table;
  }, [job, showJob]);

  const changeSort = (column: ProjectSortKey): void => {
    setFilter((prev) =>
      prev.sort === column
        ? { ...prev, descending: !prev.descending }
        : { ...prev, sort: column, descending: column !== 'name' },
    );
  };

  const toggleAll = (): void => {
    setPicked((prev) => {
      const next = new Set(prev);
      for (const entry of rows) {
        if (allShownPicked) next.delete(entry.id);
        else next.add(entry.id);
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
    const items = catalog
      .filter((entry) => picked.has(entry.id))
      .map((entry) => ({
        kind: 'project' as const,
        id: entry.id,
        title: entry.name,
        updatedAt: entry.updatedAt,
        withChats: true,
      }));
    const problem = await startExportJob(settings, items, platform);
    if (problem) setLaunchError(problem);
    else onJobStarted();
  };

  const emptyText =
    catalog.length > 0
      ? fmt('exportNothingFound')
      : fmt(isGemini ? 'exportNoNotebooks' : 'exportNoProjects');

  return (
    <>
      <div class="filters">
        <FieldBox caption={fmt('exportSearch')} extraClass="search">
          <input
            placeholder={fmt('exportProjectSearchPlaceholder')}
            type="search"
            value={filter.query}
            onInput={(ev) => {
              const query = ev.currentTarget.value;
              setFilter((prev) => ({ ...prev, query }));
            }}
          />
        </FieldBox>
      </div>

      {loaded.stage === 'loading' && (
        <p class="muted">{fmt(isGemini ? 'exportNotebooksLoading' : 'exportProjectsLoading')}</p>
      )}

      {loaded.stage === 'failed' && (
        <p class="error">
          {`${loaded.message} `}
          <InlineAction label={fmt('exportRetry')} onPress={fetchList} />
        </p>
      )}

      {loaded.stage === 'ready' && (
        <div class="table-wrap">
          {rows.length === 0 ? (
            <p class="muted empty">{emptyText}</p>
          ) : (
            <table>
              <thead>
                <tr>
                  <th class="select">
                    <input
                      aria-label={fmt(
                        isGemini ? 'exportSelectAllNotebooks' : 'exportSelectAllProjects',
                      )}
                      checked={allShownPicked}
                      disabled={rows.length === 0}
                      type="checkbox"
                      onChange={toggleAll}
                    />
                  </th>
                  <SortHeader
                    column="name"
                    current={filter.sort}
                    descending={filter.descending}
                    label={fmt('exportColName')}
                    onToggle={changeSort}
                  />
                  <SortHeader
                    column="knowledgeCount"
                    current={filter.sort}
                    descending={filter.descending}
                    label={fmt('exportColFiles')}
                    onToggle={changeSort}
                  />
                  <SortHeader
                    column="updatedAt"
                    current={filter.sort}
                    descending={filter.descending}
                    label={fmt('exportColUpdated')}
                    onToggle={changeSort}
                  />
                  {showJob && <th class="status">{fmt('exportColStatus')}</th>}
                </tr>
              </thead>
              <tbody>
                {rows.map((proj) => (
                  <ProjectRow
                    checked={picked.has(proj.id)}
                    isGemini={isGemini}
                    jobItem={statusById.get(proj.id)}
                    key={proj.id}
                    project={proj}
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
        <p class="muted">{fmt('exportSelected', picked.size, catalog.length)}</p>
        {settings && <FilesCheckbox settings={settings} update={updateSettings} />}
        <PushButton
          disabled={picked.size === 0 || jobRunning || !settings}
          label={fmt(isGemini ? 'exportStartNotebooks' : 'exportStartProjects', picked.size)}
          variant="primary"
          onPress={() => void launch()}
        />
        {launchError && <p class="error">{launchError}</p>}
        {jobRunning && <p class="muted">{fmt('exportBusy')}</p>}
      </div>
    </>
  );
}
