/** Small text helpers shared by the Markdown note and the files around it. */

/** A value as a YAML scalar: numbers bare, text as a JSON string, nothing as `null`. */
export function yaml(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return 'null';
  return typeof value === 'number' ? String(value) : JSON.stringify(value);
}

/** Backslash-escapes the characters that would end or start a Markdown link label. */
export function escapeLinkText(text: string): string {
  return text.replace(/[\\[\]]/g, (char) => `\\${char}`);
}

/** A path as a Markdown link destination; brackets-safe because parentheses are encoded. */
export function linkTarget(path: string): string {
  return encodeURI(path).replace(/[()]/g, (paren) => (paren === '(' ? '%28' : '%29'));
}

const FENCE_LINE = /^\s*(`{3,}|~{3,})(.*)$/;

/** Adds the closing fence a message left open, so the note's next part is not swallowed. */
export function closeFences(markdown: string): string {
  let open: string | null = null;
  for (const line of markdown.split('\n')) {
    const hit = FENCE_LINE.exec(line);
    if (!hit) continue;
    const marker = hit[1] as string;
    const rest = hit[2] as string;
    if (open === null) {
      open = marker;
    } else if (marker[0] === open[0] && marker.length >= open.length && rest.trim() === '') {
      open = null;
    }
  }
  return open === null ? markdown : `${markdown}\n${open}`;
}
