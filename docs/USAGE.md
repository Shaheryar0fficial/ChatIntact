# ChatIntact: the full guide

Everything ChatIntact does, and where to find it. For a short overview, see the [README](../README.md).

- [Save the chat you're reading](#save-the-chat-youre-reading)
- [Save many chats](#save-many-chats)
- [Projects and Gemini notebooks](#projects-and-gemini-notebooks)
- [What a saved chat holds](#what-a-saved-chat-holds)
- [Where it's saved](#where-its-saved)
- [Obsidian](#obsidian)
- [Search the archive](#search-the-archive)
- [Gemini: older chats and Google Takeout](#gemini-older-chats-and-google-takeout)
- [Google AI Studio](#google-ai-studio)
- [DeepSeek](#deepseek)
- [Settings](#settings)

## Save the chat you're reading

Open a chat on chatgpt.com, claude.ai, gemini.google.com, aistudio.google.com, grok.com or chat.deepseek.com. Then do one of these:

- Click the ChatIntact icon and choose **Save this chat**.
- Use the round button in the bottom-right corner of the chat. Its menu saves the chat with its files, its text only, or copies it as Markdown.
- Right-click the page and choose **Export this chat with ChatIntact**.
- Press `Alt+Shift+S` (`Option+Shift+S` on a Mac). Change it at `chrome://extensions/shortcuts`; the settings page shows the current one.

After the shortcut, a small panel in the corner of the chat shows progress, the result and where the chat was saved. The icon shows ✓ when the chat is saved and ! when something went wrong.

**Save with files:** untick it in the popup or on the export page to save only the notes. Each note still lists its files by name.

**Copy:** the small button next to **Save this chat** puts the chat's Markdown on the clipboard, with its files listed by name, and saves nothing.

**Choose messages:** **Choose messages…** in the popup, or in the menu of the button on the chat page, lists the chat's messages with a box each. Shift-click ticks a range; **All**, **None**, **Only mine** and **Only AI replies** do what they say. Save the chosen ones (with or without their files) or copy them as Markdown. The note says how many of the chat's messages it holds, and such a copy doesn't count as the chat's export when skipping or overwriting.

## Save many chats

In the popup, choose **Choose chats…**. The export page opens on the service of the open tab; a switch at the top changes it.

- It lists every chat with its dates and project (the Gem on Gemini; archived ChatGPT chats are marked).
- Search by title, filter by date, by project or Gem, and by whether a chat was saved: not yet, changed since, or saved and unchanged (a save that missed files counts as changed). Dates are creation dates on Claude, Grok and ChatGPT, and last-update dates on Gemini and DeepSeek, whose lists have no creation date.
- Sort the list. The sort and these filters are remembered for each service; the search box and the dates aren't.
- Tick the chats you want, or **Select all shown chats**, and click **Save selected**.
- A long list can be stopped while it loads (**Stop and use these**), to work with the newest chats only.

The export goes on in the background if you close the page, and you can cancel it (the chat being saved is finished first). A report in `_reports/` lists anything that failed. A dropped connection or a busy service is tried again.

If a service keeps refusing because it's asked too often (ChatGPT does this), the export stops with a message. Start it again later with **Skip chats that have not changed** on, and it goes on from where it stopped.

## Projects and Gemini notebooks

**A project (Claude, ChatGPT, Grok):** on a project page, or in a chat inside a project, click **Save project with its chats** in the popup. It goes to `Projects/<Name> (<Service>)/`: a note with the description, the instructions and links, the project's files in `knowledge/`, and every chat of the project in `chats/`. **Choose projects…** opens the export page on the Projects tab to save several at once.

**A Gemini notebook:** on a notebook page, click **Save notebook with its chats**. It goes to `Notebooks/<Name> (Gemini)/`: a note listing the sources by name and linking the chats and the notebook in NotebookLM, and every chat of the notebook in `chats/`. The source files themselves aren't saved, since Gemini keeps them in NotebookLM; open the notebook there to get them. **Choose notebooks…** opens the export page on the Notebooks tab.

## What a saved chat holds

**The note:** the whole conversation, with YAML properties (title, dates, model, project). Thinking, web searches and tool calls are collapsible blocks, and other branches of a chat can be included (Claude, Grok and ChatGPT).

**The note format** (in the popup, for every export):

- **Markdown** (.md), for Obsidian and other notes apps.
- **HTML page** (.html): opens in any browser and prints to PDF.
- **Word document** (.docx): the chat's png, jpg and gif images inside the document, other files linked in `files/`. Formulas stay as text.
- **JSON** (.json), for scripts.

**The files** go into `files/` next to the note:

- your uploads in their original format;
- files the model created, and generated images;
- Claude artifacts with their real extension (`artifact-<title>.html`, `.jsx`, `.svg`…);
- ChatGPT canvases (`canvas-<title>.md`).

**READ ME FIRST.md** sits next to each note: a short guide, in English, for the next AI (or person) who gets the folder. It says what the folder holds, how to read the note, which file was sent in which message and whether every file arrived, and how big the chat is in tokens. So you can hand a chat to another AI in one piece and carry on there.

When a service keeps only text extracted from a file (a long text pasted into ChatGPT, an old Claude upload), that text is saved as `<name>.extracted.txt` and marked in the note. Gemini's re-encoded images are marked too, and get the extension of their real format. A file that couldn't be saved is marked ⚠️ in the note with the reason, and the icon shows an orange !. In a .zip, the same file sent twice in a chat is stored once, and the note says so.

## Where it's saved

**Downloads (the default):** `Downloads/AI Chats/<Title> - <YYYY-MM-DD> (<Service>)/`. A chat with its files, several chats or a project go as **one .zip** (big exports in parts of about 500 MB), and a note alone as one file. So Chrome makes one download per export, and if **Ask where to save each file before downloading** is on, it asks once.

**A folder you choose:** under **Where to save** in the settings, for example `Documents/AI Chats` or a folder in your Obsidian vault. ChatIntact writes the files unpacked, with no question from Chrome.

- Chrome may not let you pick Documents, Downloads or Desktop themselves; make a folder inside them.
- Chrome may ask again for access to the folder after a restart: click **Save this chat** in the popup and allow it.
- Brave turns writing into a chosen folder off by default: turn on `brave://flags/#file-system-access-api`, or save into Downloads.

**Saving a chat again** makes a new copy, `Chat (2)`, or overwrites the earlier one, as set in the settings. ChatIntact remembers what it saved; the settings page can clear that memory. With **Skip chats that have not changed**, a bulk export skips chats that haven't changed since they were saved, unless a file was missing last time: such a chat is saved again into its earlier folder, which gets the missing files.

## Obsidian

**Your vault as the folder:** choose the vault's folder under **Where to save** and tick **This folder is an Obsidian vault**.

- Chats go into `AI Chats/<service>/` in the vault (you can change the folder).
- Files and links follow the vault's settings: files where the vault keeps attachments (in a folder for each chat when that's one shared folder), wikilinks or Markdown links, images shown in the note.
- Each chat keeps one note. Saving it again updates it in place and keeps the properties and tags you added and whatever you write under **My notes** at its end.
- The result has an **Open in Obsidian** link. Obsidian can be closed, and no plugin is needed.

**The Local REST API plugin:** for a browser that can't write into a folder, or a vault you'd rather not pick as a folder.

1. Install and turn on the **Local REST API** community plugin in Obsidian.
2. Choose **Obsidian, through the Local REST API plugin** under **Where to save**, paste the plugin's API key and click **Check the connection**. Chrome asks for access to 127.0.0.1.
3. Chrome must trust the plugin's own certificate (the settings page says how), or turn on the plugin's HTTP server and use `http://127.0.0.1:27123`.

Notes, files, links and your additions work as above, but Obsidian must be running. The plugin keeps the vault's settings closed by default, so type the attachment folder and link style in ChatIntact's settings.

## Search the archive

**Search the archive** in the popup opens a page that searches every saved chat of every service at once, on your computer.

- Choose the folder that holds your exports (an Obsidian vault works too). .zip exports inside it are read without unpacking, so `Downloads/AI Chats` works.
- The text of the chats' files is searched too: text and code files, Word, Excel and PowerPoint documents (not PDFs yet).
- Search for words or a "phrase". A word finds its other forms too ("tickets" finds "ticket") in English, Russian, and the browser's language when it's German, Spanish, French, Portuguese or Italian. **Word forms** turns that off.
- Filter by service, author (your messages or the AI's replies), project and dates. A second box keeps only the chats that also mention other words anywhere (`-word` leaves out the chats that have it).
- Keep the results to messages or to files, and order them by date or with the chats with most matches first. Each filter shows how many hits it would give.
- A hit opens the note at its message, with its images and a link back to the chat, or the file's text.

The folder is read once; after that only changed files are read again.

## Gemini: older chats and Google Takeout

Gemini's own list stops at about 1,000 chats. On Gemini's tab of the export page:

- **Find more chats with Gemini search** adds older chats through Gemini's own search. It takes several minutes; chats appear as they're found and are remembered for the next visit, and the next search goes on where the last one stopped.
- **Add chats from Google Takeout…** reaches every chat, however old. In Google Takeout, export **My Activity** with only **Gemini Apps**, as JSON, then pick the .zip or its `MyActivity.json`. The file is read on your computer only.
- Gemini's list is remembered, so the next visit reads only the newest chats. Chats saved before are listed even if neither the list nor the search has them.
- The page can filter by where a chat came from: the list, the search, Google Takeout, or only saved before.

**Complete from Google Takeout:** Gemini keeps only the visible version of a chat and leaves some files out of its history (a video shows as one frame, some PDFs and audio), while Google Takeout keeps every prompt with its files. **Chats saved already? Add what Gemini's history left out…** opens a page that takes the folder of your saved chats and your Takeout (the .zip with all its parts, or the unpacked folder).

- **Check** shows what each chat would get.
- **Add them** copies the missing files into each chat's `files/` folder and adds the missing prompts with their answers as a "From Google Takeout" section at the end of the note (Markdown and HTML notes; JSON and Word notes get the files).
- Running it again changes nothing, and a report goes into `_reports/`. Unpack .zip exports into the folder first.

Files attached from Google Drive are downloaded from Drive with your Google account, including when you're signed in to several accounts.

## Google AI Studio

Open a chat at aistudio.google.com and save it like any other: the popup, the button on the page or the shortcut. ChatIntact saves the chat the page has loaded, with the files it keeps in Google Drive. AI Studio has no chat list to read, so there is no bulk export for it. If the popup says the chat loaded before ChatIntact could read it, reload the page.

## DeepSeek

The first time, the popup on chat.deepseek.com (or the DeepSeek tab of the export page) shows **Allow access**. Chrome then asks whether ChatIntact may read chat.deepseek.com and files.deepseeksvc.com. Until you allow it, nothing is read there and the button on the chat page doesn't appear.

DeepSeek gives back uploaded documents as they were, but images only as a smaller preview, and it keeps no file for old uploads.

## Settings

Right-click the icon and choose **Options**, or click **Settings** in the popup:

- where to save, the folder inside Downloads, and the service name in folder names;
- the save button on chat pages and the shortcut panel;
- artifact versions (latest or all);
- thinking blocks, web searches and tool calls (one line per call, or full input and output);
- branches in Claude, Grok and ChatGPT (only the one you see, or all);
- saving a chat again (new copy or overwrite), skipping unchanged chats, the pause between chats;
- the report, notifications, and clearing the record of saved chats.
