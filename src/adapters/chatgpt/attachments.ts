/** The files of a chat as the model describes them, and how to fetch each again. */
import type { Attachment } from '../../model/conversation';
import type { FileRef } from './downloads';
import { imagePartsOf, type ChatgptMessage } from './wire';

type Origin = Attachment['origin'];

interface Described {
  name: string;
  mime: string | null;
  size: number | null;
  origin: Origin;
}

const IMAGE_EXTENSIONS: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
};

const extensionFor = (mime: string | null): string =>
  (mime !== null && IMAGE_EXTENSIONS[mime]) || 'png';

/** `file_abc` from `sediment://file_abc`. */
export const fileIdOf = (pointer: string): string => pointer.replace(/^[A-Za-z-]+:\/\//, '');

/** Remembers how to fetch each attachment again, by attachment id. */
export class FileLedger {
  readonly refs = new Map<string, FileRef>();

  /** Adds a file once per message and file id; returns whether it was new. */
  add(list: Attachment[], messageId: string, fileId: string, file: Described): boolean {
    const id = `${messageId}:${fileId}`;
    if (list.some((existing) => existing.id === id)) return false;
    list.push({
      id,
      name: file.name,
      ...(file.mime ? { mime: file.mime } : {}),
      ...(file.size ? { size: file.size } : {}),
      origin: file.origin,
      source: null,
    });
    this.refs.set(id, { kind: 'file', fileId });
    return true;
  }

  /** The files a message's own metadata lists. */
  addListed(list: Attachment[], message: ChatgptMessage, originOf: (mime: string) => Origin) {
    for (const entry of message.metadata.attachments) {
      this.add(list, message.id, entry.id, {
        name: entry.name || entry.id,
        mime: entry.mime_type,
        size: entry.size,
        origin: originOf(entry.mime_type ?? ''),
      });
    }
  }

  /** The pictures inside a message's content. */
  addPictures(
    list: Attachment[],
    message: ChatgptMessage,
    origin: Origin,
    name: (position: number, ext: string, only: boolean) => string,
  ): void {
    const pictures = imagePartsOf(message.content.parts);
    pictures.forEach((picture, position) => {
      this.add(list, message.id, fileIdOf(picture.pointer), {
        name: name(position, extensionFor(picture.mime), pictures.length === 1),
        mime: picture.mime,
        size: picture.size,
        origin,
      });
    });
  }
}
