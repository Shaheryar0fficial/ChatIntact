/**
 * What DeepSeek's JSON answers hold. Only ids and the envelope code are required;
 * everything else is read leniently so a changed optional field never hides a chat.
 */
import { z } from 'zod';

type Fields = Record<string, unknown>;

const text = (value: unknown): string => (typeof value === 'string' ? value : '');
const textOrNull = (value: unknown): string | null => (typeof value === 'string' ? value : null);
const numberOrNull = (value: unknown): number | null => (typeof value === 'number' ? value : null);
const flag = (value: unknown): boolean => value === true;

/** A list of `schema` items; one bad item, or no list at all, gives an empty list. */
function lenientList<T>(schema: z.ZodType<T>, value: unknown): T[] {
  const parsed = z.array(schema).safeParse(value);
  return parsed.success ? parsed.data : [];
}

const sessionSchema = z.looseObject({ id: z.string() }).transform((raw) => ({
  id: raw.id,
  title: text(raw.title),
  updated_at: typeof raw.updated_at === 'number' ? raw.updated_at : 0,
  inserted_at: numberOrNull(raw.inserted_at),
  pinned: flag(raw.pinned),
  model_type: textOrNull(raw.model_type),
  current_message_id: numberOrNull(raw.current_message_id),
}));

const fileSchema = z.looseObject({ id: z.string() }).transform((raw) => ({
  id: raw.id,
  file_name: text(raw.file_name),
  file_size: numberOrNull(raw.file_size),
  is_image: flag(raw.is_image),
  status: textOrNull(raw.status),
  signed_path: textOrNull(raw.signed_path),
}));

const resultSchema = z.looseObject({}).transform((raw) => ({
  url: text(raw.url),
  title: text(raw.title),
  site_name: textOrNull(raw.site_name),
  cite_index: numberOrNull(raw.cite_index),
}));

const fragmentSchema = z.looseObject({}).transform((raw: Fields) => ({
  type: text(raw.type),
  content: raw.content,
  elapsed_secs: numberOrNull(raw.elapsed_secs),
  results: lenientList(resultSchema, raw.results),
  files: lenientList(fileSchema, raw.files),
}));

const messageSchema = z.looseObject({ message_id: z.number() }).transform((raw) => ({
  message_id: raw.message_id,
  parent_id: numberOrNull(raw.parent_id),
  role: text(raw.role),
  status: textOrNull(raw.status),
  inserted_at: numberOrNull(raw.inserted_at),
  thinking_enabled: flag(raw.thinking_enabled),
  search_enabled: flag(raw.search_enabled),
  fragments: lenientList(fragmentSchema, raw.fragments),
}));

export const sessionPageSchema = z
  .looseObject({ chat_sessions: z.array(sessionSchema) })
  .transform((raw) => ({ chat_sessions: raw.chat_sessions, has_more: flag(raw.has_more) }));

export const historySchema = z.looseObject({
  chat_session: sessionSchema,
  chat_messages: z.array(messageSchema),
});

export const filesAnswerSchema = z
  .looseObject({})
  .transform((raw) => ({ files: lenientList(fileSchema, raw.files) }));

/** The `data` of an envelope; null when any of its checked fields is of the wrong type. */
function readData(value: unknown) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
  const raw = value as Fields;
  const bizCode = raw.biz_code;
  if (bizCode !== undefined && bizCode !== null && typeof bizCode !== 'number') return null;
  return { biz_code: bizCode ?? null, biz_msg: textOrNull(raw.biz_msg), biz_data: raw.biz_data };
}

export const envelopeSchema = z
  .looseObject({ code: z.number() })
  .transform((raw) => ({ code: raw.code, msg: text(raw.msg), data: readData(raw.data) }));

export type Session = z.output<typeof sessionSchema>;
export type SessionPage = z.output<typeof sessionPageSchema>;
export type DeepseekFile = z.output<typeof fileSchema>;
export type Fragment = z.output<typeof fragmentSchema>;
export type DeepseekMessage = z.output<typeof messageSchema>;
export type History = z.output<typeof historySchema>;
