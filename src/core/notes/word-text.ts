/** Characters and text runs for Word's XML. */

// Control characters XML 1.0 cannot hold (tab, newline and carriage return are fine).
// eslint-disable-next-line no-control-regex
const FORBIDDEN_IN_XML = /[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g;

const XML_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
};

/** Text safe to put inside an element or an attribute. */
export function xml(text: string): string {
  return text
    .replace(FORBIDDEN_IN_XML, '')
    .replace(/[&<>"]/g, (char) => XML_ESCAPES[char] as string);
}

const NAMED: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

/** Turns `&amp;`, `&#65;`, `&#x41;` and friends back into characters (marked leaves them). */
export function decodeEntities(text: string): string {
  return text.replace(
    /&(?:#x([0-9a-f]+)|#([0-9]+)|(amp|lt|gt|quot|apos|nbsp));/gi,
    (_all, hex?: string, decimal?: string, name?: string) => {
      if (name) return NAMED[name.toLowerCase()] as string;
      return String.fromCodePoint(hex ? parseInt(hex, 16) : parseInt(decimal as string, 10));
    },
  );
}

export interface RunStyle {
  bold?: boolean;
  italic?: boolean;
  strike?: boolean;
  code?: boolean;
  link?: boolean;
}

/** One run of text in Word, with breaks and tabs turned into their elements. */
export function run(text: string, style: RunStyle): string {
  const properties = [
    style.link && '<w:rStyle w:val="Hyperlink"/>',
    style.code && '<w:rStyle w:val="CodeChar"/>',
    style.bold && '<w:b/>',
    style.italic && '<w:i/>',
    style.strike && '<w:strike/>',
  ].filter(Boolean);
  const pieces = text.split(/(\n|\t)/).map((part) => {
    if (part === '\n') return '<w:br/>';
    if (part === '\t') return '<w:tab/>';
    return part === '' ? '' : `<w:t xml:space="preserve">${xml(part)}</w:t>`;
  });
  const look = properties.length > 0 ? `<w:rPr>${properties.join('')}</w:rPr>` : '';
  return `<w:r>${look}${pieces.join('')}</w:r>`;
}
