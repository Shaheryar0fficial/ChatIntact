import type { Conversation, ConversationList, ConversationOptions } from '../../model/conversation';
import type { Project, ProjectSummary } from '../../model/project';
import type { Attachment, Block, Branch, Message } from '../../model/conversation';
import { ChatNotFoundError, PlatformFormatError } from '../errors';
import { fetchJson, HttpError, type FetchLike } from '../../util/http';
import { secondsBetween } from '../../util/dates';

type Dict = Record<string, unknown>;
const PLATFORM = 'claude.ai';
const FIXED_ORIGIN = 'https://claude.ai';
const ROOT_PARENT = '00000000-0000-4000-8000-000000000000';

function isObj(v: unknown): v is Dict {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
function bad(where: string, detail: string): never {
  throw new PlatformFormatError(PLATFORM, where, detail);
}
function reqStr(obj: Dict, key: string, where: string): string {
  const v = obj[key];
  if (typeof v !== 'string') bad(`${where}.${key}`, 'expected string');
  return v;
}
function optStr(obj: Dict, key: string, where: string): string | undefined {
  const v = obj[key];
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'string') bad(`${where}.${key}`, 'expected string');
  return v;
}
function defStr(obj: Dict, key: string, def: string | null, where: string): string | null {
  const v = obj[key];
  if (v === undefined || v === null) return def;
  if (typeof v !== 'string') bad(`${where}.${key}`, 'expected string');
  return v;
}
function defEmptyStr(obj: Dict, key: string, where: string): string {
  const v = obj[key];
  if (v === undefined || v === null) return '';
  if (typeof v !== 'string') bad(`${where}.${key}`, 'expected string');
  return v;
}
function optNum(obj: Dict, key: string, where: string): number | undefined {
  const v = obj[key];
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'number') bad(`${where}.${key}`, 'expected number');
  return v;
}
function optBool(obj: Dict, key: string, where: string): boolean | undefined {
  const v = obj[key];
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'boolean') bad(`${where}.${key}`, 'expected boolean');
  return v;
}
function reqList(obj: Dict, key: string, where: string): unknown[] {
  const v = obj[key];
  if (!Array.isArray(v)) bad(`${where}.${key}`, 'expected list');
  const out: unknown[] = v;
  return out;
}
function optList(obj: Dict, key: string, where: string): unknown[] | undefined {
  const v = obj[key];
  if (v === undefined || v === null) return undefined;
  if (!Array.isArray(v)) bad(`${where}.${key}`, 'expected list');
  const out: unknown[] = v;
  return out;
}
function defList(obj: Dict, key: string, where: string): unknown[] {
  const v = obj[key];
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v)) bad(`${where}.${key}`, 'expected list');
  return v;
}
function reqObj(obj: Dict, key: string, where: string): Dict {
  const v = obj[key];
  if (!isObj(v)) bad(`${where}.${key}`, 'expected object');
  return v;
}
function optObj(obj: Dict, key: string, where: string): Dict | undefined {
  const v = obj[key];
  if (v === undefined || v === null) return undefined;
  if (!isObj(v)) bad(`${where}.${key}`, 'expected object');
  return v;
}

interface Org {
  uuid: string;
}
interface RawProject {
  uuid: string;
  name: string;
  description?: string;
  prompt_template?: string;
  created_at?: string;
  updated_at?: string;
  docs_count?: number;
  files_count?: number;
}
interface RawDoc {
  uuid: string;
  file_name: string;
  content: string;
}
interface RawProjectFile {
  file_uuid: string;
  file_name: string;
  size_bytes?: number;
}
interface RawListPage<T> {
  data: T[];
  more: boolean;
}
interface RawChatItem {
  uuid: string;
  name?: string;
  created_at?: string;
  updated_at?: string;
  projectName?: string;
  is_temporary?: boolean;
  workspace_session_id?: string;
}
interface RawContentBlock {
  type: string;
  [k: string]: unknown;
}
interface RawMessage {
  uuid: string;
  parent_message_uuid: string;
  sender: string;
  index: number | null;
  created_at: string | null;
  content: RawContentBlock[];
  files?: unknown[];
  attachments?: unknown[];
}
interface RawConversation {
  uuid: string;
  name: string;
  model?: string;
  created_at: string | null;
  updated_at: string | null;
  project_uuid?: string;
  current_leaf_message_uuid: string;
  chat_messages: RawMessage[];
}
interface RawArtifact {
  artifact_id: string;
  kind: string;
  url: string;
  title?: string;
}
interface RawFrameFile {
  path: string;
  contentType?: string;
}
interface RawFrame {
  ver: string;
  history: string[];
  files: RawFrameFile[];
  assetToken: string;
  title?: string;
}
interface SandboxMeta {
  path: string;
  size: number | null;
  content_type: string | null;
  created_at: string | null;
  filename: string | null;
}

function parseOrgList(value: unknown): Org[] {
  if (!Array.isArray(value)) bad('organizations', 'expected list');
  if (value.length < 1) bad('organizations', 'expected at least one item');
  return value.map((item, i) => {
    if (!isObj(item)) bad(`organizations.${i}`, 'expected object');
    return { uuid: reqStr(item, 'uuid', `organizations.${i}`) };
  });
}
function parseProject(value: unknown, where: string): RawProject {
  if (!isObj(value)) bad(where, 'expected object');
  const out: RawProject = {
    uuid: reqStr(value, 'uuid', where),
    name: reqStr(value, 'name', where),
  };
  const description = optStr(value, 'description', where);
  if (description !== undefined) out.description = description;
  const prompt_template = optStr(value, 'prompt_template', where);
  if (prompt_template !== undefined) out.prompt_template = prompt_template;
  const created_at = optStr(value, 'created_at', where);
  if (created_at !== undefined) out.created_at = created_at;
  const updated_at = optStr(value, 'updated_at', where);
  if (updated_at !== undefined) out.updated_at = updated_at;
  const docs_count = optNum(value, 'docs_count', where);
  if (docs_count !== undefined) out.docs_count = docs_count;
  const files_count = optNum(value, 'files_count', where);
  if (files_count !== undefined) out.files_count = files_count;
  return out;
}
function parseProjectList(value: unknown): RawListPage<RawProject> {
  const where = 'projects_v2';
  if (!isObj(value)) bad(where, 'expected object');
  const data = reqList(value, 'data', where).map((item, i) =>
    parseProject(item, `${where}.data.${i}`),
  );
  const hasMore = parseMore(value, where);
  return { data, more: hasMore };
}
function parseMore(obj: Dict, where: string): boolean {
  const top = obj['has_more'];
  if (top !== undefined) {
    if (typeof top !== 'boolean') bad(`${where}.has_more`, 'expected boolean');
    return top;
  }
  const pag = obj['pagination'];
  if (pag === undefined) return false;
  if (!isObj(pag)) bad(`${where}.pagination`, 'expected object');
  const hm = pag['has_more'];
  if (hm === undefined) return false;
  if (typeof hm !== 'boolean') bad(`${where}.pagination.has_more`, 'expected boolean');
  return hm;
}
function parseDocList(value: unknown): RawDoc[] {
  const where = 'project docs';
  if (!Array.isArray(value)) bad(where, 'expected list');
  return value.map((item, i) => {
    if (!isObj(item)) bad(`${where}.${i}`, 'expected object');
    return {
      uuid: reqStr(item, 'uuid', `${where}.${i}`),
      file_name: reqStr(item, 'file_name', `${where}.${i}`),
      content: reqStr(item, 'content', `${where}.${i}`),
    };
  });
}
function parseProjectFiles(value: unknown): RawProjectFile[] {
  const where = 'project files';
  if (!Array.isArray(value)) bad(where, 'expected list');
  return value.map((item, i) => {
    if (!isObj(item)) bad(`${where}.${i}`, 'expected object');
    const out: RawProjectFile = {
      file_uuid: reqStr(item, 'file_uuid', `${where}.${i}`),
      file_name: reqStr(item, 'file_name', `${where}.${i}`),
    };
    const size = optNum(item, 'size_bytes', `${where}.${i}`);
    if (size !== undefined) out.size_bytes = size;
    return out;
  });
}
function parseChatList(value: unknown, where: string): RawListPage<RawChatItem> {
  if (!isObj(value)) bad(where, 'expected object');
  const data = reqList(value, 'data', where).map((item, i) => {
    const w = `${where}.data.${i}`;
    if (!isObj(item)) bad(w, 'expected object');
    const uuid = reqStr(item, 'uuid', w);
    const name = optStr(item, 'name', w);
    const created_at = optStr(item, 'created_at', w);
    const updated_at = optStr(item, 'updated_at', w);
    const proj = item['project'];
    let projectName: string | undefined;
    if (proj !== undefined && proj !== null) {
      if (!isObj(proj)) bad(`${w}.project`, 'expected object');
      projectName = reqStr(proj, 'name', `${w}.project`);
    }
    const isTemp = optBool(item, 'is_temporary', w);
    const ws = optStr(item, 'workspace_session_id', w);
    const out: RawChatItem = { uuid };
    if (name !== undefined) out.name = name;
    if (created_at !== undefined) out.created_at = created_at;
    if (updated_at !== undefined) out.updated_at = updated_at;
    if (projectName !== undefined) out.projectName = projectName;
    if (isTemp !== undefined) out.is_temporary = isTemp;
    if (ws !== undefined) out.workspace_session_id = ws;
    return out;
  });
  return { data, more: parseMore(value, where) };
}
function parseMessage(value: unknown, where: string): RawMessage {
  if (!isObj(value)) bad(where, 'expected object');
  const uuid = reqStr(value, 'uuid', where);
  const parent_message_uuid =
    defStr(value, 'parent_message_uuid', ROOT_PARENT, where) ?? ROOT_PARENT;
  const sender = defEmptyStr(value, 'sender', where);
  const indexVal = value['index'];
  let index: number | null;
  if (indexVal === undefined || indexVal === null) index = null;
  else if (typeof indexVal === 'number') index = indexVal;
  else bad(`${where}.index`, 'expected number');
  const created_at = defStr(value, 'created_at', null, where);
  const contentRaw = defList(value, 'content', where);
  const content: RawContentBlock[] = contentRaw.map((c, i) => {
    const w = `${where}.content.${i}`;
    if (!isObj(c)) bad(w, 'expected object');
    const type = reqStr(c, 'type', w);
    const block: RawContentBlock = { ...c, type };
    return block;
  });
  const files = optList(value, 'files', where);
  const attachments = optList(value, 'attachments', where);
  const out: RawMessage = {
    uuid,
    parent_message_uuid,
    sender,
    index,
    created_at,
    content,
  };
  if (files !== undefined) out.files = files;
  if (attachments !== undefined) out.attachments = attachments;
  return out;
}
function parseConversation(value: unknown): RawConversation {
  const where = 'conversation';
  if (!isObj(value)) bad(where, 'expected object');
  const uuid = reqStr(value, 'uuid', where);
  const name = defEmptyStr(value, 'name', where);
  const model = optStr(value, 'model', where);
  const created_at = defStr(value, 'created_at', null, where);
  const updated_at = defStr(value, 'updated_at', null, where);
  const project_uuid = optStr(value, 'project_uuid', where);
  const current_leaf_message_uuid = defEmptyStr(value, 'current_leaf_message_uuid', where);
  const msgsRaw = reqList(value, 'chat_messages', where);
  const messages = msgsRaw.map((m, i) => {
    const msg = parseMessage(m, `${where}.chat_messages.${i}`);
    if (msg.index === null) msg.index = i;
    return msg;
  });
  const out: RawConversation = {
    uuid,
    name,
    created_at,
    updated_at,
    current_leaf_message_uuid,
    chat_messages: messages,
  };
  if (model !== undefined) out.model = model;
  if (project_uuid !== undefined) out.project_uuid = project_uuid;
  return out;
}
function parseSession(value: unknown): RawArtifact[] {
  const where = 'session';
  if (!isObj(value)) bad(where, 'expected object');
  const rs = reqObj(value, 'response_shape', where);
  const ext = optObj(rs, 'external_metadata', `${where}.response_shape`);
  if (!ext) return [];
  const arts = optList(ext, 'artifacts', `${where}.response_shape.external_metadata`);
  if (!arts) return [];
  return arts.map((a, i) => {
    const w = `${where}.response_shape.external_metadata.artifacts.${i}`;
    if (!isObj(a)) bad(w, 'expected object');
    const out: RawArtifact = {
      artifact_id: reqStr(a, 'artifact_id', w),
      kind: reqStr(a, 'kind', w),
      url: reqStr(a, 'url', w),
    };
    const title = optStr(a, 'title', w);
    if (title !== undefined) out.title = title;
    return out;
  });
}
function parseFrame(value: unknown): RawFrame {
  const where = 'frame';
  if (!isObj(value)) bad(where, 'expected object');
  const ver = reqStr(value, 'ver', where);
  const history = reqList(value, 'history', where).map((h, i) => {
    if (typeof h !== 'string') bad(`${where}.history.${i}`, 'expected string');
    return h;
  });
  const filesRaw = value['files'];
  let files: RawFrameFile[] = [];
  if (filesRaw === undefined || filesRaw === null) files = [];
  else if (Array.isArray(filesRaw)) {
    files = filesRaw.map((f, i) => {
      const w = `${where}.files.${i}`;
      if (!isObj(f)) bad(w, 'expected object');
      const out: RawFrameFile = { path: reqStr(f, 'path', w) };
      const ct = optStr(f, 'contentType', w);
      if (ct !== undefined) out.contentType = ct;
      return out;
    });
  } else bad(`${where}.files`, 'expected list');
  const assetToken = reqStr(value, 'assetToken', where);
  const title = optStr(value, 'title', where);
  const out: RawFrame = { ver, history, files, assetToken };
  if (title !== undefined) out.title = title;
  return out;
}
function parseSandboxList(value: unknown): SandboxMeta[] {
  const where = 'list-files';
  if (!isObj(value)) bad(where, 'expected object');
  const meta = value['files_metadata'];
  if (meta !== undefined && meta !== null) {
    if (!Array.isArray(meta)) bad(`${where}.files_metadata`, 'expected list');
    return meta.map((m, i) => {
      const w = `${where}.files_metadata.${i}`;
      if (!isObj(m)) bad(w, 'expected object');
      const path = reqStr(m, 'path', w);
      const sizeVal = m['size'];
      const size = typeof sizeVal === 'number' ? sizeVal : null;
      const ct = typeof m['content_type'] === 'string' ? m['content_type'] : null;
      const ca = typeof m['created_at'] === 'string' ? m['created_at'] : null;
      const cm = isObj(m['custom_metadata']) ? m['custom_metadata'] : null;
      const filename = cm && typeof cm['filename'] === 'string' ? cm['filename'] : null;
      return { path, size, content_type: ct, created_at: ca, filename };
    });
  }
  const files = value['files'];
  if (Array.isArray(files) && files.every((f) => typeof f === 'string')) {
    return files.map((p) => ({
      path: p,
      size: null,
      content_type: null,
      created_at: null,
      filename: null,
    }));
  }
  return [];
}

function uuidInPath(pathname: string, prefix: string): string | null {
  const re = new RegExp(
    `^${prefix}([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})(?:/|$)`,
  );
  const m = pathname.match(re);
  return m && m[1] ? m[1].toLowerCase() : null;
}

function chatUrl(origin: string, id: string): string {
  return `${origin}/chat/${id}`;
}
function projectUrl(origin: string, id: string): string {
  return `${origin}/project/${id}`;
}
function fileUrl(origin: string, org: string, uuid: string): string {
  return `${origin}/api/organizations/${org}/files/${uuid}/contents`;
}

function toSummary(
  item: RawChatItem,
  origin: string,
  projectName?: string,
): ConversationList['conversations'][number] {
  const out: ConversationList['conversations'][number] = {
    id: item.uuid,
    platform: 'claude',
    title: item.name ?? '',
    createdAt: item.created_at ?? null,
    updatedAt: item.updated_at ?? null,
    url: chatUrl(origin, item.uuid),
  };
  const p = item.projectName && item.projectName !== '' ? item.projectName : projectName;
  if (p && p !== '') out.project = p;
  return out;
}

function projectSummary(p: RawProject, origin: string): ProjectSummary {
  const out: ProjectSummary = {
    id: p.uuid,
    platform: 'claude',
    name: p.name,
    description: p.description ?? '',
    createdAt: p.created_at ?? null,
    updatedAt: p.updated_at ?? null,
    url: projectUrl(origin, p.uuid),
  };
  if (
    (p.docs_count !== undefined && p.docs_count !== null) ||
    (p.files_count !== undefined && p.files_count !== null)
  ) {
    out.knowledgeCount = (p.docs_count ?? 0) + (p.files_count ?? 0);
  }
  return out;
}

function isSpaceOnly(s: string): boolean {
  return s.trim().length === 0;
}

function fileNamePart(path: string): string {
  const i = path.lastIndexOf('/');
  const name = i >= 0 ? path.slice(i + 1) : path;
  return name === '' ? path : name;
}

function looseName(name: string): string {
  return name
    .normalize('NFC')
    .replace(/[^\p{L}\p{N}]/gu, '')
    .toLowerCase();
}

function sandboxFileUrl(origin: string, org: string, conversationId: string, path: string): string {
  const q = new URLSearchParams();
  q.set('path', path);
  return `${origin}/api/organizations/${org}/conversations/${conversationId}/wiggle/download-file?${q.toString()}`;
}

function parseTime(value: string | null | undefined): number {
  if (!value) return NaN;
  const t = Date.parse(value);
  return Number.isFinite(t) ? t : NaN;
}

function messageAt(
  messages: Message[],
  role: 'user' | 'assistant',
  at: string | null | undefined,
): Message | null {
  if (messages.length === 0) return null;
  const own = messages.filter((m) => m.role === role);
  const time = parseTime(at);
  if (!Number.isFinite(time)) {
    if (own.length > 0) return own[own.length - 1] ?? null;
    return messages[messages.length - 1] ?? null;
  }
  for (let i = own.length - 1; i >= 0; i--) {
    const item = own[i];
    if (!item) continue;
    const mt = parseTime(item.createdAt);
    if (Number.isFinite(mt) && mt <= time) return item;
  }
  if (own.length > 0) return own[0] ?? null;
  return messages[messages.length - 1] ?? null;
}

function slugify(text: string): string {
  const n = text.normalize('NFC').toLowerCase();
  let out = n.replace(/[^\p{L}\p{N}]+/gu, '-');
  out = out.replace(/^-+|-+$/g, '');
  out = out.slice(0, 60);
  out = out.replace(/-+$/g, '');
  return out === '' ? 'artifact' : out;
}

function pathExt(path: string): string {
  const name = fileNamePart(path);
  const dot = name.lastIndexOf('.');
  if (dot > 0) return name.slice(dot);
  return '';
}
function stemOf(path: string): string {
  const name = fileNamePart(path);
  const dot = name.lastIndexOf('.');
  if (dot > 0) return name.slice(0, dot);
  return name;
}

function artifactFileName(opts: {
  title: string | null;
  sandboxPath: string;
  filePath: string | null;
  isMainFile: boolean;
  version: number | null;
}): string {
  const base = 'artifact-' + slugify(opts.title !== null ? opts.title : stemOf(opts.sandboxPath));
  const suffix = opts.version !== null ? `-v${opts.version}` : '';
  if (opts.isMainFile || opts.filePath === null) {
    const ext =
      opts.filePath !== null && pathExt(opts.filePath) !== ''
        ? pathExt(opts.filePath)
        : pathExt(opts.sandboxPath);
    return base + suffix + ext;
  }
  const fp = opts.filePath.replace(/\//g, '-');
  return base + suffix + '-' + fp;
}

function isTextContentType(type: string | null | undefined): boolean {
  if (type === null || type === undefined) return true;
  if (type === '') return false;
  const t = type.toLowerCase();
  if (t.startsWith('text/')) return true;
  for (const needle of [
    'json',
    'xml',
    'javascript',
    'ecmascript',
    'svg',
    'markdown',
    'yaml',
    'csv',
  ]) {
    if (t.includes(needle)) return true;
  }
  return false;
}

function makeConnectBody(conversationId: string, timeZone: string): Uint8Array {
  const enc = (s: string) => new TextEncoder().encode(s);
  const varint = (n: number): number[] => {
    const out: number[] = [];
    let v = n >>> 0;
    while (v > 0x7f) {
      out.push((v & 0x7f) | 0x80);
      v = Math.floor(v / 128);
    }
    out.push(v);
    return out;
  };
  const strField = (field: number, s: string): number[] => {
    const b = enc(s);
    return [(field << 3) + 2, ...varint(b.length), ...Array.from(b)];
  };
  const msg: number[] = [];
  msg.push(...strField(1, conversationId));
  msg.push(0x18, 0x01);
  msg.push(0x22, 0x02, 0x30, 0x01);
  msg.push(...strField(5, 'en-US'));
  msg.push(0x30, 0x01);
  msg.push(...strField(8, timeZone || 'UTC'));
  const frame = new Uint8Array(5 + msg.length);
  frame[0] = 0;
  const len = msg.length;
  frame[1] = (len >>> 24) & 0xff;
  frame[2] = (len >>> 16) & 0xff;
  frame[3] = (len >>> 8) & 0xff;
  frame[4] = len & 0xff;
  for (let i = 0; i < msg.length; i++) frame[5 + i] = msg[i]!;
  return frame;
}

async function readConnectFrames(
  body: ReadableStream<Uint8Array>,
  idleMs = 1500,
  maxMs = 20000,
): Promise<Uint8Array[]> {
  const reader = body.getReader();
  const kept: Uint8Array[] = [];
  let buf = new Uint8Array(0);
  const started = Date.now();
  let gotFirst = false;
  const append = (chunk: Uint8Array) => {
    const next = new Uint8Array(buf.length + chunk.length);
    next.set(buf, 0);
    next.set(chunk, buf.length);
    buf = next;
  };
  const take = (n: number): Uint8Array => {
    const out = buf.slice(0, n);
    buf = buf.slice(n);
    return out;
  };
  try {
    while (true) {
      let progressed = false;
      while (buf.length >= 5) {
        const flags = buf[0]!;
        const len =
          (((buf[1] ?? 0) << 24) | ((buf[2] ?? 0) << 16) | ((buf[3] ?? 0) << 8) | (buf[4] ?? 0)) >>>
          0;
        if (buf.length < 5 + len) break;
        take(5);
        const payload = take(len);
        progressed = true;
        if ((flags & 2) !== 0) return kept;
        if (len > 4) {
          kept.push(payload);
          gotFirst = true;
        }
      }
      if (progressed) continue;
      const now = Date.now();
      const elapsed = now - started;
      if (elapsed >= maxMs) break;
      const wait = gotFirst ? Math.min(idleMs, maxMs - elapsed) : maxMs - elapsed;
      if (wait <= 0) break;
      const chunk = await new Promise<{ done: true } | { done: false; value: Uint8Array }>(
        (resolve) => {
          const t = setTimeout(() => resolve({ done: true }), wait);
          reader
            .read()
            .then((r) => {
              clearTimeout(t);
              if (r.done) resolve({ done: true });
              else resolve({ done: false, value: r.value });
            })
            .catch(() => {
              clearTimeout(t);
              resolve({ done: true });
            });
        },
      );
      if (chunk.done) break;
      append(chunk.value);
    }
  } finally {
    try {
      await reader.cancel();
    } catch {
      /* ignore */
    }
  }
  return kept;
}

function readVarint(bytes: Uint8Array, pos: number): { value: number; next: number } | null {
  let result = 0;
  let shift = 0;
  for (let i = 0; i < 10; i++) {
    const p = pos + i;
    if (p >= bytes.length) return null;
    const b = bytes[p]!;
    result += (b & 0x7f) * Math.pow(2, shift);
    if ((b & 0x80) === 0) return { value: result, next: p + 1 };
    shift += 7;
  }
  return null;
}

function parseProtoFields(bytes: Uint8Array): Array<{ field: number; bytes: Uint8Array }> | null {
  const out: Array<{ field: number; bytes: Uint8Array }> = [];
  let pos = 0;
  while (pos < bytes.length) {
    const tag = readVarint(bytes, pos);
    if (!tag) return null;
    const field = Math.floor(tag.value / 8);
    const wire = tag.value % 8;
    if (field === 0) return null;
    pos = tag.next;
    if (wire === 0) {
      const v = readVarint(bytes, pos);
      if (!v) return null;
      pos = v.next;
    } else if (wire === 1) {
      if (pos + 8 > bytes.length) return null;
      pos += 8;
    } else if (wire === 5) {
      if (pos + 4 > bytes.length) return null;
      pos += 4;
    } else if (wire === 2) {
      const len = readVarint(bytes, pos);
      if (!len) return null;
      pos = len.next;
      if (pos + len.value > bytes.length) return null;
      out.push({ field, bytes: bytes.slice(pos, pos + len.value) });
      pos += len.value;
    } else {
      return null;
    }
  }
  return out;
}

function decodeUtf8(bytes: Uint8Array): string | null {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

function isCleanPath(text: string): boolean {
  if (!text.startsWith('/mnt/user-data/')) return false;
  if (text.length <= 15) return false;
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) < 32) return false;
  }
  return true;
}

function walkTimeline(
  bytes: Uint8Array,
  size: number,
  depth: number,
  copies: Map<string, string[]>,
  unavailable: Map<string, string>,
): { paths: string[]; copyIds: string[] } {
  const fields = parseProtoFields(bytes);
  if (fields === null) return { paths: [], copyIds: [] };
  const paths: string[] = [];
  const copyIds: string[] = [];
  let note: string | undefined;
  let sandboxPath: string | undefined;
  for (const f of fields) {
    const text = f.bytes.length < 2048 ? decodeUtf8(f.bytes) : null;
    if (text !== null && isCleanPath(text)) {
      paths.push(text);
      continue;
    }
    if (text !== null) {
      const mCopy = text.match(
        /^\/api\/organizations\/[0-9a-f-]{36}\/files\/([0-9a-f-]{36})\/contents$/,
      );
      if (mCopy && mCopy[1]) {
        copyIds.push(mCopy[1]);
        continue;
      }
      const mDl = text.match(
        /^\/api\/organizations\/[0-9a-f-]{36}\/conversations\/[0-9a-f-]{36}\/wiggle\/download-file\?path=([A-Za-z0-9%._~!*'()-]+)$/,
      );
      if (mDl && mDl[1]) {
        try {
          sandboxPath = decodeURIComponent(mDl[1]);
        } catch {
          sandboxPath = mDl[1];
        }
        continue;
      }
    }
    if (f.field === 27 && text !== null && text !== '') {
      note = text;
      // falls through to step 6
    }
    if (depth < 48 && f.bytes.length > 1) {
      const innerFields = parseProtoFields(f.bytes);
      if (innerFields !== null && innerFields.length > 0) {
        const inner = walkTimeline(f.bytes, f.bytes.length, depth + 1, copies, unavailable);
        for (const p of inner.paths) paths.push(p);
        for (const c of inner.copyIds) copyIds.push(c);
      }
    }
  }
  const uniquePaths: string[] = [];
  const seen = new Set<string>();
  for (const p of paths) {
    if (!seen.has(p)) {
      seen.add(p);
      uniquePaths.push(p);
    }
  }
  const record = size <= 4096 && uniquePaths.length === 1 ? uniquePaths[0] : undefined;
  if (note !== undefined) {
    const target = record ?? sandboxPath;
    if (target !== undefined && !unavailable.has(target)) unavailable.set(target, note);
  }
  if (record !== undefined && copyIds.length > 0) {
    const list = copies.get(record) ?? [];
    for (const c of copyIds) {
      if (!list.includes(c)) list.push(c);
    }
    copies.set(record, list);
    return { paths: [], copyIds: [] };
  }
  return { paths: uniquePaths, copyIds };
}

function timelineFiles(frames: Uint8Array[]): {
  copies: Map<string, string[]>;
  unavailable: Map<string, string>;
} {
  const copies = new Map<string, string[]>();
  const unavailable = new Map<string, string>();
  for (const frame of frames) {
    const fields = parseProtoFields(frame);
    if (fields === null) continue;
    walkTimeline(frame, frame.length, 0, copies, unavailable);
  }
  return { copies, unavailable };
}

interface FileEntry {
  file_uuid: string;
  file_name: string;
  file_kind: string;
  size_bytes?: number;
}
interface LegacyAttachment {
  id: string;
  file_name?: string;
  file_type?: string;
  extracted_content?: string;
  file_size?: number;
}

function parseFileEntry(value: unknown): FileEntry | null {
  if (!isObj(value)) return null;
  const id = value['file_uuid'];
  const name = value['file_name'];
  const kind = value['file_kind'];
  if (typeof id !== 'string' || typeof name !== 'string' || typeof kind !== 'string') return null;
  const size = value['size_bytes'];
  if (size !== undefined && typeof size !== 'number') return null;
  const out: FileEntry = { file_uuid: id, file_name: name, file_kind: kind };
  if (typeof size === 'number') out.size_bytes = size;
  return out;
}
function parseLegacyAttachment(value: unknown): LegacyAttachment | null {
  if (!isObj(value)) return null;
  const id = value['id'];
  if (typeof id !== 'string') return null;
  const fn = value['file_name'];
  const ft = value['file_type'];
  const ec = value['extracted_content'];
  const fs = value['file_size'];
  if (fn !== undefined && typeof fn !== 'string') return null;
  if (ft !== undefined && typeof ft !== 'string') return null;
  if (ec !== undefined && typeof ec !== 'string') return null;
  if (fs !== undefined && typeof fs !== 'number') return null;
  const out: LegacyAttachment = { id };
  if (typeof fn === 'string') out.file_name = fn;
  if (typeof ft === 'string') out.file_type = ft;
  if (typeof ec === 'string') out.extracted_content = ec;
  if (typeof fs === 'number') out.file_size = fs;
  return out;
}

function normalizeMessage(
  raw: RawMessage,
  msgIndex: number,
  conv: RawConversation,
  origin: string,
  org: string,
): Message | null {
  if (raw.sender !== 'human' && raw.sender !== 'assistant') return null;
  // drop if has at least one content block and every block is tool_use or tool_result with name prepare_session
  if (raw.content.length > 0) {
    const allPrep = raw.content.every((b) => {
      const t = b.type;
      if (t !== 'tool_use' && t !== 'tool_result') return false;
      const name = b['name'];
      return name === 'prepare_session';
    });
    if (allPrep) return null;
  }
  const attachments: Attachment[] = [];
  const seenAtt = new Set<string>();
  const addAtt = (a: Attachment) => {
    if (seenAtt.has(a.id)) return;
    seenAtt.add(a.id);
    attachments.push(a);
  };

  for (const f of raw.files ?? []) {
    const fe = parseFileEntry(f);
    if (!fe) continue;
    const att: Attachment = {
      id: fe.file_uuid,
      name: fe.file_name,
      origin: fe.file_kind === 'image' ? 'image' : 'user-upload',
      source: { kind: 'url', url: fileUrl(origin, org, fe.file_uuid) },
    };
    if (fe.size_bytes !== undefined) att.size = fe.size_bytes;
    addAtt(att);
  }
  for (const a of raw.attachments ?? []) {
    const la = parseLegacyAttachment(a);
    if (!la) continue;
    const att: Attachment = {
      id: la.id,
      name: la.file_name && la.file_name !== '' ? la.file_name : 'pasted-text',
      origin: 'user-upload',
      source:
        la.extracted_content !== undefined
          ? { kind: 'text', text: la.extracted_content, mime: 'text/plain' }
          : null,
      note: 'extracted-text-only',
    };
    if (la.file_size !== undefined) att.size = la.file_size;
    addAtt(att);
  }

  const blocks: Block[] = [];
  const toolCalls = new Map<
    string,
    Extract<Block, { type: 'tool-call' }> | Extract<Block, { type: 'web-search' }>
  >();
  for (let i = 0; i < raw.content.length; i++) {
    const item = raw.content[i]!;
    const where = `chat_messages[${msgIndex}].content[${i}]`;
    try {
      convertBlock(item, where, conv, origin, org, blocks, toolCalls, addAtt);
    } catch (e) {
      if (e instanceof PlatformFormatError) {
        blocks.push({ type: 'unreadable', kind: item.type });
        console.warn('[chatintact] Unreadable block', e.message);
        continue;
      }
      throw e;
    }
  }

  return {
    id: raw.uuid,
    role: raw.sender === 'human' ? 'user' : 'assistant',
    createdAt: raw.created_at,
    blocks,
    attachments,
  };
}

function requireContentBlockShape(item: RawContentBlock, where: string): void {
  // validate by type-specific required fields by attempting reads that throw
  const t = item.type;
  if (t === 'text') {
    const v = item['text'];
    if (v !== undefined && v !== null && typeof v !== 'string')
      bad(`${where}.text`, 'expected string');
    return;
  }
  if (t === 'thinking') {
    const v = item['thinking'];
    if (v !== undefined && v !== null && typeof v !== 'string')
      bad(`${where}.thinking`, 'expected string');
    for (const k of ['start_timestamp', 'stop_timestamp']) {
      const s = item[k];
      if (s !== undefined && s !== null && typeof s !== 'string')
        bad(`${where}.${k}`, 'expected string');
    }
    return;
  }
  if (t === 'tool_use') {
    reqStr(item, 'id', where);
    reqStr(item, 'name', where);
    if (!('input' in item)) bad(`${where}.input`, 'expected value');
    const msg = item['message'];
    if (msg !== undefined && msg !== null && typeof msg !== 'string')
      bad(`${where}.message`, 'expected string');
    return;
  }
  if (t === 'tool_result') {
    reqStr(item, 'tool_use_id', where);
    const name = item['name'];
    if (name !== undefined && name !== null && typeof name !== 'string')
      bad(`${where}.name`, 'expected string');
    const c = item['content'];
    if (c === undefined || c === null) {
      // ok
    } else if (typeof c === 'string') {
      // ok
    } else if (Array.isArray(c)) {
      for (let j = 0; j < c.length; j++) {
        const part: unknown = c[j];
        if (!isObj(part)) bad(`${where}.content.${j}`, 'expected object');
        reqStr(part, 'type', `${where}.content.${j}`);
      }
    } else {
      bad(`${where}.content`, 'expected list or string');
    }
    const ie = item['is_error'];
    if (ie !== undefined && ie !== null && typeof ie !== 'boolean')
      bad(`${where}.is_error`, 'expected boolean');
    const fd = item['file_deliveries'];
    if (fd !== undefined && fd !== null) {
      if (!Array.isArray(fd)) bad(`${where}.file_deliveries`, 'expected list');
      for (let j = 0; j < fd.length; j++) {
        const d: unknown = fd[j];
        if (!isObj(d)) bad(`${where}.file_deliveries.${j}`, 'expected object');
        reqStr(d, 'file_uuid', `${where}.file_deliveries.${j}`);
        reqStr(d, 'path', `${where}.file_deliveries.${j}`);
      }
    }
    return;
  }
  // other types: no validation
}

function convertBlock(
  item: RawContentBlock,
  where: string,
  conv: RawConversation,
  origin: string,
  org: string,
  blocks: Block[],
  toolCalls: Map<
    string,
    Extract<Block, { type: 'tool-call' }> | Extract<Block, { type: 'web-search' }>
  >,
  addAtt: (a: Attachment) => void,
): void {
  requireContentBlockShape(item, where);
  const t = item.type;
  if (t === 'text') {
    const text = typeof item['text'] === 'string' ? item['text'] : '';
    if (!isSpaceOnly(text)) blocks.push({ type: 'text', markdown: text });
    return;
  }
  if (t === 'thinking') {
    const thinking = typeof item['thinking'] === 'string' ? item['thinking'] : '';
    if (!isSpaceOnly(thinking)) {
      const start = typeof item['start_timestamp'] === 'string' ? item['start_timestamp'] : null;
      const stop = typeof item['stop_timestamp'] === 'string' ? item['stop_timestamp'] : null;
      const secs = secondsBetween(start, stop);
      if (secs !== undefined) {
        blocks.push({ type: 'thinking', markdown: thinking, seconds: secs });
      } else {
        blocks.push({ type: 'thinking', markdown: thinking });
      }
    }
    return;
  }
  if (t === 'tool_use') {
    const name = reqStr(item, 'name', where);
    const id = reqStr(item, 'id', where);
    if (name === 'web_search' || name === 'WebSearch') {
      const input = item['input'];
      let query = '';
      if (isObj(input) && typeof input['query'] === 'string') query = input['query'];
      const block: Extract<Block, { type: 'web-search' }> = {
        type: 'web-search',
        query,
        results: [],
      };
      blocks.push(block);
      toolCalls.set(id, block);
      return;
    }
    const block: Extract<Block, { type: 'tool-call' }> = { type: 'tool-call', name };
    const msg = item['message'];
    if (typeof msg === 'string' && msg !== '') block.label = msg;
    const input = item['input'];
    if (input === null || input === undefined) {
      // nothing
    } else if (typeof input === 'string') {
      block.input = input;
    } else {
      block.input = JSON.stringify(input, null, 2);
    }
    blocks.push(block);
    toolCalls.set(id, block);
    return;
  }
  if (t === 'tool_result') {
    const toolUseId = reqStr(item, 'tool_use_id', where);
    const target = toolCalls.get(toolUseId);
    const content = item['content'];
    if (target) {
      if (target.type === 'web-search') {
        if (Array.isArray(content)) {
          for (const part of content) {
            if (!isObj(part)) continue;
            if (
              part['type'] === 'knowledge' &&
              typeof part['title'] === 'string' &&
              typeof part['url'] === 'string'
            ) {
              target.results.push({ title: part['title'], url: part['url'] });
            }
          }
        }
      } else {
        const texts: string[] = [];
        if (Array.isArray(content)) {
          for (const part of content) {
            if (!isObj(part)) continue;
            if (
              part['type'] === 'text' &&
              typeof part['text'] === 'string' &&
              part['text'] !== ''
            ) {
              texts.push(part['text']);
            }
          }
        } else if (typeof content === 'string') {
          if (content !== '') texts.push(content);
        }
        if (texts.length > 0) target.output = texts.join('\n');
        if (item['is_error'] === true) target.isError = true;
      }
    }
    // file_deliveries
    const fd = item['file_deliveries'];
    if (Array.isArray(fd)) {
      for (const d of fd) {
        if (!isObj(d)) continue;
        const fu = d['file_uuid'];
        const p = d['path'];
        if (typeof fu !== 'string' || typeof p !== 'string') continue;
        addAtt({
          id: fu,
          name: fileNamePart(p),
          origin: 'model-generated',
          source: { kind: 'url', url: fileUrl(origin, org, fu) },
        });
      }
    }
    // present_files
    if (item['name'] === 'present_files' && Array.isArray(content)) {
      for (let j = 0; j < content.length; j++) {
        const part: unknown = content[j];
        if (!isObj(part)) continue;
        if (part['type'] !== 'local_resource') continue;
        const pw = `${where}.content.${j}`;
        const filePath = reqStr(part, 'file_path', pw);
        const mime = optStr(part, 'mime_type', pw);
        optStr(part, 'name', pw);
        const q = new URLSearchParams();
        q.set('path', filePath);
        const url = `${origin}/api/organizations/${org}/conversations/${conv.uuid}/wiggle/download-file?${q.toString()}`;
        const att: Attachment = {
          id: `${conv.uuid}:${filePath}`,
          name: fileNamePart(filePath),
          origin: 'model-generated',
          source: { kind: 'url', url },
        };
        if (mime && mime !== '') att.mime = mime;
        addAtt(att);
      }
    }
    return;
  }
  // other types ignored
}

function normalizeConversation(
  raw: RawConversation,
  origin: string,
  org: string,
  projectName?: string,
): Conversation {
  // Build index by uuid (later wins)
  const byId = new Map<string, RawMessage>();
  for (const m of raw.chat_messages) byId.set(m.uuid, m);

  const leaf = pickLeaf(raw, byId);
  const activePath = leaf ? pathToLeaf(leaf, byId) : [];
  const visible: Message[] = [];
  const emitted = new Set<string>();
  for (let i = 0; i < activePath.length; i++) {
    const rm = activePath[i]!;
    const msg = normalizeMessage(rm, raw.chat_messages.indexOf(rm), raw, origin, org);
    emitted.add(rm.uuid);
    if (msg) visible.push(msg);
  }

  // branches
  const branches: Branch[] = [];
  const leaves = raw.chat_messages.filter(
    (m) => !raw.chat_messages.some((o) => o.parent_message_uuid === m.uuid),
  );
  // stable sort by index
  const sortedLeaves = leaves.slice().sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
  const visibleLeafId = leaf ? leaf.uuid : null;
  for (const l of sortedLeaves) {
    if (l.uuid === visibleLeafId) continue;
    const path = pathToLeaf(l, byId);
    let fork = -1;
    for (let i = path.length - 1; i >= 0; i--) {
      const p = path[i]!;
      if (emitted.has(p.uuid)) {
        fork = i;
        break;
      }
    }
    const rest = path.slice(fork + 1);
    for (const rm of rest) emitted.add(rm.uuid);
    const msgs: Message[] = [];
    for (const rm of rest) {
      const msg = normalizeMessage(rm, raw.chat_messages.indexOf(rm), raw, origin, org);
      if (msg) msgs.push(msg);
    }
    if (msgs.length === 0) continue;
    const forkAfterMessageId = fork >= 0 ? path[fork]!.uuid : null;
    branches.push({ forkAfterMessageId, messages: msgs });
  }

  const conv: Conversation = {
    id: raw.uuid,
    platform: 'claude',
    title: raw.name,
    createdAt: raw.created_at ?? null,
    updatedAt: raw.updated_at ?? null,
    url: `${origin}/chat/${raw.uuid}`,
    messages: visible,
    branches,
  };
  if (raw.model && raw.model !== '') conv.model = raw.model;
  if (projectName && projectName !== '') conv.project = projectName;
  return conv;
}

function pickLeaf(raw: RawConversation, byId: Map<string, RawMessage>): RawMessage | null {
  if (raw.chat_messages.length === 0) return null;
  if (raw.current_leaf_message_uuid && byId.has(raw.current_leaf_message_uuid)) {
    return byId.get(raw.current_leaf_message_uuid)!;
  }
  let best: RawMessage = raw.chat_messages[0]!;
  for (const m of raw.chat_messages) {
    if ((m.index ?? 0) > (best.index ?? 0)) best = m;
  }
  return best;
}

function pathToLeaf(leaf: RawMessage, byId: Map<string, RawMessage>): RawMessage[] {
  const out: RawMessage[] = [];
  const seen = new Set<string>();
  let cur: RawMessage | undefined = leaf;
  while (cur && !seen.has(cur.uuid)) {
    seen.add(cur.uuid);
    out.push(cur);
    const parent = cur.parent_message_uuid;
    if (!parent) break;
    cur = byId.get(parent);
  }
  out.reverse();
  return out;
}

interface Publication {
  messageId: string;
  filePath: string;
  url: string | null;
  versionId: string | null;
  content: string | null;
}

function findPublications(raw: RawConversation): Publication[] {
  // visible path raw messages
  const byId = new Map<string, RawMessage>();
  for (const m of raw.chat_messages) byId.set(m.uuid, m);
  const leaf = pickLeaf(raw, byId);
  const path = leaf ? pathToLeaf(leaf, byId) : [];
  const files = new Map<string, string | null>();
  const pending = new Map<string, { messageId: string; filePath: string }>();
  const pubs: Publication[] = [];

  for (const msg of path) {
    for (const block of msg.content) {
      const name = typeof block['name'] === 'string' ? block['name'] : '';
      const type = block.type;
      if (type === 'tool_use' && (name === 'Write' || name === 'create_file')) {
        const input = isObj(block['input']) ? block['input'] : {};
        const pathVal =
          typeof input['file_path'] === 'string'
            ? input['file_path']
            : typeof input['path'] === 'string'
              ? input['path']
              : undefined;
        const content =
          typeof input['content'] === 'string'
            ? input['content']
            : typeof input['file_text'] === 'string'
              ? input['file_text']
              : undefined;
        if (pathVal !== undefined && content !== undefined) files.set(pathVal, content);
        continue;
      }
      if (type === 'tool_use' && (name === 'Edit' || name === 'str_replace')) {
        const input = isObj(block['input']) ? block['input'] : {};
        const pathVal =
          typeof input['file_path'] === 'string'
            ? input['file_path']
            : typeof input['path'] === 'string'
              ? input['path']
              : undefined;
        const oldStr =
          typeof input['old_string'] === 'string'
            ? input['old_string']
            : typeof input['old_str'] === 'string'
              ? input['old_str']
              : undefined;
        const newStr =
          typeof input['new_string'] === 'string'
            ? input['new_string']
            : typeof input['new_str'] === 'string'
              ? input['new_str']
              : '';
        const all = input['replace_all'] === true;
        if (pathVal !== undefined && oldStr !== undefined) {
          const cur = files.get(pathVal);
          if (typeof cur === 'string' && cur.includes(oldStr)) {
            if (all) {
              files.set(pathVal, cur.split(oldStr).join(newStr));
            } else {
              files.set(
                pathVal,
                cur.replace(oldStr, () => newStr),
              );
            }
          } else {
            files.set(pathVal, null);
          }
        }
        continue;
      }
      if (type === 'tool_use' && name === 'Artifact') {
        const input = isObj(block['input']) ? block['input'] : {};
        const fp = input['file_path'];
        const id = block['id'];
        if (typeof fp === 'string' && fp !== '' && typeof id === 'string') {
          pending.set(id, { messageId: msg.uuid, filePath: fp });
        }
        continue;
      }
      if (type === 'tool_result' && name === 'Artifact') {
        const toolUseId = typeof block['tool_use_id'] === 'string' ? block['tool_use_id'] : null;
        if (!toolUseId) continue;
        const call = pending.get(toolUseId);
        if (!call) continue;
        if (block['is_error'] === true) continue;
        const contentField = block['content'];
        let text = '';
        if (Array.isArray(contentField)) {
          const parts: string[] = [];
          for (const p of contentField) {
            if (isObj(p) && p['type'] === 'text' && typeof p['text'] === 'string')
              parts.push(p['text']);
          }
          text = parts.join('\n');
        } else if (typeof contentField === 'string') {
          text = contentField;
        }
        const urlMatch = text.match(/https:\/\/claude\.ai\/artifact\/[A-Za-z0-9_-]+/);
        const verMatch = text.match(/version id\s+([0-9]+-[0-9a-z]+)/i);
        pubs.push({
          messageId: call.messageId,
          filePath: call.filePath,
          url: urlMatch ? urlMatch[0] : null,
          versionId: verMatch && verMatch[1] ? verMatch[1] : null,
          content: files.has(call.filePath) ? (files.get(call.filePath) ?? null) : null,
        });
        // pending call not removed
      }
    }
  }
  return pubs;
}

function selectPublications(list: Publication[], versions: 'all' | 'latest'): Publication[] {
  if (versions === 'all') return list.slice();
  const byKey = new Map<string, Publication>();
  const order: string[] = [];
  for (const p of list) {
    const key: string = p.url ?? p.filePath;
    if (!byKey.has(key)) order.push(key);
    byKey.set(key, p); // last published wins
  }
  return order.map((k) => byKey.get(k)!);
}

export class ClaudeAdapter {
  readonly platform = 'claude' as const;
  private orgsCache: string[] | null = null;
  private orgsPromise: Promise<string[]> | null = null;
  private lastOrg: string | null = null;
  private sessions = new Map<string, string | null>();
  private wholeListPromises = new Map<string, Promise<void>>();
  private wholeListDone = new Set<string>();

  constructor(
    private readonly fetchFn: FetchLike,
    private readonly currentUrl: () => string | undefined,
    private readonly origin: string = 'https://claude.ai',
  ) {}

  getCurrentConversationId(): string | null {
    const url = this.safeUrl();
    if (!url) return null;
    if (url.origin !== FIXED_ORIGIN) return null;
    return uuidInPath(url.pathname, '/chat/');
  }

  getCurrentProjectId(): string | null {
    const url = this.safeUrl();
    if (!url) return null;
    if (url.origin !== FIXED_ORIGIN) return null;
    return uuidInPath(url.pathname, '/project/');
  }

  private safeUrl(): URL | null {
    const raw = this.currentUrl();
    if (!raw) return null;
    try {
      return new URL(raw);
    } catch {
      return null;
    }
  }

  private async organizations(): Promise<string[]> {
    if (this.orgsCache) return this.orgsCache;
    if (!this.orgsPromise) {
      this.orgsPromise = (async () => {
        const value = await fetchJson(this.fetchFn, `${this.origin}/api/organizations`);
        const orgs = parseOrgList(value).map((o) => o.uuid);
        this.orgsCache = orgs;
        return orgs;
      })().finally(() => {
        this.orgsPromise = null;
      });
    }
    return this.orgsPromise;
  }

  private async findConversation(id: string): Promise<{ orgId: string; raw: RawConversation }> {
    const orgs = await this.organizations();
    const ordered = this.lastOrg
      ? [this.lastOrg, ...orgs.filter((o) => o !== this.lastOrg)]
      : orgs.slice();
    let lastErr: HttpError | null = null;
    for (const org of ordered) {
      try {
        const value = await fetchJson(
          this.fetchFn,
          `${this.origin}/api/organizations/${org}/chat_conversations/${id}?tree=True&rendering_mode=messages&render_all_tools=true`,
        );
        const raw = parseConversation(value);
        this.lastOrg = org;
        return { orgId: org, raw };
      } catch (e) {
        if (e instanceof HttpError && (e.status === 403 || e.status === 404)) {
          lastErr = e;
          continue;
        }
        throw e;
      }
    }
    if (lastErr) throw lastErr;
    throw new ChatNotFoundError(PLATFORM, id);
  }

  private async findProject(id: string): Promise<{ orgId: string; raw: RawProject }> {
    const orgs = await this.organizations();
    let lastErr: HttpError | null = null;
    for (const org of orgs) {
      try {
        const value = await fetchJson(
          this.fetchFn,
          `${this.origin}/api/organizations/${org}/projects/${id}`,
        );
        const raw = parseProject(value, 'project');
        return { orgId: org, raw };
      } catch (e) {
        if (e instanceof HttpError && (e.status === 403 || e.status === 404)) {
          lastErr = e;
          continue;
        }
        throw e;
      }
    }
    if (lastErr) throw lastErr;
    throw new ChatNotFoundError(PLATFORM, id);
  }

  private async projectName(org: string, id: string): Promise<string> {
    const value = await fetchJson(
      this.fetchFn,
      `${this.origin}/api/organizations/${org}/projects/${id}`,
    );
    return parseProject(value, 'project').name;
  }

  async listConversations(
    onProgress?: (loaded: number) => void,
    shouldStop?: () => boolean,
  ): Promise<ConversationList> {
    const orgs = await this.organizations();
    const seen = new Set<string>();
    const items: RawChatItem[] = [];
    const totalCount = () => items.length;
    const maybeStop = () => (shouldStop ? shouldStop() : false);

    for (const org of orgs) {
      let offset = 0;
      let pages = 0;
      for (;;) {
        if (maybeStop()) {
          const convs = items
            .filter((it) => !it.is_temporary)
            .map((it) => toSummary(it, this.origin));
          return { conversations: convs, incomplete: { loaded: convs.length, stopped: true } };
        }
        const value = await fetchJson(
          this.fetchFn,
          `${this.origin}/api/organizations/${org}/chat_conversations_v2?limit=50&offset=${offset}`,
        );
        const page = parseChatList(value, 'chat_conversations_v2');
        for (const it of page.data) this.sessions.set(it.uuid, it.workspace_session_id ?? null);
        for (const it of page.data) {
          if (seen.has(it.uuid)) continue;
          seen.add(it.uuid);
          items.push(it);
        }
        if (onProgress) onProgress(totalCount());
        if (!page.more || page.data.length === 0) break;
        pages += 1;
        offset += 45;
      }
      if (pages > 1) {
        const v0 = await fetchJson(
          this.fetchFn,
          `${this.origin}/api/organizations/${org}/chat_conversations_v2?limit=50&offset=0`,
        );
        const p0 = parseChatList(v0, 'chat_conversations_v2');
        for (const it of p0.data) this.sessions.set(it.uuid, it.workspace_session_id ?? null);
        const front: RawChatItem[] = [];
        for (const it of p0.data) {
          if (seen.has(it.uuid)) continue;
          seen.add(it.uuid);
          front.push(it);
        }
        if (front.length > 0) items.splice(0, 0, ...front);
      }
    }

    const conversations = items
      .filter((it) => !it.is_temporary)
      .map((it) => toSummary(it, this.origin));
    return { conversations };
  }

  async listProjects(): Promise<ProjectSummary[]> {
    const orgs = await this.organizations();
    const out: ProjectSummary[] = [];
    for (const org of orgs) {
      let offset = 0;
      for (;;) {
        const value = await fetchJson(
          this.fetchFn,
          `${this.origin}/api/organizations/${org}/projects_v2?limit=50&offset=${offset}`,
        );
        const page = parseProjectList(value);
        for (const p of page.data) out.push(projectSummary(p, this.origin));
        if (!page.more || page.data.length === 0) break;
        offset += 50;
      }
    }
    return out;
  }

  async getProject(id: string): Promise<Project> {
    const { orgId, raw } = await this.findProject(id);
    const [docs, files, chats] = await Promise.all([
      fetchJson(this.fetchFn, `${this.origin}/api/organizations/${orgId}/projects/${id}/docs`).then(
        parseDocList,
      ),
      fetchJson(
        this.fetchFn,
        `${this.origin}/api/organizations/${orgId}/projects/${id}/files`,
      ).then(parseProjectFiles),
      this.listProjectChats(orgId, id),
    ]);
    const knowledge: Attachment[] = [];
    for (const d of docs) {
      knowledge.push({
        id: d.uuid,
        name: d.file_name,
        origin: 'project-knowledge',
        source: { kind: 'text', text: d.content, mime: 'text/plain' },
      });
    }
    for (const f of files) {
      const att: Attachment = {
        id: f.file_uuid,
        name: f.file_name,
        origin: 'project-knowledge',
        source: { kind: 'url', url: fileUrl(this.origin, orgId, f.file_uuid) },
      };
      if (f.size_bytes !== undefined && f.size_bytes !== null) att.size = f.size_bytes;
      knowledge.push(att);
    }
    const conversations = chats
      .filter((c) => !c.is_temporary)
      .map((c) => toSummary(c, this.origin, raw.name));
    const summary = projectSummary(raw, this.origin);
    return {
      ...summary,
      knowledgeCount: knowledge.length,
      instructions: raw.prompt_template ?? '',
      knowledge,
      conversations,
    };
  }

  private async listProjectChats(org: string, projectId: string): Promise<RawChatItem[]> {
    const out: RawChatItem[] = [];
    let offset = 0;
    for (;;) {
      const value = await fetchJson(
        this.fetchFn,
        `${this.origin}/api/organizations/${org}/projects/${projectId}/conversations_v2?limit=50&offset=${offset}`,
      );
      const page = parseChatList(value, 'project conversations_v2');
      for (const it of page.data) this.sessions.set(it.uuid, it.workspace_session_id ?? null);
      out.push(...page.data);
      if (!page.more || page.data.length === 0) break;
      offset += 50;
    }
    return out;
  }

  async getCurrentProject(): Promise<{ id: string; name: string } | null> {
    const projectId = this.getCurrentProjectId();
    if (projectId) {
      const { raw } = await this.findProject(projectId);
      return { id: raw.uuid, name: raw.name };
    }
    const chatId = this.getCurrentConversationId();
    if (!chatId) return null;
    const { orgId, raw } = await this.findConversation(chatId);
    if (!raw.project_uuid) return null;
    const name = await this.projectName(orgId, raw.project_uuid);
    return { id: raw.project_uuid, name };
  }

  async getConversation(
    id: string,
    options: ConversationOptions = { artifactVersions: 'latest' },
  ): Promise<Conversation> {
    const { orgId, raw } = await this.findConversation(id);
    let projectName: string | undefined;
    if (raw.project_uuid && raw.project_uuid !== '') {
      projectName = await this.projectName(orgId, raw.project_uuid);
    }
    const conv = normalizeConversation(raw, this.origin, orgId, projectName);
    await this.attachArtifacts(conv, raw, orgId, options.artifactVersions ?? 'latest');
    await this.attachSandboxFiles(conv, raw, orgId);
    await this.attachSavedCopies(conv, orgId);
    return conv;
  }

  private async workspaceSessionId(org: string, conversationId: string): Promise<string | null> {
    if (this.sessions.has(conversationId)) return this.sessions.get(conversationId) ?? null;
    // scan pages 0..5
    for (let page = 0; page <= 5; page++) {
      const value = await fetchJson(
        this.fetchFn,
        `${this.origin}/api/organizations/${org}/chat_conversations_v2?limit=50&offset=${page * 50}`,
      );
      const p = parseChatList(value, 'chat_conversations_v2');
      for (const it of p.data) this.sessions.set(it.uuid, it.workspace_session_id ?? null);
      if (this.sessions.has(conversationId)) return this.sessions.get(conversationId) ?? null;
      if (!p.more) return null;
    }
    // older than 300: read whole list once per organization
    if (!this.wholeListDone.has(org)) {
      let pending = this.wholeListPromises.get(org);
      if (!pending) {
        pending = (async () => {
          let offset = 0;
          for (;;) {
            const value = await fetchJson(
              this.fetchFn,
              `${this.origin}/api/organizations/${org}/chat_conversations_v2?limit=50&offset=${offset}`,
            );
            const p = parseChatList(value, 'chat_conversations_v2');
            for (const it of p.data) this.sessions.set(it.uuid, it.workspace_session_id ?? null);
            if (!p.more || p.data.length === 0) break;
            offset += 45;
          }
          this.wholeListDone.add(org);
        })().finally(() => {
          this.wholeListPromises.delete(org);
        });
        this.wholeListPromises.set(org, pending);
      }
      await pending;
    }
    return this.sessions.has(conversationId) ? (this.sessions.get(conversationId) ?? null) : null;
  }

  private async attachArtifacts(
    conv: Conversation,
    raw: RawConversation,
    org: string,
    versions: 'all' | 'latest',
  ): Promise<void> {
    const pubs = findPublications(raw);
    if (pubs.length === 0) return;
    const selected = selectPublications(pubs, versions);

    let sessionArts: RawArtifact[] = [];
    try {
      const sid = await this.workspaceSessionId(org, raw.uuid);
      if (sid !== null) {
        const value = await fetchJson(this.fetchFn, `${this.origin}/v1/code/sessions/${sid}`, {
          headers: {
            'anthropic-version': '2023-06-01',
            'anthropic-beta': 'ccr-byoc-2025-07-29',
            'x-organization-uuid': org,
          },
        });
        sessionArts = parseSession(value);
      }
    } catch (e) {
      console.warn('[chatintact] Could not read session artifacts', e);
      sessionArts = [];
    }

    const allMessages: Message[] = [...conv.messages];
    for (const b of conv.branches) for (const m of b.messages) allMessages.push(m);
    const msgById = new Map<string, Message>();
    for (const m of allMessages) msgById.set(m.id, m);

    // count per artifact identity for version numbering
    const counts = new Map<string, number>();
    const positions = new Map<Publication, number>();
    for (const p of pubs) {
      const key = p.url ?? p.filePath;
      const n = (counts.get(key) ?? 0) + 1;
      counts.set(key, n);
      positions.set(p, n);
    }

    for (const p of selected) {
      const target = msgById.get(p.messageId);
      if (!target) continue;
      const key = p.url ?? p.filePath;
      let version: number | null = null;
      if (versions === 'all' && (counts.get(key) ?? 0) > 1) version = positions.get(p) ?? null;
      const known = p.url ? (sessionArts.find((a) => a.url === p.url) ?? null) : null;
      const files = await this.artifactFiles(p, known, version, org, raw.uuid);
      for (const f of files) target.attachments.push(f);
    }
  }

  private async artifactFiles(
    pub: Publication,
    known: RawArtifact | null,
    version: number | null,
    org: string,
    conversationId: string,
  ): Promise<Attachment[]> {
    const idBase = `artifact:${pub.url ?? pub.filePath}:${pub.versionId ?? version ?? 'latest'}`;
    if (known) {
      try {
        const verPart = pub.versionId ? `&ver=${encodeURIComponent(pub.versionId)}` : '';
        const frameValue = await fetchJson(
          this.fetchFn,
          `${this.origin}/api/frame/${known.artifact_id}?org=${encodeURIComponent(org)}${verPart}`,
          { headers: { 'X-Frame-CP': 'go' } },
        );
        const frame = parseFrame(frameValue);
        const title = known.title ?? frame.title ?? null;
        if (frame.files.length === 0) {
          // fall through no line
        } else {
          const out: Attachment[] = [];
          for (let i = 0; i < frame.files.length; i++) {
            const ff = frame.files[i]!;
            const encodedPath = ff.path
              .split('/')
              .map((s) => encodeURIComponent(s))
              .join('/');
            const address = `https://${known.artifact_id}.frame.claudeusercontent.com/_f/${frame.ver}/_src/${encodedPath}?__frame_t=${encodeURIComponent(frame.assetToken)}`;
            const name = artifactFileName({
              title,
              sandboxPath: pub.filePath,
              filePath: ff.path,
              isMainFile: i === 0,
              version,
            });
            const att: Attachment = {
              id: `${idBase}:${ff.path}`,
              name,
              origin: 'artifact',
              source: { kind: 'url', url: address },
            };
            if (ff.contentType && ff.contentType !== '') att.mime = ff.contentType;
            if (isTextContentType(ff.contentType)) {
              const resp = await this.fetchFn(address, { credentials: 'omit' });
              if (!resp.ok) throw new HttpError(resp.status, address.split('?')[0] ?? address);
              const text = await resp.text();
              att.source = {
                kind: 'text',
                text,
                mime: ff.contentType && ff.contentType !== '' ? ff.contentType : 'text/plain',
              };
            }
            out.push(att);
          }
          if (out.length > 0) return out;
        }
      } catch (e) {
        console.warn('[chatintact] Could not download artifact', pub.url, e);
        // fall through to fallback
      }
    }
    // fallback
    const name = artifactFileName({
      title: known?.title ?? null,
      sandboxPath: pub.filePath,
      filePath: null,
      isMainFile: true,
      version,
    });
    if (pub.content === null) {
      return [
        {
          id: idBase,
          name,
          origin: 'artifact',
          source: {
            kind: 'url',
            url: sandboxFileUrl(this.origin, org, conversationId, pub.filePath),
          },
        },
      ];
    }
    return [
      {
        id: idBase,
        name,
        origin: 'artifact',
        source: { kind: 'text', text: pub.content, mime: 'text/plain' },
        note: 'rebuilt-from-chat',
      },
    ];
  }

  private async attachSandboxFiles(
    conv: Conversation,
    raw: RawConversation,
    org: string,
  ): Promise<void> {
    const allMessages: Message[] = [...conv.messages];
    for (const b of conv.branches) for (const m of b.messages) allMessages.push(m);
    const allAttachments: Attachment[] = [];
    for (const m of allMessages) for (const a of m.attachments) allAttachments.push(a);

    const hasToolUseOrResult = raw.chat_messages.some((m) =>
      m.content.some((b) => b.type === 'tool_use' || b.type === 'tool_result'),
    );
    if (allAttachments.length === 0 && !hasToolUseOrResult) return;

    let listed: SandboxMeta[];
    try {
      const value = await fetchJson(
        this.fetchFn,
        `${this.origin}/api/organizations/${org}/conversations/${raw.uuid}/wiggle/list-files`,
      );
      listed = parseSandboxList(value);
    } catch (e) {
      if (e instanceof HttpError && e.status === 404) {
        listed = [];
      } else {
        console.warn('[chatintact] Could not list sandbox files', e);
        return;
      }
    }
    if (listed.length === 0) return;

    const used = new Set<string>();
    for (const a of allAttachments) {
      if (a.source && a.source.kind === 'url') used.add(a.source.url);
    }

    // Uploads: replace source for user-upload attachments
    for (const a of allAttachments) {
      if (a.origin !== 'user-upload') continue;
      if (!a.source || a.source.kind !== 'url') continue;
      let found: SandboxMeta | undefined;
      for (const f of listed) {
        if (!f.path.startsWith('/mnt/user-data/uploads/')) continue;
        const url = sandboxFileUrl(this.origin, org, raw.uuid, f.path);
        if (used.has(url)) continue;
        const fname = f.filename ?? null;
        const baseName = fileNamePart(f.path);
        if ((fname !== null && fname === a.name) || looseName(baseName) === looseName(a.name)) {
          found = f;
          break;
        }
      }
      if (found) {
        const url = sandboxFileUrl(this.origin, org, raw.uuid, found.path);
        used.add(url);
        a.source = { kind: 'url', url };
      }
    }

    // Every other file
    for (const f of listed) {
      if (
        !f.path.startsWith('/mnt/user-data/uploads/') &&
        !f.path.startsWith('/mnt/user-data/outputs/')
      )
        continue;
      const url = sandboxFileUrl(this.origin, org, raw.uuid, f.path);
      if (used.has(url)) continue;
      used.add(url);
      const isUpload = f.path.startsWith('/mnt/user-data/uploads/');
      const target = messageAt(conv.messages, isUpload ? 'user' : 'assistant', f.created_at);
      if (!target) continue;
      const att: Attachment = {
        id: `${raw.uuid}:${f.path}`,
        name: f.filename && f.filename !== '' ? f.filename : fileNamePart(f.path),
        origin: isUpload ? 'user-upload' : 'model-generated',
        source: { kind: 'url', url },
      };
      if (f.content_type && f.content_type !== '') att.mime = f.content_type;
      if (typeof f.size === 'number' && f.size !== 0) att.size = f.size;
      target.attachments.push(att);
    }
  }

  private async attachSavedCopies(conv: Conversation, org: string): Promise<void> {
    const allMessages: Message[] = [...conv.messages];
    for (const b of conv.branches) for (const m of b.messages) allMessages.push(m);
    const sandboxAtts: Array<{ att: Attachment; path: string }> = [];
    for (const m of allMessages) {
      for (const a of m.attachments) {
        if (!a.source || a.source.kind !== 'url') continue;
        if (!a.source.url.includes(`/conversations/${conv.id}/wiggle/download-file?`)) continue;
        let p: string | null = null;
        try {
          const u = new URL(a.source.url);
          const v = u.searchParams.get('path');
          if (v && v !== '') p = v;
        } catch {
          /* ignore */
        }
        if (p) sandboxAtts.push({ att: a, path: p });
      }
    }
    if (sandboxAtts.length === 0) return;

    let copies: Map<string, string[]>;
    let unavailable: Map<string, string>;
    try {
      const res = await this.readTimeline(conv.id);
      copies = res.copies;
      unavailable = res.unavailable;
    } catch (e) {
      console.warn('[chatintact] Could not read saved file copies', e);
      return;
    }

    const seenCount = new Map<string, number>();
    for (const item of sandboxAtts) {
      const n = seenCount.get(item.path) ?? 0;
      seenCount.set(item.path, n + 1);
      const list = copies.get(item.path);
      if (!list) {
        const note = unavailable.get(item.path);
        if (note !== undefined) {
          item.att.source = null;
          item.att.note = 'unavailable';
          item.att.unavailableReason = note;
        }
        continue;
      }
      const idx = Math.min(n, list.length - 1);
      const uuid = list[idx]!;
      item.att.source = { kind: 'url', url: fileUrl(this.origin, org, uuid) };
    }
  }

  private async readTimeline(
    conversationId: string,
  ): Promise<{ copies: Map<string, string[]>; unavailable: Map<string, string> }> {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    const body = makeConnectBody(conversationId, tz);
    const resp = await this.fetchFn(
      `${this.origin}/claudeai-rpc/anthropic.bard.api.v1alpha.ConversationService/StreamTimeline`,
      {
        method: 'POST',
        credentials: 'include',
        headers: { 'content-type': 'application/connect+proto', 'connect-protocol-version': '1' },
        body: body as unknown as BodyInit,
      },
    );
    if (!resp.ok || !resp.body) {
      throw new HttpError(
        resp.status,
        '/claudeai-rpc/anthropic.bard.api.v1alpha.ConversationService/StreamTimeline',
      );
    }
    const frames = await readConnectFrames(resp.body);
    return timelineFiles(frames);
  }
}
