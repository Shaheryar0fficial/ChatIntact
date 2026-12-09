# Reading chat.deepseek.com

What ChatIntact asks DeepSeek for, and what it does with the answers. These are the web app's own requests and can change without notice. Code: `src/adapters/deepseek/`.

DeepSeek is an optional site: the extension asks for access the first time you use it (the page, and `files.deepseeksvc.com` for files).

## Which pages count

A chat: `https://chat.deepseek.com/a/chat/s/<uuid>`. Everything else is "not a chat". DeepSeek has no projects.

## Requests

The page keeps a bearer token; requests send it in the `Authorization` header. Answers come in an envelope with a code, a message and a `biz_data` part. A non-zero code is an error in DeepSeek's own words, not an HTTP status. A "busy" answer is waited out a few times before giving up.

| Purpose       | Request                                                       |
| ------------- | ------------------------------------------------------------- |
| List of chats | `GET /api/v0/chat_session/fetch_page?count=…&lte_cursor.…`    |
| One chat      | `GET /api/v0/chat/history_messages`                           |
| File details  | `GET /api/v0/file/fetch_files`                                |
| A file        | the signed path from `fetch_files` on `files.deepseeksvc.com` |

The list is walked a page at a time with a cursor made from the last chat's pinned flag and update time. It stops when the list runs out, when a page brings nothing new, or when you stop it.

## From answer to chat

- **A tree.** Messages form a tree. The path you last saw is the visible chat; every other limb becomes a branch, with the message it grows from.
- **Modes.** The model, deep thinking and web search settings of a chat are noted.
- **Reasoning** becomes a thinking block, with its duration when given.
- **Web search** becomes one search block per message with its hits. `[citation:N]` marks in the text become Markdown links, grouped as `(link, link)` after the text they support. Later numbering wins when a message reuses a number.
- **Files.**
  - A document is fetched from the files host with your session.
  - An image is fetched as a JPEG preview (`ty=p&fmt=jpeg`), not as the original, so it is marked as a preview.
  - Old uploads that lost their names are named from what is known.

## Known limits

- The files host does not allow cross-site reads from the page, so files are fetched from the extension, not from the page's scripts.
- DeepSeek signs file links; a link that has expired is asked for again.
