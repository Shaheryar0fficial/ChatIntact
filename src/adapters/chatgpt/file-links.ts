/** Giving the files of a chat their links, and keeping how to ask for them again. */
import type { Attachment } from '../../model/conversation';
import { downloadUrl, type FileRef } from './downloads';
import type { ChatgptClient } from './client';
import type { ExtractedText } from './extracted';

/** The file refs of the chats read last, so a link that expired can be asked for again. */
export class RecentFileRefs {
  private readonly byChat = new Map<string, ReadonlyMap<string, FileRef>>();

  constructor(private readonly capacity: number) {}

  keep(conversationId: string, refs: ReadonlyMap<string, FileRef>): void {
    this.byChat.delete(conversationId);
    this.byChat.set(conversationId, refs);
    for (const oldest of [...this.byChat.keys()].slice(0, -this.capacity)) {
      this.byChat.delete(oldest);
    }
  }

  find(conversationId: string, attachmentId: string): FileRef | undefined {
    return this.byChat.get(conversationId)?.get(attachmentId);
  }
}

/** What an attachment gets once ChatGPT has been asked for its link. */
function settle(file: Attachment, url: string | null, text: ExtractedText | undefined): void {
  if (url) {
    file.source = { kind: 'url', url };
  } else if (text?.text) {
    file.source = { kind: 'text', text: text.text, mime: 'text/plain' };
    file.note = text.complete ? 'extracted-text-only' : 'extracted-text-partial';
  } else {
    file.note = 'unavailable';
  }
}

/** Asks for each file's link one after another; a file with no way to fetch it is left alone. */
export async function attachLinks(
  client: ChatgptClient,
  origin: string,
  conversationId: string,
  files: readonly Attachment[],
  refs: ReadonlyMap<string, FileRef>,
  extracted: ReadonlyMap<string, ExtractedText>,
): Promise<void> {
  for (const file of files) {
    const ref = refs.get(file.id);
    if (!ref) continue;
    settle(file, await downloadUrl(client, origin, conversationId, ref), extracted.get(file.id));
  }
}
