# Reading claude.ai

What ChatIntact asks claude.ai for, and what it does with the answers. These are the site's own web-app requests, not a public API, so they can change. Code: `src/adapters/claude/`.

## Which pages count

- A chat: `https://claude.ai/chat/<uuid>`.
- A project: `https://claude.ai/project/<uuid>`.

The ids are UUIDs and are lower-cased. Any other page is "not a chat".

## Requests

All requests use your signed-in session (cookies). No token is stored.

| Purpose               | Request                                                                 |
| --------------------- | ----------------------------------------------------------------------- |
| Your organization id  | `GET /api/organizations`                                                |
| List of chats         | `GET /api/organizations/<org>/chat_conversations_v2` (paged)            |
| One chat              | `GET /api/organizations/<org>/chat_conversations/<id>`                  |
| Projects              | `GET /api/organizations/<org>/projects_v2`, `…/projects/<id>`           |
| A project's knowledge | `…/projects/<id>/docs` (text documents), `…/projects/<id>/files`        |
| A project's chats     | `…/projects/<id>/conversations_v2`                                      |
| An uploaded file      | `GET /api/organizations/<org>/files/<uuid>/contents`                    |
| Files the model made  | `…/conversations/<id>/wiggle/list-files`, then `…/wiggle/download-file` |
| A published artifact  | `GET /api/frame/<artifact id>`                                          |

Failed or busy answers are retried with growing waits; a sign-in problem is reported as "not signed in".

## From answer to chat

- **Branches.** A chat comes as a flat list of messages, each pointing at its parent. The path from the newest leaf back to the root is the visible chat. Every other leaf becomes a branch that says which message it forks after.
- **Message parts.** Text, thinking, tool use and tool results, and web searches become the shared blocks. Internal "prepare session" tool steps are dropped. A part of a kind the reader does not know becomes an "unreadable" marker rather than being lost silently.
- **Files.**
  - Uploads are fetched from the files endpoint. When Claude kept only extracted text, the attachment is marked that way.
  - Files the model created in a code run come from the "wiggle" endpoints.
  - **Artifacts** are saved with their real extension (`.html`, `.jsx`, `.svg`, `.md`, …). With the option "all versions", each version is saved and numbered; otherwise only the latest. File names come from the artifact title.
- **Dates.** `created_at` and `updated_at` are used as given. Thinking time comes from a block's start and stop stamps.

## Projects

A project is saved as its own note with: the description, the instructions, the knowledge files (documents as text, other files as downloaded), and the list of its chats. The chats are saved like any other chat.

## Known limits

- A chat that was deleted or is not yours gives "chat not found".
- Very large chat lists are read in pages; a list that stops early is marked incomplete.
- If the answer's shape changes, the reader fails with a message that names the field, instead of saving a wrong note.
