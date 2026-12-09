/** Doorway to the rewritten core (src/core); removed in phase 9. */
export type {
  JobItemStatus,
  JobItem,
  JobStatus,
  JobState,
  ProjectProgress,
  JobCounts,
} from '../core/job/run-record';
export { JOB_KEY, jobCounts, itemKey, isJobActive } from '../core/job/run-record';
