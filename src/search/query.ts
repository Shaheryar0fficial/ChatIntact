export type {
  AttachmentText,
  IndexedNote,
  SearchCounts,
  SearchFilters,
  SearchHit,
  Term,
} from '../core/search/types';
export {
  holdsTerm,
  markPattern,
  normalize,
  queryParts,
  queryTerms,
  refineParts,
  refineTerms,
} from '../core/search/terms';
export { snippet } from '../core/search/snippets';
export { search, searchCounts } from '../core/search/engine';
