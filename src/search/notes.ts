export type { NoteFormat, NoteMessage, ParsedNote } from '../core/search/types';
export { attachmentOwner, mayBeNote, noteFormatOf } from '../core/search/kinds';
export { headingRole, plainText } from '../core/search/prose';
export {
  parseDocxNote,
  parseHtmlNote,
  parseJsonNote,
  parseMarkdownNote,
} from '../core/search/parsers';
export { fileText } from '../core/search/attachments';
