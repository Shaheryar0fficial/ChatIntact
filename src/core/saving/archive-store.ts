/** Archives being built in the offscreen document, found again by id. */
import { CodedError } from '../errors/codes';
import { ZipBuilder } from './zip-stream';

/** How many finished archives stay available for a repeated close. */
const KEEP_CLOSED = 4;

export class ArchiveStore {
  readonly openArchive: () => string;
  /** The archive still taking files; a closed or unknown id is lost. */
  readonly get: (id: string) => ZipBuilder;
  /** The finished archive; closing again gives the very same promise. */
  readonly close: (id: string) => Promise<Blob>;
  /** Throws the archive away, open or closed; unknown ids are fine. */
  readonly discard: (id: string) => void;

  constructor(
    create: () => ZipBuilder = () => new ZipBuilder(),
    newId: () => string = () => crypto.randomUUID(),
  ) {
    const building = new Map<string, ZipBuilder>();
    // Finished archives, oldest first. A service worker restarted between closing and
    // downloading closes again, and must get the same file instead of "no archive".
    const shelf: { id: string; blob: Promise<Blob> }[] = [];
    const place = (id: string) => shelf.findIndex((entry) => entry.id === id);

    this.openArchive = () => {
      const id = newId();
      building.set(id, create());
      return id;
    };
    this.get = (id) => {
      const builder = building.get(id);
      if (builder === undefined) throw new CodedError('archive-lost', `No archive ${id}`);
      return builder;
    };
    this.close = (id) => {
      const seen = place(id);
      if (seen >= 0) return shelf[seen]!.blob;
      const builder = this.get(id);
      building.delete(id);
      const blob = builder.finish();
      shelf.push({ id, blob });
      blob.catch(() => {
        const at = place(id);
        if (at >= 0 && shelf[at]!.blob === blob) shelf.splice(at, 1);
      });
      shelf.splice(0, Math.max(0, shelf.length - KEEP_CLOSED));
      return blob;
    };
    this.discard = (id) => {
      building.get(id)?.abort();
      building.delete(id);
      const at = place(id);
      if (at >= 0) shelf.splice(at, 1);
    };
  }
}
