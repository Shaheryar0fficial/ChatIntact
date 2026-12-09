# Privacy policy

_Last updated: 7 December 2026_

ChatIntact is a Chrome extension. It copies your conversations from chatgpt.com, claude.ai, gemini.google.com, aistudio.google.com, grok.com and chat.deepseek.com onto your own computer. This page explains what it touches along the way. The short version: your data never leaves your computer.

## What it reads

Only when you ask it to save something, it reads these things from the service you are signed in to:

- conversations: the messages, their dates, the model's replies, its thinking, web searches and tool calls;
- the files inside them: files you uploaded, files the model made, and images;
- projects (and Gemini notebooks): their names, instructions, files and chats;
- the lists of your conversations and projects, so the export page can show them.

The extension reads through the session you already have open, making the same requests the service's own web page makes. On aistudio.google.com it sends no request of its own for the chat; it uses the chat the page has already loaded. It never asks for your passwords and does not read or keep them. Where a service needs an access token, the token is held in memory while the extension works. It is not saved and not written to any log.

The archive search and the Google Takeout import read files only from places you pick yourself: the folder you chose, and the Takeout file you select. They run on your computer.

## Where your data goes

- **Only onto your computer.** Notes and files are written to your Downloads folder (as plain files or in a .zip), to a folder you choose, or, if you set it up, to your Obsidian vault through the Local REST API plugin running on your own machine. The **Copy** button puts a note on your clipboard.
- **Nowhere else.** ChatIntact has no server. It does not send your conversations, files, account details or usage to its developer or to anybody else. It has no analytics, no tracking and no ads.
- Its network traffic goes only to the services named above, to their file hosts (lh3.googleusercontent.com, lh3.google.com, contribution.usercontent.google.com, drive.google.com, drive.usercontent.google.com, assets.grok.com, files.deepseeksvc.com), and to Gemini's script hosts (www.gstatic.com and gemini.gstatic.com, which it reads as plain text and never runs). All of these appear in the extension's permissions. If you connect the Local REST API plugin, it also contacts the address you enter, which has to be on your own computer (127.0.0.1 or localhost).

## What it keeps in your browser

All of this stays on your computer, in Chrome's storage for the extension:

- your settings, including the Local REST API key if you enter one (it is sent only to the address of that plugin);
- the state of an export in progress, so it can carry on if Chrome restarts the extension's background process;
- a record of what has been saved (chat ids, update times, folder and file names), used to skip chats that have not changed and to keep a chat's folder tidy when you save it again;
- for Gemini, the chats found by its search, so they are still there on your next visit;
- an index of your saved archive (the words of your notes and of their text files), built from the folder you picked so searching is quick.

When you save into a folder of your choice, Chrome gives the extension a handle to that folder so it can write there again. Chrome asks you before it allows that. You can clear the record from the extension's settings, and removing the extension deletes everything above.

## Selling and sharing

Your data is not sold, not given to anyone, and not used for advertising, credit decisions or anything else besides the export you asked for.

## Updates and contact

Any change to this policy is published in this file, in the extension's [repository](https://github.com/Shaheryar0fficial/ChatIntact). For questions, open an [issue](https://github.com/Shaheryar0fficial/ChatIntact/issues). To report a security problem without making it public, use the repository's Security tab.
