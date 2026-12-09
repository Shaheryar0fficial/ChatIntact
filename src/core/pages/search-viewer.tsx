/** Note and attachment viewer iframe for the archive search screen: rendering, highlighting, images. */
import { useCallback, useEffect, useRef } from 'preact/hooks';
import { renderHtml } from '../../render/html';
import { displayPath, noteFolder, parseNote, readNote } from '../../search/archive';
import { formLanguages } from '../../search/forms';
import { headingRole, noteFormatOf } from '../../search/notes';
import { markPattern, queryParts, type IndexedNote, type SearchHit } from '../../search/query';
import { t } from '../../shared/i18n';
import { PLATFORM_LABEL } from '../../shared/platform';

export interface LoadedViewerDoc {
  key: string;
  note: IndexedNote;
  message: number | null;
  isFile: boolean;
  title: string;
  html: string;
}

const IMAGE_MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  avif: 'image/avif',
  bmp: 'image/bmp',
};

const SCHEME_RE = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildFilePage(name: string, text: string): string {
  return [
    '<!doctype html>',
    '<html>',
    '<head>',
    '<meta charset="utf-8">',
    `<title>${escapeHtml(name)}</title>`,
    '<style>body{margin:16px;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:13px;line-height:1.5;color:#15171c;background:#fff}pre{margin:0;white-space:pre-wrap;overflow-wrap:anywhere}</style>',
    '</head>',
    '<body>',
    `<pre>${escapeHtml(text)}</pre>`,
    '</body>',
    '</html>',
  ].join('\n');
}

function buildParsedMarkdown(title: string, parsed: ReturnType<typeof parseNote>): string {
  const parts: string[] = [`# ${title}`];
  if (!parsed) return parts[0]!;
  for (const msg of parsed.messages) {
    const speaker =
      msg.role === 'user' ? 'User' : parsed.platform ? PLATFORM_LABEL[parsed.platform] : 'AI';
    const heading = msg.time ? `## ${speaker} · ${msg.time}` : `## ${speaker}`;
    parts.push(`${heading}\n\n${msg.text}`);
  }
  return parts.join('\n\n');
}

/** Load and render the HTML document for a chosen search hit. */
export async function loadViewerDocument(
  handle: FileSystemDirectoryHandle,
  hit: SearchHit,
): Promise<LoadedViewerDoc> {
  if (hit.file !== null) {
    const file = hit.note.files[hit.file];
    if (!file) throw new Error('File not found');
    return {
      key: file.key,
      note: hit.note,
      message: null,
      isFile: true,
      title: file.name,
      html: buildFilePage(file.name, file.text),
    };
  }

  const title = hit.note.title || t('untitledChat');
  const bytes = await readNote(handle, hit.note.key);
  const format = noteFormatOf(hit.note.key);
  let html: string;
  if (format === 'html') {
    html = new TextDecoder().decode(bytes);
  } else if (format === 'markdown') {
    html = renderHtml(new TextDecoder().decode(bytes), title);
  } else {
    const parsed = parseNote(hit.note.key, bytes);
    html = renderHtml(buildParsedMarkdown(title, parsed), title);
  }

  return {
    key: hit.note.key,
    note: hit.note,
    message: hit.message,
    isFile: false,
    title,
    html,
  };
}

function imageMimeFor(src: string): string | null {
  if (!src || src.startsWith('/') || SCHEME_RE.test(src)) return null;
  const clean = src.split(/[?#]/, 1)[0] ?? '';
  const dot = clean.lastIndexOf('.');
  if (dot < 0) return null;
  const ext = clean.slice(dot + 1).toLowerCase();
  return IMAGE_MIME[ext] ?? null;
}

function wrapMatchesInNode(doc: Document, node: Text, regex: RegExp): void {
  const text = node.nodeValue;
  if (!text) return;
  regex.lastIndex = 0;
  let match = regex.exec(text);
  if (!match) return;

  const frag = doc.createDocumentFragment();
  let cursor = 0;
  while (match) {
    const start = match.index;
    const hitText = match[0];
    if (hitText.length === 0) break;
    if (start > cursor) {
      frag.appendChild(doc.createTextNode(text.slice(cursor, start)));
    }
    const mark = doc.createElement('mark');
    mark.textContent = hitText;
    frag.appendChild(mark);
    cursor = start + hitText.length;
    match = regex.exec(text);
  }
  if (cursor < text.length) {
    frag.appendChild(doc.createTextNode(text.slice(cursor)));
  }
  node.parentNode?.replaceChild(frag, node);
}

function highlightRange(
  doc: Document,
  regex: RegExp,
  startHeading: Element | null,
  stopHeading: Element | null,
): void {
  if (!doc.body) return;
  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
  const targets: Text[] = [];
  let inRange = startHeading === null;

  let current = walker.nextNode();
  while (current) {
    if (stopHeading && (current === stopHeading || stopHeading.contains(current))) {
      break;
    }
    if (!inRange && startHeading) {
      const rel = startHeading.compareDocumentPosition(current);
      if ((rel & Node.DOCUMENT_POSITION_FOLLOWING) !== 0 && !startHeading.contains(current)) {
        inRange = true;
      }
    }
    if (inRange) {
      const parentTag = current.parentElement?.tagName;
      if (parentTag !== 'SCRIPT' && parentTag !== 'STYLE' && parentTag !== 'MARK') {
        targets.push(current as Text);
      }
    }
    current = walker.nextNode();
  }

  for (const textNode of targets) {
    wrapMatchesInNode(doc, textNode, regex);
  }
}

export function SearchViewer({
  doc: loaded,
  handle,
  query,
  useForms,
}: {
  doc: LoadedViewerDoc;
  handle: FileSystemDirectoryHandle;
  query: string;
  useForms: boolean;
}) {
  const blobUrlsRef = useRef<string[]>([]);

  const revokeBlobs = useCallback((): void => {
    for (const url of blobUrlsRef.current) {
      URL.revokeObjectURL(url);
    }
    blobUrlsRef.current = [];
  }, []);

  useEffect(() => revokeBlobs, [revokeBlobs]);

  const handleLoad = (event: Event): void => {
    const iframe = event.currentTarget as HTMLIFrameElement;
    const frameDoc = iframe.contentDocument;
    const frameWin = iframe.contentWindow;
    if (!frameDoc || !frameWin) return;

    // 1. Highlight style, term marking, and scrolling inside the frame only.
    const style = frameDoc.createElement('style');
    style.textContent = 'mark{background:#fde68a;color:#1d1d1f;}';
    (frameDoc.head ?? frameDoc.documentElement)?.appendChild(style);

    const langs = useForms ? formLanguages() : null;
    const pattern = markPattern(queryParts(query, langs));

    if (loaded.message !== null) {
      const headings = Array.from(frameDoc.querySelectorAll('h2, h4')).filter(
        (el) => headingRole(el.textContent ?? '') !== null,
      );
      const targetHeading = headings[loaded.message] ?? null;
      const nextHeading = headings[loaded.message + 1] ?? null;
      if (targetHeading) {
        const top = targetHeading.getBoundingClientRect().top + frameWin.scrollY - 8;
        frameWin.scrollTo(0, Math.max(0, top));
        if (pattern) highlightRange(frameDoc, pattern, targetHeading, nextHeading);
      }
    } else if (pattern) {
      highlightRange(frameDoc, pattern, null, null);
      const firstMark = frameDoc.querySelector('mark');
      if (firstMark) {
        const rect = firstMark.getBoundingClientRect();
        const top = rect.top + frameWin.scrollY - frameWin.innerHeight / 2 + rect.height / 2;
        frameWin.scrollTo(0, Math.max(0, top));
      }
    }

    // 2. Replace relative image sources with blob URLs read from the archive folder.
    revokeBlobs();
    if (!loaded.isFile) {
      const folder = noteFolder(loaded.key);
      const imgs = Array.from(frameDoc.querySelectorAll('img'));
      for (const img of imgs) {
        const src = img.getAttribute('src') ?? '';
        const mime = imageMimeFor(src);
        if (!mime) continue;
        let decodedPath: string;
        try {
          decodedPath = folder + decodeURI(src.split(/[?#]/, 1)[0] ?? src);
        } catch {
          continue;
        }
        void readNote(handle, decodedPath).then(
          (bytes) => {
            const copy = new Uint8Array(bytes);
            const url = URL.createObjectURL(new Blob([copy], { type: mime }));
            blobUrlsRef.current.push(url);
            img.src = url;
          },
          () => {},
        );
      }
    }
  };

  const openChatUrl = loaded.note.url?.startsWith('https://') ? loaded.note.url : null;
  const platformName = loaded.note.platform ? PLATFORM_LABEL[loaded.note.platform] : '';

  return (
    <section class="viewer">
      <header>
        <p class="muted">{displayPath(loaded.key)}</p>
        {openChatUrl && (
          <a href={openChatUrl} target="_blank" rel="noreferrer">
            {t('searchOpenChat', platformName)}
          </a>
        )}
      </header>
      <iframe
        sandbox="allow-same-origin"
        srcDoc={loaded.html}
        title={loaded.title}
        onLoad={handleLoad}
      />
    </section>
  );
}
