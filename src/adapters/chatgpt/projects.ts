/** ChatGPT projects: reading them loosely from the sidebar and from their own page. */
import { StatusError } from '../../core/net/fetch-json';
import type { ProjectSummary } from '../../model/project';
import { log } from '../../shared/logger';
import type { ChatgptClient } from './client';
import { projectChatsSchema, projectDetailSchema, sidebarPageSchema, type ChatItem } from './wire';

export interface ChatgptProjectInfo {
  id: string;
  name: string;
  description: string;
  instructions: string;
  createdAt: string | null;
  updatedAt: string | null;
  shortUrl: string;
  files: unknown[];
}

type Cursor = string | number | null;

const MAX_PAGES = 500;

function fieldsOf(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null;
}
const stringOr = (value: unknown, fallback: string): string =>
  typeof value === 'string' ? value : fallback;

/** A project from an entry shaped like the sidebar's items or a project's details. */
export function projectOf(item: unknown): ChatgptProjectInfo | null {
  const wrapper = fieldsOf(item);
  const outer = fieldsOf(wrapper?.gizmo);
  if (!wrapper || !outer) return null;

  const nested = outer.gizmo !== undefined;
  const gizmo = fieldsOf(nested ? outer.gizmo : outer);
  const id = gizmo?.id;
  if (!gizmo || typeof id !== 'string' || id === '') return null;

  const display = fieldsOf(gizmo.display) ?? {};
  const title = stringOr(display.name ?? gizmo.name, '').trim();
  const files = (nested ? outer : wrapper).files;
  return {
    id,
    name: title || id,
    description: stringOr(display.description, '').trim(),
    instructions: stringOr(gizmo.instructions, '').trim(),
    createdAt: stringOr(gizmo.created_at, '') || null,
    updatedAt: stringOr(gizmo.updated_at, '') || null,
    shortUrl: stringOr(gizmo.short_url, '') || id,
    files: Array.isArray(files) ? (files as unknown[]) : [],
  };
}

/** A project as the project list shows it. */
export function projectSummary(info: ChatgptProjectInfo, origin: string): ProjectSummary {
  return {
    id: info.id,
    platform: 'chatgpt',
    name: info.name,
    description: info.description,
    createdAt: info.createdAt,
    updatedAt: info.updatedAt,
    url: `${origin}/g/${info.shortUrl}/project`,
    knowledgeCount: info.files.length,
  };
}

/** Follows a list from page to page until it has no cursor or an empty page. */
async function followCursor<P extends { items: unknown[]; cursor: Cursor }>(
  start: Cursor,
  readPage: (cursor: Cursor) => Promise<P>,
  use: (page: P) => void,
): Promise<void> {
  let cursor = start;
  for (let pages = 0; pages < MAX_PAGES; pages++) {
    const page = await readPage(cursor);
    use(page);
    cursor = page.cursor;
    if (cursor === null || page.items.length === 0) return;
  }
}

/** The user's projects, and the names learned for them along the way. */
export class ProjectDirectory {
  private readonly names = new Map<string, string>();

  constructor(private readonly client: ChatgptClient) {}

  /** Every project of the sidebar (custom GPTs are left out). */
  async all(): Promise<ChatgptProjectInfo[]> {
    const kept = new Map<string, ChatgptProjectInfo>();
    await followCursor(
      null,
      (cursor) =>
        this.client.read(
          `/backend-api/gizmos/snorlax/sidebar?conversations_per_gizmo=0${cursor === null ? '' : `&cursor=${cursor}`}`,
          'snorlax.sidebar',
          sidebarPageSchema,
        ),
      (page) => {
        for (const entry of page.items) {
          const project = projectOf(entry);
          if (!project || !project.id.startsWith('g-p-') || kept.has(project.id)) continue;
          kept.set(project.id, project);
          this.names.set(project.id, project.name);
        }
      },
    );
    return [...kept.values()];
  }

  /** Hands every chat of a project to `add`, a page at a time. */
  chatsOf(id: string, add: (chat: ChatItem) => void): Promise<void> {
    const base = `/backend-api/gizmos/${encodeURIComponent(id)}/conversations?limit=50&owned_only=false`;
    return followCursor(
      0,
      (cursor) =>
        this.client.read(
          cursor === 0 ? base : `${base}&cursor=${cursor}`,
          'gizmos.conversations',
          projectChatsSchema,
        ),
      (page) => page.items.forEach(add),
    );
  }

  /** One project's details, or null when it does not exist. */
  async details(id: string): Promise<ChatgptProjectInfo | null> {
    const path = `/backend-api/gizmos/${encodeURIComponent(id)}`;
    const detail = await this.client
      .read(path, 'gizmos', projectDetailSchema)
      .catch((problem: unknown) => {
        if (problem instanceof StatusError && problem.status === 404) return null;
        throw problem;
      });
    const info = detail && projectOf(detail);
    if (info) this.names.set(info.id, info.name);
    return info;
  }

  /** A project's name, asking for its details once if it is not known yet. */
  async nameOf(id: string): Promise<string | null> {
    if (!this.names.has(id)) {
      await this.details(id).catch((problem: unknown) => {
        const fatal = problem instanceof StatusError && (problem.isAuth || problem.status === 429);
        if (fatal) throw problem;
        log.info('ChatGPT project not read', problem);
      });
    }
    return this.names.get(id) ?? null;
  }
}
