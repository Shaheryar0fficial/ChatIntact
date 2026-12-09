/** Text ChatGPT read out of uploaded files, found in the tool messages that follow them. */
import type { ChatTree } from './tree';
import type { ChatgptMessage } from './wire';

export interface ExtractedText {
  text: string;
  complete: boolean;
}

const REF_HEADER = /Use ref_id "turn\d+file(\d+)/;
const LINE_MARK = /^\[L\d+\] ?/gm;
/** Text of this length or more was cut short by ChatGPT. */
const COMPLETE_BELOW = 16_384;

/** The nearest user message above `from` that carries uploads. */
function uploadAbove(tree: ChatTree, from: string | null): ChatgptMessage | null {
  const seen = new Set<string>();
  let at = from;
  while (at && !seen.has(at)) {
    const node = tree.nodeAt(at);
    if (!node) break;
    seen.add(at);
    const message = node.message;
    if (message?.author.role === 'user' && message.metadata.attachments.length > 0) return message;
    at = node.parent;
  }
  return null;
}

/** The text one tool message holds for an upload, keyed by `<message id>:<file id>`. */
function readReply(tree: ChatTree, key: string): [string, ExtractedText] | null {
  const node = tree.nodeAt(key)!;
  const reply = node.message;
  if (reply?.author.role !== 'tool' || reply.content.content_type !== 'multimodal_text')
    return null;

  const parts = reply.content.parts.filter((part): part is string => typeof part === 'string');
  const header = parts.findIndex((part) => REF_HEADER.test(part));
  if (header < 0) return null;

  const upload = uploadAbove(tree, node.parent);
  const position = Number(REF_HEADER.exec(parts[header]!)?.[1]);
  const documents = upload?.metadata.attachments.filter(
    (file) => !file.mime_type?.startsWith('image/'),
  );
  const file = documents?.[position];
  if (!upload || !file) return null;

  const body = parts.slice(header + 1).reduce((built, part) => {
    const separator = built && !built.endsWith('\n') ? '\n' : '';
    return built + separator + part;
  }, '');
  return [
    `${upload.id}:${file.id}`,
    { text: body.replace(LINE_MARK, ''), complete: body.length < COMPLETE_BELOW },
  ];
}

/** The text of each uploaded document ChatGPT extracted; the first reply for a file counts. */
export function extractedTexts(tree: ChatTree): Map<string, ExtractedText> {
  const found = new Map<string, ExtractedText>();
  for (const key of tree.keys()) {
    const hit = readReply(tree, key);
    if (hit && !found.has(hit[0])) found.set(hit[0], hit[1]);
  }
  return found;
}
