/** A project's knowledge files: what the project page lists, with a link for each. */
import type { Attachment } from '../../model/conversation';
import type { ChatgptClient } from './client';
import { downloadUrl } from './downloads';

interface ListedFile {
  id: string;
  name: string;
  mime: string;
  size: number | undefined;
}

/** The first non-empty text among these fields of an entry. */
function firstText(entry: Record<string, unknown>, ...fields: string[]): string {
  const hit = fields.map((field) => entry[field]).find((v) => typeof v === 'string' && v !== '');
  return (hit as string | undefined) ?? '';
}

/** What a project page says about one of its files; null when the entry has no id. */
function listedFile(entry: unknown): ListedFile | null {
  if (typeof entry !== 'object' || entry === null) return null;
  const fields = entry as Record<string, unknown>;
  const id = firstText(fields, 'file_id', 'id');
  if (!id) return null;
  const sizes = [fields.size, fields.file_size];
  return {
    id,
    name: firstText(fields, 'name', 'file_name') || id,
    mime: firstText(fields, 'type', 'mime_type'),
    size:
      sizes[0] !== undefined && typeof sizes[0] === 'number' ? sizes[0] : numberOrNone(sizes[1]),
  };
}

const numberOrNone = (value: unknown): number | undefined =>
  typeof value === 'number' ? value : undefined;

/** The knowledge files of a project, one link request after another. */
export async function readKnowledge(
  client: ChatgptClient,
  origin: string,
  entries: readonly unknown[],
): Promise<Attachment[]> {
  const knowledge: Attachment[] = [];
  for (const file of entries.map(listedFile)) {
    if (!file) continue;
    const url = await downloadUrl(client, origin, null, { kind: 'file', fileId: file.id });
    knowledge.push({
      id: file.id,
      name: file.name,
      origin: 'project-knowledge',
      source: url ? { kind: 'url', url } : null,
      ...(file.mime ? { mime: file.mime } : {}),
      ...(file.size === undefined ? {} : { size: file.size }),
    });
  }
  return knowledge;
}
