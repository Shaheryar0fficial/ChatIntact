import { t } from '../locale/translate';
import { errorCode, userMessage, type ErrorCode } from './codes';

/** The interface text for a code: message key `error_<code>` with dashes as underscores. */
export function codeText(code: ErrorCode): string {
  return t(`error_${code.replaceAll('-', '_')}`);
}

/** What to tell the user about something that was thrown. */
export function errorText(thrown: unknown): string {
  const code = errorCode(thrown);
  switch (code) {
    case 'failed':
      return t('error_failed', userMessage(thrown));
    case 'format-changed':
      return t('error_format_changed_at', userMessage(thrown));
    default:
      return codeText(code);
  }
}
