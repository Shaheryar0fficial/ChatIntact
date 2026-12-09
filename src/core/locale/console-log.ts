/** Console output, always tagged so the extension's lines can be filtered. */

const TAG = '[chatintact]';

type Level = 'debug' | 'info' | 'warn' | 'error';
type Writer = (...parts: unknown[]) => void;

function writerFor(level: Level): Writer {
  // Looked up on every call so a console swapped in later (tests, devtools) is used.
  return (...parts) => console[level](TAG, ...parts);
}

export const log: Record<Level, Writer> = {
  debug: writerFor('debug'),
  info: writerFor('info'),
  warn: writerFor('warn'),
  error: writerFor('error'),
};

/** An Error's own message; anything else thrown is turned into text as it is. */
export function errorMessage(thrown: unknown): string {
  if (thrown instanceof Error) return thrown.message;
  return String(thrown);
}
