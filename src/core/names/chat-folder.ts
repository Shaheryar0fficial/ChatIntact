/** Where a saved chat goes: `<title> - <date> (<platform>)/<same>.md`. */
import { clipAtWord, clipGraphemes } from './text-cut';
import { cleanSegment, PATH_LIMIT, TITLE_FLOOR } from './segments';

/** The folder name for one chat; `copy` above 1 tells same-named chats apart. */
export function chatFolderName(
  title: string,
  date: string,
  serviceLabel?: string | null,
  copy = 1,
): string {
  const tags = [serviceLabel, copy > 1 ? String(copy) : ''].filter(Boolean);
  return [`${title} - ${date}`, ...tags.map((tag) => `(${tag})`)].join(' ');
}

const FOLDER_SHAPE = /^(.+) - \d{4}-\d{2}-\d{2}(?: \([^()]*\))*$/s;

/** The chat title inside a folder path made by chatFolderName, else the last part. */
export function titleInFolder(folder: string): string {
  const last = folder.split('/').pop() ?? '';
  return FOLDER_SHAPE.exec(last)?.[1] ?? last;
}

export interface FolderRequest {
  title: string;
  fallbackTitle: string;
  date: string;
  platformLabel: string | null;
  copyIndex?: number;
  /** Folders above the chat's, already safe. */
  parents: string[];
  rootPath?: string;
  noteExtension?: string;
  /** The longest path the chat's own files need inside its folder. */
  longestInnerPath?: number;
  budget?: number;
}

export interface FolderLayout {
  folder: string;
  folderPath: string;
  markdownPath: string;
  overBudget: boolean;
}

/** Names the chat's folder and note, shortening the title until the paths fit. */
export function layoutChatFolder(request: FolderRequest): FolderLayout {
  const {
    parents,
    rootPath,
    date,
    platformLabel,
    fallbackTitle,
    copyIndex = 1,
    noteExtension = 'md',
    longestInnerPath: inner = 0,
    budget = PATH_LIMIT,
  } = request;
  const suffix = '.' + noteExtension;
  const above = parents.map((p) => p + '/').join('');
  const fixed = (rootPath ? rootPath.length + 1 : 0) + above.length + 1;
  const folderFor = (title: string) => chatFolderName(title, date, platformLabel, copyIndex);
  // The folder path plus the longer of the note's name and the deepest inner file.
  const overBy = (folder: string) =>
    fixed + folder.length + Math.max(folder.length + suffix.length, inner) - budget;
  const tidy = (text: string) => cleanSegment(text, fallbackTitle);

  let title = tidy(request.title);
  let folder = folderFor(title);
  let excess = overBy(folder);
  let overBudget = false;
  for (; excess > 0; excess = overBy(folder)) {
    if (title.length <= TITLE_FLOOR) {
      overBudget = true;
      break;
    }
    // When the note's name is the longest part, each title character counts twice.
    const share = Math.ceil(excess / (folder.length + 3 >= inner ? 2 : 1));
    const wordCut = tidy(clipAtWord(title, Math.max(TITLE_FLOOR, title.length - share)));
    title = wordCut.length < title.length ? wordCut : tidy(clipGraphemes(title, title.length - 1));
    folder = folderFor(title);
  }

  return {
    folder,
    folderPath: above + folder,
    markdownPath: `${above}${folder}/${folder}${suffix}`,
    overBudget,
  };
}
