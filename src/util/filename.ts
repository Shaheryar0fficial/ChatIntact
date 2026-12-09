/** Doorway to src/core/names (removed in phase 9). */
export {
  clipGraphemes as cutGraphemes,
  clipAtWord as truncateAtWordBoundary,
} from '../core/names/text-cut';
export {
  TITLE_LIMIT as MAX_TITLE_LENGTH,
  PATH_LIMIT as PATH_BUDGET,
  TITLE_FLOOR as MIN_TITLE_LENGTH,
  cleanSegment as sanitizeSegment,
  divideName as splitExtension,
  clipFileName as shortenFileName,
  distinctNames as uniqueFileNames,
  fitNames as fitFileNames,
  cleanFolderPath as sanitizeRelativeDir,
  joinSegments as joinPath,
} from '../core/names/segments';
export {
  chatFolderName as conversationFolderName,
  titleInFolder as titleFromFolder,
  layoutChatFolder as planConversationFolder,
} from '../core/names/chat-folder';
export type {
  FolderRequest as ConversationFolderInput,
  FolderLayout as ConversationFolderPlan,
} from '../core/names/chat-folder';
