/** Summary counts and Markdown report generation for a completed Takeout import. */
import { escapeLinkText, linkTarget } from '../../render/markdown';
import type { ChatCompletion, ReportLabels, SavedChat } from './types';

interface ReportRow {
  files: number;
  prompts: number;
  line: string;
}

/** Count files added to a chat: direct file copies plus distinct non-null prompt link paths. */
export function filesAdded(completion: ChatCompletion): number {
  const linkedPaths = new Set(
    completion.prompts
      .flatMap((prompt) => prompt.links)
      .map((link) => link.path)
      .filter((path): path is string => path !== null),
  );
  return completion.files.length + linkedPaths.size;
}

function noteHref(chat: SavedChat): string {
  const chosen = chat.notes.find((n) => n.format === 'markdown') ?? chat.notes[0];
  return chosen ? linkTarget(`../${chat.path}${chosen.name}`) : '';
}

function hasTextNote(chat: SavedChat): boolean {
  return chat.notes.some(({ format }) => format === 'markdown' || format === 'html');
}

function formatRow(completion: ChatCompletion, labels: ReportLabels): ReportRow {
  const files = filesAdded(completion);
  const prompts = completion.prompts.length;
  const label = escapeLinkText(completion.chat.title || completion.chat.id);
  const tail = hasTextNote(completion.chat) ? '' : ` (${labels.filesOnly})`;
  const line = `- [${label}](${noteHref(completion.chat)}): ${labels.chat(files, prompts)}${tail}`;
  return { files, prompts, line };
}

/** Render the Markdown import report listing every updated chat. */
export function reportMarkdown(
  completions: readonly ChatCompletion[],
  labels: ReportLabels,
  date: string,
): string {
  const rows = completions.map((item) => formatRow(item, labels));
  const totalFiles = rows.reduce((acc, row) => acc + row.files, 0);
  const totalPrompts = rows.reduce((acc, row) => acc + row.prompts, 0);
  const sections = [
    `# ${labels.title}`,
    labels.summary(date, completions.length, totalFiles, totalPrompts),
    rows.map((row) => row.line).join('\n'),
  ];
  return `${sections.join('\n\n')}\n`;
}

async function saveText(
  dir: FileSystemDirectoryHandle,
  name: string,
  content: string,
): Promise<void> {
  const handle = await dir.getFileHandle(name, { create: true });
  const sink = await handle.createWritable();
  await sink.write(content);
  await sink.close();
}

/** Write a Takeout report file into `<root>/_reports/takeout-<stamp>.md`. */
export async function writeReport(
  root: FileSystemDirectoryHandle,
  text: string,
  stamp: string,
): Promise<string> {
  const name = `takeout-${stamp}.md`;
  const folder = await root.getDirectoryHandle('_reports', { create: true });
  await saveText(folder, name, text);
  return name;
}
