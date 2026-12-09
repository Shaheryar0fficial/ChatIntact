/** Doorway to src/core/engine (removed in phase 9). */
export type { WritableSink, WriteContext, WriteOutcome } from '../core/engine/chat-writer';
export {
  isRefusedLink,
  isTransientFailure,
  rethrowIfFatal,
  writeConversation,
} from '../core/engine/chat-writer';
