/** Putting the pieces of a Word file together into a ZIP. */
import { strToU8, zipSync, type Zippable } from 'fflate';
import { CONTENT_TYPES_PART, ROOT_RELS_PART, STYLES_PART, XML_DECLARATION } from './fixed-texts';
import { xml } from './word-text';

export const REL_BASE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

export interface Relation {
  id: string;
  type: string;
  target: string;
  external: boolean;
}

export interface NumberedList {
  ordered: boolean;
  start: number;
}

export interface MediaFile {
  name: string;
  bytes: Uint8Array;
}

function relationXml(rel: Relation): string {
  const mode = rel.external ? ' TargetMode="External"' : '';
  return `<Relationship Id="${rel.id}" Type="${REL_BASE}/${rel.type}" Target="${xml(rel.target)}"${mode}/>`;
}

const BULLETS = ['•', '◦', '▪'];
const ORDERED_FORMATS = ['decimal', 'lowerLetter', 'lowerRoman'];

/** Nine indentation levels of bullets or numbers, as Word's multilevel list definition. */
function listDefinition(id: number, format: (level: number) => [string, string]): string {
  const levels = Array.from({ length: 9 }, (_, level) => {
    const [numFmt, text] = format(level);
    return (
      `<w:lvl w:ilvl="${level}"><w:start w:val="1"/><w:numFmt w:val="${numFmt}"/>` +
      `<w:lvlText w:val="${text}"/><w:lvlJc w:val="left"/>` +
      `<w:pPr><w:ind w:left="${720 * (level + 1)}" w:hanging="360"/></w:pPr></w:lvl>`
    );
  });
  return `<w:abstractNum w:abstractNumId="${id}"><w:multiLevelType w:val="hybridMultilevel"/>${levels.join('')}</w:abstractNum>`;
}

function numberingPart(lists: NumberedList[]): string {
  const bullets = listDefinition(0, (level) => ['bullet', BULLETS[level % 3] as string]);
  const numbers = listDefinition(1, (level) => [
    ORDERED_FORMATS[level % 3] as string,
    `%${level + 1}.`,
  ]);
  const instances = lists.map(
    (list, index) =>
      `<w:num w:numId="${index + 1}"><w:abstractNumId w:val="${list.ordered ? 1 : 0}"/>` +
      `<w:lvlOverride w:ilvl="0"><w:startOverride w:val="${list.start}"/></w:lvlOverride></w:num>`,
  );
  return (
    `${XML_DECLARATION}\n<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">` +
    `${bullets}${numbers}${instances.join('')}</w:numbering>`
  );
}

const NAMESPACES = [
  ['w', 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'],
  ['r', REL_BASE],
  ['wp', 'http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing'],
  ['a', 'http://schemas.openxmlformats.org/drawingml/2006/main'],
  ['pic', 'http://schemas.openxmlformats.org/drawingml/2006/picture'],
]
  .map(([prefix, uri]) => `xmlns:${prefix}="${uri}"`)
  .join(' ');

const PAGE_SETUP =
  '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/>' +
  '<w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="567" w:footer="567" w:gutter="0"/>' +
  '</w:sectPr>';

const CORE_NAMESPACES =
  'xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" ' +
  'xmlns:dc="http://purl.org/dc/elements/1.1/"';

export interface WordContent {
  title: string;
  body: string;
  relations: Relation[];
  lists: NumberedList[];
  media: MediaFile[];
}

/** The finished .docx file's bytes. */
export function packWord(content: WordContent): Uint8Array {
  const fixed: Relation[] = [
    { id: 'rId1', type: 'styles', target: 'styles.xml', external: false },
    { id: 'rId2', type: 'numbering', target: 'numbering.xml', external: false },
  ];
  const relations = [...fixed, ...content.relations].map(relationXml).join('');
  const parts: [string, string][] = [
    ['[Content_Types].xml', CONTENT_TYPES_PART],
    ['_rels/.rels', ROOT_RELS_PART],
    [
      'docProps/core.xml',
      `${XML_DECLARATION}\n<cp:coreProperties ${CORE_NAMESPACES}><dc:title>${xml(content.title)}</dc:title></cp:coreProperties>`,
    ],
    [
      'word/document.xml',
      `${XML_DECLARATION}\n<w:document ${NAMESPACES}><w:body>${content.body}${PAGE_SETUP}</w:body></w:document>`,
    ],
    ['word/styles.xml', STYLES_PART],
    ['word/numbering.xml', numberingPart(content.lists)],
    [
      'word/_rels/document.xml.rels',
      `${XML_DECLARATION}\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${relations}</Relationships>`,
    ],
  ];
  const archive: Zippable = {};
  for (const [name, text] of parts) archive[name] = [strToU8(text), { level: 6 }];
  for (const file of content.media) archive[`word/media/${file.name}`] = [file.bytes, { level: 0 }];
  return zipSync(archive);
}
