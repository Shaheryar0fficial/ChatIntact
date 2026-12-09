// Builds design/ui/mockups.html from the proposal stylesheets in this folder, so
// the mockup always shows the real proposal CSS (not a hand-copied version).
//   node design/ui/build-mockups.mjs
// Extension-page CSS is scoped with native CSS nesting; the Shadow DOM styles
// for the in-page button and panel are injected into real shadow roots.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const read = (name) => readFileSync(join(here, name), 'utf8');

/** The body of the block that starts at `start` (index of its "{"). */
function blockBody(css, open) {
  let depth = 0;
  for (let i = open; i < css.length; i++) {
    if (css[i] === '{') depth++;
    else if (css[i] === '}' && --depth === 0) return { body: css.slice(open + 1, i), end: i + 1 };
  }
  throw new Error('unbalanced CSS');
}

/** Removes `@media (prefers-color-scheme: dark) {…}` and returns [rest, inner body]. */
function splitDark(css) {
  const at = css.indexOf('@media (prefers-color-scheme: dark)');
  if (at < 0) return [css, ''];
  const { body, end } = blockBody(css, css.indexOf('{', at));
  return [css.slice(0, at) + css.slice(end), body];
}

/** Moves @keyframes to the top level (they cannot be nested in a style rule). */
function splitKeyframes(css) {
  const frames = [];
  let rest = css;
  for (;;) {
    const at = rest.indexOf('@keyframes');
    if (at < 0) break;
    const { end } = blockBody(rest, rest.indexOf('{', at));
    frames.push(rest.slice(at, end));
    rest = rest.slice(0, at) + rest.slice(end);
  }
  return [rest, frames.join('\n')];
}

/** Declarations inside the first `:root {…}` (or `:host {…}` with tokens). */
function firstBlock(css, selector) {
  const re = new RegExp(`${selector.replace(/[:.]/g, '\\$&')}\\s*\\{`, 'g');
  let m;
  while ((m = re.exec(css))) {
    const { body } = blockBody(css, m.index + m[0].length - 1);
    if (body.includes('--')) return body;
  }
  return '';
}

const tokensCss = read('tokens-and-components.css');
const [tokensLight, darkBody] = splitDark(tokensCss);
const rootLight = firstBlock(tokensLight, ':root');
const rootDark = firstBlock(darkBody, ':root');
const [components, frames1] = splitKeyframes(tokensLight);
const [popupCss] = splitKeyframes(read('popup.css'));
const [optionsCss] = splitKeyframes(read('pages/options.css'));

function shadowVariants(file) {
  const [light, dark] = splitDark(read(file));
  const hostDark = firstBlock(dark, ':host');
  return { light, dark: `${light}\n:host {${hostDark}}` };
}
const buttonCss = shadowVariants('page-button-style.css');
const panelCss = shadowVariants('panel-style.css');

// ── Icons ─────────────────────────────────────────────────────────────────
// TILE: the app icon (headers of extension pages). MARK: the C alone, in the text colour.
const TILE = `<svg class="logo" viewBox="0 0 96 96" aria-hidden="true"><defs><linearGradient id="ci-tile" x1="0" y1="0" x2="0" y2="96" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#262A33"/><stop offset="1" stop-color="#101217"/></linearGradient></defs><rect width="96" height="96" rx="22" fill="url(#ci-tile)"/><path d="M67.5 31A26 26 0 1 0 67.5 65" fill="none" stroke="#fff" stroke-width="13" stroke-linecap="round"/><path d="M34 76L16.5 80.5L19.5 62Z" fill="#fff" stroke="#fff" stroke-width="2.5" stroke-linejoin="round"/><circle cx="58" cy="48" r="8.5" fill="#45E0A8"/></svg>`;
const MARK = `<svg class="logo" viewBox="10 10 76 76" aria-hidden="true"><path d="M67.5 31A26 26 0 1 0 67.5 65" fill="none" stroke="currentColor" stroke-width="13" stroke-linecap="round"/><path d="M34 76L16.5 80.5L19.5 62Z" fill="currentColor" stroke="currentColor" stroke-width="2.5" stroke-linejoin="round"/><circle cx="58" cy="48" r="8.5" fill="#45E0A8"/></svg>`;
const COPY = `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" aria-hidden="true"><rect x="5.5" y="5.5" width="8" height="8" rx="1.5"/><path d="M10.5 3V2.5a1 1 0 0 0-1-1h-6a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1H3"/></svg>`;
const I_CHATS = `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><path d="M2.5 4h11M2.5 8h11M2.5 12h7"/></svg>`;
const I_BOOK = `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" aria-hidden="true"><path d="M3 2.5h7.5a2 2 0 0 1 2 2v9H5a2 2 0 0 1-2-2v-9z"/><path d="M3 11.5a2 2 0 0 1 2-2h7.5"/></svg>`;
const I_FOLDER = `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" aria-hidden="true"><path d="M2 4.5a1 1 0 0 1 1-1h3.3l1.4 1.5H13a1 1 0 0 1 1 1V12a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V4.5z"/></svg>`;
const I_SEARCH = `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><circle cx="7" cy="7" r="4.25"/><path d="m10.2 10.2 3.3 3.3"/></svg>`;
const I_GEAR = `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="8" cy="8" r="2"/><path d="M8 1.75v1.5M8 12.75v1.5M3.6 3.6l1.06 1.06M11.34 11.34l1.06 1.06M1.75 8h1.5M12.75 8h1.5M3.6 12.4l1.06-1.06M11.34 4.66l1.06-1.06"/></svg>`;
const I_SAVE = `<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 3v9m0 0-3.5-3.5M10 12l3.5-3.5"/><path d="M3.5 13.5v2a1.5 1.5 0 0 0 1.5 1.5h10a1.5 1.5 0 0 0 1.5-1.5v-2"/></svg>`;
const I_MORE = `<svg viewBox="0 0 12 12" fill="currentColor" aria-hidden="true"><circle cx="2" cy="6" r="1.3"/><circle cx="6" cy="6" r="1.3"/><circle cx="10" cy="6" r="1.3"/></svg>`;

const ZIP_PATH = 'AI Chats/Gemini - Trip planning for Lisbon (2026-12-06).zip';

// ── Popup states ────────────────────────────────────────────────────────────
const noteFormat = `
  <label class="note-format"><span>Note format</span>
    <select><option>Markdown (.md)</option><option>HTML (.html)</option><option>JSON (.json)</option><option>Word (.docx)</option></select>
  </label>`;
const footer = `
  <footer>
    <button type="button" class="ghost settings">${I_GEAR}Settings</button>
    <p class="muted hint">Shortcut: Alt+Shift+S</p>
  </footer>`;

const popupChat = `
<main>
  <header class="app-header">${TILE}<div class="titles"><h1>ChatIntact</h1><p class="status is-ready">Gemini chat is open.</p></div></header>
  <section class="card this-chat">
    <label class="check zip"><input type="checkbox" checked><span>Save with files</span></label>
    <div class="chat-actions">
      <button type="button" class="primary">Save this chat</button>
      <button type="button" class="copy" title="Copy the chat to the clipboard as Markdown, without its files">${COPY}Copy</button>
    </div>
    <p class="choose"><button type="button" class="link">Choose messages…</button></p>
    <p class="result ok">Done: 170 messages, 11 files. Saved to Downloads:<br><span class="path">${ZIP_PATH}</span></p>
  </section>
  <div class="bulk">
    <button type="button">${I_CHATS}Choose chats…</button>
    <button type="button">${I_BOOK}Choose notebooks…</button>
    <button type="button" class="search">${I_SEARCH}Search the archive</button>
  </div>
  ${noteFormat}
  ${footer}
</main>`;

const popupNoChat = `
<main>
  <header class="app-header">${TILE}<div class="titles"><h1>ChatIntact</h1><p class="status">Open a chat on claude.ai, gemini.google.com, grok.com, chatgpt.com or chat.deepseek.com to export it.</p></div></header>
  <section class="card this-chat">
    <label class="check zip"><input type="checkbox" checked><span>Save with files</span></label>
    <div class="chat-actions">
      <button type="button" class="primary" disabled>Save this chat</button>
      <button type="button" class="copy" disabled>${COPY}Copy</button>
    </div>
  </section>
  <div class="bulk">
    <button type="button">${I_CHATS}Choose chats…</button>
    <button type="button">${I_FOLDER}Choose projects…</button>
    <button type="button" class="search">${I_SEARCH}Search the archive</button>
  </div>
  ${noteFormat}
  ${footer}
</main>`;

const popupSaving = `
<main>
  <header class="app-header">${TILE}<div class="titles"><h1>ChatIntact</h1><p class="status is-ready">Claude chat is open.</p></div></header>
  <section class="card this-chat">
    <label class="check zip"><input type="checkbox" checked><span>Save with files</span></label>
    <div class="chat-actions">
      <button type="button" class="primary is-loading" aria-busy="true" disabled>Saving…</button>
      <button type="button" class="copy" disabled>${COPY}Copy</button>
    </div>
    <p class="choose"><button type="button" class="link">Choose messages…</button></p>
  </section>
  <section class="project">
    <p class="muted">Project: Thesis research</p>
    <button type="button">Save project with its chats</button>
  </section>
  <div class="bulk">
    <p class="muted">Bulk export: 14 of 52. <button type="button" class="link">Open</button></p>
  </div>
  ${noteFormat}
  ${footer}
</main>`;

// ── In-page button + menu, panels ──────────────────────────────────────────
const menuHtml = `
<div>
  <div class="menu" role="menu">
    <div class="menu-head" aria-hidden="true">${MARK}ChatIntact</div>
    <button type="button" role="menuitem"><span>Save chat with files</span><span class="ext">.zip</span></button>
    <button type="button" role="menuitem"><span>Save text only</span><span class="ext">.md</span></button>
    <div class="sep" role="separator"></div>
    <button type="button" role="menuitem"><span>Choose messages…</span></button>
    <button type="button" role="menuitem"><span>Copy as Markdown</span></button>
  </div>
  <button type="button" class="more" aria-label="More export choices" aria-haspopup="menu" aria-expanded="true">${I_MORE}</button>
  <button type="button" class="round" aria-label="Export this chat with all its files">${I_SAVE}</button>
</div>`;

const panelRunning = `
<div class="panel" role="status">
  <header>${MARK}<h2>ChatIntact</h2><button type="button" class="close" aria-label="Close">×</button></header>
  <p><span class="spinner" aria-hidden="true"></span>Saving…<span class="files">Files: 6 of 11</span><span class="bar" aria-hidden="true"><span style="width:54.5%"></span></span></p>
</div>`;

const panelDone = `
<div class="panel" role="status">
  <header>${MARK}<h2>ChatIntact</h2><button type="button" class="close" aria-label="Close">×</button></header>
  <p class="ok">Done: 170 messages, 11 files.</p>
  <p>Saved to Downloads:<br><span class="path">${ZIP_PATH}</span></p>
</div>`;

// ── Settings slice ──────────────────────────────────────────────────────────
const settings = `
<main>
  <header class="app-header">${TILE}<h1>ChatIntact settings</h1></header>
  <section>
    <h2>Saving</h2>
    <fieldset class="choice">
      <legend>Save to</legend>
      <label class="check"><input type="radio" name="d-THEME" checked><span>Chrome's Downloads folder</span></label>
      <label class="check"><input type="radio" name="d-THEME"><span>A folder you choose<small class="hint">Files are written straight into the folder, with no Save As dialogs, whatever Chrome's download settings are. An Obsidian vault folder works too.</small></span></label>
      <label class="check"><input type="radio" name="d-THEME"><span>Obsidian, through the Local REST API plugin<small class="hint">Notes go into the vault open in Obsidian while it runs. Needs no access to folders, so it works in any browser.</small></span></label>
    </fieldset>
    <label class="field"><span>Folder inside Downloads</span><input type="text" value="AI Chats" placeholder="AI Chats"><small class="hint">Leave empty to save straight to Downloads. Use / for nested folders.</small></label>
    <label class="check"><input type="checkbox" checked><span>Add the platform name to folder names<small class="hint">Example: “Notes - 2026-10-13 (Claude)”.</small></span></label>
  </section>
  <section>
    <h2>Markdown content</h2>
    <label class="field"><span>Artifact versions</span><select><option>Latest only</option></select></label>
    <label class="check"><input type="checkbox"><span>Save the model's thinking</span></label>
  </section>
  <p class="ok saved" aria-live="polite">Saved</p>
</main>`;

const fakeChat = (theme) => `
<div class="fake-chat ${theme}">
  <div class="fc-side"></div>
  <div class="fc-main">
    <div class="fc-msg user" style="width:46%"></div>
    <div class="fc-msg" style="width:82%"></div><div class="fc-msg" style="width:74%"></div><div class="fc-msg" style="width:58%"></div>
    <div class="fc-msg user" style="width:34%"></div>
    <div class="fc-msg" style="width:80%"></div><div class="fc-msg" style="width:66%"></div>
    <div class="fc-input"></div>
  </div>
</div>`;

const shadow = (kind, theme, html) =>
  `<div class="shadow-host" data-kind="${kind}" data-theme="${theme}"><template>${html}</template></div>`;

const sw = (name) => `<span class="sw"><i style="background:var(${name})"></i>${name}</span>`;
const swatches = (theme) => `
<div class="ui ${theme} swatches">
  ${['--bg', '--surface', '--surface-2', '--text', '--muted', '--border', '--accent', '--accent-hover', '--accent-text', '--accent-soft', '--ok', '--warn', '--warn-bg', '--warn-text', '--error', '--focus-ring'].map(sw).join('')}
</div>`;

const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>ChatIntact — UI redesign mockups</title>
<style>
/* ===== Mockup page chrome (not part of the proposal) ===== */
html { background: #d9dce2; }
body.sheet { margin: 0; padding: 32px 32px 56px; font: 14px/1.5 system-ui, -apple-system, 'Segoe UI', sans-serif; color: #1d2026; }
.sheet h1.sheet-title { font-size: 26px; margin: 0 0 4px; letter-spacing: -0.01em; }
.sheet .lede { margin: 0 0 6px; color: #4a505c; max-width: 1100px; }
.sheet .lede b { color: #1d2026; }
.sheet h2.row-title { font-size: 15px; margin: 36px 0 4px; }
.sheet .row-note { margin: 0 0 14px; color: #4a505c; font-size: 13px; }
.row { display: flex; gap: 16px; align-items: flex-start; }
.col-label { font: 600 11px/1 system-ui, sans-serif; letter-spacing: .08em; text-transform: uppercase; color: #5b6170; margin: 0 0 8px; }
.frame { border-radius: 10px; overflow: hidden; box-shadow: 0 10px 30px rgb(20 24 32 / .18), 0 1px 3px rgb(20 24 32 / .15); }
.popup-frame { width: 320px; }
.swatches { display: flex; flex-wrap: wrap; gap: 6px 14px; padding: 12px 14px; border-radius: 10px; width: 640px; font-size: 11.5px; }
.sw { display: inline-flex; align-items: center; gap: 6px; font-family: ui-monospace, Consolas, monospace; color: var(--muted); }
.sw i { width: 16px; height: 16px; border-radius: 4px; box-shadow: inset 0 0 0 1px rgb(127 127 127 / .35); }
.stage { position: relative; transform: translateZ(0); overflow: hidden; }
.fake-chat { display: flex; height: 100%; }
.fake-chat .fc-side { width: 150px; }
.fake-chat .fc-main { flex: 1; padding: 26px 34px; display: flex; flex-direction: column; gap: 10px; }
.fc-msg { height: 10px; border-radius: 6px; }
.fc-msg.user { height: 30px; align-self: flex-end; border-radius: 14px; margin: 8px 0; }
.fc-input { margin-top: auto; height: 46px; border-radius: 16px; }
.fake-chat.light { background: #fff; } .fake-chat.light .fc-side { background: #f7f7f8; }
.fake-chat.light .fc-msg { background: #ececef; } .fake-chat.light .fc-msg.user { background: #f1f1f4; }
.fake-chat.light .fc-input { border: 1px solid #e2e2e6; }
.fake-chat.dark { background: #212121; } .fake-chat.dark .fc-side { background: #171717; }
.fake-chat.dark .fc-msg { background: #2f2f2f; } .fake-chat.dark .fc-msg.user { background: #303030; }
.fake-chat.dark .fc-input { border: 1px solid #3a3a3a; background: #2a2a2a; }
.shadow-host { position: absolute; inset: 0; pointer-events: none; }
.shadow-host * { pointer-events: auto; }
.settings-frame { width: 640px; height: 720px; }

/* ===== Proposal: tokens-and-components.css, scoped to .ui ===== */
.ui { ${rootLight} background: var(--bg); color: var(--text); }
.ui.light { color-scheme: light; }
.ui.dark { ${rootDark} color-scheme: dark; }
.ui {
${components}
}
${frames1}

/* ===== Proposal: popup.css, scoped to .popup ===== */
.ui.popup { width: 320px; --control-h: 32px; font-size: var(--fs-md); }
.ui.popup {
${popupCss}
}

/* ===== Proposal: pages/options.css, scoped to .settings-page ===== */
.ui.settings-page {
${optionsCss}
}
</style>
</head>
<body class="sheet">
<h1 class="sheet-title">ChatIntact — UI redesign</h1>
<p class="lede">Every surface below is rendered from the proposal stylesheets in <code>design/ui/</code>. Strings are the shipping English strings. Colours are the final ChatIntact palette; the logo is the C monogram.</p>
<div class="row" style="margin-top:14px">
  <div><p class="col-label">Colour tokens — light</p>${swatches('light')}</div>
  <div><p class="col-label">Colour tokens — dark</p>${swatches('dark')}</div>
</div>

<h2 class="row-title">1 · Toolbar popup (320 px)</h2>
<p class="row-note">A — a chat is open, after a save. B — not on a chat page: actions stay in place but disabled. C — saving (loading button), on a project page, while a bulk export runs.</p>
<div class="row">
  <div><p class="col-label">Light · A chat open</p><div class="frame popup-frame"><div class="ui light popup">${popupChat}</div></div></div>
  <div><p class="col-label">Light · B not a chat</p><div class="frame popup-frame"><div class="ui light popup">${popupNoChat}</div></div></div>
  <div><p class="col-label">Dark · A chat open</p><div class="frame popup-frame"><div class="ui dark popup">${popupChat}</div></div></div>
  <div><p class="col-label">Dark · B not a chat</p><div class="frame popup-frame"><div class="ui dark popup">${popupNoChat}</div></div></div>
</div>
<div class="row" style="margin-top:24px">
  <div><p class="col-label">Light · C saving, project page</p><div class="frame popup-frame"><div class="ui light popup">${popupSaving}</div></div></div>
  <div><p class="col-label">Dark · C saving, project page</p><div class="frame popup-frame"><div class="ui dark popup">${popupSaving}</div></div></div>
</div>

<h2 class="row-title">2 · On the chat page — split button and its menu</h2>
<p class="row-note">One pill, bottom-right: the large half saves with files (one click, as today); the small half opens the menu above it (right-click on the large half still works). Hit targets 48×44 and 36×44.</p>
<div class="row">
  <div><p class="col-label">Light</p><div class="frame stage" style="width:648px;height:390px">${fakeChat('light')}${shadow('button', 'light', menuHtml)}</div></div>
  <div><p class="col-label">Dark</p><div class="frame stage" style="width:648px;height:390px">${fakeChat('dark')}${shadow('button', 'dark', menuHtml)}</div></div>
</div>

<h2 class="row-title">3 · On the chat page — progress and result panel</h2>
<p class="row-note">Same place and size as today (bottom-right, 320 px). The running state gets a slim determinate bar under "Files: 6 of 11"; the result leads with a drawn check and puts the path in a mono chip.</p>
<div class="row">
  <div><p class="col-label">Light · saving</p><div class="frame stage" style="width:356px;height:190px">${fakeChat('light')}${shadow('panel', 'light', panelRunning)}</div></div>
  <div><p class="col-label">Dark · saving</p><div class="frame stage" style="width:356px;height:190px">${fakeChat('dark')}${shadow('panel', 'dark', panelRunning)}</div></div>
</div>
<div class="row" style="margin-top:16px">
  <div><p class="col-label">Light · done</p><div class="frame stage" style="width:356px;height:220px">${fakeChat('light')}${shadow('panel', 'light', panelDone)}</div></div>
  <div><p class="col-label">Dark · done</p><div class="frame stage" style="width:356px;height:220px">${fakeChat('dark')}${shadow('panel', 'dark', panelDone)}</div></div>
</div>

<h2 class="row-title">4 · Settings page (slice)</h2>
<p class="row-note">Sections become cards; "Save to" becomes one list of choosable rows; "Saved" becomes a small toast.</p>
<div class="row">
  <div><p class="col-label">Light</p><div class="frame stage settings-frame"><div class="ui light settings-page" style="height:100%">${settings.replaceAll('THEME', 'l')}</div></div></div>
  <div><p class="col-label">Dark</p><div class="frame stage settings-frame"><div class="ui dark settings-page" style="height:100%">${settings.replaceAll('THEME', 'd')}</div></div></div>
</div>

<script>
const SHADOW_CSS = ${JSON.stringify({ button: buttonCss, panel: panelCss })};
for (const host of document.querySelectorAll('.shadow-host')) {
  const root = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  // Mockup only: show the end state of the entrance animation in a still image.
  style.textContent = SHADOW_CSS[host.dataset.kind][host.dataset.theme] + '.menu,.panel{animation:none}';
  root.append(style, host.querySelector('template').content.cloneNode(true));
}
</script>
</body>
</html>
`;

writeFileSync(join(here, 'mockups.html'), html);
console.log('wrote mockups.html', html.length, 'bytes');
