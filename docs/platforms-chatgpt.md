# Reading chatgpt.com

What ChatIntact asks ChatGPT for, and what it does with the answers. These are the web app's own requests and can change without notice. Code: `src/adapters/chatgpt/`.

## Which pages count

- A chat: `https://chatgpt.com/c/<uuid>` (also inside a project path).
- A project: `https://chatgpt.com/g/g-p-<32 hex>…`. Custom GPTs (`g-` without `p-`) are not projects and are left out.

## Signing in

The page's session gives a short-lived access token: `GET /api/auth/session`. Every other request carries it as `Authorization: Bearer …`. The token is kept in memory only, shared by all requests of one run, and read again once if a request answers 401. It is sent only to chatgpt.com.

## Requests and pacing

| Purpose               | Request                                                            |
| --------------------- | ------------------------------------------------------------------ |
| List of chats         | `GET /backend-api/conversations?offset=…&limit=…&order=updated`    |
| Archived chats        | the same, with the archived flag                                   |
| One chat              | `GET /backend-api/conversation/<id>`                               |
| Projects (sidebar)    | `GET /backend-api/gizmos/snorlax/sidebar`                          |
| One project           | `GET /backend-api/gizmos/<id>`, and its chats from the same family |
| A file                | `GET /backend-api/files/download/<id>`                             |
| Code-run output files | `GET /backend-api/conversation/<id>/interpreter/download`          |

Requests are spaced out. After an HTTP 429 the minimum gap doubles, and it eases back once answers have been calm for a while. A 429 is also retried with a long wait.

The list is read in pages that overlap a little, so a chat that moves while you read cannot slip between two pages. Chats found twice are merged. Project chats are listed after the main history and carry the project's name.

## From answer to chat

- **A tree, not a list.** A chat is a tree of nodes. The visible path is the one from the root to the node the chat was left at (or the newest leaf). Every other leaf is a branch, starting at the first turn that was not already shown.
- **Turns.** A user message stands alone. The messages after it (thinking, tool calls, tool answers, the reply) are joined into one assistant message.
- **Clean text.** Layout tags of rich answers are removed, citation marks become Markdown links (each address once), and hidden bookkeeping calls are skipped.
- **Files.**
  - Uploads, pictures in a message, generated images and files made by code are listed from the message data. For each, the reader remembers how to ask again, since links expire.
  - Text ChatGPT extracted from an uploaded document is kept as a readable copy; long extractions that ChatGPT cut off are marked as partial.
  - Files a reply mentions from the sandbox are found by link or by quoted name.
- **Canvases.** A canvas becomes a file named from its title, with code in a fence and the right extension for its language. Older chats that built a canvas through tool calls are replayed, so the last version is the one saved.

## Known limits

- Links to files are signed and short-lived; the adapter can fetch a fresh one for a saved chat.
- A chat that ChatGPT no longer returns gives "chat not found".
