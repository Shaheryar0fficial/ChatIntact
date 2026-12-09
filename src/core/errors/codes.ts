/** Failure codes the parts of the extension pass to each other and show to the user. */

export type ErrorCode =
  | 'unsupported-page'
  | 'platform-not-ready'
  | 'platform-access'
  | 'obsidian-offline'
  | 'obsidian-key'
  | 'not-a-chat'
  | 'not-signed-in'
  | 'format-changed'
  | 'platform-busy'
  | 'rate-limited'
  | 'chat-not-found'
  | 'tab-not-loaded'
  | 'reload-page'
  | 'busy'
  | 'save-dialog'
  | 'download-cancelled'
  | 'save-cancelled'
  | 'archive-lost'
  | 'folder-not-chosen'
  | 'folder-permission'
  | 'folder-missing'
  | 'folder-unsupported'
  | 'failed';

/** An Error that carries one of the codes above. */
export class CodedError extends Error {
  declare readonly code: ErrorCode;

  constructor(code: ErrorCode, message: string) {
    super(message);
    // Own, enumerable `code` first and then `name`, as saved error records list them.
    Object.assign(this, { code, name: 'CodedError' });
  }
}

/** The code carried by anything thrown; `failed` when there is no text code. */
export function errorCode(thrown: unknown): ErrorCode {
  if (thrown == null) return 'failed';
  const { code } = thrown as { code?: unknown };
  return typeof code === 'string' ? (code as ErrorCode) : 'failed';
}

/**
 * Text fit to show a person: the error's message with any request address
 * (" for https://…") left out.
 */
export function userMessage(thrown: unknown): string {
  const text = thrown instanceof Error ? thrown.message : String(thrown);
  return text.split(/ for https?:\/\/\S*/).join('');
}

/** Outcomes the user chose or caused, as opposed to things going wrong. */
const CAUSED_BY_USER = new Set(
  'save-cancelled save-dialog download-cancelled not-a-chat unsupported-page busy folder-not-chosen folder-permission platform-access'.split(
    ' ',
  ),
);

export function isUserOutcome(code: ErrorCode): boolean {
  return CAUSED_BY_USER.has(code);
}
