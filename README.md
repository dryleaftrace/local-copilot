# Local Copilot

A Copilot-style chat sidebar for Obsidian that talks directly to your local [Ollama](https://ollama.com) models. No cloud API, no account, nothing leaves your machine.

## Features

- **Streaming chat** against any model you have pulled in Ollama, rendered as Markdown.
- **Active-note context** — the note you currently have open is automatically included as context, shown as a dismissible chip. Dismissing it only affects that note's path, so it stays dismissed even if you don't close the note.
- **`@` mention context** — type `@` in the input, or click "@ Add context", to add other notes as extra context for the conversation.
- **Save / browse / delete chats** — save the current conversation as a note, then browse and reopen or delete past saved chats from a popup in the panel.
- **Auto-reconnect** — if Ollama isn't running yet (or drops offline), the panel polls in the background and recovers automatically once it's reachable again.
- **Per-message actions** — hover a message to copy it, edit-and-resend your own messages, or regenerate the assistant's reply.

## Requirements

- [Ollama](https://ollama.com) installed and running locally (`ollama serve`, or the Ollama menu-bar app), with at least one model pulled (e.g. `ollama pull llama3.1`).

## Installation

1. Clone or download this repo into your vault's `.obsidian/plugins/local-copilot/` folder.
2. Run `npm install && node esbuild.config.mjs` to produce `main.js` (or use the one already committed here).
3. Enable **Local Copilot** in Obsidian's Community Plugins settings.

## Settings

- **Ollama server URL** — default `http://localhost:11434`.
- **Include active note as context** — toggle on/off (default on).
- **System prompt** — sent as the system message on every conversation.
- **Save chats to folder** — where saved chats are written (default `Local Copilot Chats`).

## Development

```
npm install
node esbuild.config.mjs
```

Reload Obsidian (or use the Hot Reload plugin) to pick up changes to `main.js`.
