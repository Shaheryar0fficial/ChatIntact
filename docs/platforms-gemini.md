# Reading gemini.google.com

What ChatIntact asks Gemini for, and what it does with the answers. Gemini has no JSON API for this: its web app talks to Google with `batchexecute`, and answers come as arrays where meaning depends on position. These can change without notice. Code: `src/adapters/gemini/`.

## Which pages count

- A chat: `/app/<16 hex>`, or `/gem/<gem id>/<16 hex>` for a chat with a Gem.
- A notebook: `/notebook/<uuid>`.
- Any of these may start with `/u/<n>` when you are signed in to several Google accounts.

The account number matters. Links to uploaded files do not say which account they belong to, so every file link carries `authuser=<n>`; without it Google checks the first account and answers 403.

## Transport

Every page has three values Google embeds for its own calls: `at`, `bl` and `sid`. ChatIntact reads them from the page, then makes one `batchexecute` call per question. A call is one RPC, with its answer in a positional array. Busy codes are retried with waits; "signed out" codes are reported as such; a page that is the sign-in screen has no tokens.

Reading is tolerant: if one turn of a history page cannot be read, it becomes an "unreadable" turn and the rest of the chat is kept.

## What is read

- **Chat list.** Pages of entries (id, title, last change). Gem names come from Google's own and the user's Gem lists.
- **A chat.** The history in pages of turns, each with the question, the answers, and any files.
- **Notebooks.** The list on the Notebooks tab, each notebook's sources (listed by name only) and its chats, saved in a `chats/` folder.

## The 1,000 chat limit and search

Gemini's list stops at about a thousand chats. To reach older ones, ChatIntact runs a **search sweep**: it asks Gemini's own search for words, then for words found in the answers, collecting chats it has not seen. It stops when nothing new appears, when progress stalls, at a limit, or when you stop it. Results are shown as they arrive and are remembered, so a reload does not lose them.

The search's query format can change when Gemini renames it. ChatIntact reads Gemini's scripts as text (never runs them) from `gstatic.com` to find the current signature again.

For prompts and files that Gemini's history leaves out entirely, see **Google Takeout** in [USAGE.md](USAGE.md).

## Files

- Uploads and generated images come from `lh3.googleusercontent.com` (some redirect to `lh3.google.com`), user content from `contribution.usercontent.google.com`, and Drive attachments from the Drive hosts.
- Each file has a best link and fallbacks, tried in order. `=d` asks for the file as it was uploaded, `=s0` for the full-size image. A bare link gives only a 512 px preview.
- Gemini often re-encodes images. The real type is checked from the first bytes, and the file is renamed to match (a PNG saved as `.jpg` becomes `.png`).

## Text clean-up

Citation markers (`[cite…]`), file tags, and the placeholder links Gemini uses for generated content are removed, and runs of blank lines are tidied.
