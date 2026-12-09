/** Shortening text without splitting a character or, where possible, a word. */

/** Strips whitespace and dots from both ends. */
export function trimEdges(text: string): string {
  return text.replace(/^[\s.]+|[\s.]+$/g, '');
}

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

/** The longest start of `text` that is at most `limit` long and ends between graphemes. */
export function clipGraphemes(text: string, limit: number): string {
  if (text.length > limit) {
    let kept = '';
    for (const { segment } of graphemes.segment(text)) {
      if (kept.length + segment.length > limit) break;
      kept += segment;
    }
    return kept;
  }
  return text;
}

/** Cuts text to at most `limit`, preferring to stop at a space near the end. */
export function clipAtWord(text: string, limit: number): string {
  if (text.length <= limit) return text;
  const head = clipGraphemes(text, limit);
  const lastSpace = head.lastIndexOf(' ');
  const atSpace = text[head.length] === ' ' || lastSpace >= limit * 0.6;
  const cutAt = text[head.length] === ' ' ? head.length : lastSpace;
  return trimEdges(atSpace ? head.slice(0, cutAt) : head);
}
