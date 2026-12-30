# Dundra

First off, this is fully vibe-coded. I didn’t really want to waste time here.

I made this because I like how easy Jan\*\*\*\*.ai is to set up (yk yk), but I find it restrictive, and there are fewer and fewer bots I actually like. Some of the stuff I’ve seen on the SillyTavern subreddit had me baffled. I’m here for adventure, worldbuilding, and that kind of thing.

So I made Dundra. It’s my mix of Jan\*\*\*\*.ai and SillyTavern. Easy to set up, easy to use, with HTML, image and audio input, and regex. Group chats and image generation are on my list.

## Extensions

Open **Settings → Extensions**, paste a public GitHub repository URL or upload a ZIP (5 MiB max), then enable it. Only enable code you trust. Enabled extensions apply across this workspace and can change saved assistant messages.

Dundra supports a subset of SillyTavern extensions. Include a root `manifest.json` with `display_name`, `version` and `js`, and bundle all JavaScript modules locally. Each event gets a fresh QuickJS environment with no browser UI, network, server modules or API credentials. Via `SillyTavern.getContext()`, register a handler for `MESSAGE_RECEIVED`, `MESSAGE_EDITED`, `MESSAGE_SWIPED` or a fallback `GENERATION_ENDED`. Chat text includes up to 500 preceding messages. Only the target assistant message’s `mes` and private `extra` are saved, separately per swipe. Registered slash commands can target the latest assistant reply or a zero-based message number. Disable to pause processing. Removing an extension deletes its local metadata, including recovery copies.

## Install and run

1. Install [Git](https://git-scm.com/install/) and [Node.js](https://nodejs.org/en/download) 24 or newer. The Node.js installer includes npm.
2. Open a terminal in the folder where you want Dundra installed.
3. Clone the repository, install its dependencies, and start it.

```sh
git clone https://github.com/Ans-yt/Dundra.git
cd Dundra
npm ci
npm run build
npm start
```

If PowerShell blocks the npm script shim, use `npm.cmd` in place of `npm`. To launch again, run `npm start` from the Dundra folder.

Open [Dundra](http://127.0.0.1:3000/). Dundra runs on your own machine and is intended for one local user. The first-run walkthrough helps you choose a default persona. You can also set a local account password, or skip that step. Each browser stays signed in while the server is running and asks again after a restart. Change your default persona later under **Personas**.

On Windows, double-click **Start.cmd** to launch the installed copy, or **Update & Start.cmd** to pull updates from the configured Git upstream first. The updater skips Git if the folder came from a ZIP, the branch has no upstream, or you have local changes.

On Linux, run `./start.sh` to launch or `./update-and-start.sh` to pull updates first.

For a terminal shortcut, run `npm link` once from this directory. Then type `Dundra` in a Windows terminal or `dundra` on macOS and Linux to update and start. Use `npm run dev` for development.

In **Settings → Model**, enter your OpenAI-compatible provider’s base URL, the model ID, and an API key if the provider requires one. You can also set defaults in `.env.local` using [the example](.env.example). Image and audio input depend on the model. Turn on audio attachments in **Settings → Advanced**.

## What’s in it

- A searchable character library, optional chat names, personas, and character-card import and export as JSON or PNG.
- Streaming chat with swipes, continue, impersonation drafts, and SillyTavern JSONL import and export.
- Lorebooks, prompt presets, regex scripts, HTML message formatting, and optional automatic chat summaries and Lorebook memory.
- Experimental lorebook images can send up to three images from a matching entry when inline media is enabled.
- Local storage in `data/`. API keys and chat history live there. Requests send the relevant chat context and supported attachments to the provider you configure.

## Finding your way around

- In **Settings**, press **Ctrl+K** or **Cmd+K** to find a control. Select a result to jump to it.
- In **Settings → Lorebooks**, open a book and choose **Test keys**. Try a line of dialogue to see which entries match, what they cost, and why others were skipped. This check runs locally.
- In a chat, open **Memory → Advanced** to turn on automatic summaries or **Lorebook memory**. Use **Review** to edit the current summary or reuse one of the last 12 versions. When you change an earlier message, Dundra rolls back affected summaries and generated memories. Memories you saved yourself stay in the book.
- With Lorebook memory on, choose **Save to lorebook memory** under a message to save a detail and set its trigger words.

## Maps and floor plans

Paste a complete HTML or SVG block into your message and choose **Send a plan caption instead of HTML**. Describe the layout, check the token estimate, and choose **Apply**. Use a blank line between separate plans. You can also add or change captions when editing a sent message.

Dundra keeps the source in chat and in JSONL exports. The model gets the caption and your surrounding text for replies and summaries. Mention any distances, locked doors, or connections the model should know. Without a caption the original HTML goes to the model. Existing `<figure data-plan="…">` blocks work without a regex script.

Hover over a rendered block or tap its corner button to pop it out. Drag the title bar to move it, resize from the bottom right, or use the arrow keys while the corresponding control has focus. Choose **Return to chat** to dock it. HTML, SVG and CSS work inside the sandbox. Scripts stay disabled.

## Sending files

Drop, paste, or select up to eight files in the composer or message editor. Each file can be up to 8 MiB, with 24 MiB total per message. Select an image to zoom, browse, or download it. Unsent drafts stay available when you switch chats until you reload or close the page.

In **Chat settings → Bonus → Media history**, you can limit how many recent messages send their files to the model. The default includes all files in context. Older files stay in the chat. SillyTavern JSONL exports don't include the attached files.

## Checks

```sh
npm run typecheck
```

## License and credits

Dundra is licensed under [GNU AGPL v3](LICENSE), the same license as SillyTavern.

The navigation uses [Gentleface icons](https://gentleface.com/) under the [MIT license](LICENSE-Gentleface).
