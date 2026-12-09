/** Doorway to src/core/engine (removed in phase 9). */
export type {
  DownloadRequest,
  DownloadResult,
  TargetStore,
  RetryDeps,
} from '../core/engine/chrome-downloads';
export {
  DownloadInterruptedError,
  isExpectedLocation,
  waitsForSaveDialog,
  isInExpectedFolder,
  isExtensionChangedOnly,
  DownloadTargets,
  keepDownloadNames,
  downloadAndWait,
  downloadWithRetry,
  removeDownloaded,
} from '../core/engine/chrome-downloads';
