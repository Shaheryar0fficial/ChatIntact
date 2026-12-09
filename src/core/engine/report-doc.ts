/** Bulk export summary report planning and Markdown rendering. */
import { escapeLinkText, linkTarget } from '../../render/markdown';
import { jobCounts, type JobCounts, type JobItem, type JobState } from '../../shared/job';
import { localDateTime, reportTimestamp } from '../../util/dates';

export const REPORTS_DIR = '_reports';

export interface ReportLabels {
  title(platform: string): string;
  started: string;
  finished: string;
  summary(counts: JobCounts): string;
  cancelled: string;
  stopped(reason: string): string;
  errors: string;
  warnings: string;
  failedFiles(count: number): string;
  moreFiles(count: number): string;
  skipped: string;
  notReached: string;
  saved: string;
  takeout: string;
  incomplete: string;
}

export function reportPath(now: Date, timeZone?: string): string {
  return `${REPORTS_DIR}/export-report-${reportTimestamp(now, timeZone)}.md`;
}

export function wantsReport(job: Pick<JobState, 'settings' | 'items' | 'status'>): boolean {
  const pref = job.settings.writeReport;
  if (pref === 'always') return true;
  if (pref === 'never') return false;
  if (job.status === 'stopped') return true;
  return job.items.some((item) => item.status === 'error' || item.status === 'warning');
}

function itemLink(item: JobItem): string {
  const title = escapeLinkText(item.title);
  return item.path ? `[${title}](${linkTarget(`../${item.path}`)})` : title;
}

function renderWarningItem(item: JobItem, labels: ReportLabels): string {
  const tags: string[] = [];
  if (item.incomplete) tags.push(labels.incomplete);
  if (item.failedFiles) tags.push(labels.failedFiles(item.failedFiles));

  const header = tags.length > 0 ? `${itemLink(item)} — ${tags.join(' — ')}` : itemLink(item);
  const subLines: string[] = [];
  const listed = item.failures ?? [];
  for (const failure of listed) {
    const escapedName = escapeLinkText(failure.name);
    subLines.push(failure.reason ? `  - ${escapedName} — ${failure.reason}` : `  - ${escapedName}`);
  }
  const omitted = (item.failedFiles ?? 0) - listed.length;
  if (omitted > 0 && listed.length > 0) {
    subLines.push(`  - ${labels.moreFiles(omitted)}`);
  }

  return [header, ...subLines].join('\n');
}

export function renderReport(
  job: JobState,
  platformLabel: string,
  labels: ReportLabels,
  timeZone?: string,
): string {
  const counts = jobCounts(job);
  const sections: string[] = [];

  sections.push(`# ${labels.title(platformLabel)}`);

  const metaLines: string[] = [`- ${labels.started}: ${localDateTime(job.startedAt, timeZone)}`];
  if (job.finishedAt) {
    metaLines.push(`- ${labels.finished}: ${localDateTime(job.finishedAt, timeZone)}`);
  }
  metaLines.push(`- ${labels.summary(counts)}`);
  if (job.status === 'cancelled') {
    metaLines.push(`- ${labels.cancelled}`);
  }
  if (job.status === 'stopped' && job.stopReason) {
    metaLines.push(`- ${labels.stopped(job.stopReason.message)}`);
  }
  sections.push(metaLines.join('\n'));

  const addSection = (heading: string, entries: string[]) => {
    if (entries.length === 0) return;
    sections.push(`## ${heading}\n\n${entries.map((entry) => `- ${entry}`).join('\n')}`);
  };

  const errors = job.items.filter((i) => i.status === 'error');
  addSection(
    labels.errors,
    errors.map((i) => `${escapeLinkText(i.title)} — ${i.message ?? ''}`),
  );

  const warnings = job.items.filter((i) => i.status === 'warning');
  if (warnings.length > 0) {
    addSection(
      labels.warnings,
      warnings.map((i) => renderWarningItem(i, labels)),
    );
    if (job.platform === 'gemini') {
      sections.push(`> ${labels.takeout}`);
    }
  }

  const skipped = job.items.filter((i) => i.status === 'skipped');
  addSection(
    labels.skipped,
    skipped.map((i) => escapeLinkText(i.title)),
  );

  const unreached = job.items.filter((i) => i.status === 'pending' || i.status === 'running');
  addSection(
    labels.notReached,
    unreached.map((i) => escapeLinkText(i.title)),
  );

  const saved = job.items.filter((i) => i.status === 'done');
  addSection(
    labels.saved,
    saved.map((i) => itemLink(i)),
  );

  return `${sections.join('\n\n')}\n`;
}
