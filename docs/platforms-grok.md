# Reading grok.com

What ChatIntact asks Grok for, and what it does with the answers. These are the web app's own requests and can change without notice. Code: `src/adapters/grok/`.

## Which pages count

- A chat: a path containing `/c/<uuid>`. A project page may also open one with `?chat=<uuid>`.
- A project: `/project/<uuid>`.
- A Grok Bot: `/bot/<uuid>`; it is treated as one chat with the id `bot-<uuid>`.
- An address may carry `?rid=<uuid>`, which picks one answer of a chat.

## Requests

Normal requests use your session (cookies) on `grok.com`. Files come from `assets.grok.com`.

| Purpose           | Request                                                                        |
| ----------------- | ------------------------------------------------------------------------------ |
| List of chats     | `GET /rest/app-chat/conversations`                                             |
| One chat          | `GET /rest/app-chat/conversations_v2/<id>`                                     |
| Its answers       | `GET /rest/app-chat/conversations/<id>/response-node`, then `…/load-responses` |
| Projects          | `GET /rest/workspaces`, `…/workspaces/<id>`                                    |
| A project's files | `GET /rest/assets` (with the project's id)                                     |

## From answer to chat

- **A tree of answers.** Answers and their edits form a tree. The path the page shows (or the answer in `rid`) is the visible chat; every other leaf becomes a branch.
- **Cards.** Grok's inline card tags are taken out of the text. Cards that carry facts (such as products) become link lines with their price and seller; other card kinds are named once.
- **Projects.** A chat's first named project is its project. A project is saved with its instructions, its files and its chats.
- **Files.** Uploads, generated images and created files are fetched from `assets.grok.com`.

## Grok Bot

A bot is one long transcript, so it is saved as one chat.

- It is read through a **WebSocket gateway** at `/ws/bot/`, opened by the content script with the page's origin and cookies. The first message is a hello; then the conversation is JSON-RPC 2.0.
- Calls used: list the bots, and read a bot's transcript (the latest entries, up to 200 at a time).
- Bots are added to the chat list after the normal chats, with creation and update times that move with each entry, so "skip chats that have not changed" works.
- The user's messages and each turn of the bot become messages. A question with options becomes the bot's text, and the user's choice a user message. Offers to connect a service, and changes to the bot (renamed, an automation added), become tool lines. An entry of an unknown kind is named by its kind only, so a sign-in or payment request leaves none of its content.
- One connection is opened per list or chat and closed afterwards. A plan without bots, or a gateway that refuses, leaves the list as it was.
- What the bot did on its own computer is not in the transcript.
