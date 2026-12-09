# Security policy

ChatIntact works inside your signed-in sessions on chatgpt.com, claude.ai, gemini.google.com, aistudio.google.com, grok.com and chat.deepseek.com. A bug in it could therefore expose your conversations, so please tell us about one in private.

## How to report

Open [a private vulnerability report](https://github.com/Shaheryar0fficial/ChatIntact/security/advisories/new) on the repository's Security tab. Please do not file a public issue for a security problem.

A useful report says:

- which version of the extension (shown on `chrome://extensions`) and which version of Chrome;
- what an attacker could achieve, and the steps that lead to it.

Leave out real chat text, tokens and cookies. A description or an invented example is enough.

## Which versions get fixes

Fixes go into the newest release only. Update from the [Releases](https://github.com/Shaheryar0fficial/ChatIntact/releases) page.

## What counts

Covered: the extension's code in this repository. Examples are a request to a host that the permissions do not cover, data leaving your disk for anywhere else, or a web page that can send the extension commands.

Not covered: the AI services themselves, and changes they make that stop ChatIntact from working. Report those as ordinary bugs.
