/** Doorway to the rewritten core (src/core); removed in phase 9. */
// Loaded by src/manifest.ts outside the bundler, hence the .ts extension.
export {
  OPTIONAL_HOSTS,
  OBSIDIAN_HOSTS,
  optionalHosts,
  hasPlatformAccess,
  requestPlatformAccess,
} from '../core/platforms/permissions.ts';
