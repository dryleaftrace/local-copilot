# Local Copilot

A Copilot-style chat sidebar for Obsidian that talks directly to your local [Ollama](https://ollama.com) models. No cloud API, no account, nothing leaves your machine.

## Features

- **Streaming chat** with any model you've pulled in Ollama, rendered as Markdown, with a **Stop** button (or Esc) to cut a reply short.
- **Vault mode**: ask questions about your whole vault. Notes are split into passages, embedded locally with an Ollama embedding model, and the best matches are handed to the chat model. Replies cite the notes they used, shown as clickable **Sources**. The index updates itself, so only new or changed notes are re-embedded.
- **Context chips**: the note you have open is included automatically. Add more notes with `@` (typed, or via the @ button), or send highlighted text with *Add selection to chat* (command palette or the editor's right-click menu).
- **`/` prompts**: type `/` at the start of a message to run a saved prompt (Summarize, Explain, Fix grammar, Make shorter, Quiz me). `{selection}` in a prompt stands for your highlighted text. Edit or add prompts in settings.
- **Insert into note**: put any reply at your cursor or replace your selection with it, straight from the chat.
- **Chat history**: chats save themselves as notes after each reply. The history panel lists them by date, with search, and loads any chat back in so you can carry on.
- **Per-message actions**: copy, edit-and-resend, and regenerate.
- **Auto-reconnect**: if Ollama isn't running yet, the panel keeps checking and recovers by itself.

## Requirements

- [Ollama](https://ollama.com) installed and running (`ollama serve`, or the Ollama menu-bar app), with at least one chat model pulled, e.g. `ollama pull llama3.1`.
- For Vault mode, an embedding model: `ollama pull nomic-embed-text`.

## Installation

1. Clone or download this repo into your vault's `.obsidian/plugins/local-copilot/` folder.
2. Run `npm install && npm run build` to produce `main.js` (or use the one committed here).
3. Enable **Local Copilot** under Settings → Community plugins.

## Settings

- **Ollama**: server URL (default `http://localhost:11434`), temperature, and context window (default 8,192 tokens; Ollama's own default is smaller and cuts long notes off).
- **Chat**: include the current note, system prompt, autosave chats, chat folder (default `Local Copilot Chats`).
- **Vault mode**: embedding model (default `nomic-embed-text`), passages per question, **excluded folders** (never indexed or searched; the chat folder is always excluded), and index controls (*Update now*, *Delete index*).
- **Prompts**: your `/` prompts.

The vault index is stored in the plugin folder as `vault-index.json` and is git-ignored, like `data.json`.

## Commands

- Open Local Copilot
- Add selection to chat
- New chat
- Switch between Chat and Vault mode

## Development

```
npm install
npm run dev     # rebuilds main.js on every change
npm run build   # typecheck + one-off build
```

Reload the plugin in Obsidian (or use the Hot Reload plugin) to pick up a new `main.js`.
