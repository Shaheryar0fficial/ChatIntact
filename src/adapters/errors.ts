/** Failures shared by the site adapters, and the schema check that raises them. */
import type { z } from 'zod';

/** A site answered in a shape the adapter does not know. */
export class PlatformFormatError extends Error {
  override readonly name = 'PlatformFormatError';
  declare readonly platform: string;
  declare readonly path: string;

  constructor(platform: string, path: string, detail: string) {
    super(`${platform} response format changed at "${path}": ${detail}`);
    this.platform = platform;
    this.path = path;
  }
}

/** A site kept failing (network, busy or no result) until the retries ran out. */
export class PlatformBusyError extends Error {
  override readonly name = 'PlatformBusyError';
  declare readonly platform: string;

  constructor(platform: string, detail: string) {
    super(`${platform} is not answering: ${detail}`);
    this.platform = platform;
  }
}

/** The chat asked for is not on the site. */
export class ChatNotFoundError extends Error {
  override readonly name = 'ChatNotFoundError';
  declare readonly platform: string;
  declare readonly id: string;

  constructor(platform: string, id: string) {
    super(`${platform} has no conversation ${id}`);
    this.platform = platform;
    this.id = id;
  }
}

/**
 * Parses `value` with `schema`; on a mismatch raises a format error whose path is
 * `where` followed by the first issue's path.
 */
export function parseOrThrowFor<T>(
  platform: string,
  schema: z.ZodType<T>,
  value: unknown,
  where: string,
): T {
  const outcome = schema.safeParse(value);
  if (outcome.success) return outcome.data;

  const issue = outcome.error.issues[0];
  const parts: string[] = [where];
  for (const step of issue?.path ?? []) parts.push(String(step));
  const detail = issue?.message ?? 'invalid value';
  throw new PlatformFormatError(platform, parts.join('.'), detail);
}
