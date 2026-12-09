# ChatIntact — brand brief

> Your AI chats, kept whole — every message, every file.

Source of truth for the extension's look.

---

## 1. The mark

**Concept: the chat, filed.** The mark is a speech bubble cut like a sheet of paper.
Its top-right corner is folded over, so the conversation is now a document. A second
sheet sits behind it: the uploaded files that travel with the chat. All the edges are
closed and the message lines stay inside them, so nothing spills out or gets lost.
That is the "intact" idea: one sealed object you can hand to another AI.

Why this and not something else:
- **Bubble = chat, dog-ear = file.** Two common symbols together say "chat → file"
  without any text, and the idea still reads at 16 px.
- **The back sheet = "every file".** It is a plain page, so it does not suggest any
  one file type. It appears only at 48 px and up. At small sizes it would turn to mud.
- **No sparkle, no star, no gradient blob, no robot.** It is calm and plain, like a
  filing tool. It does not look like an AI product.
- **Petrol teal** does not look like any of the services it sits beside (see §3).

### Files

| File | Use | Notes |
|---|---|---|
| `logo.svg` | 48 px and up: Web Store, `icon48`, `icon128`, README, social | Tile + back sheet + bubble-document + 3 message lines. 3 colours plus the tile gradient. |
| `logo-16.svg` | `icon16`, `icon32`, toolbar, favicon | Pixel-grid tuned (each 64 units = 1 px at 16 px, 32 units = 1 px at 32 px). No back sheet, a bigger bubble, a bigger hard-edged dog-ear, 2 lines. Tile gradient is lighter (`#148792 → #0E6B73`) so it holds against Chrome's dark toolbar. |
| `mark-mono.svg` | Inside the UI: popup header, floating "save" button on chat pages, inline icons | 24×24, `fill="currentColor"`, no tile. The dog-ear is a separate triangle with a 1.5-unit gap. The lines are cut-outs (even-odd). Works at 16–24 px. Clear space: 2 units around the 24 box (built in). |
| `preview/*.png` | Rendered checks | `logo@{16,32,48,128}-{light,dark}`, `logo-16@…`, `mark-mono@{16,20,24}-{light,dark}`, `zoom-sheet.png` (8× pixel zoom). Light = `#F1F3F4`, dark = `#202124` (Chrome toolbar colours). |

**Which file for which manifest size:** `icon16` and `icon32` come from `logo-16.svg`.
`icon48` and `icon128` come from `logo.svg`.
**Web Store 128 px listing icon:** Google asks for the artwork at 96×96 with 16 px of
transparent padding. Export `logo.svg` at 96 px and centre it on a transparent 128
canvas. The manifest `icon128` can stay full bleed.

**Don'ts:** don't recolour the tile with a service's colour. Don't add a cat, a sparkle
or an "AI" badge. Don't put the back sheet in the 16/32 icon. Don't stretch the mark,
add an outline, or add a drop shadow inside the SVG.

### Wordmark (specification; there is no SVG, because SVG text needs fonts)

- Layout: mark (`mark-mono.svg` in `--accent`, or `logo.svg` at a 1:1 cap-height
  ratio) + 8 px gap (at 14 px type; scale the gap to 0.55 em) + **Chat**Intact on one
  line. The mark's height is 1.35 × the text's cap height, centred on the x-height.
- Font: the system UI stack (§5). Weight 650 (falls back to 600). Letter-spacing −0.01 em.
- Emphasis: "Chat" in `--text` and "Intact" in `--accent`, same weight. Use
  `<span>Chat</span><span class="accent">Intact</span>`, with no space between them.
  Never all caps. Never with a space ("Chat Intact"). Never "chatintact" in titles.
- Popup header: mark 18 px + "ChatIntact" 15 px / 650.
- If you need an outlined vector wordmark for print or social, convert the text to
  outlines in a design tool from Segoe UI Semibold or Inter SemiBold. Don't ship that
  file inside the extension.

---

## 2. Brand colours (logo)

| Name | Hex | Where |
|---|---|---|
| Petrol (core) | `#0E6B73` | Message lines, flat-colour version of the tile, light-theme `--accent` |
| Petrol top / bottom | `#13808A` → `#0A5A61` | Tile gradient, `logo.svg` (vertical, top to bottom) |
| Petrol top / bottom (small) | `#148792` → `#0E6B73` | Tile gradient, `logo-16.svg` |
| Paper | `#FFFFFF` | Bubble-document |
| Sea-glass tint | `#7CC4C6` | Dog-ear and back sheet |

Logo contrast: white on `#0E6B73` is 6.23:1. White on the top of the gradient is
4.69:1 (`#13808A`) and on the bottom 7.93:1. The tint on petrol is 3.14:1. The tile
against the Chrome light toolbar `#F1F3F4` is 5.60:1. The small tile's top against
the Chrome dark toolbar `#202124` is 3.91:1.

---

## 3. Why petrol teal

Measured against the neighbouring services:

| Service | Their colour | Distance |
|---|---|---|
| ChatGPT | green `#10A37F`, ~160° hue, bright | Ours sits at ~185° hue, is much darker and bluer, and is never mint |
| Gemini | blue→purple gradient | We never use purple and never use a multi-hue gradient |
| DeepSeek | blue `#4D6BFE` (~230°) | Ours is 45° away and desaturated |
| Claude | terracotta `#D97757` | Opposite side of the wheel |
| Grok | black | Our tile is coloured, not black |

The petrol hue suggests ink and archive, not "tech blue" and not "AI purple".

---

## 4. UI design tokens

Use these as CSS custom properties on `:root` (light) and
`@media (prefers-color-scheme: dark)` / `[data-theme="dark"]`.

| Token | Light | Dark | Role |
|---|---|---|---|
| `--bg` | `#F6F8F8` | `#0E1618` | Popup/page background |
| `--surface` | `#FFFFFF` | `#152024` | Cards, inputs, floating button menu |
| `--surface-2` | `#EDF2F2` | `#1C2A2F` | Hover rows, code/path blocks, segmented-control track |
| `--text` | `#13222A` | `#E4EDEF` | Primary text |
| `--muted` | `#55666D` | `#98AAB0` | Secondary text, hints, timestamps |
| `--border` | `#D3DDDF` | `#2A3B40` | Hairline dividers (decorative) |
| `--border-strong` *(extra)* | `#748389` | `#66797F` | Input/checkbox outlines that must meet 3:1 |
| `--accent` | `#0E6B73` | `#4CC2C4` | Primary button, links, selected state, the mark |
| `--accent-hover` | `#0A565D` | `#72D3D4` | Hover/pressed state of the accent |
| `--accent-text` | `#FFFFFF` | `#06292C` | Text/icon on top of `--accent` |
| `--accent-soft` | `#E2F1F1` | `#123A3D` | Tinted background: selected row, info notice, badge |
| `--ok` | `#1B7A45` | `#5CC98B` | Success text/icon ("Saved 14 files") |
| `--warn` | `#9A5508` | `#E8A657` | Warning icon/text on normal surfaces |
| `--warn-bg` | `#FDF1E2` | `#2D2214` | Warning banner background |
| `--warn-text` | `#7A3F05` | `#F2C88E` | Text inside a warning banner |
| `--error` | `#B42318` | `#F2806F` | Error text/icon, destructive outline |
| `--focus-ring` | `#1593A0` | `#72D3D4` | 2 px focus outline, 2 px offset |

Warn is a burnt orange-brown and is only ever used for warnings. It is never a brand
accent.

### Contrast checks (WCAG 2.x relative luminance; computed, not estimated)

| Pair | Light | Dark | Target |
|---|---|---|---|
| text / bg | 15.27 | 15.40 | AA 4.5 ✔ |
| text / surface | 16.28 | 13.97 | ✔ |
| text / surface-2 | 14.41 | 12.42 | ✔ |
| muted / bg | 5.62 | 7.60 | AA 4.5 ✔ |
| muted / surface | 5.99 | 6.89 | ✔ |
| muted / surface-2 | 5.30 | 6.13 | ✔ |
| accent / bg (links) | 5.85 | 8.57 | AA 4.5 ✔ |
| accent / surface | 6.23 | 7.77 | ✔ |
| accent / surface-2 | 5.52 | 6.91 | ✔ |
| accent-hover / surface | 8.39 | 9.48 | ✔ |
| **accent-text / accent** (button) | **6.23** | **7.21** | AA 4.5 ✔ |
| accent-text / accent-hover | 8.39 | 8.80 | ✔ |
| accent / accent-soft | 5.37 | 5.78 | AA 4.5 ✔ |
| text / accent-soft | 14.02 | 10.40 | ✔ |
| ok / bg | 5.03 | 8.88 | AA 4.5 ✔ (light ok / surface-2 = 4.75) |
| warn / bg | 5.36 | 8.74 | AA 4.5 ✔ |
| warn-text / warn-bg | 7.42 | 9.94 | AA 4.5 ✔ |
| error / bg | 6.17 | 7.06 | AA 4.5 ✔ |
| error / surface-2 | 5.82 | 5.69 | ✔ |
| focus-ring / bg | 3.45 | 10.45 | UI 3:1 ✔ |
| focus-ring / surface | 3.68 | 9.48 | UI 3:1 ✔ |
| border-strong / surface | 3.92 | 3.64 | UI 3:1 ✔ |
| border-strong / surface-2 | 3.47 | 3.24 | UI 3:1 ✔ |
| border / surface | 1.38 | 1.42 | decorative only, so not for input outlines |

---

## 5. Typography (system fonts only; never load web fonts)

```css
--font-ui:   system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial,
             "Noto Sans", sans-serif, "Apple Color Emoji", "Segoe UI Emoji";
--font-mono: ui-monospace, "SFMono-Regular", "Cascadia Mono", "Segoe UI Mono",
             Menlo, Consolas, "Liberation Mono", monospace;
```

| Style | Size / line-height | Weight | Use |
|---|---|---|---|
| Title | 15 px / 20 px, −0.01 em | 650 (600 fallback) | Popup header wordmark, dialog title |
| Section | 13 px / 18 px | 600 | Group headings ("Export", "Files") |
| Body | 13 px / 19 px (14 px / 20 px on options page) | 400 | Labels, descriptions |
| Button | 13 px / 16 px | 600 | All buttons |
| Small | 12 px / 16 px | 400 (500 for badges) | Hints, counts, status line, `--muted` |
| Mono | 12 px / 16 px | 400 | File paths, ZIP names, Markdown previews; `font-variant-ligatures: none` |

Numbers (file counts, sizes) use `font-variant-numeric: tabular-nums`. Use sentence
case everywhere. No all-caps labels.

---

## 6. Spacing, radius, elevation

**Spacing (4 px base):** `--space-1: 4px`, `--space-2: 8px`, `--space-3: 12px`,
`--space-4: 16px`, `--space-5: 20px`, `--space-6: 24px`, `--space-8: 32px`. Popup
padding is 16 px. Gap between stacked controls is 8 px. Gap between sections is 16–20 px.

**Radius:** `--radius-xs: 4px` (badges, checkboxes, inline code), `--radius-sm: 6px`
(inputs, small buttons), `--radius-md: 8px` (buttons, list rows), `--radius-lg: 12px`
(cards, popup panels, menus), `--radius-full: 999px` (floating button, pills). Keep
radii nested: inner radius = outer radius − padding, with a minimum of 4.

**Elevation**

| Level | Light | Dark | Use |
|---|---|---|---|
| 0 | none, `1px solid var(--border)` | none, `1px solid var(--border)` | Cards inside the popup |
| 1 | `0 1px 2px rgba(16,34,42,.06), 0 1px 3px rgba(16,34,42,.10)` | `0 1px 2px rgba(0,0,0,.40)` + `inset 0 1px 0 rgba(255,255,255,.04)` | Buttons, inputs on focus |
| 2 | `0 4px 12px rgba(16,34,42,.10), 0 1px 3px rgba(16,34,42,.08)` | `0 4px 14px rgba(0,0,0,.50)`, 1px `--border` | Menus, toasts |
| 3 | `0 10px 28px rgba(16,34,42,.16), 0 2px 6px rgba(16,34,42,.08)` | `0 12px 32px rgba(0,0,0,.60)`, 1px `--border` | Floating button on chat pages, modal |

In dark mode, elevation comes mostly from a lighter surface (`--surface` → `--surface-2`)
and the border. Shadows play a smaller part.

**Floating button on chat pages:** 36 px circle, `--accent` fill, mono mark 18 px in
`--accent-text`, elevation 3, `--focus-ring` on focus. It must not adopt the host page's
colours. Hard-code the token values inside the shadow root so the button looks the
same on every service.

---

## 7. Icon style (UI icons)

- 24×24 grid, 2 px live area padding, drawn at 16 px or 20 px in the UI.
- Outline icons: **1.75 px stroke at 24** (≈1.25 px at 16, so use 2 px at the 24 grid
  if the icon is mainly shown at 16). Round caps, round joins, no fills except small dots.
- The brand mark (`mark-mono.svg`) is the only filled glyph. It stands for "save this
  chat" and the product itself. Don't use it as a generic "document" icon.
- Colour: `currentColor`. Default `--muted`. Interactive/active `--accent`. Status icons
  use `--ok` / `--warn` / `--error`.
- Corner radius inside icons is 2 px (matching the mark's bubble radius of 2.5 at 24).
- Suggested set (Lucide-compatible geometry, inline SVG, no icon font): download, archive
  (ZIP), paperclip (attachments), file-text (Markdown), check, alert-triangle, x, settings,
  external-link, lock (privacy).
