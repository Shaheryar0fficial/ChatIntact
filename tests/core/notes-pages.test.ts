import { unzipSync, strFromU8 } from 'fflate';
import { describe, expect, it, vi } from 'vitest';
import { renderHtml } from '../../src/core/notes/html-page';
import { embedsInWord, renderDocx } from '../../src/core/notes/word-note';
import { decodeEntities, run, xml } from '../../src/core/notes/word-text';
import { safeHref, splitBody, splitNote } from '../../src/core/notes/page-source';

describe('splitNote and splitBody', () => {
  it('reads the header rows', () => {
    const note = [
      '---',
      'a: "x \\"y\\""',
      'b-c: [one, two]',
      'd: null',
      'e:',
      'f: plain',
      'bad line',
      'g: 1\r',
      '---',
      'body',
    ].join('\n');
    expect(splitNote(note)).toEqual({
      rows: [
        ['a', 'x "y"'],
        ['b-c', 'one, two'],
        ['f', 'plain'],
      ],
      body: 'body',
    });
    expect(splitNote('---\n---\ntext').rows).toBeNull();
    expect(splitNote('a: 1').body).toBe('a: 1');
  });

  it('separates callouts, which swallow every quoted line after them', () => {
    expect(splitBody('intro\n> [!tip]+ Title\n> one\n> [!x] two\n>\nafter')).toEqual([
      { kind: 'plain', text: 'intro' },
      { kind: 'callout', type: 'tip', title: 'Title', inner: 'one\n[!x] two\n' },
      { kind: 'plain', text: 'after' },
    ]);
    expect(splitBody('')).toEqual([{ kind: 'plain', text: '' }]);
  });

  it('keeps web and relative links, drops other schemes', () => {
    expect(safeHref(' HTTPS://x.test ')).toBe('HTTPS://x.test');
    expect(safeHref('mailto:a@b.c')).toBe('mailto:a@b.c');
    expect(safeHref('javascript:alert(1)')).toBeNull();
    expect(safeHref(' ./pic.png ')).toBe('./pic.png');
  });
});

describe('renderHtml', () => {
  const page = (md: string) => renderHtml(md, 'T <1>');

  it('wraps the body in the page', () => {
    const out = page('# Hi\n');
    expect(out.startsWith('<!doctype html>\n<html>\n<head>\n<meta charset="utf-8">\n')).toBe(true);
    expect(out).toContain('<title>T &lt;1&gt;</title>');
    expect(out).toContain('<main>\n<h1>Hi</h1>\n\n</main>\n</body>\n</html>\n');
  });

  it('shows the header as a table and drops empty values', () => {
    const out = page('---\ntitle: "A & B"\nempty: null\n---\ntext');
    expect(out).toContain(
      '<table class="properties"><tr><td>title</td><td>A &amp; B</td></tr></table>\n<p>text</p>',
    );
    expect(page('---\nx: null\n---\n')).toContain('<table class="properties"></table>\n');
  });

  it('turns callouts into details elements', () => {
    expect(page('> [!note]- **Hi**\n> inner *text*\n\nrest')).toContain(
      '<details class="callout note"><summary><strong>Hi</strong></summary>\n<p>inner <em>text</em></p>\n</details>\n<p>rest</p>',
    );
  });

  it('shows raw HTML as text and blocks unsafe links', () => {
    const out = page(
      '<b>x</b> [bad](javascript:x) [ok](https://a.test "t\\"") ![p](data:x) ![q](q.png)',
    );
    expect(out).toContain('&lt;b&gt;x&lt;/b&gt;');
    expect(out).not.toContain('javascript');
    expect(out).toContain('<a href="https://a.test" title="t&quot;">ok</a>');
    expect(out).toContain('p');
    expect(out).toContain('<img src="q.png" alt="q" loading="lazy">');
  });

  it('shows image links as pictures', () => {
    expect(page('[look](img/a.PNG?x=1)')).toContain(
      '<a href="img/a.PNG?x=1"><img src="img/a.PNG?x=1" alt="look" loading="lazy"></a>',
    );
    expect(page('[look](https://a.test/a.png)')).toContain(
      '<a href="https://a.test/a.png">look</a>',
    );
  });
});

describe('word text', () => {
  it('escapes and strips for XML', () => {
    expect(xml('a<b>&"\u0001￾\t')).toBe('a&lt;b&gt;&amp;&quot;\t');
  });

  it('decodes character references', () => {
    expect(decodeEntities('&amp;&LT;&#65;&#x42;&nbsp;&apos;&other;')).toBe("&<AB '&other;");
    expect(() => decodeEntities('&#1114112;')).toThrow(RangeError);
  });

  it('writes runs', () => {
    expect(run('a\tb\nc', { bold: true, code: true, link: true })).toBe(
      '<w:r><w:rPr><w:rStyle w:val="Hyperlink"/><w:rStyle w:val="CodeChar"/><w:b/></w:rPr><w:t xml:space="preserve">a</w:t><w:tab/><w:t xml:space="preserve">b</w:t><w:br/><w:t xml:space="preserve">c</w:t></w:r>',
    );
    expect(run('', {})).toBe('<w:r></w:r>');
  });

  it('knows what Word can show, quirks included', () => {
    expect([embedsInWord('a.PNG'), embedsInWord('a.webp'), embedsInWord('constructor')]).toEqual([
      true,
      false,
      true,
    ]);
  });
});

const PNG = new Uint8Array(24);
PNG.set([0x89, 0x50, 0x4e, 0x47]);
new DataView(PNG.buffer).setUint32(16, 100);
new DataView(PNG.buffer).setUint32(20, 50);

const unpack = (bytes: Uint8Array) =>
  Object.fromEntries(Object.entries(unzipSync(bytes)).map(([name, data]) => [name, data]));

describe('renderDocx', () => {
  it('packs the parts in order', () => {
    const files = unpack(renderDocx('hello', 'My "title"', () => undefined));
    expect(Object.keys(files)).toEqual([
      '[Content_Types].xml',
      '_rels/.rels',
      'docProps/core.xml',
      'word/document.xml',
      'word/styles.xml',
      'word/numbering.xml',
      'word/_rels/document.xml.rels',
    ]);
    expect(strFromU8(files['docProps/core.xml'] as Uint8Array)).toContain(
      '<dc:title>My &quot;title&quot;</dc:title>',
    );
    expect(strFromU8(files['word/document.xml'] as Uint8Array)).toContain(
      '<w:body><w:p><w:r><w:t xml:space="preserve">hello</w:t></w:r></w:p><w:sectPr>',
    );
    expect(
      strFromU8(files['word/numbering.xml'] as Uint8Array).endsWith(
        '</w:abstractNum></w:numbering>',
      ),
    ).toBe(true);
  });

  it('writes headings, links, lists and tables', () => {
    const md = [
      '---',
      'k: v',
      '---',
      '# Head',
      '[site](https://a.test) [no](javascript:x)',
      '3. one\n4. two\n   - nested',
      '- [x] done',
      '| a | b |\n|:-:|--:|\n| 1 | 2 |',
      '> quoted',
      '> [!note] Cap',
      '> body',
    ]
      .join('\n\n')
      .replace('> quoted\n\n> [!note]', '> quoted\n> [!note]');
    const files = unpack(renderDocx(md, 't', () => undefined));
    const doc = strFromU8(files['word/document.xml'] as Uint8Array);
    expect(doc).toContain('<w:pStyle w:val="Property"/>');
    expect(doc).toContain('<w:pStyle w:val="Heading1"/>');
    expect(doc).toContain('<w:hyperlink r:id="rId10">');
    expect(doc).toContain('<w:jc w:val="center"/>');
    expect(doc).toContain('<w:jc w:val="right"/>');
    expect(doc).toContain('<w:tblHeader/>');
    expect(doc).toContain('<w:pStyle w:val="Quote"/>');
    expect(doc).toContain('<w:pStyle w:val="CalloutTitle"/>');
    expect(doc).toContain('<w:ilvl w:val="1"/>');
    expect(doc).toContain('☑ ');
    const numbering = strFromU8(files['word/numbering.xml'] as Uint8Array);
    expect(numbering).toContain(
      '<w:num w:numId="1"><w:abstractNumId w:val="1"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="3"/>',
    );
    expect(numbering).toContain('<w:num w:numId="2"><w:abstractNumId w:val="0"/>');
    const rels = strFromU8(files['word/_rels/document.xml.rels'] as Uint8Array);
    expect(rels).toContain(
      '<Relationship Id="rId10" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://a.test" TargetMode="External"/>',
    );
  });

  it('embeds pictures it is given, scaled to fit the page', () => {
    const asked = vi.fn((href: string) => (href === 'files/my pic.png' ? PNG : undefined));
    const files = unpack(
      renderDocx(
        '![alt "q"](files/my%20pic.png) ![gone](files/x.png) ![web](https://a.test/a.png)',
        't',
        asked,
      ),
    );
    expect(asked.mock.calls.map(([href]) => href)).toEqual(['files/my pic.png', 'files/x.png']);
    const doc = strFromU8(files['word/document.xml'] as Uint8Array);
    expect(doc).toContain('<wp:extent cx="952500" cy="476250"/>');
    expect(doc).toContain('descr="alt &quot;q&quot;"');
    expect(doc).toContain('<a:blip r:embed="rId10"/>');
    expect(files['word/media/image1.png']).toEqual(PNG);
    expect(strFromU8(files['[Content_Types].xml'] as Uint8Array)).toContain('Extension="png"');
  });

  it('retries with the raw path when the decoded one fails', () => {
    const seen: string[] = [];
    renderDocx('![a](p%20q.png)', 't', (href) => {
      seen.push(href);
      if (href === 'p q.png') throw new Error('nope');
      return PNG;
    });
    expect(seen).toEqual(['p q.png', 'p%20q.png']);
  });

  it('refuses invalid character references', () => {
    expect(() => renderDocx('&#9999999999;', 't', () => undefined)).toThrow(RangeError);
  });
});
