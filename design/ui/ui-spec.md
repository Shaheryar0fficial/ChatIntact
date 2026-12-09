# ChatIntact: UI redesign spec

Scope: look and feel only. Features, behaviour, strings (all from `_locales` via `t(...)`), and what each control does stay the same. Colours appear only as semantic tokens. The brand palette and logo mark are being made separately; every colour value in these files is marked `TODO-from-brand`.

Files in `design/ui/`:

| File | What it is |
| --- | --- |
| `ui-spec.md` | This document |
| `tokens-and-components.css` | Drop-in replacement for `src/ui/styles.css`: tokens, base, components |
| `popup.css` | Drop-in replacement for `src/ui/popup/popup.css` |
| `pages/options.css`, `pages/export.css`, `pages/messages.css`, `pages/search.css`, `pages/takeout.css` | Drop-in replacements for each page's stylesheet |
| `page-button-style.css` | Contents for `STYLE` in `src/content/page-button.tsx` |
| `panel-style.css` | Contents for `STYLE` in `src/content/panel.tsx` |
| `mockups.html` / `mockups.png` | Popup (3 states), floating button and menu, panel (running and done), settings slice, each in light and dark |
| `build-mockups.mjs` | Rebuilds `mockups.html` from the CSS files above (`node design/ui/build-mockups.mjs`), so the mockup always shows the real proposal CSS |

Rendering: `mockups.png` was rendered at `--window-size=1400,3300` because the full sheet is taller than 2200 px. At 1400×2200 the settings slice is cut off.

---

## 1. Design principles

1. **One primary action per surface.** In the popup that is *Save this chat*; on bulk pages it is *Save selected (n)*. Nothing else uses the accent fill. Secondary actions get a quiet fill. Navigation ("Choose chats…") looks like navigation (list rows with a chevron), not like more buttons.
2. **Group by scope, not by widget type.** The popup reads top to bottom as *this chat → this project → many chats → preference → settings*. Each group has its own container, so no headings (new strings) are needed.
3. **Colour means state, not decoration.** Accent is used for the primary action, links, selection and focus. `--ok`, `--warn` and `--error` appear as a small mark (dot, check, "!"), a tint and a rule. Body text stays `--text`, so results are readable and calm, not "a red line".
4. **Quiet chrome, clear edges.** Hairline borders, 12 px card radius, 8 px control radius, low elevation except on surfaces that float over other sites (the pill, the menu, the panel).
5. **4 px grid, small type scale.** 11 / 12 / 13 / 14 / 16 / 22 px with the system font stack only. Numbers that change during progress use `tabular-nums`.
6. **Accessible by default.** Every focusable element shows a solid 2 px `--focus-ring` outline (outlines, so Windows high-contrast still shows them). Targets are at least 28 px in the popup and at least 36 px for the floating controls. `prefers-reduced-motion` turns off every transition and animation, and spinners become still rings. `forced-colors` gets native checkboxes back.
7. **Same DOM, new skin.** Nearly everything is CSS. The few markup changes (§4) add wrappers, a logo, decorative icons and class names. They change no handlers, conditions, strings or focus order.

---

## 2. Foundations (tokens)

Defined at the top of `tokens-and-components.css`. Colour tokens get light values in `:root` and dark values in `@media (prefers-color-scheme: dark)`. The Shadow DOM styles define their own copies.

**Colour tokens (brand fills these):** `--bg`, `--surface`, `--surface-2`, `--text`, `--muted`, `--border`, `--accent`, `--accent-hover`, `--accent-text`, `--accent-soft`, `--ok`, `--warn`, `--warn-bg`, `--warn-text`, `--error`, `--focus-ring`.

Requirements the brand palette must meet (both modes):

- `--text` and `--muted` must reach at least 4.5:1 on `--bg`, `--surface` and `--accent-soft`.
- `--accent-text` must reach at least 4.5:1 on `--accent` and `--accent-hover`.
- `--accent`, `--ok` and `--error` are used as text (links, `.ok`/`.error` lines), so they need at least 4.5:1 on `--bg`.
- `--warn` is used only for marks and rules, so it needs at least 3:1. `--warn-text` on `--warn-bg` needs at least 4.5:1.
- `--focus-ring` must be solid and reach at least 3:1 against `--bg` and `--surface`.
- `--surface` must be visibly distinct from `--bg` (cards), and `--surface-2` from `--surface` (hover, chips).
- In Shadow DOM dark mode, `--bg` is one step lighter than a typical dark site background (the panel and menu are raised surfaces).

**Non-colour tokens (final):**

| Group | Tokens |
| --- | --- |
| Type | `--font-sans` (system-ui stack), `--font-mono` (ui-monospace stack); `--fs-xs` 11, `--fs-sm` 12, `--fs-md` 13, `--fs-base` 14, `--fs-lg` 16, `--fs-xl` 22; weights 400/500/600; line-height 1.5 body, 1.3 headings |
| Space | `--space-1…8` = 4, 8, 12, 16, 20, 24, 32, 48 |
| Radius | `--radius-sm` 6 (chips, menu items), `--radius` 8 (controls), `--radius-lg` 12 (cards, lists, panels), `--radius-pill` |
| Control height | `--control-h` 36 (pages), 32 (popup); `--control-h-sm` 28 |
| Elevation | `--shadow-1` (resting primary), `--shadow-2` (toasts, viewer), `--shadow-3` (floating). Stronger in dark mode |
| Motion | `--ease` cubic-bezier(.2,0,0,1), `--dur-1` 120 ms (hover, colour), `--dur-2` 180 ms (entrances, progress) |

The `--radius` name used by today's page stylesheets is kept, so nothing breaks before the pages adopt the new files.

---

## 3. Component specs

All of these live in `tokens-and-components.css` unless noted.

### Buttons

| Variant | Selector | Rest | Hover | Active | Disabled |
| --- | --- | --- | --- | --- | --- |
| Secondary (default) | `button` | `--surface` fill, 1 px `--border`, `--text`, weight 500, height `--control-h`, padding 0 14, radius 8 | `--surface-2` | `--surface-2` mixed 8 % toward `--text` | opacity .45, `not-allowed` |
| Primary | `button.primary` | `--accent` fill and border, `--accent-text`, `--shadow-1` | `--accent-hover` | `--accent-hover`, no shadow | **neutral**: `--surface-2` fill, `--muted` text, no opacity trick (a faded accent read as "enabled" in dark mode) |
| Ghost | `button.ghost` | transparent, `--muted` | `--surface-2`, `--text` | as hover | opacity .45 |
| Link | `button.link` | inline, no box, `--accent`, weight 500, 1 px underline at 45 % opacity, offset 2 px | full-opacity underline, `--accent-hover` | n/a | opacity .45 |
| Icon | `button.icon-btn` | square `--control-h`, padding 0, needs `aria-label` | as secondary | as secondary | as secondary |

- Buttons are `inline-flex` with an 8 px gap, so an inline SVG icon (16 px, `aria-hidden`) sits before the label with no extra CSS.
- **Change from today:** `button.primary` is no longer `width: 100%` everywhere. Full width is set where it is wanted (popup `.access .primary`, `.chat-actions .primary` via flex). Takeout and Search primaries become content-width, which fixes stretched buttons in their flex rows.
- **Loading:** `.is-loading` or `[aria-busy="true"]` draws a 14 px ring spinner before the label (the label already says "Saving…"). It keeps full opacity even while `disabled`.
- **Focus (all variants):** 2 px solid `--focus-ring`, offset 2 px. Inside clipped lists the offset is −2 px.

### Checkbox and radio

These are still native `<input>` elements, redrawn with `appearance: none`.

- Size 16 px with a 1.5 px border (muted mix). The checkbox has a 4 px radius; the radio is round.
- Checked: `--accent` fill, with an `--accent-text` check (rotated borders) or dot. The mark scales in over 120 ms.
- Hover: border turns `--accent`.
- Focus: the ring.
- Disabled: opacity .45.
- `forced-colors`: back to the native look.
- `label.check` is flex with a 10 px gap. Its hint sits under the label in 12 px `--muted`.

### Text input, select, textarea

- Covers `text`, `number`, `url`, `password`, `search` and `date`. Today `url` and `password` on the Settings page are unstyled; this fixes that.
- Height `--control-h`, padding 0 10, radius 8, 1 px `--border`, `--bg` fill.
- Hover: a darker border. Focus: `--accent` border plus the ring at 1 px offset.
- Disabled: `--surface` fill, opacity .55.
- Select keeps the native arrow, which follows `color-scheme`, needs no image, and stays correct in both modes.
- `label.field > span` is 13 px, weight 500, with a 6 px gap to the control. Fields are 20 px apart.

### Notice and access request

- `.notice` (warnings that ask for something): `--warn-bg` fill, `--warn-text` text, and a border of `--warn` mixed to 30 %, radius 8.
- `.access` (platform permission, DeepSeek): `--accent-soft` fill, an accent 30 % border, radius 12, padding 12. Its primary button is full width in the popup.

### Result block (`p.result` + `ok` / `warn` / `error` / `muted`)

This replaces "coloured text on the background":

- Block with padding 10 12 10 34, radius 8 and a 1 px border.
- A 14 px status dot at the left: `--ok` with a drawn check, or `--warn` / `--error` with "!". The "!" uses `content: '!' / ''`, so screen readers skip it.
- Tint: `--ok` at 8 % over `--bg`, `--warn-bg`, or `--error` at 7 % over `--bg`. The border is the state colour mixed 35 % into `--border`.
- Text stays `--text`. Warnings use `--warn-text`, because the count of failed files matters.
- `result muted` (cancelled by the user) has no dot and no tint, just muted text in a neutral block.
- `.path` inside a result is a block chip: mono 12 px, `--bg` fill, hairline border, radius 6, `overflow-wrap: anywhere`. Today's `break-all` split words in the middle ("plann|ing").
- `.failures` (the list of files not saved) follows under the block in 12 px `--warn-text`.

### Path chip

- `.path` outside results is an inline mono chip with a `--surface-2` tint, padding 1 px 5 px and radius 4. This covers the job location and report on the bulk page.

### Progress and spinner

- `progress` is restyled to a 6 px pill: `--surface-2` track, `--accent` value, width animated over 180 ms.
- `.spinner` is a 14 px ring: accent at 25 % plus an `--accent` top edge, 0.8 s linear. With reduced motion it stays still (it still reads as "busy").

### Card / section

- `.card`: `--surface` fill, 1 px `--border`, radius 12, padding 12. The last child has no bottom margin.
- On the Settings page each `<section>` is styled as a card through `main > section`, with no markup change. The `h2` sits inside it on a hairline divider.

### App header

- `.app-header`: flex, 10 px gap.
- `.logo`: the brand mark (SVG, `currentColor`) in a 28 px `--accent-soft` tile with `--accent` colour, radius 8. It is 36 px on pages.
- `h1` next to it.
- In the popup, a `.titles` column stacks `h1` (15 px, weight 600) over the status line.

### App footer

- The popup `footer` is a full-bleed band: `--surface` fill, top hairline, padding 6 12 6 6.
- Left: the ghost *Settings* button (gear icon, 28 px high).
- Right: "Shortcut: …" in 12 px `--muted`, right-aligned and ellipsised.

### Disclosure and highlight

- `summary` is `--muted`, weight 500, and turns `--text` on hover.
- `mark` is accent 22 % with a 3 px radius.

---

## 4. Screens: what changes and why

### 4.1 Toolbar popup (320 px): `popup.css`

What changes, and why:

| Area | Today | Proposed | Why |
| --- | --- | --- | --- |
| Header | Bold "ChatIntact", then a separate muted line | Logo tile + "ChatIntact" 15/600, with the status line directly under the name. The status has a 7 px dot: filled `--ok` with a soft halo when a chat is ready (`.is-ready`), hollow `--muted` otherwise | The state of the tab is the most important context. Next to the name, it reads as "ChatIntact: Gemini chat is open". The dot lets the user tell ready from not-ready without reading |
| This chat | Loose checkbox, buttons, underlined link, red line | One `.card.this-chat`: *Save with files* → **[Save this chat]** (36 px, accent, flex 1) + [Copy] (36 px, `--bg` fill on the card, muted copy icon) → *Choose messages…* (accent text link, no underline until hover) → result block | Everything that acts on this chat sits in one box. The primary action is the only accent fill. Off a chat page the card stays in place, disabled and neutral, so the popup does not jump |
| Project / notebook | Divider, muted line, grey full-width button | `.project` outlined card (no fill): muted 12 px "Project: …" + full-width secondary button. Its job progress uses the result block | It is a second scope, so it gets a second container, visually lighter than "this chat" |
| Many chats | Two grey buttons + a full-width grey button | `.bulk` becomes a grouped list (radius 12, hairline dividers): 36 px rows with a 16 px muted leading icon, left-aligned label and a muted chevron that nudges 2 px on hover. Each is still the same `<button>` | These open pages; they are navigation, not actions. A list reads that way and stops three buttons from competing with Save |
| Bulk running | Muted line in the button row | The list holds one 36 px `--surface` row: "Bulk export: 14 of 52." + *Open* link | The same container in both states, so nothing jumps |
| Note format | Label + select | Setting row: muted label left, 28 px select right | A preference, so it is styled quieter than actions |
| Footer | Divider + underlined "Settings" | Full-bleed `--surface` band: ghost *Settings* (gear) left, "Shortcut: …" right | Settings is navigation; the shortcut hint belongs with the app's chrome, not between actions |
| Access (DeepSeek) | Text + full-width primary | `.access` accent-soft card, full-width primary, denial as an error result block | Reads as a step to complete, not an error |

Metrics:

- `main` padding 0 16.
- Header padding 14 16 12.
- Groups 12 px apart; card padding 12.
- Body 13 px; `--control-h` 32 px.
- The smallest targets are the 28 px select and Settings button.

**Markup changes, `src/ui/popup/popup.tsx`:**

1. **Header.** Replace `<h1>` and the two status `<p class="muted">` with:

   ```tsx
   <header class="app-header">
     <Logo class="logo" />
     <div class="titles">
       <h1>{t('extName')}</h1>
       {tab && <p class={`status${tab.isChat && !locked ? ' is-ready' : ''}`}>{statusText(tab)}</p>}
       {tab === null && <p class="status">{t('popupUnsupported')}</p>}
     </div>
   </header>
   ```

   Same text and same conditions. `.status` is muted.
2. **Card.** Wrap `FilesCheckbox`, `.chat-actions`, `.choose` and the two result outputs in `<section class="card this-chat">…</section>` (drop the empty fragment around `FilesCheckbox`).
3. **Loading state.** On the Save button use `class={`primary${state.status === 'running' && !state.copying ? ' is-loading' : ''}`}` and `aria-busy={state.status === 'running' && !state.copying}`. Do the same on Copy with `copying`. The labels already switch to "Saving…" / "Copying…".
4. **Bulk icons.** Prepend decorative icons (`aria-hidden="true"`, 16 px, stroke `currentColor`) to the three `.bulk` buttons: a list icon for *Choose chats…*, a folder icon for *Choose projects…* or a book icon for *Choose notebooks…*, and a magnifier for *Search the archive*.
5. **Footer.** Move `{shortcut && <p class="muted hint">…</p>}` into `<footer>` after the Settings button. Change the Settings button from `class="link"` to `class="ghost settings"` and prepend a gear icon (`aria-hidden`).

None of this changes behaviour: no handler, condition or string changes. Focus order stays Save → Copy → Choose messages → project → bulk → note format → Settings. The shortcut hint is not focusable. The unit tests in `tests/ui/popup.test.tsx` query by role and accessible name, which the decorative icons and spinner do not change; the cancelled-save test checks `className` contains `muted`, which still holds.

### 4.2 Floating button and menu on chat pages: `page-button-style.css`

| Today | Proposed | Why |
| --- | --- | --- |
| 40 px dark circle with an amber icon. A separate 24 px "⋯" dot floats to its left. Hard-coded colours, dark in light mode too | A **split pill**: `.round` (48×44, right half, rounded right end) and `.more` (36×44, left half, rounded left end), overlapping by 1 px with a hairline seam | The small round button was below 36 px and floated detached. Joined, the two buttons read as "save, or more options" |
| | Neutral `--bg` fill, `--border` hairline, `--shadow-pill`. The save glyph is in `--accent`. Hover: `.round` turns `--accent-soft`, `.more` turns `--surface-2`. `.more[aria-expanded=true]` stays highlighted | Calm on any site; the accent only marks the action |
| | Focus: 2 px `--focus-ring` drawn inside (offset −4 px), so it never collides with the other half | Keyboard users get a ring on each half |
| | Each half clips its own shadow at the seam (`clip-path`) | No dark band down the middle |
| Menu: 230 px, dark, 6 px items | 248 px, radius 14, `--bg`, `--shadow-menu`. It sits 8 px above the pill (`bottom: 72px`). Items are 36 px high with radius 8 and a `--surface-2` hover/focus fill. The first item (the default action, the same as clicking the pill) is weight 600. `.ext` (".zip", ".md") becomes a mono 11 px chip | Clear default, larger targets, file types read as tags |
| | Entrance: 140 ms fade + 4 px rise from the bottom-right origin. None with reduced motion | Feels attached to the pill |

Positions are unchanged in principle: `position: fixed`, `right: 20px`, `bottom: 20px`, `z-index: 2147483646`, menu above, more to the left. Tokens are defined on `:host`, light and dark (`all: initial` does not reset custom properties). There are no images or `data:` URIs, so strict site CSPs cannot block anything.

**Markup changes, `src/content/page-button.tsx`:**

- **Required:** none. The new `STYLE` works with today's markup (`.menu`, `.menu button`, `.ext`, `.more`, `.round`, same order).
- **Optional:**
  - Add `<div class="menu-head" aria-hidden="true"><Logo />{t('extName')}</div>` as the first child of `.menu`.
  - Add `<div class="sep" role="separator" />` between *Save text only* and *Choose messages…*.

  Neither is a `<button>`, so the e2e test `.menu button` (index 0–3, length 4) is unaffected.

### 4.3 Progress and result panel on chat pages: `panel-style.css`

| Today | Proposed |
| --- | --- |
| 10 px radius card, bold title, "×" text, coloured result line | Radius 14, `--shadow`, 180 ms rise-in. The header is a 16 px logo, then "ChatIntact" as a 12 px/600 `--muted` eyebrow (it identifies, it does not shout), then a 28 px close button (`--surface-2` hover, focus ring) |
| Running: small spinner + "Saving…" + muted "Files: 6 of 11" | Running: a 14 px accent ring spinner and "Saving…" at 13/600 as the headline. "Files: 6 of 11" sits indented under it, muted, tabular numbers. A 4 px determinate bar below it (optional markup) |
| Done: green text | Done: "Done: 170 messages, 11 files." at 13/600 in `--text`, after a 16 px `--ok` dot with a drawn check. "Saved to Downloads:" is muted 12 px. The path is a mono chip (`--surface` fill, hairline border, radius 8, wraps at separators) |
| Partial / error | Same layout with a "!" dot in `--warn` / `--error`. The partial text stays `--warn-text`. The failures list is indented under the headline |

Position, width, z-index (`2147483647`), `role="status"`/`aria-live`, the auto-hide timers and the hover pause are all untouched.

**Markup changes, `src/content/panel.tsx`:**

1. In `<header>`, put `<Logo class="logo" />` before `<h2>`.
2. Optional determinate bar, inside the running `<p>` after the `.files` span, when `view.files` is set:

   ```tsx
   <span class="bar" aria-hidden="true"><span style={{ width: `${(100 * view.files.done) / Math.max(1, view.files.total)}%` }} /></span>
   ```

   It is decorative, and the text count stays the accessible source.

### 4.4 Settings page: `pages/options.css`

- **Page.**
  - Max width 640, padding 32 20 96.
  - New `.app-header` with a 36 px logo tile and a 22 px `h1`.
- **Sections become cards** through CSS only (`main > section`): `--surface` fill, radius 12, padding 20. The `h2` (15/600) sits inside with a hairline under it. Inputs inside cards use `--bg`, so they read as fields.
- **"Save to" radios become one choosable list.**
  - Each `label.check` is a 44 px+ row with a hairline border, joined into one rounded group.
  - Hover: `--accent-soft` tint.
  - Checked: `:has(input:checked)` gives an `--accent-soft` fill and an accent border.
  - Hints sit under the label.
  - This makes a three-way choice scannable and gives larger targets.
- **Supporting elements.**
  - `.folder`: a dashed-border inset panel under the list, for the chosen-folder controls.
  - `p.warn` inside a section becomes a small `--warn-bg` notice.
  - Registry line: count and its button on one baseline.
  - Selects are content width (min 240 px).
  - Number inputs are max 160 px.
- **"Saved" becomes a toast.** `.saved` is a fixed bottom-centre pill with an `--ok` dot, `--shadow-2`, and a fade and rise over 180 ms. While empty it is hidden with `opacity: 0` but stays in the accessibility tree, so `aria-live` keeps working.
- "More later" note: centred, 12 px.

**Markup changes, `src/ui/options/main.tsx`:**

- Wrap the `<h1>` as `<header class="app-header"><Logo class="logo" /><h1>{t('optionsTitle')}</h1></header>`.
- Nothing else is required.

### 4.5 Bulk export, "Choose chats…": `pages/export.css`

- **Platform switch** (`.platforms`) becomes a segmented control.
  - `--surface` track with 3 px padding.
  - Inactive segments are `--muted`.
  - The active segment is a raised `--bg` chip with `--shadow-1` and a hairline.
- **Chats / Projects tabs:** 38 px high, muted, with a 2 px `--accent` underline on the active tab (as today, refined).
- **Filters:** the field labels become 12 px muted, so the inputs dominate.
- **Table.**
  - The wrapper has radius 12 on `--bg`.
  - Cells are 13 px with padding 9 12.
  - The sticky head is `--surface`, 12 px muted, weight 500.
  - Row hover is a faint surface tint; selected rows are `--accent-soft`.
  - Date columns use tabular numbers.
  - `td .hint` tags ("found by search", "archived"…) become 11 px pills.
  - The empty state is centred with 24 px padding.
- **Sticky action bar.**
  - Translucent `--bg` (88 %) with a 10 px backdrop blur, top hairline and a faint upward shadow.
  - The count is on the left in tabular numbers.
  - The primary button has a minimum width of 160.
- **Job progress:** a `--surface` card with radius 12 and padding 16, a 15 px title, the 6 px pill `progress`, and counts in tabular numbers.
- **Markup changes:** none required. Optional: a small logo before `h1`, in `.app-header`.

### 4.6 Choose messages: `pages/messages.css`

- *All / None / Mine / Replies* become 28 px pill chips (`.tools button`).
- **Message list.**
  - `.messages` is a single rounded list (radius 12) with hairline dividers.
  - Rows have padding 12 16.
  - Assistant rows sit on a faint surface tint, so the list reads as a conversation.
  - Hover: `--surface`.
  - Chosen rows: `--accent-soft` fill plus a 3 px inset accent rule on the left, so the selection is visible without reading checkboxes.
  - The role label is 12/600 (the user role in `--accent`); the timestamp is 12 px muted with tabular numbers.
- The action bar matches the bulk page.
- **Markup changes:** none. The e2e selectors `.messages li`, `.tools button`, `.count`, `.outcome` and `.actions button.primary` are unchanged.

### 4.7 Search the archive: `pages/search.css`

- The folder line becomes a `--surface` bar (radius 12), with its buttons pushed right.
- **Query.**
  - The main query is 44 px high, 16 px text, radius 12, `--shadow-1`.
  - The refine row's controls are 28 px and 13 px, visibly secondary.
- **Hits.**
  - Each hit is a separate rounded card (radius 8, 6 px gap).
  - The open hit has an `--accent-soft` fill and an accent border.
  - The title is 600; meta is 12 px muted; the snippet is 13 px.
- **Viewer.**
  - A framed pane: radius 12 and `--shadow-2`.
  - Its header is a `--surface` band with the file path in mono 12 px and the "Open chat" link at weight 500.
- The iframe keeps its white background (the note renders as its own light document).
- **Markup changes:** none. Optional: a logo header.

### 4.8 Takeout import: `pages/takeout.css`

- Each `.step` becomes a numbered card using CSS counters, so the 1 · 2 · 3 numbering needs no markup or strings.
  - `--surface` fill, radius 12, padding 16 16 16 56.
  - A 24 px number disc at the top left.
- The step holding a `button.primary` (the next thing to do) gets an accent-filled disc (`:has()`).
- The chat list becomes a bordered scroll box (radius 12).
- Primaries are content-width now (see Buttons).
- **Markup changes:** none.

---

## 5. All markup changes, file by file

| File | Change | Required? | Behaviour impact |
| --- | --- | --- | --- |
| *new* `src/ui/logo.tsx` | `export function Logo(props: { class?: string })` returning the brand SVG (`currentColor`, `aria-hidden="true"`, `focusable="false"`). Importable from pages and content scripts (bundled by Vite) | Yes | None; decorative |
| `src/ui/popup/popup.tsx` | `header.app-header` with Logo + `.titles` (h1 + `p.status` / `.is-ready`) | Yes | None. Same strings and conditions; `class="muted"` becomes `class="status"` (still muted) |
| | Wrap the this-chat block in `section.card.this-chat` | Yes | None |
| | `is-loading` class and `aria-busy` on Save / Copy while running | Yes | None. Adds busy semantics only |
| | Decorative icons in the three `.bulk` buttons; a small `ListIcon`, `FolderIcon`, `BookIcon`, `SearchIcon` next to `CopyIcon` | Recommended | None; `aria-hidden` |
| | Move the shortcut `<p>` into `<footer>`; Settings `class="link"` becomes `"ghost settings"` + `GearIcon` | Yes | None. Same button, same handler, same focus order |
| `src/ui/options/main.tsx` | `header.app-header` around `<h1>` with Logo | Recommended | None |
| `src/ui/export-page/page.tsx`, `search/page.tsx`, `takeout/page.tsx` | Optional `header.app-header` with Logo around `<h1>` | Optional | None |
| `src/content/page-button.tsx` | Replace `STYLE` with `page-button-style.css` | Yes | None. Same classes, positions, z-index |
| | Optional `.menu-head` (aria-hidden) and `.sep` (`role="separator"`) inside `.menu` | Optional | None; not buttons, so menu item count and indexes are unchanged |
| `src/content/panel.tsx` | Replace `STYLE` with `panel-style.css`; Logo in `<header>` | Yes | None |
| | Optional `.bar` progress element in the running state | Optional | None; `aria-hidden`, the text count stays |
| `src/ui/styles.css`, page `.css` files | Replace with `tokens-and-components.css`, `popup.css` and `pages/*.css` | Yes | None. The only cascade-visible change is that `button.primary` is no longer full width by default (handled per screen) |

---

## 6. Accessibility checklist

- **Focus:** every interactive element shows a 2 px `--focus-ring` outline via `:focus-visible`. Inside clipped containers (list rows, pill halves, menu items) it is drawn inside.
- **Targets:**
  - Popup: primary and Copy 36 px; list rows 36 px; other controls 32 px; select and Settings 28 px.
  - Floating controls: 48×44 and 36×44.
  - Menu items: 36 px. Panel close: 28 px.
- **Contrast:** text never relies on a state colour alone for meaning; every state also has a mark ✓ or !. Contrast targets for the brand are listed in §2.
- **Motion:** with `prefers-reduced-motion`, all transitions and animations are disabled, the spinners are static, and there is no menu or panel entrance.
- **Forced colours:** native checkbox and radio return; borders become `CanvasText` on the floating surfaces.
- **Screen readers:**
  - No new text.
  - Icons are `aria-hidden`.
  - The "!" marks use `content: '!' / ''` (no spoken output).
  - The Saved toast stays in the tree while hidden.
  - `aria-busy` is added on loading buttons.

---

## 7. Risks and open questions

1. **`prefers-color-scheme` vs. site theme.** The pill, menu and panel follow the OS/browser scheme, not the site's own theme (for example ChatGPT dark on a light OS). This is unchanged from today. A later step could read the page's `color-scheme` or background luminance and set a `data-theme` on the host.
2. **The panel overlaps the pill.** Both sit bottom-right, and the panel (z above) covers the pill while visible. This is unchanged by request. If it bothers users, `bottom: 76px` on `.panel` would stack it above the pill.
3. **`:has()`.** Used for the selected radio row, the takeout step disc and the popup disabled-card label. It needs Chrome 105+, which is fine for an MV3 Chrome extension. In other Chromium forks it degrades to a plain row.
4. **`.saved:empty`.** This relies on Chrome treating Preact's empty text node as empty, which Blink does. If not, the toast would show an empty pill. In that case render `{saved && t('optionsSaved')}`, which is a markup-only change.
5. **`content: '!' / ''`** (alt-text syntax) needs Chrome 77+. Older engines ignore the declaration, so the dot shows without "!".
6. **Global `button` restyle.** Pages that relied on the old 8×12 padding get 36 px min-height. The table `button.sort`, tabs and platform segments are reset explicitly in `export.css`. Recheck any button added later inside dense tables.
7. **`button.primary` width.** Any future screen that expects a full-width primary must set it (`width: 100%`) locally.
8. **Logo dependency.** The header tile and pill assume a mark that reads at 16–20 px in one colour. If the brand mark is wide (a wordmark), use only the symbol here.
9. **Palette.** The mockup palette (teal accent, slate neutrals) is provisional. The CSS uses only tokens, so swapping the palette needs no other edit, provided the contrast rules in §2 hold.
