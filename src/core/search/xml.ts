/** Lightweight XML helpers for Word notes and Office attachments. */

const UTF8_DECODER = new TextDecoder('utf-8');

export function decodeUtf8(bytes: Uint8Array): string {
  return UTF8_DECODER.decode(bytes);
}

const ENTITY_PASSES: ReadonlyArray<readonly [RegExp, string]> = [
  [/&lt;/g, '<'],
  [/&gt;/g, '>'],
  [/&quot;/g, '"'],
  [/&apos;/g, "'"],
  [/&amp;/g, '&'],
];

/** Decode the five core XML entities in fixed single-pass order. */
export function unescapeXml(raw: string): string {
  let out = raw;
  for (const [pattern, char] of ENTITY_PASSES) {
    out = out.replace(pattern, char);
  }
  return out;
}

/** Extract visible text from a Word XML fragment (`<w:t>`, `<w:br/>`, `<w:tab/>`). */
export function wordFragmentText(fragment: string): string {
  const tokenPattern = /<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>|<w:br\/>|<w:tab\/>/g;
  const chunks: string[] = [];
  let hit: RegExpExecArray | null;
  while ((hit = tokenPattern.exec(fragment)) !== null) {
    const whole = hit[0];
    if (whole === '<w:br/>') {
      chunks.push('\n');
    } else if (whole === '<w:tab/>') {
      chunks.push('\t');
    } else {
      chunks.push(unescapeXml(hit[1] ?? ''));
    }
  }
  return chunks.join('');
}

/** Collect every `<w:p>` element's inner XML from a Word XML document. */
export function collectWordParagraphs(xml: string): string[] {
  const result: string[] = [];
  const pattern = /<w:p(?:\s[^>]*)?>([\s\S]*?)<\/w:p>/g;
  let hit: RegExpExecArray | null;
  while ((hit = pattern.exec(xml)) !== null) {
    result.push(hit[1] ?? '');
  }
  return result;
}

/** Collect decoded text of every `<t>` or `<a:t>` element from spreadsheet/slide XML. */
export function collectTextRuns(xml: string): string[] {
  const runs: string[] = [];
  const pattern = /<(?:a:)?t(?:\s[^>]*)?>([^<]*)<\/(?:a:)?t>/g;
  let hit: RegExpExecArray | null;
  while ((hit = pattern.exec(xml)) !== null) {
    runs.push(unescapeXml(hit[1] ?? ''));
  }
  return runs;
}
