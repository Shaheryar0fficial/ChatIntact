/**
 * What Grok's JSON answers contain. Only ids are required; every other field is read
 * defensively, so a changed optional field never hides a chat.
 */
import { z } from 'zod';

type Fields = Record<string, unknown>;

const recordOf = (value: unknown): Fields | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Fields) : null;

const textOf = (value: unknown): string => (typeof value === 'string' ? value : '');
const textOrNull = (value: unknown): string | null => (typeof value === 'string' ? value : null);
const flagOf = (value: unknown): boolean | null => (typeof value === 'boolean' ? value : null);
const sizeOf = (value: unknown): number | null => {
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
};
const stampOf = (value: unknown): number | null => {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return value;
};
const arrayOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const parseList = <T>(schema: z.ZodType<T>, value: unknown): T[] => {
  const list = z.array(schema).safeParse(value);
  return list.success ? list.data : [];
};

const conversationMetaSchema = z.looseObject({ conversationId: z.string() }).transform((raw) => ({
  conversationId: raw.conversationId,
  title: textOf(raw.title),
  createTime: textOrNull(raw.createTime),
  modifyTime: textOrNull(raw.modifyTime),
  workspaces: arrayOf(raw.workspaces),
}));

export const workspaceSchema = z.looseObject({ workspaceId: z.string() }).transform((raw) => ({
  workspaceId: raw.workspaceId,
  name: textOf(raw.name),
  createTime: textOrNull(raw.createTime),
  lastUseTime: textOrNull(raw.lastUseTime),
  instructions: textOrNull(raw.instructions),
  customInstructions: textOrNull(raw.customInstructions),
  customPersonality: textOrNull(raw.customPersonality),
  systemPrompt: textOrNull(raw.systemPrompt),
}));

const assetSchema = z.looseObject({ assetId: z.string() }).transform((raw) => ({
  assetId: raw.assetId,
  name: textOf(raw.name),
  mimeType: textOrNull(raw.mimeType),
  sizeBytes: sizeOf(raw.sizeBytes),
  key: textOf(raw.key),
  isDeleted: flagOf(raw.isDeleted),
}));

const responseNodeSchema = z.looseObject({ responseId: z.string() }).transform((raw) => ({
  responseId: raw.responseId,
  sender: textOf(raw.sender),
  parentResponseId: textOrNull(raw.parentResponseId),
}));

const agentSchema = z.looseObject({ id: z.string() }).transform((raw) => ({
  id: raw.id,
  name: textOf(raw.name),
  description: textOrNull(raw.description),
  createdAt: stampOf(raw.createdAt),
  updatedAt: stampOf(raw.updatedAt),
}));

const stepSchema = z.looseObject({}).transform((raw) => ({
  text: arrayOf(raw.text).filter((line): line is string => typeof line === 'string'),
  tags: arrayOf(raw.tags).filter((tag): tag is string => typeof tag === 'string'),
}));

const searchResultSchema = z.looseObject({}).transform((raw) => ({
  title: textOf(raw.title),
  url: textOf(raw.url),
}));

const fileMetaSchema = z.looseObject({}).transform((raw) => ({
  fileMetadataId: textOrNull(raw.fileMetadataId),
  fileUri: textOrNull(raw.fileUri),
  fileMimeType: textOrNull(raw.fileMimeType),
  fileName: textOf(raw.fileName),
}));

const fileAssetSchema = z.looseObject({}).transform((raw) => ({
  assetId: textOrNull(raw.assetId),
  key: textOrNull(raw.key),
  mimeType: textOrNull(raw.mimeType),
  name: textOf(raw.name),
  sizeBytes: sizeOf(raw.sizeBytes),
  isModelGenerated: flagOf(raw.isModelGenerated) === true,
}));

const responseSchema = z.looseObject({ responseId: z.string() }).transform((raw) => ({
  responseId: raw.responseId,
  parentResponseId: textOrNull(raw.parentResponseId),
  createTime: textOrNull(raw.createTime),
  model: textOrNull(raw.model),
  query: textOrNull(raw.query),
  thinkingStartTime: textOrNull(raw.thinkingStartTime),
  thinkingEndTime: textOrNull(raw.thinkingEndTime),
  sender: textOf(raw.sender),
  message: textOf(raw.message),
  steps: parseList(stepSchema, raw.steps),
  webSearchResults: parseList(searchResultSchema, raw.webSearchResults),
  citedWebSearchResults: parseList(searchResultSchema, raw.citedWebSearchResults),
  fileAttachmentsMetadata: parseList(fileMetaSchema, raw.fileAttachmentsMetadata),
  fileAttachmentAssetMetadata: parseList(fileAssetSchema, raw.fileAttachmentAssetMetadata),
  cardAttachmentsJson: parseList(z.string(), raw.cardAttachmentsJson),
}));

const transcriptEntrySchema = z
  .looseObject({
    id: z.union([z.string(), z.number()]).transform((value) => String(value)),
  })
  .transform((raw) => ({
    kind: textOf(raw.kind),
    id: raw.id,
    timestampMs: stampOf(raw.timestampMs),
    requestId: textOrNull(raw.requestId),
    role: textOrNull(raw.role),
    content: raw.content,
    isStreaming: flagOf(raw.isStreaming),
    message: recordOf(raw.message),
    respondedValue: raw.respondedValue,
    widgetSkipped: raw.widgetSkipped,
    event: recordOf(raw.event),
  }));

export const workspacePageSchema = z
  .looseObject({ workspaces: z.array(workspaceSchema) })
  .transform((raw) => ({
    workspaces: raw.workspaces,
    nextPageToken: textOrNull(raw.nextPageToken),
  }));

export const assetPageSchema = z
  .looseObject({ assets: z.array(assetSchema) })
  .transform((raw) => ({ assets: raw.assets, nextPageToken: textOrNull(raw.nextPageToken) }));

export const conversationPageSchema = z
  .looseObject({ conversations: z.array(conversationMetaSchema) })
  .transform((raw) => ({
    conversations: raw.conversations,
    nextPageToken: textOrNull(raw.nextPageToken),
  }));

export const conversationEnvelopeSchema = z
  .looseObject({ conversation: conversationMetaSchema })
  .transform((raw) => ({ conversation: raw.conversation }));

export const responseNodePageSchema = z
  .looseObject({ responseNodes: z.array(responseNodeSchema) })
  .transform((raw) => ({ responseNodes: raw.responseNodes }));

export const responsePageSchema = z
  .looseObject({ responses: z.array(responseSchema) })
  .transform((raw) => ({ responses: raw.responses }));

export const agentListSchema = z.array(agentSchema);

export const transcriptSchema = z
  .looseObject({ entries: z.array(transcriptEntrySchema) })
  .transform((raw) => ({ entries: raw.entries }));

export type ConversationMeta = z.infer<typeof conversationMetaSchema>;
export type Workspace = z.infer<typeof workspaceSchema>;
export type Asset = z.infer<typeof assetSchema>;
export type ResponseNode = z.infer<typeof responseNodeSchema>;
export type Response = z.infer<typeof responseSchema>;
export type Agent = z.infer<typeof agentSchema>;
export type TranscriptEntry = z.infer<typeof transcriptEntrySchema>;
