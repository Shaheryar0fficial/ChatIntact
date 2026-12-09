/** Interface wording comes from the extension's `_locales` folder. */

type Fill = string | string[];

/**
 * The wording for `key`. A key with no wording (or empty wording) is shown as the
 * key itself, so a missing entry is easy to spot instead of leaving a blank.
 */
export function t(key: string, substitutions?: Fill): string {
  const found = chrome.i18n.getMessage(key, substitutions);
  return found === '' || found === undefined ? key : found;
}
