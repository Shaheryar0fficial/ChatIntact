// Produces the Chrome Web Store pictures in store/:
//   - five 1280x800 screenshots (the real extension running on a test stand with
//     invented chats, set inside a captioned frame), and
//   - the small (440x280) and marquee (1400x560) promo tiles.
//
// Usage: node scripts/store-images.mjs
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildExtension, sleep, startStand, waitFor } from '../tests/e2e/harness.mjs';
import { fakeClaude, fixture } from '../tests/e2e/fakes.mjs';

const PROJECT_ROOT = join(import.meta.dirname, '..');
const STORE_DIR = join(PROJECT_ROOT, 'store');
const PALETTE = { backdrop: '#14161f', panel: '#1b1e29', text: '#f2f2ee', accent: '#45e0a8' };
const FONT_STACK = '-apple-system, "Helvetica Neue", Arial, sans-serif';

/** Fixed, recognisable ids for the stand's fake Claude account. */
const fakeUuid = (n) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;

/** The invented chats, newest first. `ask` and `reply` are the visible exchange. */
const CHATS = [
  {
    title: 'Trip plan for Lisbon in May',
    project: null,
    ask: 'Plan four days in Lisbon in May on a budget of 900 euros, with one day trip.',
    reply:
      'Day 1: Alfama and the castle. Day 2: Belém. Day 3: a day trip to Sintra. Day 4: LX Factory. Keep about 150 euros of the budget for food.',
  },
  {
    title: 'Kitchen layout options',
    project: 'Home renovation',
    ask: 'Our kitchen is 3.2 × 4 m with a window on the long wall. Which layouts work?',
    reply:
      'An L-shape along the window wall, a galley if the door is on the short side, or a U-shape if you give up the table.',
  },
  {
    title: 'Python script to clean a CSV',
    project: null,
    ask: 'Write a Python script that drops empty rows and trims spaces in a CSV.',
    reply:
      'Use pandas: read the file, strip the text columns, drop rows where every cell is empty, and write it back.',
  },
  {
    title: 'Literature review outline',
    project: 'Thesis',
    ask: 'Outline a literature review on remote work and productivity.',
    reply:
      'Five parts: definitions, measures of productivity, evidence before 2020, the pandemic shift, and open questions.',
  },
  {
    title: 'Weekly meal plan with shopping list',
    project: null,
    ask: 'Make a weekly meal plan for two with a grocery budget of 80 euros.',
    reply:
      'Seven dinners built on lentils, chicken thighs and seasonal vegetables, and a shopping list that stays within the budget.',
  },
  {
    title: 'Tile and paint budget',
    project: 'Home renovation',
    ask: 'How much budget do I need for tiles and paint in a 6 m² bathroom?',
    reply:
      'Tiles at 30 €/m² for walls and floor come to about 600 €; paint and primer for the ceiling add 60 €. Plan a budget of 750 € with a margin.',
  },
  {
    title: 'Explain Rust lifetimes with examples',
    project: null,
    ask: 'Explain Rust lifetimes with a short example.',
    reply:
      "A lifetime says how long a reference is valid; fn longest<'a>(x: &'a str, y: &'a str) -> &'a str returns a reference that lives as long as both inputs.",
  },
  {
    title: 'Survey questions for chapter 3',
    project: 'Thesis',
    ask: 'Draft ten survey questions about working from home for chapter 3.',
    reply:
      'Questions on hours, interruptions, tools, meetings, focus time and how people judge their own productivity.',
  },
  {
    title: 'Cover letter for a data analyst role',
    project: null,
    ask: 'Write a short cover letter for a junior data analyst role.',
    reply:
      'Three paragraphs: why this company, one project with SQL and dashboards, and what you would do in the first months.',
  },
  {
    title: 'Marathon training schedule',
    project: null,
    ask: 'A 16-week marathon plan for someone who runs 30 km a week now.',
    reply:
      'Build to 60 km a week, with one long run each Sunday growing to 32 km, and three easier weeks along the way.',
  },
  {
    title: 'SQL query for monthly revenue',
    project: null,
    ask: 'SQL for monthly revenue against the budget table.',
    reply:
      'Group the orders by month, sum the amounts and join the budget table on the month to show the difference.',
  },
  {
    title: 'Garden watering system',
    project: 'Home renovation',
    ask: 'Design a drip watering system for six raised beds.',
    reply:
      'A 16 mm main line, one tap timer and drip lines of 2 l/h, about 40 minutes every second morning in summer.',
  },
  {
    title: 'Summary of the interview notes',
    project: 'Thesis',
    ask: 'Summarize the main themes of these interview notes.',
    reply:
      'Flexibility matters most, meetings cost the most focus, and most people want two office days a week.',
  },
  {
    title: 'Birthday party ideas for a 7-year-old',
    project: null,
    ask: 'Party ideas for a 7-year-old who loves dinosaurs, on a small budget.',
    reply:
      'A dinosaur dig in a sandbox, a fossil cookie hunt and paper-plate masks, all for under 50 euros.',
  },
];

/** The fake Claude account: every chat, the chat list, and one project with its chats. */
function buildStandData() {
  const template = JSON.stringify(fixture('claude', 'conversation-branches.json'));
  const listTemplate = fixture('claude', 'conversations-list-v2.json').data[4];
  const chatsById = {};
  const listing = [];
  const projectId = fakeUuid(0x33);

  CHATS.forEach(({ title, project, ask, reply }, position) => {
    const uuid = fakeUuid(0x500 + position);
    const day = String(20 - position).padStart(2, '0');
    const startedAt = `2026-10-${day}T09:${String(10 + position).padStart(2, '0')}:00.000000Z`;
    const changedAt = `2026-10-${day}T11:${String(20 + position).padStart(2, '0')}:00.000000Z`;

    const chat = JSON.parse(template.replaceAll(fakeUuid(3), uuid));
    Object.assign(chat, { name: title, created_at: startedAt, updated_at: changedAt });
    // Only the visible branch matters: the edited question and its reply.
    for (const message of chat.chat_messages) {
      const fromUser = message.sender === 'human';
      const words = fromUser ? ask : reply;
      message.text = words;
      for (const part of message.content ?? []) {
        if (part.type === 'text') part.text = words;
      }
      message.created_at = fromUser ? startedAt : startedAt.replace(/:00\.000000Z$/, ':40.000000Z');
    }
    chatsById[uuid] = chat;

    listing.push({
      ...listTemplate,
      uuid,
      name: title,
      created_at: startedAt,
      updated_at: changedAt,
      ...(project ? { project_uuid: projectId, project: { uuid: projectId, name: project } } : {}),
    });
  });

  const chatInProject = fixture('claude', 'conversation-in-project.json');
  chatInProject.name = 'Kitchen layout options';
  chatsById[chatInProject.uuid] = chatInProject;

  return {
    chats: chatsById,
    list: listing,
    projects: [
      {
        project: { ...fixture('claude', 'project.json'), name: 'Home renovation' },
        docs: fixture('claude', 'project-docs.json'),
        files: fixture('claude', 'project-files.json'),
        conversations: fixture('claude', 'project-conversations.json'),
      },
    ],
    chatInProject: chatInProject.uuid,
  };
}

// ------------------------------------------------------------ taking pictures

/** Resizes the tab's viewport and saves a PNG of what it shows. */
async function capture(stand, session, width, height, file) {
  const viewport = { width, height, deviceScaleFactor: 1, mobile: false };
  await stand.send('Emulation.setDeviceMetricsOverride', viewport, session);
  await sleep(600);
  const { result } = await stand.send('Page.captureScreenshot', { format: 'png' }, session);
  writeFileSync(file, Buffer.from(result.data, 'base64'));
}

/** Writes `html` to a file, opens it in the stand's browser and captures it. */
async function captureHtml(stand, folder, name, html, width, height, file) {
  const htmlFile = join(folder, `${name}.html`);
  writeFileSync(htmlFile, html);
  await capture(stand, await stand.openTab(`file://${htmlFile}`), width, height, file);
}

const asDataUrl = (file) => `data:image/png;base64,${readFileSync(file).toString('base64')}`;

/** Turns `{ selector: { property: value } }` into CSS text, one declaration per line. */
function css(rules) {
  return Object.entries(rules)
    .map(([selector, declarations]) => {
      const body = Object.entries(declarations)
        .map(([property, value]) => `  ${property}: ${value};`)
        .join('\n');
      return `${selector} {\n${body}\n}`;
    })
    .join('\n');
}

const page = (styles, markup) =>
  `<!doctype html>\n<meta charset="utf-8">\n<style>\n${css(styles)}\n</style>\n${markup}`;

/** A screenshot set in the brand frame: caption above, picture below. */
function framed(caption, imageFile) {
  return page(
    {
      'html, body': { margin: 0, width: '1280px', height: '800px', overflow: 'hidden' },
      body: {
        background: `radial-gradient(circle at 20% 0%, #262b3b, ${PALETTE.panel} 45%, ${PALETTE.backdrop})`,
        'font-family': FONT_STACK,
        color: PALETTE.text,
        display: 'flex',
        'flex-direction': 'column',
        'align-items': 'center',
      },
      h1: {
        margin: '44px 0 30px',
        'font-size': '40px',
        'font-weight': 750,
        'letter-spacing': '-0.01em',
      },
      'h1 b': { color: PALETTE.accent, 'font-weight': 'inherit' },
      '.pic': {
        flex: 1,
        display: 'flex',
        'align-items': 'flex-start',
        'justify-content': 'center',
      },
      '.pic img': {
        'max-width': '1160px',
        'max-height': '640px',
        'border-radius': '14px',
        'box-shadow': '0 24px 60px rgba(0, 0, 0, 0.45)',
      },
    },
    `<h1>${caption}</h1><div class="pic"><img src="${asDataUrl(imageFile)}"></div>`,
  );
}

/** A plain, brand-free chat page with the real popup laid over its corner. */
function chatBehindPopup({ popupImage, icon }) {
  const bubble = (side, words) => `<div class="m ${side}"><div class="b">${words}</div></div>`;
  const conversation = [
    bubble('u', 'Our kitchen is 3.2 × 4 m with a window on the long wall. Which layouts work?'),
    bubble(
      'a',
      'Three good options for that room:<br>1. <b>L-shape</b> along the window wall and the short wall.<br>2. <b>Galley</b> with two parallel runs, if the door is on the short side.<br>3. <b>U-shape</b> if you can give up the dining table.',
    ),
    bubble('u', 'Draw the L-shape with dimensions and list the cabinets.'),
    bubble(
      'a',
      'Here is the plan as <code>kitchen-l-shape.pdf</code> and the cabinet list as <code>cabinets.csv</code>.',
    ),
  ].join('\n');
  return page(
    {
      'html, body': { margin: 0, width: '1160px', height: '640px', overflow: 'hidden' },
      body: {
        'font-family': FONT_STACK,
        background: '#f6f6f3',
        color: '#1d1d1f',
        position: 'relative',
      },
      '.bar': {
        height: '46px',
        background: '#e9e9e5',
        'border-bottom': '1px solid #d6d6d0',
        display: 'flex',
        'align-items': 'center',
        gap: '10px',
        padding: '0 16px',
      },
      '.dot': { width: '12px', height: '12px', 'border-radius': '50%', background: '#d0d0ca' },
      '.url': {
        'margin-left': '18px',
        flex: 1,
        height: '28px',
        'border-radius': '14px',
        background: '#fff',
        display: 'flex',
        'align-items': 'center',
        padding: '0 14px',
        color: '#6b6b66',
        'font-size': '14px',
      },
      '.ext': {
        width: '28px',
        height: '28px',
        'border-radius': '7px',
        background: `url(${icon}) center/cover`,
      },
      '.chat': {
        width: '640px',
        margin: '28px 0 0 70px',
        display: 'flex',
        'flex-direction': 'column',
        gap: '16px',
      },
      '.m': { display: 'flex' },
      '.m.u': { 'justify-content': 'flex-end' },
      '.b': {
        'max-width': '470px',
        padding: '14px 18px',
        'border-radius': '16px',
        'font-size': '16px',
        'line-height': 1.45,
        background: '#fff',
        'box-shadow': '0 1px 2px rgba(0,0,0,.06)',
      },
      '.u .b': { background: '#e3e8f4' },
      code: {
        'font-family': 'ui-monospace, Menlo, monospace',
        'font-size': '14px',
        background: '#f0f0ec',
        padding: '1px 5px',
        'border-radius': '4px',
      },
      '.popup': {
        position: 'absolute',
        top: '52px',
        right: '16px',
        width: '320px',
        'border-radius': '12px',
        overflow: 'hidden',
        'box-shadow': '0 18px 48px rgba(0,0,0,.35)',
      },
      '.popup img': { display: 'block', width: '320px' },
    },
    [
      '<div class="bar"><span class="dot"></span><span class="dot"></span><span class="dot"></span>',
      '<div class="url">Kitchen layout options</div><div class="ext"></div></div>',
      `<div class="chat">\n${conversation}\n</div>`,
      `<div class="popup"><img src="${popupImage}"></div>`,
    ].join('\n'),
  );
}

/** A saved note as a Markdown reader shows it, beside its folder tree. */
function noteWithFolderTree() {
  const treeRows = [
    ['d', '📁 AI Chats'],
    ['d i1', '📁 Projects'],
    ['d i2', '📁 Home renovation (Claude)'],
    ['i3', '📄 Home renovation (Claude).md'],
    ['i3', '📁 knowledge'],
    ['i3', '📁 chats'],
    ['d i1', '📁 Kitchen layout options - 2026-10-19 (Claude)'],
    ['i2 on', '📄 Kitchen layout options - 2026-10-19 (Claude).md'],
    ['d i2', '📁 files'],
    ['i3', '📕 kitchen-l-shape.pdf'],
    ['i3', '📊 cabinets.csv'],
  ];
  const properties = [
    ['platform', 'claude'],
    ['created', '2026-10-19 09:12'],
    ['project', 'Home renovation'],
    ['model', 'claude-opus-5-5'],
    ['attachments', '2'],
    ['tags', 'ai-chat, claude'],
  ];
  return page(
    {
      'html, body': { margin: 0, width: '1160px', height: '640px', overflow: 'hidden' },
      body: {
        display: 'flex',
        'font-family': FONT_STACK,
        background: '#202230',
        color: '#e6e6e1',
      },
      '.tree': {
        width: '430px',
        flex: 'none',
        background: '#181a24',
        padding: '22px 18px',
        'font-size': '14px',
        'line-height': 2,
        color: '#b9bbc6',
        'box-sizing': 'border-box',
      },
      '.tree div': { 'white-space': 'nowrap', overflow: 'hidden', 'text-overflow': 'ellipsis' },
      '.tree .d': { color: '#e6e6e1' },
      '.tree .i1': { 'padding-left': '18px' },
      '.tree .i2': { 'padding-left': '36px' },
      '.tree .i3': { 'padding-left': '54px' },
      '.tree .on': { color: PALETTE.accent },
      '.note': {
        flex: 1,
        padding: '26px 40px',
        'font-size': '15.5px',
        'line-height': 1.55,
        overflow: 'hidden',
      },
      '.props': {
        border: '1px solid #343748',
        'border-radius': '10px',
        padding: '10px 14px',
        'font-size': '13.5px',
        color: '#a9abb8',
        display: 'grid',
        'grid-template-columns': '110px 1fr',
        gap: '3px 10px',
        'margin-bottom': '18px',
      },
      '.props span:nth-child(odd)': { color: '#7f8293' },
      h1: { 'font-size': '26px', margin: '0 0 14px' },
      h2: { 'font-size': '17px', margin: '18px 0 6px', color: PALETTE.text },
      '.callout': {
        'border-left': `3px solid ${PALETTE.accent}`,
        background: '#2a2c3a',
        padding: '8px 12px',
        'border-radius': '6px',
        color: '#b9bbc6',
        'font-size': '14px',
        margin: '8px 0',
      },
      a: { color: '#8ab4ff', 'text-decoration': 'none' },
    },
    [
      `<div class="tree">\n${treeRows.map(([cls, label]) => `<div class="${cls}">${label}</div>`).join('\n')}\n</div>`,
      '<div class="note">',
      `<div class="props">\n${properties.map(([k, v]) => `<span>${k}</span><span>${v}</span>`).join('\n')}\n</div>`,
      '<h1>Kitchen layout options</h1>',
      '<h2>User · 2026-10-19 09:12</h2>',
      'Our kitchen is 3.2 × 4 m with a window on the long wall. Which layouts work?',
      '<h2>Claude · 2026-10-19 09:13</h2>',
      '<div class="callout">▸ Thinking</div>',
      'Three good options for that room: an <b>L-shape</b>, a <b>galley</b>, or a <b>U-shape</b>…',
      '<h2>Claude · 2026-10-19 09:15</h2>',
      'Here is the plan and the cabinet list.<br>',
      '<b>Attachments:</b> <a>kitchen-l-shape.pdf</a> · <a>cabinets.csv</a>',
      '</div>',
    ].join('\n'),
  );
}

/** The small promo tile: icon, name, one line about what it does. */
function smallTile(icon) {
  return page(
    {
      'html, body': { margin: 0, width: '440px', height: '280px', overflow: 'hidden' },
      body: {
        background: `radial-gradient(circle at 25% 40%, #262b3b, ${PALETTE.panel} 55%, ${PALETTE.backdrop})`,
        'font-family': FONT_STACK,
        color: PALETTE.text,
        display: 'flex',
        'align-items': 'center',
        gap: '18px',
        padding: '0 26px',
        'box-sizing': 'border-box',
      },
      img: { width: '150px', height: '150px', flex: 'none' },
      '.brand': {
        color: PALETTE.accent,
        'font-size': '14px',
        'font-weight': 700,
        'letter-spacing': '.12em',
      },
      h1: { margin: '4px 0 8px', 'font-size': '30px', 'line-height': 1.05, 'font-weight': 800 },
      p: {
        margin: 0,
        'font-size': '14px',
        'line-height': 1.35,
        color: 'rgba(242,242,238,.82)',
      },
    },
    `<img src="${icon}"><div><div class="brand">CHATINTACT</div><h1>Export<br>AI chats</h1>\n<p>Claude, Gemini, Grok and ChatGPT chats to Markdown, with every file</p></div>`,
  );
}

/** The marquee tile for the store carousel: the same card, wider. */
function wideTile(icon) {
  const services = ['Claude', 'Gemini', 'Grok', 'ChatGPT'];
  return page(
    {
      'html, body': { margin: 0, width: '1400px', height: '560px', overflow: 'hidden' },
      body: {
        background: `radial-gradient(circle at 18% 50%, #262b3b, ${PALETTE.panel} 45%, ${PALETTE.backdrop})`,
        'font-family': FONT_STACK,
        color: PALETTE.text,
        display: 'flex',
        'align-items': 'center',
        gap: '56px',
        padding: '0 110px',
        'box-sizing': 'border-box',
      },
      img: { width: '380px', height: '380px', flex: 'none' },
      '.brand': {
        color: PALETTE.accent,
        'font-size': '30px',
        'font-weight': 700,
        'letter-spacing': '.12em',
      },
      h1: {
        margin: '10px 0 18px',
        'font-size': '84px',
        'line-height': 1,
        'font-weight': 800,
        'letter-spacing': '-0.02em',
      },
      p: {
        margin: '0 0 24px',
        'font-size': '32px',
        'line-height': 1.3,
        color: 'rgba(242,242,238,.82)',
        'max-width': '760px',
      },
      '.chips': { display: 'flex', gap: '14px' },
      '.chip': {
        border: '2px solid rgba(255,176,0,.75)',
        color: PALETTE.accent,
        'border-radius': '999px',
        padding: '8px 22px',
        'font-size': '26px',
        'font-weight': 600,
      },
    },
    [
      `<img src="${icon}"><div><div class="brand">CHATINTACT</div><h1>ChatIntact</h1>`,
      '<p>Save your chats and projects as Markdown, with every file in its original format.</p>',
      `<div class="chips">${services.map((name) => `<span class="chip">${name}</span>`).join('')}</div></div>`,
    ].join('\n'),
  );
}

// -------------------------------------------------------------- the whole run

/** Makes "a folder you choose" in the extension's private file system and remembers it. */
function rememberFolderScript() {
  return [
    '(async () => {',
    '  const storage = await navigator.storage.getDirectory();',
    "  const folder = await storage.getDirectoryHandle('AI Chats', { create: true });",
    '  const database = await new Promise((resolve, reject) => {',
    "    const open = indexedDB.open('chatintact', 1);",
    "    open.onupgradeneeded = () => open.result.createObjectStore('handles');",
    '    open.onsuccess = () => resolve(open.result);',
    '    open.onerror = () => reject(open.error);',
    '  });',
    '  await new Promise((resolve, reject) => {',
    "    const writing = database.transaction('handles', 'readwrite');",
    "    writing.objectStore('handles').put(folder, 'export-folder');",
    "    writing.objectStore('handles').put(folder, 'search-folder');",
    '    writing.oncomplete = resolve;',
    '    writing.onerror = () => reject(writing.error);',
    '  });',
    '  database.close();',
    "  return 'ok';",
    '})()',
  ].join('\n');
}

const buildDir = mkdtempSync(join(tmpdir(), 'chatintact-store-'));
const workDir = mkdtempSync(join(tmpdir(), 'chatintact-shots-'));
mkdirSync(STORE_DIR, { recursive: true });

try {
  buildExtension(PROJECT_ROOT, buildDir);
  const data = buildStandData();
  const stand = await startStand({ extDir: buildDir, ...fakeClaude(data) });
  try {
    const pages = `chrome-extension://${stand.extensionId}/src/ui`;
    const work = (name) => join(workDir, name);
    const out = (name) => join(STORE_DIR, name);
    const frameIt = (name, caption, source, destination) =>
      captureHtml(stand, workDir, name, framed(caption, work(source)), 1280, 800, out(destination));

    await stand.settings({ delayBetweenChatsMs: 0, destination: 'folder' });
    await stand.inExtension(rememberFolderScript());
    const icon = asDataUrl(join(PROJECT_ROOT, 'assets/logo.png'));

    // Screenshot 1: the popup, opened on a chat that belongs to a project.
    const chatUrl = `https://claude.ai/chat/${data.chatInProject}`;
    const chatTab = await stand.inExtension(
      `chrome.tabs.create({ url: '${chatUrl}', active: false }).then((tab) => tab.id)`,
    );
    await sleep(2500);
    const { result: blank } = await stand.send('Target.createTarget', { url: 'about:blank' });
    const { result: link } = await stand.send('Target.attachToTarget', {
      targetId: blank.targetId,
      flatten: true,
    });
    const popup = link.sessionId;
    await stand.send('Page.enable', {}, popup);
    // The popup asks for the active tab; point it at the chat tab opened above.
    await stand.send(
      'Page.addScriptToEvaluateOnNewDocument',
      {
        source: `chrome.tabs.query = () => Promise.resolve([{ id: ${chatTab}, url: '${chatUrl}' }]);`,
      },
      popup,
    );
    await stand.send('Page.navigate', { url: `${pages}/popup/index.html` }, popup);
    await sleep(3000);
    const popupHeight = await stand.ev(
      popup,
      `Math.ceil(document.querySelector('main').getBoundingClientRect().height)`,
    );
    await capture(stand, popup, 320, popupHeight, work('popup.png'));
    await captureHtml(
      stand,
      workDir,
      'chat',
      chatBehindPopup({ popupImage: asDataUrl(work('popup.png')), icon }),
      1160,
      640,
      work('chat.png'),
    );
    await frameIt(
      'frame1',
      'Save the chat you are reading <b>in one click</b>',
      'chat.png',
      'screenshot-1-popup.png',
    );

    // The export page, used for screenshots 4, 2 and 3 (in that order).
    const exportPage = await stand.openTab(`${pages}/export-page/index.html?platform=claude`);
    const countRows = () => stand.ev(exportPage, `document.querySelectorAll('tbody tr').length`);
    const runExport = async () => {
      const previousStart = (await stand.job())?.started;
      await stand.ev(exportPage, `document.querySelector('.actions button.primary').click()`);
      await waitFor(
        async () => {
          const job = await stand.job();
          return job && job.started !== previousStart && job.status === 'finished';
        },
        120000,
        'the export',
      );
      await sleep(1500);
    };
    await waitFor(async () => (await countRows()) === CHATS.length, 60000, 'the list');

    // Screenshot 4: five chats saved, with progress and statuses.
    await stand.ev(
      exportPage,
      `[...document.querySelectorAll('tbody input[type=checkbox]')].slice(0, 5).forEach((box) => box.click())`,
    );
    await runExport();
    await stand.ev(exportPage, `window.scrollTo(0, 0)`);
    await capture(stand, exportPage, 1160, 640, work('done.png'));
    await frameIt(
      'frame4',
      'Hundreds of chats in the background, <b>with a report</b>',
      'done.png',
      'screenshot-4-progress.png',
    );

    // Screenshot 2: on the next visit only the unsaved chats are listed, all ticked.
    await stand.ev(exportPage, 'location.reload()');
    await sleep(1500);
    await waitFor(async () => (await countRows()) === CHATS.length, 60000, 'the list again');
    await stand.ev(
      exportPage,
      `[...document.querySelectorAll('.progress button')].find((button) => /Hide/.test(button.innerText))?.click()`,
    );
    await stand.ev(
      exportPage,
      [
        '(() => {',
        "  const choices = [...document.querySelectorAll('.filters select')];",
        "  const state = choices.find((select) => [...select.options].some((o) => o.value === 'new'));",
        "  state.value = 'new';",
        "  state.dispatchEvent(new Event('change', { bubbles: true }));",
        '})()',
      ].join('\n'),
    );
    await waitFor(
      async () => (await countRows()) === CHATS.length - 5,
      10000,
      'the chats not saved',
    );
    await stand.ev(exportPage, `document.querySelector('thead input[type=checkbox]').click()`);
    await capture(stand, exportPage, 1160, 640, work('list.png'));
    await frameIt(
      'frame2',
      'See what is left to save — <b>and pick it all</b>',
      'list.png',
      'screenshot-2-choose.png',
    );

    // Screenshot 3: save everything, then search all services at once.
    await runExport();
    const searchPage = await stand.openTab(`${pages}/search/index.html`);
    const searchBox = `document.querySelector('input[type=search]')`;
    await waitFor(() => stand.ev(searchPage, `Boolean(${searchBox})`), 60000, 'the archive');
    await stand.ev(
      searchPage,
      `(() => { const field = ${searchBox}; field.value = 'budget'; field.dispatchEvent(new Event('input', { bubbles: true })); })()`,
    );
    await waitFor(
      () => stand.ev(searchPage, `document.querySelectorAll('.hits li').length > 3`),
      10000,
      'the hits',
    );
    await stand.ev(
      searchPage,
      `[...document.querySelectorAll('.hits li')].find((item) => /Tile and paint/.test(item.innerText)).click()`,
    );
    await waitFor(
      () =>
        stand.ev(
          searchPage,
          `Boolean(document.querySelector('.viewer iframe')?.contentDocument?.querySelector('mark'))`,
        ),
      10000,
      'the note',
    );
    await sleep(800);
    await stand.ev(searchPage, `window.scrollTo(0, 0)`);
    await capture(stand, searchPage, 1160, 640, work('search.png'));
    await frameIt(
      'frame3',
      'Search every saved chat at once — <b>on your computer</b>',
      'search.png',
      'screenshot-3-search.png',
    );

    // Screenshot 5: a saved note beside its folder.
    await captureHtml(stand, workDir, 'note', noteWithFolderTree(), 1160, 640, work('note.png'));
    await frameIt(
      'frame5',
      'Markdown notes with <b>every file</b>, ready for Obsidian',
      'note.png',
      'screenshot-5-note.png',
    );

    // The two promo tiles.
    await captureHtml(
      stand,
      workDir,
      'tile',
      smallTile(icon),
      440,
      280,
      out('promo-small-440x280.png'),
    );
    await captureHtml(
      stand,
      workDir,
      'marquee',
      wideTile(icon),
      1400,
      560,
      out('promo-marquee-1400x560.png'),
    );
  } finally {
    await stand.close();
  }
} finally {
  rmSync(buildDir, { recursive: true, force: true });
  rmSync(workDir, { recursive: true, force: true });
}
console.log(`Images written to ${STORE_DIR}`);
