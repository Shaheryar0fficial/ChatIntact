/** Doorway to src/core/saving (removed in phase 9). */
export type { AttachmentPlace, VaultRules } from '../core/saving/vault-rules';
export {
  parseVaultRules,
  vaultSafeName,
  relativePath,
  isImagePath,
  dirOf,
  obsidianUri,
} from '../core/saving/vault-rules';
export { KEEP_MARK, keepLine, mergeNote } from '../core/saving/note-merge';
