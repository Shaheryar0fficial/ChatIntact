/** Bulk export job progress card shown at the top of the export page. */
import { jobCounts, type JobItem, type JobState, type JobStatus } from '../../shared/job';
import { locationLabel } from '../../shared/location';
import { send, type SavedLocation } from '../../shared/messages';
import { fmt, PathBadge, PushButton } from './ui-kit';
import { isQuietFailure } from './widgets';

const STATUS_HEADING_KEY: Record<JobStatus, string> = {
  cancelling: 'jobCancelling',
  running: 'jobRunning',
  cancelled: 'jobCancelled',
  stopped: 'jobStopped',
  finished: 'jobFinished',
};

const IN_PROGRESS_STATUSES = new Set<JobStatus>(['running', 'cancelling']);

function ArchivePartsList({
  parts,
  finalLocation,
}: {
  parts: readonly SavedLocation[];
  finalLocation: SavedLocation | undefined;
}) {
  if (parts.length === 0) return null;
  const totalParts = parts.length + (finalLocation ? 1 : 0);
  return (
    <>
      <p class="muted">{fmt('jobParts', totalParts)}</p>
      <ul class="parts">
        {parts.map((entry, idx) => (
          <li class="path" key={`${idx}:${entry.path}`}>
            {entry.path}
          </li>
        ))}
      </ul>
    </>
  );
}

function FailedItemsDisclosure({ items }: { items: readonly JobItem[] }) {
  if (items.length === 0) return null;
  const fallback = fmt('untitledChat');
  return (
    <details>
      <summary>{fmt('jobFailedList', items.length)}</summary>
      <ul>
        {items.map((entry, idx) => (
          <li
            key={`${idx}:${entry.id}`}
          >{`${entry.title || fallback} — ${entry.message ?? ''}`}</li>
        ))}
      </ul>
    </details>
  );
}

function JobLocationLines({
  location,
  reportPath,
}: {
  location: SavedLocation | undefined;
  reportPath: string | undefined;
}) {
  return (
    <>
      {location && (
        <p>
          {locationLabel(location)} <PathBadge path={location.path} />
        </p>
      )}
      {reportPath && (
        <p class="muted">
          {fmt('jobReport')} <PathBadge path={reportPath} />
        </p>
      )}
    </>
  );
}

export function JobProgressCard({ job, onHide }: { job: JobState; onHide: () => void }) {
  const tally = jobCounts(job);
  const finishedCount = tally.total - tally.pending;
  const runningNow = IN_PROGRESS_STATUSES.has(job.status);
  const inFlight = job.items.find((entry) => entry.status === 'running');
  const errored = runningNow ? [] : job.items.filter((entry) => entry.status === 'error');
  const countsSummary = fmt(
    'jobCounts',
    finishedCount,
    tally.total,
    tally.done,
    tally.warning,
    tally.error,
    tally.skipped,
  );

  const cancelJob = (): void => {
    void send('background', 'job:cancel', {});
  };

  return (
    <section aria-live="polite" class="progress">
      <header class="progress-head">
        <h2>{fmt(STATUS_HEADING_KEY[job.status])}</h2>
        <PushButton
          disabled={runningNow && job.status === 'cancelling'}
          label={fmt(runningNow ? 'jobCancel' : 'jobNew')}
          onPress={runningNow ? cancelJob : onHide}
        />
      </header>

      <progress max={tally.total} value={finishedCount} />
      <p class="counts">{countsSummary}</p>

      {inFlight && <p class="muted">{fmt('jobCurrent', inFlight.title || fmt('untitledChat'))}</p>}

      {job.stopReason && (
        <p class={isQuietFailure(job.stopReason.code) ? 'muted' : 'error'}>
          {job.stopReason.message}
        </p>
      )}

      {Boolean(job.recoveries && job.recoveries > 0) && (
        <p class="warn">{fmt('jobRecovered', job.recoveries!)}</p>
      )}

      {job.parts && <ArchivePartsList finalLocation={job.location} parts={job.parts} />}

      <JobLocationLines location={job.location} reportPath={job.reportPath} />

      <FailedItemsDisclosure items={errored} />
    </section>
  );
}
