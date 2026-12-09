# How ChatIntact is built

ChatIntact is a Chrome extension (Manifest V3) written in TypeScript. It has no server. Everything runs in the browser: it reads a chat from the service's own web page, turns it into a note plus files, and writes them where you chose.

This page is a map for people who want to change the code. For what each service sends, see the `platforms-*.md` pages next to this one. For how to use the extension, see [USAGE.md](USAGE.md).

## The four places code runs

| Place                  | What it does                                                                                               | Code                            |
| ---------------------- | ---------------------------------------------------------------------------------------------------------- | ------------------------------- |
| **Content script**     | Lives inside a chat site. Reads chats with the page's own login. Draws the page button and the side panel. | `src/content/`, `src/adapters/` |
| **Service worker**     | The coordinator. Plans a save, keeps a bulk job going, remembers what was saved, shows progress.           | `src/background/`               |
| **Offscreen document** | A hidden page for work a service worker cannot do: build ZIP files, write into a chosen folder, copy text. | `src/offscreen/`                |
| **Extension pages**    | The popup, the settings, the export page, the archive search and the Google Takeout page.                  | `src/ui/`                       |

The parts talk through typed messages: `{ target, type, payload }` going out and `{ ok: true, value }` or `{ ok: false, error, code }` coming back. The message types and their shapes live in `src/core/messaging/`.

A service worker can be stopped by Chrome at any time. Anything that must survive (the running bulk job, the list of saved chats) is kept in `chrome.storage`, never only in memory.

## What happens when you save one chat

1. You press the popup button, the page button, the shortcut or the right-click item. The service worker asks the content script in that tab for the chat.
2. The content script picks the **adapter** for the site and reads the chat. The adapter returns a `Conversation` (see below) and a list of files, each with a way to fetch it.
3. The worker decides **where everything goes**: the folder name, the note name, the path of every file. It also decides what to do about names that clash and paths that are too long.
4. The worker renders the **note** in the chosen format (Markdown, HTML, Word or JSON) and a `READ ME FIRST.md` guide.
5. The worker hands the note and the files to a **sink**. The sink fetches each file and writes it. Files that fail are marked in the note, with the reason.
6. The worker records the chat in the **registry** (what was saved, when, and where), so a later save can skip it or update the same note.

A bulk export is the same steps in a loop, run by a queue. The queue's state is a small record in `chrome.storage.session`, so a restarted worker picks up where it stopped.

## The chat model

Adapters know nothing about where data goes, and sinks know nothing about services. They meet at one shape, defined in `src/core/model/`:

- A **conversation** has an id, a platform, a title, two dates, an address, and a list of **messages** (the branch you were looking at, oldest first). Other branches are kept in `branches`, each saying which message it forks from.
- A **message** has a role (`user` or `assistant`), a date, a list of **blocks** and a list of **attachments**.
- A **block** is text, thinking, a tool call, a web search, or an "unreadable" marker for something that could not be read.
- An **attachment** has a name, an origin (upload, model-made, artifact, image, project knowledge), and a **source**: how to get its bytes (a link, a blob, a text, or a Word note to build). A missing source means it can only be named.
- A **project** groups chats with instructions and knowledge files.

Dates are ISO 8601 text or `null`. Anything a service leaves out stays `null` or absent; nothing is invented.

## Adapters

One adapter per service, in `src/adapters/<service>/`. All implement the same small interface: say which chat the tab shows, list chats, read one chat, and (where links expire) hand out a fresh file link.

Each adapter separates three jobs, usually in separate files:

- **Addresses**: which URLs mean "a chat" or "a project".
- **Transport**: the requests, login tokens, retries and pacing.
- **Shaping**: turning the service's data into the model above, checking it with a schema first so a change on the service's side gives a clear error instead of wrong output.

| Service          | How it is read                                                     | Details                                           |
| ---------------- | ------------------------------------------------------------------ | ------------------------------------------------- |
| Claude           | JSON endpoints under `/api/organizations/…`                        | [platforms-claude.md](platforms-claude.md)        |
| ChatGPT          | `/backend-api/…` with a bearer token from the page's session       | [platforms-chatgpt.md](platforms-chatgpt.md)      |
| Gemini           | Google's `batchexecute` calls, which answer with positional arrays | [platforms-gemini.md](platforms-gemini.md)        |
| Grok             | `/rest/…` endpoints, and a WebSocket gateway for Grok Bot          | [platforms-grok.md](platforms-grok.md)            |
| DeepSeek         | `/api/v0/…` with a bearer token from the page                      | [platforms-deepseek.md](platforms-deepseek.md)    |
| Google AI Studio | The prompt the page has already loaded; files from Google Drive    | (short; see the code in `src/adapters/aistudio/`) |

None of these are public APIs. They can change without notice. That is why every adapter validates what it reads and why the end-to-end tests run against fake copies of each service.

## Notes

`src/core/notes/` turns a conversation into text:

- **Markdown** (the main format): a YAML header (title, platform, ids, dates, model, project, counts, tags), then one heading per message. Thinking, web searches and tool calls become collapsible callouts. Files are linked relative to the note. With Obsidian options on, links become wiki links and the note ends with a "my notes" part that later saves keep.
- **JSON**: the same data as a tidy document, format name `chatintact/conversation@1`.
- **HTML**: built from the Markdown by `marked`, in one page with its own style sheet. Raw HTML in a chat is shown as text, and only web, mail and relative links stay links.
- **Word**: built from the Markdown tokens and zipped by hand with `fflate` (no Word library), with images embedded.
- **Labels**: every word in a note comes from the locale files, so a note follows the interface language.

The same Markdown is what the archive search reads back, so the note layout is a contract: the keep marker, the YAML names and the heading shapes must not change casually.

## Where files go (sinks)

All destinations implement one interface (`src/sinks/types.ts`): write a file, and say whether it exists. Callers never know which destination they use.

- **Downloads**: `chrome.downloads`. A chat with files becomes one `.zip`; a chat without files is just the note.
- **A chosen folder**: the File System Access API. The folder handle is kept in IndexedDB. Files are written straight in, and an existing note is updated, not duplicated.
- **A ZIP of everything**: for bulk exports, built piece by piece in the offscreen document so memory stays low.
- **Obsidian vault**: a chosen folder plus the vault's own rules (attachment folder, link style), or the **Local REST API** plugin over `127.0.0.1`.

Saving a note again merges rather than overwrites: properties and text you added in Obsidian are kept, found through the `%% chatintact:keep` marker.

Files are fetched with your cookies, with retries and a stall timer. A page that answers with HTML where a file should be (a sign-in page) counts as a failure, not as a saved file.

## Names and paths

`src/core/names/` makes every name safe on Windows, macOS and Linux:

- Folder and note: `<title> - <date> (<service>)`, with ` (2)`, ` (3)` for copies.
- Characters that file systems refuse become `_`; control characters go; Windows device names such as `con` get a trailing `_`.
- Titles are cut at a word boundary and never in the middle of a character (grapheme-aware).
- Names within a folder stay unique, ignoring case.
- The longest path in a save is kept under a budget (180 characters by default). If it does not fit, the title is shortened first, down to a floor of 12 characters.

## Searching what you saved

`src/search/` reads the saved notes (and the text inside their Word, Excel, PowerPoint, code and text files) from the folder you picked, including inside `.zip` files, and keeps a copy in IndexedDB (`chatintact-search`). Only files that changed since the last scan are read again. Search handles words, "phrases", `-excluded` words, filters, word forms (Snowball stemmers for English, Russian, German, Spanish, French, Portuguese and Italian), and marked snippets.

## Google Takeout

Gemini's history leaves out some prompts and files. `src/takeout/` reads a Google Takeout archive and adds what is missing to chats you already saved, in a clearly marked section.

## Errors and privacy

- Failures are **coded errors**. Each code has a user-facing sentence in the locale files. Expected outcomes (not signed in, a chat that is gone) are shown calmly; unexpected ones are logged with their details.
- A bulk export never stops for one bad file or chat: it records the problem, goes on, and writes a report at the end.
- Permissions are minimal and listed with reasons in the README. DeepSeek and Obsidian access are optional and asked for only when used.
- Nothing is sent anywhere except to the services you are reading from and, if you set it up, to Obsidian on your own computer.

## Code layout and tests

- `src/core/` holds the logic that does not depend on the browser UI: model, names, dates, notes, saving, settings, messaging and so on. Older paths such as `src/util/` and `src/shared/` are thin doorways to it while the code is being reorganised.
- Unit tests are in `tests/` (Vitest). Tests for new code are in `tests/core/`.
- `tests/e2e/` runs the built extension in Chrome for Testing against fake services. See [its README](../tests/e2e/README.md).

Build tools: Vite with `@crxjs/vite-plugin`, Preact for the pages, `zod` for schemas, `fflate` for ZIP, `marked` for Markdown, Vitest and Playwright's Chromium for tests.
