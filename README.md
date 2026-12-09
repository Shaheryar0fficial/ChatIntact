<div align="center">

<img src="assets/logo.svg" width="88" height="88" alt="ChatIntact logo">

# ChatIntact

**Export your ChatGPT, Claude, Gemini, AI Studio, Grok and DeepSeek chats, with every file in them.**<br>
Markdown, HTML, Word or JSON, saved on your own computer. Free and open source.

[![CI](https://github.com/Shaheryar0fficial/ChatIntact/actions/workflows/ci.yml/badge.svg)](https://github.com/Shaheryar0fficial/ChatIntact/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/Shaheryar0fficial/ChatIntact)](https://github.com/Shaheryar0fficial/ChatIntact/releases/latest)
[![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-blue)](LICENSE)

<!-- After the Chrome Web Store listing is live, put its id in place of STORE_ID and uncomment:
[![Chrome Web Store](https://img.shields.io/chrome-web-store/v/STORE_ID?label=chrome%20web%20store)](https://chromewebstore.google.com/detail/STORE_ID)
[![Users](https://img.shields.io/chrome-web-store/users/STORE_ID)](https://chromewebstore.google.com/detail/STORE_ID)
-->

[Install](#install) · [Features](#features) · [Supported services](#supported-services) · [Privacy](#privacy) · [FAQ](#faq) · [Full guide](docs/USAGE.md)

<img src="assets/social-preview.png" alt="ChatIntact saves AI chats with their files" width="760">

</div>

## Why ChatIntact

Most chat exporters copy the text and drop everything else. ChatIntact keeps the chat **intact**: your uploads, the files the model made, Claude artifacts, ChatGPT canvases and generated images are saved next to the note, in their original formats.

- **Every file, not just text.** PDFs, spreadsheets, code, images and artifacts, as real files.
- **One chat or thousands.** Save the chat you're reading in one click, or pick hundreds by date, project or title and let it run in the background.
- **Hand it to another AI.** Each saved chat comes with a `READ ME FIRST.md` guide, so you can give the whole folder to another AI and carry on where you left off.
- **Projects too.** Claude, ChatGPT and Grok projects with their instructions, files and chats, and Gemini notebooks with their chats.
- **Ready for your notes.** Markdown with YAML properties, made for Obsidian or any notes app. Or HTML (prints to PDF), Word or JSON.
- **Private by design.** No account, no server, no tracking. Your chats go from the service to your disk and nowhere else.

## Install

**Chrome Web Store:** coming soon. Until then, install a release:

1. Download `chatintact-<version>.zip` from the [latest release](https://github.com/Shaheryar0fficial/ChatIntact/releases/latest) and unzip it.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and pick the unzipped folder (the one with `manifest.json`).

Needs Chrome 120 or newer. Other Chromium browsers (Edge, Brave) usually work, but only Chrome is tested. To build it yourself, see [Development](#development).

## Quick start

1. Open any chat on ChatGPT, Claude, Gemini, AI Studio, Grok or DeepSeek.
2. Click the ChatIntact icon and press **Save this chat**, or press `Alt+Shift+S` (`Option+Shift+S` on a Mac).
3. Find it in `Downloads/AI Chats/`: a .zip with the note and its `files/` folder (just the note when the chat has no files). Or pick a folder (an Obsidian vault, say) in the settings and get everything unpacked there.

To save many chats, click **Choose chats…** in the popup.

## Features

**Save**

- The chat you're reading, from the popup, the button on the chat page, the right-click menu or the shortcut.
- Only some messages: tick the ones you want, or only yours, or only the AI's.
- Many chats at once: filter by date, project, title or whether they were saved before, tick them, save. It runs in the background, can be cancelled, can skip unchanged chats, and writes a report of anything that failed.
- Whole projects (Claude, ChatGPT, Grok) with their instructions, files and chats, and Gemini notebooks with their chats.
- Copy a chat as Markdown to the clipboard.

**What you get**

- The whole conversation, with thinking, web searches and tool calls as collapsible blocks, and other branches of a chat if you want them.
- Every file: uploads, files the model created, artifacts with their real extension (`.html`, `.jsx`, `.svg`…), canvases and generated images.
- Four formats: **Markdown** (YAML properties: title, dates, model, project), **HTML** (opens in any browser, prints to PDF), **Word** (.docx with the images inside) or **JSON**.
- A `READ ME FIRST.md` guide for the next AI (or person): what the folder holds, which file came with which message, whether every file arrived, and how big the chat is in tokens.
- A .zip in Downloads, or files written straight into a folder you choose.

**Obsidian**

- Choose your vault as the folder, or connect the Local REST API plugin.
- Notes follow the vault's settings for attachments and links, and images show in the note.
- Saving a chat again updates its note and keeps the properties and notes you added.

**Find it again**

- **Search the archive:** search every saved chat of every service at once, with the text of their files (Word, Excel, PowerPoint, code and text), on your computer.

**Gemini extras**

- Past the 1,000-chat limit of Gemini's list, through Gemini's own search or a Google Takeout file.
- **Complete from Google Takeout:** adds the prompts and files Gemini's history leaves out to the chats you saved.

## Supported services

| Service          | The open chat | Many chats | Projects                                 | Saved with the chat                                                 |
| ---------------- | :-----------: | :--------: | ---------------------------------------- | ------------------------------------------------------------------- |
| ChatGPT          |       ✓       |     ✓      | ✓                                        | Uploads, generated images, files made by code, canvases, branches   |
| Claude           |       ✓       |     ✓      | ✓                                        | Uploads, files the model created, artifacts, branches               |
| Gemini           |       ✓       |     ✓      | Notebooks (their chats; sources by name) | Uploads, Google Drive attachments, generated images                 |
| Google AI Studio |       ✓       |     —      | —                                        | Files kept in Google Drive                                          |
| Grok             |       ✓       |     ✓      | ✓                                        | Uploads, generated images, created files, branches, Grok Bot chats  |
| DeepSeek         |       ✓       |     ✓      | —                                        | Reasoning, web search with citations, uploads (images as a preview) |

DeepSeek asks for access the first time you use it. The interface is in English and Russian.

## Privacy

- **Everything stays on your computer.** ChatIntact has no server, no analytics and no telemetry.
- It reads your chats through your existing session, the way the service's own web page does. It never sees your password.
- It talks only to the chat services, their file and script hosts, and (if you set it up) Obsidian on your own computer.
- Read the full [privacy policy](PRIVACY.md).

## FAQ

<details>
<summary><b>How do I export all my ChatGPT (or Claude, Gemini, Grok, DeepSeek) chats?</b></summary>

Click **Choose chats…** in the popup, tick **Select all shown chats** and press **Save selected**. With **Skip chats that have not changed** turned on in the settings, the next run saves only new and changed chats, so it works as an incremental backup.

</details>

<details>
<summary><b>Can I save a chat as a PDF?</b></summary>

Choose **HTML page** as the note format, open the saved page and print it to PDF. A **Word document** keeps the chat's images inside too.

</details>

<details>
<summary><b>Does it save the files I uploaded and the files the AI made?</b></summary>

Yes. That's the main point of ChatIntact. Each chat's files go into its `files/` folder in their original format, and the note links to them. If a file can't be saved, the note says which one and why.

</details>

<details>
<summary><b>Does it work with Obsidian?</b></summary>

Yes. Pick your vault as the save folder in the settings and tick **This folder is an Obsidian vault**. Obsidian can stay closed and no plugin is needed. See the [full guide](docs/USAGE.md#obsidian).

</details>

<details>
<summary><b>Why not use the services' own data export?</b></summary>

Those come by email as one archive of raw data for your whole account. ChatIntact saves any chat, project or selection when you want, as readable notes with their files next to them.

</details>

<details>
<summary><b>Is it safe? Does it upload my chats?</b></summary>

No upload. There is no ChatIntact server. The code is open, so you can check it yourself. The [privacy policy](PRIVACY.md) lists everything it reads and stores.

</details>

## Permissions

| Permission                                                                                                         | Why                                                                                                 |
| ------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------- |
| `downloads`                                                                                                        | Save notes, files and .zip archives into your Downloads folder                                      |
| `storage`                                                                                                          | Keep your settings, a running export and a record of what was saved                                 |
| `offscreen`                                                                                                        | Build .zip archives, write into the folder you chose, and copy to the clipboard                     |
| `activeTab`                                                                                                        | See which chat is open when you open the popup                                                      |
| `scripting`                                                                                                        | Load ChatIntact into a chat tab that was open before it was installed or updated                    |
| `notifications`                                                                                                    | Tell you when a bulk export finishes (can be turned off)                                            |
| `clipboardWrite`                                                                                                   | Copy a chat as Markdown                                                                             |
| `contextMenus`                                                                                                     | "Export this chat with ChatIntact" in the page's right-click menu                                   |
| `https://chatgpt.com/*`, `https://claude.ai/*`, `https://gemini.google.com/*`, `https://grok.com/*`                | Read your chats through the requests the services' web apps make, with your existing session        |
| `https://aistudio.google.com/*`                                                                                    | Read the AI Studio chat the page has loaded                                                         |
| `https://lh3.googleusercontent.com/*`, `https://lh3.google.com/*`, `https://contribution.usercontent.google.com/*` | Download images and files from Gemini chats                                                         |
| `https://drive.google.com/*`, `https://drive.usercontent.google.com/*`                                             | Download files attached from Google Drive in Gemini and AI Studio chats                             |
| `https://assets.grok.com/*`                                                                                        | Download files from Grok chats                                                                      |
| `https://www.gstatic.com/*`, `https://gemini.gstatic.com/*`                                                        | Read Gemini's scripts as text (never run them) to find its chat search again when Gemini renames it |
| `https://chat.deepseek.com/*`, `https://files.deepseeksvc.com/*` (optional)                                        | Read DeepSeek chats and their files. Asked for only when you first use DeepSeek                     |
| `127.0.0.1`, `localhost` (optional)                                                                                | Write into Obsidian through its Local REST API plugin. Asked for only when you set it up            |

You can take back the optional ones on the extension's page in `chrome://extensions` (Site access).

## Development

Needs [Node.js](https://nodejs.org/) 22 or newer.

```sh
npm ci
npm run build      # production build into dist/ (load it as unpacked)
npm run dev        # watch mode with hot reload
npm run check      # type check, lint, format check and unit tests
npm run e2e        # the built extension in Chrome for Testing against fake services
```

Every pull request runs the same checks and the build. To release, raise `version` in `package.json`, merge, then tag `main` with `vX.Y.Z` and push the tag. The **Release** workflow checks, builds and publishes `chatintact-<version>.zip`.

Read more: [how it's built](docs/ARCHITECTURE.md), [the end-to-end stands](tests/e2e/README.md), and what it reads from each service: [Claude](docs/platforms-claude.md), [Gemini](docs/platforms-gemini.md), [Grok](docs/platforms-grok.md), [ChatGPT](docs/platforms-chatgpt.md), [DeepSeek](docs/platforms-deepseek.md).

Bug reports and ideas are welcome in [Issues](https://github.com/Shaheryar0fficial/ChatIntact/issues). Report security problems privately, as [SECURITY.md](SECURITY.md) says.

## License

ChatIntact is © Shaheryar Siddiqui, licensed under the [GNU AGPL v3.0 or later](LICENSE).

> [!IMPORTANT]
> **ChatIntact is an independent project.** It is not affiliated with, endorsed by or sponsored by OpenAI, Anthropic, Google, xAI or DeepSeek. ChatGPT is a trademark of OpenAI. Claude is a trademark of Anthropic. Gemini and Google AI Studio are trademarks of Google LLC. Grok is a trademark of xAI. DeepSeek is a trademark of Hangzhou DeepSeek Artificial Intelligence Co., Ltd.
>
> ChatIntact reads your chats through the same internal interfaces the services' web apps use. They can change at any time and break it. You are responsible for using it in line with each service's terms. The licence covers this code only, not the services.
