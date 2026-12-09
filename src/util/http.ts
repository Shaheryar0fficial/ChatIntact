/** Doorway to src/core/net (removed in phase 9). */
export type { Fetcher as FetchLike, Backoff as RetryOptions } from '../core/net/fetch-json';
export {
  StatusError as HttpError,
  getJson as fetchJson,
  isConnectionFailure as isNetworkError,
} from '../core/net/fetch-json';
