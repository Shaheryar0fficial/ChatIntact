/** Turning DeepSeek's `[citation:N]` marks into Markdown links. */

export interface CitedSource {
  url: string;
  label: string;
}

const RUN_OF_MARKS = /(?:\[citation:\d+\])+/g;
const BACKSLASH = String.fromCharCode(92);

/** `label` safe inside the square brackets of a link. */
function bracketSafe(label: string): string {
  const special = [BACKSLASH, '[', ']'];
  return Array.from(label, (char) => (special.includes(char) ? BACKSLASH + char : char)).join('');
}

/** The distinct sources a run of marks points to, in the order they are named. */
function sourcesOfRun(run: string, known: ReadonlyMap<number, CitedSource>): CitedSource[] {
  const named = (run.match(/\d+/g) ?? []).flatMap((digits) => known.get(Number(digits)) ?? []);
  return named.filter((source, at) => named.findIndex((o) => o.url === source.url) === at);
}

/**
 * Each run of marks becomes `(link, link)`, set off from the text before it by a space;
 * a run that names no known source vanishes.
 */
export function linkCitations(markdown: string, known: ReadonlyMap<number, CitedSource>): string {
  return markdown.replace(RUN_OF_MARKS, (run: string, start: number) => {
    const links = sourcesOfRun(run, known).map((s) => `[${bracketSafe(s.label)}](${s.url})`);
    if (!links.length) return '';
    const glued = start > 0 && /\S/.test(markdown.charAt(start - 1));
    return `${glued ? ' ' : ''}(${links.join(', ')})`;
  });
}
