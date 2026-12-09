/**
 * What ChatGPT's JSON answers contain. Ids and the message tree are strict; every
 * other field is read leniently so one odd value never hides a chat.
 */
import { z } from 'zod';

type Fields = Record<string, unknown>;

const isRecord = (value: unknown): value is Fields =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value: unknown): string => (typeof value === 'string' ? value : '');
const textOrNull = (value: unknown): string | null => (typeof value === 'string' ? value : null);
const numberOrNull = (value: unknown): number | null => (typeof value === 'number' ? value : null);

/** The items of `value` as `schema` reads them; one bad item (or no list) gives none. */
function lenientList<T>(schema: z.ZodType<T>, value: unknown): T[] {
  const read = z.array(schema).safeParse(value);
  return read.success ? read.data : [];
}

/** A time as the list gives it: text kept, seconds kept as a number to convert later. */
const listDate = (value: unknown): string | number | null =>
  typeof value === 'string' || typeof value === 'number' ? value : null;
const cursorOf = (value: unknown): string | number | null => listDate(value);

export const sessionSchema = z
  .looseObject({})
  .transform((raw) => ({ accessToken: textOrNull(raw.accessToken) }));

const chatItemSchema = z.looseObject({ id: z.string() }).transform((raw) => ({
  id: raw.id,
  title: textOrNull(raw.title),
  create_time: listDate(raw.create_time),
  update_time: listDate(raw.update_time),
  gizmo_id: textOrNull(raw.gizmo_id),
}));

export const chatPageSchema = z.looseObject({ items: z.array(chatItemSchema) });

export const sidebarPageSchema = z.looseObject({}).transform((raw) => ({
  items: Array.isArray(raw.items) ? (raw.items as unknown[]) : [],
  cursor: cursorOf(raw.cursor),
}));

export const projectDetailSchema = z.looseObject({}).transform((raw) => ({
  gizmo: raw.gizmo,
  files: Array.isArray(raw.files) ? (raw.files as unknown[]) : [],
}));

export const projectChatsSchema = z
  .looseObject({ items: z.array(chatItemSchema) })
  .transform((raw) => ({ items: raw.items, cursor: cursorOf(raw.cursor) }));

export const downloadSchema = z.looseObject({}).transform((raw) => ({
  status: textOrNull(raw.status),
  download_url: textOrNull(raw.download_url),
  file_name: textOrNull(raw.file_name),
  error_code: textOrNull(raw.error_code),
}));

const attachmentSchema = z.looseObject({ id: z.string() }).transform((raw) => ({
  id: raw.id,
  name: text(raw.name),
  mime_type: textOrNull(raw.mime_type),
  size: numberOrNull(raw.size),
}));

const searchEntrySchema = z.looseObject({}).transform((raw) => {
  const ref = isRecord(raw.ref_id) ? raw.ref_id : null;
  const index = ref?.ref_index;
  return {
    url: text(raw.url),
    title: text(raw.title),
    attribution: textOrNull(raw.attribution),
    ref_id:
      ref && typeof index === 'number' ? { ref_type: text(ref.ref_type), ref_index: index } : null,
  };
});

const searchGroupSchema = z
  .looseObject({})
  .transform((raw) => ({ entries: lenientList(searchEntrySchema, raw.entries) }));

const referenceSchema = z.looseObject({}).transform((raw) => ({
  type: text(raw.type),
  matched_text: text(raw.matched_text),
  alt: textOrNull(raw.alt),
  items: lenientList(
    z.looseObject({}).transform((item) => ({
      title: text(item.title),
      url: text(item.url),
      attribution: textOrNull(item.attribution),
    })),
    raw.items,
  ),
}));

const writingBlockSchema = z.looseObject({}).transform((raw) => ({
  content: text(raw.content),
  variant: textOrNull(raw.variant),
  title: textOrNull(raw.title),
  language: textOrNull(raw.language),
}));

function readMetadata(value: unknown) {
  const raw: Fields = isRecord(value) ? value : {};
  const blocks = isRecord(raw.writing_blocks)
    ? z.record(z.string(), writingBlockSchema).safeParse(raw.writing_blocks)
    : null;
  return {
    attachments: lenientList(attachmentSchema, raw.attachments),
    model_slug: textOrNull(raw.model_slug),
    hidden: raw.is_visually_hidden_from_conversation === true,
    search_result_groups: lenientList(searchGroupSchema, raw.search_result_groups),
    content_references: lenientList(referenceSchema, raw.content_references),
    writing_blocks: blocks?.success ? blocks.data : null,
    image_gen_title: textOrNull(raw.image_gen_title),
    finished_duration_sec: numberOrNull(raw.finished_duration_sec),
  };
}

const thoughtSchema = z
  .looseObject({})
  .transform((raw) => ({ summary: text(raw.summary), content: text(raw.content) }));

const contentSchema = z.looseObject({}).transform((raw) => ({
  content_type: text(raw.content_type),
  parts: Array.isArray(raw.parts) ? (raw.parts as unknown[]) : [],
  text: textOrNull(raw.text),
  language: textOrNull(raw.language),
  thoughts: lenientList(thoughtSchema, raw.thoughts),
}));

const messageSchema = z
  .looseObject({
    id: z.string(),
    author: z.looseObject({}).transform((raw) => ({
      role: text(raw.role),
      name: textOrNull(raw.name),
    })),
    content: contentSchema,
  })
  .transform((raw) => ({
    id: raw.id,
    author: raw.author,
    create_time: numberOrNull(raw.create_time),
    content: raw.content,
    metadata: readMetadata(raw.metadata),
    recipient: textOrNull(raw.recipient),
  }));

const nodeSchema = z
  .looseObject({ id: z.string(), message: messageSchema.nullish() })
  .transform((raw) => ({
    id: raw.id,
    parent: textOrNull(raw.parent),
    children: lenientList(z.string(), raw.children),
    message: raw.message ?? null,
  }));

export const conversationSchema = z
  .looseObject({ conversation_id: z.string(), mapping: z.record(z.string(), nodeSchema) })
  .transform((raw) => ({
    conversation_id: raw.conversation_id,
    title: textOrNull(raw.title),
    create_time: numberOrNull(raw.create_time),
    update_time: numberOrNull(raw.update_time),
    current_node: textOrNull(raw.current_node),
    gizmo_id: textOrNull(raw.gizmo_id),
    mapping: raw.mapping,
  }));

export type ChatItem = z.output<typeof chatItemSchema>;
export type ChatgptMessage = z.output<typeof messageSchema>;
export type ChatgptNode = z.output<typeof nodeSchema>;
export type ChatgptConversation = z.output<typeof conversationSchema>;
export type MessageMetadata = ChatgptMessage['metadata'];
export type SearchEntry = z.output<typeof searchEntrySchema>;
export type ContentReference = z.output<typeof referenceSchema>;
export type WritingBlock = z.output<typeof writingBlockSchema>;

/** A picture part of a message: an asset pointer with its type and size, when given. */
export interface ImagePart {
  pointer: string;
  mime: string | null;
  size: number | null;
}

export function imagePartsOf(parts: readonly unknown[]): ImagePart[] {
  return parts.flatMap((part) => {
    if (!isRecord(part) || part.content_type !== 'image_asset_pointer') return [];
    const pointer = text(part.asset_pointer);
    if (pointer === '') return [];
    return [{ pointer, mime: textOrNull(part.mime_type), size: numberOrNull(part.size_bytes) }];
  });
}
