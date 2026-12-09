/** Doorway to src/core/saving (removed in phase 9). */
export type { FolderAccess } from '../core/saving/folder-db';
export {
  canUseFolders,
  loadFolderHandle,
  saveFolderHandle,
  loadSearchFolder,
  saveSearchFolder,
  folderAccess,
  requestFolderAccess,
} from '../core/saving/folder-db';
