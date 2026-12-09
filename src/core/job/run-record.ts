/**
 * The bulk-export job as kept in chrome.storage.session, so a run can pick up
 * where it was after the service worker restarts or the extension updates.
 */
import type { ProjectNote } from '../../background/project-export';
import type { VaultRules } from '../../obsidian/vault';
import type { ErrorCode } from '../errors/codes';
import type { Platform } from '../platforms/services';
import type { FileFailure, SavedLocation } from '../results/kinds';
import type { Settings } from '../settings/preferences';

export const JOB_KEY = 'job';

export type JobItemStatus = 'pending' | 'running' | 'done' | 'warning' | 'error' | 'skipped';

/** One chat or project in the run. */
export interface JobItem {
  kind?: 'conversation' | 'project';
  id: string;
  title: string;
  withChats?: boolean;
  projectId?: string;
  updatedAt: string | null;
  status: JobItemStatus;
  savedFiles?: number;
  failedFiles?: number;
  incomplete?: true;
  failures?: FileFailure[];
  message?: string;
  path?: string;
}

export type JobStatus = 'running' | 'cancelling' | 'finished' | 'cancelled' | 'stopped';

/** How far a project's own note and folder have come. */
export interface ProjectProgress {
  note: ProjectNote;
  root: string[];
  folderPath: string;
  markdownPath: string;
  chatParents: string[];
  written: boolean;
  vault?: VaultRules;
}

export interface JobState {
  id: string;
  platform: Platform;
  status: JobStatus;
  items: JobItem[];
  settings: Settings;
  startedAt: string;
  finishedAt?: string;
  location?: SavedLocation;
  reportPath?: string;
  stopReason?: { code: ErrorCode; message: string };
  tab: { tabId?: number; createdTabId?: number };
  archive?: { zipId: string | null; name: string; folders: string[] };
  archiveName?: string;
  parts?: SavedLocation[];
  archiveMembers?: Record<string, string[]>;
  recoveries?: number;
  projects?: Record<string, ProjectProgress>;
}

export interface JobCounts {
  total: number;
  done: number;
  warning: number;
  error: number;
  skipped: number;
  pending: number;
}

const COUNTED: readonly (keyof JobCounts)[] = ['done', 'warning', 'error', 'skipped', 'pending'];

/** Items per outcome; an item being worked on still counts as pending. */
export function jobCounts(job: Pick<JobState, 'items'>): JobCounts {
  const counts = { total: job.items.length, done: 0, warning: 0, error: 0, skipped: 0, pending: 0 };
  for (const { status } of job.items) {
    const bucket = status === 'running' ? 'pending' : status;
    if (COUNTED.includes(bucket)) counts[bucket as (typeof COUNTED)[number]]++;
  }
  return counts;
}

/** Identifies an item within a run; chats inside a project are told apart by that project. */
export function itemKey(item: Pick<JobItem, 'id' | 'projectId'>): string {
  return [item.projectId ?? '', item.id].join('/');
}

/** Whether a run is still going (or winding down after a cancel). */
export function isJobActive(job: JobState | null | undefined): job is JobState {
  return ['running', 'cancelling'].includes(job?.status ?? '');
}
