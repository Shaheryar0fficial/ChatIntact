/** One DeepSeek message as a model message: its blocks, its files, its citations. */
import { renameForMime } from '../../core/images/sniff';
import type { Attachment, Block, Message } from '../../model/conversation';
import { deepseekFileUrl, isoFromSeconds } from './urls';
import { linkCitations, type CitedSource } from './citations';
import type { DeepseekFile, DeepseekMessage, Fragment } from './wire';

const hasText = (value: string): boolean => /\S/.test(value);
const textOf = (fragment: Fragment): string =>
  typeof fragment.content === 'string' ? fragment.content : '';

/** The sources a message cites, by the number its text gives them; later ones win. */
function citationTable(fragments: readonly Fragment[]): Map<number, CitedSource> {
  const cited = fragments
    .flatMap((fragment) => fragment.results)
    .filter((hit) => hit.cite_index !== null && hit.url !== '')
    .map((hit): [number, CitedSource] => [
      hit.cite_index!,
      { url: hit.url, label: hit.site_name || hit.title || hit.url },
    ]);
  return new Map(cited);
}

/** One search block for all the search fragments of a message, or none without hits. */
function searchBlocks(fragments: readonly Fragment[]): Block[] {
  const hits = fragments
    .filter((fragment) => fragment.type === 'SEARCH')
    .flatMap((fragment) => fragment.results)
    .filter((hit, at, all) => hit.url !== '' && all.findIndex((o) => o.url === hit.url) === at);
  const results = hits.map((hit) => ({
    title: hit.title || hit.site_name || hit.url,
    url: hit.url,
  }));
  return results.length ? [{ type: 'web-search', query: '', results }] : [];
}

type FileKind = 'missing' | 'document' | 'picture';

function attachmentOf(file: DeepseekFile, filesOrigin: string): Attachment {
  const name = file.file_name || file.id;
  const kind: FileKind = !file.signed_path ? 'missing' : file.is_image ? 'picture' : 'document';
  const own = { id: file.id, origin: 'user-upload' } as const;
  const sized = file.file_size ? { size: file.file_size } : {};
  const url = file.signed_path ? deepseekFileUrl(file.signed_path, file.is_image, filesOrigin) : '';

  if (kind === 'missing') return { ...own, name, ...sized, source: null, note: 'unavailable' };
  if (kind === 'document') return { ...own, name, ...sized, source: { kind: 'url', url } };
  // Only a JPEG preview of an uploaded picture is served, and it has no known size.
  return {
    ...own,
    name: renameForMime(name, 'image/jpeg'),
    mime: 'image/jpeg',
    source: { kind: 'url', url },
    note: 'preview',
  };
}

/** What one fragment writes into the message body (searches and files are handled apart). */
function bodyOf(fragment: Fragment, cited: ReadonlyMap<number, CitedSource>): Block[] {
  const content = textOf(fragment);
  switch (fragment.type) {
    case 'REQUEST':
      return hasText(content) ? [{ type: 'text', markdown: content }] : [];
    case 'RESPONSE': {
      const markdown = linkCitations(content, cited).trim();
      return markdown ? [{ type: 'text', markdown }] : [];
    }
    case 'THINK': {
      const took = fragment.elapsed_secs;
      const note = took ? { seconds: took } : {};
      return hasText(content) ? [{ type: 'thinking', markdown: content.trim(), ...note }] : [];
    }
    case 'TEMPLATE_RESPONSE':
      return hasText(content) ? [{ type: 'text', markdown: `*${content.trim()}*` }] : [];
    case 'TIP':
      return [];
    default:
      return [{ type: 'unreadable', kind: fragment.type || 'unknown' }];
  }
}

export function toMessage(source: DeepseekMessage, filesOrigin: string): Message {
  const { fragments } = source;
  const cited = citationTable(fragments);
  const firstSearch = fragments.findIndex((fragment) => fragment.type === 'SEARCH');

  const blocks = fragments.flatMap((fragment, at): Block[] => {
    if (fragment.type === 'FILE') return [];
    if (fragment.type === 'SEARCH') return at === firstSearch ? searchBlocks(fragments) : [];
    return bodyOf(fragment, cited);
  });
  const attachments = fragments
    .filter((fragment) => fragment.type === 'FILE')
    .flatMap((fragment) => fragment.files.map((file) => attachmentOf(file, filesOrigin)));

  const fromModel = source.role === 'ASSISTANT';
  const message: Message = {
    id: String(source.message_id),
    role: fromModel ? 'assistant' : 'user',
    createdAt: isoFromSeconds(source.inserted_at),
    blocks,
    attachments,
  };
  if (fromModel && source.status === 'INCOMPLETE') message.incomplete = true;
  return message;
}
