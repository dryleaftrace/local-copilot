/* comes — built from src/main.ts, do not edit main.js by hand */
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// src/main.ts
var main_exports = {};
__export(main_exports, {
  default: () => LocalCopilotPlugin
});
module.exports = __toCommonJS(main_exports);
var import_obsidian2 = require("obsidian");

// src/settings-compat.ts
var import_obsidian = require("obsidian");
function isVisible(visible) {
  return typeof visible === "function" ? visible() : visible !== false;
}
function renderDefinitions(containerEl, items) {
  var _a;
  for (const item of items) {
    if (!isVisible(item.visible))
      continue;
    if ("type" in item && (item.type === "group" || item.type === "list")) {
      if (item.heading)
        new import_obsidian.Setting(containerEl).setName(item.heading).setHeading();
      const children = (_a = item.items) != null ? _a : [];
      children.forEach((child, index) => {
        if (!isVisible(child.visible) || !("name" in child))
          return;
        const setting = new import_obsidian.Setting(containerEl);
        if (child.name)
          setting.setName(child.name);
        if (child.desc)
          setting.setDesc(child.desc);
        if ("render" in child && child.render)
          child.render(setting, void 0);
        if (item.type === "list" && "onDelete" in item && item.onDelete) {
          const onDelete = item.onDelete;
          setting.addExtraButton(
            (button) => button.setIcon("trash-2").setTooltip("Remove").onClick(() => onDelete(index))
          );
        }
      });
      if (item.type === "list" && children.length === 0 && "emptyState" in item && item.emptyState) {
        new import_obsidian.Setting(containerEl).setDesc(item.emptyState);
      }
      if (item.type === "list" && "addItem" in item && item.addItem) {
        const add = item.addItem;
        new import_obsidian.Setting(containerEl).addButton(
          (button) => button.setButtonText(add.name).onClick(() => add.action(button.buttonEl))
        );
      }
      continue;
    }
    if ("render" in item && item.render) {
      const setting = new import_obsidian.Setting(containerEl);
      setting.setName(item.name);
      if (item.desc)
        setting.setDesc(item.desc);
      item.render(setting, void 0);
    }
  }
}

// src/main.ts
var moment = import_obsidian2.moment;
var VIEW_TYPE = "comes-view";
var DATA_MARKER = "comes-data:";
var OLD_DATA_MARKER = "local-copilot-data:";
var DEFAULT_SYSTEM_PROMPT = "You are a helpful assistant running locally via Ollama inside Obsidian. Answer concisely. Use Markdown formatting.";
var VAULT_INSTRUCTIONS = "Answer the question using the excerpts from the user's notes below. When you use a note, cite it as a wikilink, e.g. [[Note name]]. If the excerpts don't contain the answer, say so plainly instead of guessing.";
var DEFAULT_PROMPTS = [
  { name: "Summarize", prompt: "Summarize {selection} in a few tight bullet points." },
  { name: "Explain", prompt: "Explain {selection} simply, as if I were learning it for the first time." },
  {
    name: "Fix grammar",
    prompt: "Fix the grammar and spelling in {selection}. Keep my wording and voice; change only what is wrong. Reply with the corrected text only."
  },
  {
    name: "Make shorter",
    prompt: "Rewrite {selection} to about half its length without losing anything important. Reply with the rewritten text only."
  },
  { name: "Quiz me", prompt: "Write five questions that test whether I really understood {selection}. Don't give the answers yet." }
];
var DEFAULT_SETTINGS = {
  ollamaUrl: "http://localhost:11434",
  model: "",
  systemPrompt: DEFAULT_SYSTEM_PROMPT,
  includeActiveNote: true,
  chatSaveFolder: "Comes chats",
  autosaveChats: true,
  temperature: 0.7,
  contextWindow: 8192,
  mode: "chat",
  embeddingModel: "nomic-embed-text",
  vaultResults: 6,
  excludedFolders: [],
  customPrompts: DEFAULT_PROMPTS
};
function bytesToB64(bytes) {
  let s = "";
  for (let i = 0; i < bytes.length; i += 32768) {
    s += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + 32768)));
  }
  return btoa(s);
}
function b64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++)
    out[i] = bin.charCodeAt(i);
  return out;
}
function textToB64(text) {
  return bytesToB64(new TextEncoder().encode(text));
}
function b64ToText(b64) {
  return new TextDecoder().decode(b64ToBytes(b64));
}
function vecToB64(v) {
  return bytesToB64(new Uint8Array(v.buffer, v.byteOffset, v.byteLength));
}
function b64ToVec(b64) {
  const bytes = b64ToBytes(b64);
  return new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4);
}
function normalize(v) {
  let sum = 0;
  for (const x of v)
    sum += x * x;
  const len = Math.sqrt(sum) || 1;
  const out = new Float32Array(v.length);
  for (let i = 0; i < v.length; i++)
    out[i] = v[i] / len;
  return out;
}
function dot(a, b) {
  let s = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++)
    s += a[i] * b[i];
  return s;
}
function icon(el, name) {
  (0, import_obsidian2.setIcon)(el, name);
  return el;
}
function iconButton(parent, iconName, label, cls = "") {
  const btn = parent.createEl("button", { cls: `lc-icon-btn clickable-icon ${cls}`.trim(), attr: { "aria-label": label } });
  (0, import_obsidian2.setIcon)(btn, iconName);
  return btn;
}
function isAbortError(e) {
  if (e instanceof DOMException)
    return e.name === "AbortError";
  return typeof e === "object" && e !== null && e.name === "AbortError";
}
async function fetchOllamaModels(baseUrl) {
  var _a;
  const res = await (0, import_obsidian2.requestUrl)({ url: `${baseUrl}/api/tags`, throw: false });
  if (res.status >= 400)
    throw new Error(`Ollama error (${res.status})`);
  const data = res.json;
  return ((_a = data.models) != null ? _a : []).map((m) => m.name);
}
async function streamOllamaChat(baseUrl, body, signal, onChunk) {
  var _a, _b;
  const res = await fetch(`${baseUrl}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...body, stream: true }),
    signal
  });
  if (!res.ok || !res.body) {
    let detail = "";
    try {
      detail = await res.text();
    } catch (e) {
    }
    throw new Error(`Ollama error (${res.status})${detail ? ` \u2014 ${detail}` : ""}`);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let full = "";
  let buffer = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done)
      break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = (_a = lines.pop()) != null ? _a : "";
    for (const line of lines) {
      if (!line.trim())
        continue;
      const obj = JSON.parse(line);
      if (obj.error)
        throw new Error(obj.error);
      if ((_b = obj.message) == null ? void 0 : _b.content) {
        full += obj.message.content;
        onChunk(full);
      }
    }
  }
  return full;
}
async function ollamaEmbed(baseUrl, model, inputs) {
  var _a, _b;
  const res = await (0, import_obsidian2.requestUrl)({
    url: `${baseUrl}/api/embed`,
    method: "POST",
    contentType: "application/json",
    body: JSON.stringify({ model, input: inputs, truncate: true }),
    throw: false
  });
  if (res.status >= 400) {
    const detail = (_a = res.text) != null ? _a : "";
    if (res.status === 404 || /not found/i.test(detail)) {
      throw new Error(
        `The embedding model "${model}" isn't installed. In Terminal run: ollama pull ${model}`
      );
    }
    throw new Error(`Ollama embedding error (${res.status})${detail ? ` \u2014 ${detail}` : ""}`);
  }
  const data = res.json;
  return (_b = data.embeddings) != null ? _b : [];
}
function chunkMarkdown(raw) {
  const text = raw.replace(/^---\n[\s\S]*?\n---\n?/, "").replace(/%%[\s\S]*?%%/g, "");
  const out = [];
  let heading = "";
  let buf = [];
  let size = 0;
  const flush = () => {
    const body = buf.join("\n").trim();
    if (body.length > 20)
      out.push({ heading, text: body });
    buf = [];
    size = 0;
  };
  for (const line of text.split("\n")) {
    const h = /^(#{1,6})\s+(.*)$/.exec(line);
    if (h) {
      flush();
      heading = h[2].trim();
      continue;
    }
    if (size + line.length > 1200 && size > 0 && line.trim() === "") {
      flush();
      continue;
    }
    buf.push(line);
    size += line.length + 1;
    if (size > 2e3)
      flush();
  }
  flush();
  return out;
}
var VaultIndex = class {
  constructor(plugin) {
    this.chunks = [];
    this.stored = null;
    this.loaded = false;
    this.running = null;
    this.plugin = plugin;
  }
  get path() {
    return (0, import_obsidian2.normalizePath)(`${this.plugin.manifest.dir}/vault-index.json`);
  }
  get app() {
    return this.plugin.app;
  }
  get fileCount() {
    return this.stored ? Object.keys(this.stored.files).length : 0;
  }
  isExcluded(path) {
    const p = path.toLowerCase();
    const folders = [this.plugin.settings.chatSaveFolder, ...this.plugin.settings.excludedFolders].map((f) => (0, import_obsidian2.normalizePath)(f.trim()).toLowerCase()).filter((f) => f && f !== "/");
    return folders.some((f) => p === f || p.startsWith(`${f}/`));
  }
  async load() {
    if (this.loaded)
      return;
    this.loaded = true;
    try {
      if (await this.app.vault.adapter.exists(this.path)) {
        const parsed = JSON.parse(await this.app.vault.adapter.read(this.path));
        if (parsed.version === 1)
          this.stored = parsed;
      }
    } catch (e) {
      console.error("Comes:could not read the vault index, starting fresh:", e);
      this.stored = null;
    }
    this.rebuildChunkCache();
  }
  rebuildChunkCache() {
    this.chunks = [];
    if (!this.stored)
      return;
    for (const [path, file] of Object.entries(this.stored.files)) {
      for (const c of file.chunks) {
        this.chunks.push({ path, heading: c.heading, text: c.text, vec: b64ToVec(c.vec) });
      }
    }
  }
  async save() {
    if (this.stored)
      await this.app.vault.adapter.write(this.path, JSON.stringify(this.stored));
  }
  async clear() {
    this.stored = null;
    this.chunks = [];
    if (await this.app.vault.adapter.exists(this.path))
      await this.app.vault.adapter.remove(this.path);
  }
  docPrefix() {
    return /nomic/i.test(this.plugin.settings.embeddingModel) ? "search_document: " : "";
  }
  queryPrefix() {
    return /nomic/i.test(this.plugin.settings.embeddingModel) ? "search_query: " : "";
  }
  // Brings the index up to date: embeds new or changed notes, drops deleted
  // and excluded ones. Only changed notes cost anything, so it runs before
  // every Vault-mode question.
  update(onProgress) {
    if (!this.running) {
      this.running = this.doUpdate(onProgress).finally(() => {
        this.running = null;
      });
    }
    return this.running;
  }
  async doUpdate(onProgress) {
    await this.load();
    const { settings } = this.plugin;
    if (!this.stored || this.stored.model !== settings.embeddingModel) {
      this.stored = { version: 1, model: settings.embeddingModel, files: {} };
    }
    const stored = this.stored;
    const files = this.app.vault.getMarkdownFiles().filter((f) => !this.isExcluded(f.path));
    const live = new Set(files.map((f) => f.path));
    let changed = false;
    for (const path of Object.keys(stored.files)) {
      if (!live.has(path)) {
        delete stored.files[path];
        changed = true;
      }
    }
    const todo = files.filter((f) => {
      var _a;
      return ((_a = stored.files[f.path]) == null ? void 0 : _a.mtime) !== f.stat.mtime;
    });
    const progress = { done: 0, total: todo.length };
    onProgress == null ? void 0 : onProgress(progress);
    let sinceSave = 0;
    for (const file of todo) {
      const pieces = chunkMarkdown(await this.app.vault.cachedRead(file));
      const entry = { mtime: file.stat.mtime, chunks: [] };
      for (let i = 0; i < pieces.length; i += 32) {
        const batch = pieces.slice(i, i + 32);
        const vecs = await ollamaEmbed(
          settings.ollamaUrl,
          settings.embeddingModel,
          batch.map((p) => `${this.docPrefix()}${file.basename}${p.heading ? ` \u203A ${p.heading}` : ""}
${p.text}`)
        );
        batch.forEach((p, j) => {
          if (vecs[j])
            entry.chunks.push({ heading: p.heading, text: p.text, vec: vecToB64(normalize(vecs[j])) });
        });
      }
      stored.files[file.path] = entry;
      changed = true;
      progress.done++;
      onProgress == null ? void 0 : onProgress(progress);
      if (++sinceSave >= 25) {
        await this.save();
        sinceSave = 0;
      }
    }
    if (changed) {
      await this.save();
      this.rebuildChunkCache();
    }
    return progress;
  }
  async search(query, k) {
    var _a;
    const { settings } = this.plugin;
    const [q] = await ollamaEmbed(settings.ollamaUrl, settings.embeddingModel, [`${this.queryPrefix()}${query}`]);
    if (!q)
      return [];
    const qv = normalize(q);
    const scored = this.chunks.filter((c) => !this.isExcluded(c.path)).map((c) => ({ c, score: dot(qv, c.vec) })).sort((a, b) => b.score - a.score);
    const perFile = /* @__PURE__ */ new Map();
    const out = [];
    for (const { c } of scored) {
      const n = (_a = perFile.get(c.path)) != null ? _a : 0;
      if (n >= 2)
        continue;
      perFile.set(c.path, n + 1);
      out.push(c);
      if (out.length >= k)
        break;
    }
    return out;
  }
};
var LocalCopilotView = class extends import_obsidian2.ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    this.history = [];
    this.chatFile = null;
    this.chatCreated = Date.now();
    this.sending = false;
    this.abortController = null;
    this.ollamaPollTimer = null;
    this.availableModels = [];
    this.additionalContextFiles = [];
    this.activeNoteDismissedPath = null;
    // Set when you add the current note by hand, so it follows whatever note
    // is open even with "Include the current note" off in settings.
    this.activeNoteRequested = false;
    this.selectionContext = null;
    this.popupKind = null;
    this.popupStartIndex = -1;
    this.popupItems = [];
    this.popupSelected = 0;
    this.modeButtons = {};
    this.historyOpen = false;
    this.plugin = plugin;
  }
  getViewType() {
    return VIEW_TYPE;
  }
  getDisplayText() {
    return "Comes";
  }
  getIcon() {
    return "bot";
  }
  get settings() {
    return this.plugin.settings;
  }
  async onOpen() {
    const container = this.containerEl.children[1];
    container.empty();
    container.addClass("lc-container");
    this.rootEl = container;
    const header = container.createDiv({ cls: "lc-header" });
    const brand = header.createDiv({ cls: "lc-brand" });
    icon(brand.createSpan({ cls: "lc-brand-icon" }), "bot");
    brand.createSpan({ cls: "lc-title", text: "Comes" });
    const actions = header.createDiv({ cls: "lc-header-actions" });
    iconButton(actions, "square-pen", "New chat").addEventListener("click", () => this.startNewChat());
    iconButton(actions, "history", "Chat history").addEventListener("click", () => this.toggleHistory());
    iconButton(actions, "file-down", "Save chat as a note and open it").addEventListener(
      "click",
      () => void this.saveChatAndOpen()
    );
    const body = container.createDiv({ cls: "lc-body" });
    this.messagesEl = body.createDiv({ cls: "lc-messages" });
    this.messagesEl.addEventListener("click", (e) => this.handleMessageLinkClick(e));
    this.historyPanelEl = body.createDiv({ cls: "lc-history-panel" });
    this.composerEl = container.createDiv({ cls: "lc-composer" });
    this.popupEl = this.composerEl.createDiv({ cls: "lc-popup" });
    this.chipsEl = this.composerEl.createDiv({ cls: "lc-chips" });
    this.inputEl = this.composerEl.createEl("textarea", {
      cls: "lc-input",
      attr: { placeholder: "Ask anything\u2026  @ adds a note, / runs a prompt", rows: "1" }
    });
    this.inputEl.addEventListener("keydown", (e) => this.handleInputKeydown(e));
    this.inputEl.addEventListener("input", () => {
      this.autoResizeInput();
      this.updateInlinePopup();
    });
    this.inputEl.addEventListener("blur", () => {
      window.setTimeout(() => {
        if (this.popupKind !== "picker")
          this.closePopup();
      }, 120);
    });
    const toolbar = this.composerEl.createDiv({ cls: "lc-toolbar" });
    const left = toolbar.createDiv({ cls: "lc-toolbar-left" });
    iconButton(left, "at-sign", "Add a note as context").addEventListener("click", () => this.openNotePicker());
    const modeSwitch = left.createDiv({ cls: "lc-mode-switch" });
    ["chat", "vault"].forEach((mode) => {
      const btn = modeSwitch.createEl("button", {
        cls: "lc-mode-btn",
        text: mode === "chat" ? "Chat" : "Vault",
        attr: { "aria-label": mode === "chat" ? "Chat with the model" : "Answer from your whole vault" }
      });
      btn.addEventListener("click", () => void this.setMode(mode));
      this.modeButtons[mode] = btn;
    });
    const modelWrap = left.createDiv({ cls: "lc-model-wrap" });
    this.modelSelectEl = modelWrap.createEl("select", { cls: "lc-model-select" });
    this.modelSelectEl.addEventListener("change", () => void (async () => {
      this.settings.model = this.modelSelectEl.value;
      await this.plugin.saveSettings();
      if (this.history.length === 0)
        this.renderEmptyState();
    })());
    this.sendBtn = toolbar.createEl("button", { cls: "lc-send-btn", attr: { "aria-label": "Send" } });
    (0, import_obsidian2.setIcon)(this.sendBtn, "arrow-up");
    this.sendBtn.addEventListener("click", () => {
      if (this.sending)
        this.stopGenerating();
      else
        void this.handleSend();
    });
    this.registerEvent(this.app.workspace.on("active-leaf-change", () => this.renderChips()));
    this.registerEvent(this.app.workspace.on("file-open", () => this.renderChips()));
    this.refreshModeButtons();
    this.renderChips();
    this.renderEmptyState();
    void this.loadModelList();
    this.inputEl.focus();
  }
  async onClose() {
    var _a;
    this.stopOllamaPolling();
    (_a = this.abortController) == null ? void 0 : _a.abort();
  }
  // ---------- Mode ----------
  async setMode(mode) {
    this.settings.mode = mode;
    await this.plugin.saveSettings();
    this.refreshModeButtons();
    if (this.history.length === 0)
      this.renderEmptyState();
  }
  refreshModeButtons() {
    for (const [mode, btn] of Object.entries(this.modeButtons)) {
      btn == null ? void 0 : btn.toggleClass("is-active", mode === this.settings.mode);
    }
    this.composerEl.toggleClass("lc-vault-mode", this.settings.mode === "vault");
  }
  // ---------- Empty state ----------
  renderEmptyState() {
    this.messagesEl.empty();
    const wrap = this.messagesEl.createDiv({ cls: "lc-empty-state" });
    icon(wrap.createDiv({ cls: "lc-empty-icon" }), this.settings.mode === "vault" ? "library" : "bot");
    wrap.createDiv({
      cls: "lc-empty-title",
      text: this.settings.mode === "vault" ? "Ask your vault" : "How can I help?"
    });
    const model = this.settings.model || "your local model";
    wrap.createDiv({
      cls: "lc-empty-sub",
      text: this.settings.mode === "vault" ? `Finds the notes that answer your question and hands them to ${model}. Nothing leaves this computer.` : `Running ${model} through Ollama. Nothing leaves this computer.`
    });
    if (this.settings.mode === "vault") {
      const status = wrap.createDiv({ cls: "lc-index-status" });
      void this.plugin.index.load().then(() => {
        const n = this.plugin.index.fileCount;
        status.setText(
          n > 0 ? `${n} notes indexed. New and changed notes are picked up automatically.` : "Not indexed yet. The first question builds the index, which can take a few minutes."
        );
      });
    }
    const suggestions = wrap.createDiv({ cls: "lc-suggestions" });
    for (const p of this.settings.customPrompts.slice(0, 4)) {
      const s = suggestions.createEl("button", { cls: "lc-suggestion" });
      icon(s.createSpan({ cls: "lc-suggestion-icon" }), "sparkles");
      s.createSpan({ text: p.name });
      s.addEventListener("click", () => this.applyPrompt(p, -1));
    }
  }
  // ---------- Context chips ----------
  // The note open in the editor, even while the chat panel has focus.
  get currentNote() {
    var _a, _b, _c;
    const f = (_c = (_b = this.app.workspace.getActiveFile()) != null ? _b : (_a = this.plugin.getMarkdownView()) == null ? void 0 : _a.file) != null ? _c : null;
    return f instanceof import_obsidian2.TFile && f.extension === "md" ? f : null;
  }
  get activeNoteInContext() {
    const f = this.currentNote;
    if (f && (this.settings.includeActiveNote || this.activeNoteRequested) && f.path !== this.activeNoteDismissedPath)
      return f;
    return null;
  }
  // Puts the open note back in the chat: undoes a dismissed chip, or turns
  // it on for this chat if the setting is off. It then follows the open note.
  addActiveNote() {
    const f = this.currentNote;
    if (!f) {
      new import_obsidian2.Notice("Open a note first.");
      return false;
    }
    this.activeNoteRequested = true;
    this.activeNoteDismissedPath = null;
    this.additionalContextFiles = this.additionalContextFiles.filter((x) => x.path !== f.path);
    this.renderChips();
    return true;
  }
  renderChips() {
    if (!this.chipsEl)
      return;
    this.chipsEl.empty();
    const active = this.activeNoteInContext;
    if (active) {
      this.renderChip("file-text", active.basename, "Current note", () => {
        this.activeNoteDismissedPath = active.path;
        this.renderChips();
      }, true);
    } else {
      const open = this.currentNote;
      if (open && !this.additionalContextFiles.some((f) => f.path === open.path)) {
        const add = this.chipsEl.createDiv({ cls: "lc-chip lc-chip-add", attr: { "aria-label": "Add the current note to the chat" } });
        icon(add.createSpan({ cls: "lc-chip-icon" }), "plus");
        add.createSpan({ cls: "lc-chip-label", text: open.basename });
        add.addEventListener("click", () => {
          this.addActiveNote();
          this.inputEl.focus();
        });
      }
    }
    for (const file of this.additionalContextFiles) {
      this.renderChip("file-text", file.basename, file.path, () => {
        this.additionalContextFiles = this.additionalContextFiles.filter((f) => f.path !== file.path);
        this.renderChips();
      });
    }
    if (this.selectionContext) {
      const words = this.selectionContext.text.trim().split(/\s+/).length;
      this.renderChip("text-select", `Selection \xB7 ${words} words`, `From ${this.selectionContext.sourceName}`, () => {
        this.selectionContext = null;
        this.renderChips();
      });
    }
    this.chipsEl.toggleClass("is-empty", this.chipsEl.childElementCount === 0);
  }
  renderChip(iconName, label, tooltip, onDismiss, isCurrent = false) {
    const chip = this.chipsEl.createDiv({ cls: "lc-chip", attr: { "aria-label": tooltip } });
    if (isCurrent)
      chip.addClass("lc-chip-current");
    icon(chip.createSpan({ cls: "lc-chip-icon" }), iconName);
    chip.createSpan({ cls: "lc-chip-label", text: label });
    const x = chip.createSpan({ cls: "lc-chip-dismiss", attr: { "aria-label": "Remove" } });
    (0, import_obsidian2.setIcon)(x, "x");
    x.addEventListener("click", onDismiss);
  }
  addSelectionContext(text, sourceName) {
    this.selectionContext = { text, sourceName };
    this.renderChips();
    this.inputEl.focus();
  }
  // Grabs the selection from the note you were last in, if there is one.
  captureEditorSelection() {
    var _a, _b, _c;
    const view = this.plugin.getMarkdownView();
    const text = (_a = view == null ? void 0 : view.editor.getSelection()) != null ? _a : "";
    if (!view || !text.trim())
      return false;
    this.addSelectionContext(text, (_c = (_b = view.file) == null ? void 0 : _b.basename) != null ? _c : "the note");
    return true;
  }
  // ---------- Popups: @ mention, / prompts, note picker ----------
  handleInputKeydown(e) {
    var _a;
    if (this.popupKind && this.popupItems.length > 0) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        this.popupSelected = (this.popupSelected + 1) % this.popupItems.length;
        this.renderPopupList();
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        this.popupSelected = (this.popupSelected - 1 + this.popupItems.length) % this.popupItems.length;
        this.renderPopupList();
        return;
      }
      if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        (_a = this.popupItems[this.popupSelected]) == null ? void 0 : _a.onSelect();
        return;
      }
    }
    if (e.key === "Escape") {
      if (this.popupKind) {
        e.preventDefault();
        this.closePopup();
        return;
      }
      if (this.sending) {
        e.preventDefault();
        this.stopGenerating();
        return;
      }
    }
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      void this.handleSend();
    }
  }
  updateInlinePopup() {
    var _a;
    const value = this.inputEl.value;
    const cursor = (_a = this.inputEl.selectionStart) != null ? _a : value.length;
    const upto = value.slice(0, cursor);
    const slash = /^\/([^\s/]*)$/.exec(upto);
    if (slash) {
      this.popupKind = "slash";
      this.popupStartIndex = 0;
      this.setPopupItems(this.slashItems(slash[1]));
      return;
    }
    const at = upto.lastIndexOf("@");
    if (at !== -1) {
      const query = upto.slice(at + 1);
      const before = at > 0 ? upto[at - 1] : " ";
      if (!query.includes("\n") && query.length <= 60 && /\s/.test(before)) {
        this.popupKind = "mention";
        this.popupStartIndex = at;
        this.setPopupItems(this.noteItems(query));
        return;
      }
    }
    if (this.popupKind !== "picker")
      this.closePopup();
  }
  slashItems(query) {
    const q = query.toLowerCase();
    return this.settings.customPrompts.filter((p) => p.name.toLowerCase().includes(q)).map((p) => ({
      icon: "sparkles",
      label: p.name,
      detail: p.prompt.replace(/\{selection\}/g, "\u2026"),
      onSelect: () => this.applyPrompt(p, 0)
    }));
  }
  noteItems(query) {
    const q = query.toLowerCase();
    const items = [];
    const open = this.currentNote;
    if (open && !this.activeNoteInContext && (!q || "current note".includes(q) || open.basename.toLowerCase().includes(q))) {
      items.push({
        icon: "file-check",
        label: `Current note \xB7 ${open.basename}`,
        detail: "Follows whichever note you have open",
        onSelect: () => {
          this.removeTrigger();
          this.closePopup();
          this.addActiveNote();
          this.autoResizeInput();
          this.inputEl.focus();
        }
      });
    }
    return items.concat(this.app.vault.getMarkdownFiles().filter((f) => f.basename.toLowerCase().includes(q)).sort((a, b) => {
      const aStarts = a.basename.toLowerCase().startsWith(q) ? 0 : 1;
      const bStarts = b.basename.toLowerCase().startsWith(q) ? 0 : 1;
      return aStarts - bStarts || b.stat.mtime - a.stat.mtime;
    }).filter((f) => f.path !== (open == null ? void 0 : open.path)).slice(0, 8).map((f) => ({
      icon: "file-text",
      label: f.basename,
      detail: f.parent && f.parent.path !== "/" ? f.parent.path : void 0,
      onSelect: () => this.selectNote(f)
    })));
  }
  openNotePicker() {
    this.popupKind = "picker";
    this.popupStartIndex = -1;
    this.popupEl.empty();
    this.popupEl.addClass("is-open");
    const search = this.popupEl.createEl("input", {
      type: "text",
      cls: "lc-popup-search",
      attr: { placeholder: "Search notes\u2026" }
    });
    search.addEventListener("input", () => this.setPopupItems(this.noteItems(search.value), false));
    search.addEventListener("keydown", (e) => this.handleInputKeydown(e));
    search.addEventListener("blur", () => window.setTimeout(() => this.closePopup(), 150));
    this.popupListEl = this.popupEl.createDiv({ cls: "lc-popup-list" });
    this.setPopupItems(this.noteItems(""), false);
    search.focus();
  }
  setPopupItems(items, rebuild = true) {
    this.popupItems = items;
    this.popupSelected = 0;
    if (rebuild) {
      if (items.length === 0) {
        this.closePopup();
        return;
      }
      this.popupEl.empty();
      this.popupEl.addClass("is-open");
      this.popupListEl = this.popupEl.createDiv({ cls: "lc-popup-list" });
    }
    this.renderPopupList();
  }
  renderPopupList() {
    var _a;
    this.popupListEl.empty();
    if (this.popupItems.length === 0) {
      this.popupListEl.createDiv({ cls: "lc-popup-empty", text: "Nothing matches." });
      return;
    }
    this.popupItems.forEach((item, i) => {
      const row = this.popupListEl.createDiv({ cls: "lc-popup-item" });
      if (i === this.popupSelected)
        row.addClass("is-selected");
      icon(row.createSpan({ cls: "lc-popup-item-icon" }), item.icon);
      const text = row.createDiv({ cls: "lc-popup-item-text" });
      text.createDiv({ cls: "lc-popup-item-label", text: item.label });
      if (item.detail)
        text.createDiv({ cls: "lc-popup-item-detail", text: item.detail });
      row.addEventListener("mousedown", (e) => {
        e.preventDefault();
        item.onSelect();
      });
      row.addEventListener("mouseenter", () => {
        this.popupSelected = i;
        this.popupListEl.querySelectorAll(".lc-popup-item").forEach((el, j) => el.toggleClass("is-selected", j === i));
      });
    });
    (_a = this.popupListEl.children[this.popupSelected]) == null ? void 0 : _a.scrollIntoView({ block: "nearest" });
  }
  closePopup() {
    this.popupKind = null;
    this.popupItems = [];
    this.popupEl.removeClass("is-open");
    this.popupEl.empty();
  }
  // Removes the typed "@query" or "/query" trigger from the textarea.
  removeTrigger() {
    var _a;
    if (this.popupStartIndex < 0)
      return;
    const value = this.inputEl.value;
    const cursor = (_a = this.inputEl.selectionStart) != null ? _a : value.length;
    this.inputEl.value = value.slice(0, this.popupStartIndex) + value.slice(cursor);
    this.inputEl.setSelectionRange(this.popupStartIndex, this.popupStartIndex);
  }
  selectNote(file) {
    this.removeTrigger();
    this.closePopup();
    if (!this.additionalContextFiles.some((f) => f.path === file.path)) {
      this.additionalContextFiles.push(file);
    }
    this.renderChips();
    this.autoResizeInput();
    this.inputEl.focus();
  }
  // Drops a saved prompt into the box. If it works on {selection} and you have
  // text highlighted in your note, the selection comes along as context.
  applyPrompt(p, triggerStart) {
    if (triggerStart >= 0)
      this.removeTrigger();
    this.closePopup();
    if (p.prompt.includes("{selection}") && !this.selectionContext)
      this.captureEditorSelection();
    const rest = this.inputEl.value.trim();
    this.inputEl.value = rest ? `${p.prompt}

${rest}` : p.prompt;
    this.autoResizeInput();
    this.inputEl.focus();
    this.inputEl.setSelectionRange(this.inputEl.value.length, this.inputEl.value.length);
  }
  resolvePlaceholders(text) {
    var _a;
    if (/\{activenote\}/i.test(text) && (this.activeNoteInContext || this.addActiveNote())) {
      const name = (_a = this.activeNoteInContext) == null ? void 0 : _a.basename;
      text = text.replace(/\{activenote\}/gi, name ? `the note "${name}"` : "the current note");
    }
    if (!text.includes("{selection}"))
      return text;
    const target = this.selectionContext ? "the selected text" : this.activeNoteInContext ? `the note "${this.activeNoteInContext.basename}"` : "this";
    return text.replace(/\{selection\}/g, target);
  }
  // ---------- Models ----------
  async loadModelList() {
    try {
      const models = (await fetchOllamaModels(this.settings.ollamaUrl)).filter((m) => !/embed/i.test(m));
      this.stopOllamaPolling();
      this.availableModels = models;
      this.modelSelectEl.empty();
      if (models.length === 0) {
        this.modelSelectEl.createEl("option", { text: "No models found" });
        return;
      }
      for (const name of models)
        this.modelSelectEl.createEl("option", { text: name, value: name });
      const current = this.settings.model;
      if (current && models.includes(current)) {
        this.modelSelectEl.value = current;
      } else {
        this.modelSelectEl.value = models[0];
        this.settings.model = models[0];
        await this.plugin.saveSettings();
      }
      this.composerEl.removeClass("lc-offline");
      if (this.history.length === 0)
        this.renderEmptyState();
    } catch (e) {
      this.modelSelectEl.empty();
      this.modelSelectEl.createEl("option", { text: "Ollama offline" });
      this.composerEl.addClass("lc-offline");
      console.error("Comes:could not load model list:", e);
      this.startOllamaPolling();
    }
  }
  // Retries every 5 s until Ollama answers, so the panel heals itself if it
  // opened before Ollama finished starting.
  startOllamaPolling() {
    if (this.ollamaPollTimer)
      return;
    this.ollamaPollTimer = window.setInterval(() => void this.loadModelList(), 5e3);
  }
  stopOllamaPolling() {
    if (this.ollamaPollTimer) {
      window.clearInterval(this.ollamaPollTimer);
      this.ollamaPollTimer = null;
    }
  }
  // ---------- Sending ----------
  autoResizeInput() {
    this.inputEl.setCssProps({ "--lc-input-height": "auto" });
    this.inputEl.setCssProps({ "--lc-input-height": `${Math.min(this.inputEl.scrollHeight, 220)}px` });
  }
  setSending(sending) {
    this.sending = sending;
    this.sendBtn.empty();
    (0, import_obsidian2.setIcon)(this.sendBtn, sending ? "square" : "arrow-up");
    this.sendBtn.setAttr("aria-label", sending ? "Stop (Esc)" : "Send");
    this.sendBtn.toggleClass("is-stop", sending);
  }
  stopGenerating() {
    var _a;
    (_a = this.abortController) == null ? void 0 : _a.abort();
  }
  async handleSend() {
    const raw = this.inputEl.value.trim();
    if (!raw || this.sending)
      return;
    if (!this.settings.model || !this.availableModels.includes(this.settings.model))
      await this.loadModelList();
    if (!this.settings.model) {
      new import_obsidian2.Notice("Comes:no model available. Is Ollama running?");
      return;
    }
    this.inputEl.value = "";
    this.autoResizeInput();
    this.closePopup();
    if (this.history.length === 0)
      this.messagesEl.empty();
    this.clearTrailingError();
    this.history.push({ role: "user", content: this.resolvePlaceholders(raw) });
    this.renderMessage(this.history.length - 1);
    await this.runAssistantTurn();
  }
  clearTrailingError() {
    this.messagesEl.querySelectorAll(".lc-msg-error").forEach((el) => el.remove());
  }
  // Streams a fresh assistant reply for whatever this.history holds. Shared by
  // normal sends, edit-and-resend and regenerate.
  async runAssistantTurn() {
    this.setSending(true);
    this.abortController = new AbortController();
    const signal = this.abortController.signal;
    const msgEl = this.messagesEl.createDiv({ cls: "lc-msg lc-msg-assistant is-pending" });
    const statusEl = msgEl.createDiv({ cls: "lc-status" });
    const content = msgEl.createDiv({ cls: "lc-msg-content markdown-rendered" });
    this.setStatus(statusEl, "Thinking");
    this.scrollToBottom();
    let partial = "";
    let sources = [];
    try {
      const built = await this.buildMessages(statusEl, signal);
      sources = built.sources;
      this.setStatus(statusEl, sources.length ? `Read ${sources.length} notes` : "Thinking");
      let lastRender = 0;
      const reply = await streamOllamaChat(
        this.settings.ollamaUrl,
        {
          model: this.settings.model,
          messages: built.messages,
          options: { temperature: this.settings.temperature, num_ctx: this.settings.contextWindow }
        },
        signal,
        (text) => {
          partial = text;
          statusEl.empty();
          statusEl.hide();
          const now = Date.now();
          if (now - lastRender < 60)
            return;
          lastRender = now;
          content.empty();
          void import_obsidian2.MarkdownRenderer.render(this.app, text, content, "", this);
          this.scrollToBottom(true);
        }
      );
      this.history.push({ role: "assistant", content: reply, sources });
    } catch (e) {
      if (isAbortError(e)) {
        if (partial.trim()) {
          this.history.push({ role: "assistant", content: partial, sources, stopped: true });
        } else {
          msgEl.remove();
          this.finishTurn();
          return;
        }
      } else {
        console.error("Comes:send failed:", e);
        msgEl.empty();
        msgEl.removeClass("is-pending");
        msgEl.addClass("lc-msg-error");
        const err = msgEl.createDiv({ cls: "lc-msg-content" });
        icon(err.createSpan({ cls: "lc-error-icon" }), "alert-triangle");
        err.createSpan({ text: String(e instanceof Error ? e.message : e) });
        this.finishTurn();
        return;
      }
    }
    msgEl.remove();
    this.renderMessage(this.history.length - 1);
    this.scrollToBottom(true);
    this.finishTurn();
    await this.autosave();
  }
  finishTurn() {
    this.abortController = null;
    this.setSending(false);
  }
  setStatus(el, text) {
    el.empty();
    el.show();
    el.createSpan({ cls: "lc-status-text", text });
    const dots = el.createSpan({ cls: "lc-dots" });
    for (let i = 0; i < 3; i++)
      dots.createSpan();
  }
  scrollToBottom(onlyIfNear = false) {
    const el = this.messagesEl;
    if (onlyIfNear && el.scrollHeight - el.scrollTop - el.clientHeight > 160)
      return;
    el.scrollTo({ top: el.scrollHeight });
  }
  async buildMessages(statusEl, signal) {
    var _a, _b;
    const messages = [{ role: "system", content: this.settings.systemPrompt }];
    const sources = [];
    const active = this.activeNoteInContext;
    if (active) {
      messages.push({
        role: "system",
        content: `The user currently has the note "${active.basename}" open. Its content:

${await this.app.vault.cachedRead(active)}`
      });
    }
    for (const file of this.additionalContextFiles) {
      messages.push({
        role: "system",
        content: `The user added the note "${file.basename}" as extra context. Its content:

${await this.app.vault.cachedRead(file)}`
      });
    }
    if (this.selectionContext) {
      messages.push({
        role: "system",
        content: `The user selected this passage from "${this.selectionContext.sourceName}":

"""
${this.selectionContext.text}
"""`
      });
    }
    if (this.settings.mode === "vault") {
      const question = (_b = (_a = [...this.history].reverse().find((m) => m.role === "user")) == null ? void 0 : _a.content) != null ? _b : "";
      const index = this.plugin.index;
      await index.update((p) => {
        if (p.total > 3)
          this.setStatus(statusEl, `Indexing your vault \xB7 ${p.done} of ${p.total} notes`);
      });
      if (signal.aborted)
        throw new DOMException("Aborted", "AbortError");
      this.setStatus(statusEl, "Searching your notes");
      const hits = await index.search(question, this.settings.vaultResults);
      if (signal.aborted)
        throw new DOMException("Aborted", "AbortError");
      const excerpts = hits.map((c) => {
        const name = c.path.replace(/\.md$/, "").split("/").pop();
        if (!sources.includes(c.path))
          sources.push(c.path);
        return `### [[${name}]]${c.heading ? ` \u203A ${c.heading}` : ""}
${c.text}`;
      });
      messages.push({
        role: "system",
        content: excerpts.length ? `${VAULT_INSTRUCTIONS}

${excerpts.join("\n\n")}` : `${VAULT_INSTRUCTIONS}

(No matching notes were found.)`
      });
    }
    for (const turn of this.history)
      messages.push({ role: turn.role, content: turn.content });
    return { messages, sources };
  }
  // ---------- Rendering messages ----------
  renderAllMessages() {
    this.messagesEl.empty();
    if (this.history.length === 0) {
      this.renderEmptyState();
      return;
    }
    this.history.forEach((_, i) => this.renderMessage(i));
    this.scrollToBottom();
  }
  renderMessage(index) {
    var _a;
    const msg = this.history[index];
    const el = this.messagesEl.createDiv({ cls: `lc-msg lc-msg-${msg.role}` });
    el.dataset.msgIndex = String(index);
    const content = el.createDiv({ cls: "lc-msg-content markdown-rendered" });
    void import_obsidian2.MarkdownRenderer.render(this.app, msg.content, content, "", this);
    if (msg.role === "assistant") {
      if (msg.stopped)
        el.createDiv({ cls: "lc-stopped", text: "Stopped" });
      if (msg.sources && msg.sources.length) {
        const src = el.createDiv({ cls: "lc-sources" });
        src.createSpan({ cls: "lc-sources-label", text: "Sources" });
        for (const path of msg.sources) {
          const name = (_a = path.replace(/\.md$/, "").split("/").pop()) != null ? _a : path;
          const link = src.createEl("a", { cls: "lc-source", text: name, attr: { "aria-label": path } });
          icon(link.createSpan({ cls: "lc-source-icon" }), "file-text");
          link.prepend(link.lastChild);
          link.addEventListener("click", (e) => {
            e.preventDefault();
            void this.app.workspace.openLinkText(path, "", e.metaKey || e.ctrlKey);
          });
        }
      }
    }
    this.addMessageActions(el, index, msg.role);
  }
  addMessageActions(el, index, role) {
    const actions = el.createDiv({ cls: "lc-msg-actions" });
    const copy = iconButton(actions, "copy", "Copy");
    copy.addEventListener("click", () => void (async () => {
      var _a, _b;
      await navigator.clipboard.writeText((_b = (_a = this.history[index]) == null ? void 0 : _a.content) != null ? _b : "");
      copy.empty();
      (0, import_obsidian2.setIcon)(copy, "check");
      window.setTimeout(() => {
        copy.empty();
        (0, import_obsidian2.setIcon)(copy, "copy");
      }, 1200);
    })());
    if (role === "user") {
      iconButton(actions, "pencil", "Edit and resend").addEventListener("click", () => this.beginEdit(el, index));
      return;
    }
    iconButton(actions, "text-cursor-input", "Insert at cursor").addEventListener(
      "click",
      () => this.insertIntoNote(index, "insert")
    );
    iconButton(actions, "replace", "Replace selection").addEventListener(
      "click",
      () => this.insertIntoNote(index, "replace")
    );
    iconButton(actions, "refresh-cw", "Regenerate").addEventListener("click", () => void this.regenerate(index));
  }
  handleMessageLinkClick(e) {
    var _a, _b;
    const a = e.target.closest("a.internal-link");
    if (!a)
      return;
    e.preventDefault();
    const target = (_b = (_a = a.dataset.href) != null ? _a : a.getAttribute("href")) != null ? _b : "";
    if (target)
      void this.app.workspace.openLinkText(target, "", e.metaKey || e.ctrlKey);
  }
  // ---------- Insert into note ----------
  insertIntoNote(index, how) {
    var _a, _b;
    const text = (_b = (_a = this.history[index]) == null ? void 0 : _a.content) != null ? _b : "";
    const view = this.plugin.getMarkdownView();
    if (!view) {
      new import_obsidian2.Notice("Open a note first, then try again.");
      return;
    }
    const editor = view.editor;
    if (how === "replace") {
      if (!editor.getSelection()) {
        new import_obsidian2.Notice("Select the text you want replaced in your note first.");
        return;
      }
      editor.replaceSelection(text);
    } else {
      const pos = editor.getCursor("to");
      editor.replaceRange(text, pos);
      const lines = text.split("\n");
      editor.setCursor({
        line: pos.line + lines.length - 1,
        ch: (lines.length === 1 ? pos.ch : 0) + lines[lines.length - 1].length
      });
    }
    this.app.workspace.setActiveLeaf(view.leaf, { focus: true });
    new import_obsidian2.Notice(how === "replace" ? "Selection replaced." : "Inserted into the note.");
  }
  // ---------- Edit / regenerate ----------
  beginEdit(el, index) {
    var _a, _b;
    if (this.sending)
      return;
    const original = (_b = (_a = this.history[index]) == null ? void 0 : _a.content) != null ? _b : "";
    el.empty();
    el.addClass("is-editing");
    const textarea = el.createEl("textarea", { cls: "lc-edit-input" });
    textarea.value = original;
    const controls = el.createDiv({ cls: "lc-edit-controls" });
    const cancel = controls.createEl("button", { text: "Cancel" });
    const save = controls.createEl("button", { cls: "mod-cta", text: "Save & resend" });
    cancel.addEventListener("click", () => this.renderAllMessages());
    save.addEventListener("click", () => void this.commitEdit(index, textarea.value.trim()));
    textarea.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        void this.commitEdit(index, textarea.value.trim());
      } else if (e.key === "Escape") {
        this.renderAllMessages();
      }
    });
    textarea.style.height = `${Math.min(textarea.scrollHeight + 4, 240)}px`;
    textarea.focus();
    textarea.setSelectionRange(textarea.value.length, textarea.value.length);
  }
  // Cuts the chat back to the edited message and resends it.
  async commitEdit(index, newText) {
    if (!newText || this.sending)
      return;
    this.history = this.history.slice(0, index);
    this.history.push({ role: "user", content: this.resolvePlaceholders(newText) });
    this.renderAllMessages();
    await this.runAssistantTurn();
  }
  async regenerate(index) {
    if (this.sending)
      return;
    this.history = this.history.slice(0, index);
    this.renderAllMessages();
    await this.runAssistantTurn();
  }
  // ---------- Saving chats ----------
  chatTitle() {
    var _a, _b;
    const first = (_b = (_a = this.history.find((m) => m.role === "user")) == null ? void 0 : _a.content) != null ? _b : "Chat";
    return first.split("\n")[0].replace(/[\\/:*?"<>|#^[\]{}]/g, "").replace(/\s+/g, " ").trim().slice(0, 60).trim() || "Chat";
  }
  chatMarkdown() {
    var _a;
    const title = this.chatTitle();
    const lines = [
      `# ${title}`,
      "",
      `*Comes \xB7 ${this.settings.model || "unknown model"} \xB7 ${moment(this.chatCreated).format("YYYY-MM-DD HH:mm")}*`,
      ""
    ];
    for (const m of this.history) {
      lines.push(`### ${m.role === "user" ? "You" : "Assistant"}`, "", m.content, "");
      if ((_a = m.sources) == null ? void 0 : _a.length) {
        lines.push(`Sources: ${m.sources.map((p) => `[[${p.replace(/\.md$/, "")}]]`).join(", ")}`, "");
      }
    }
    const data = { version: 1, created: this.chatCreated, model: this.settings.model, messages: this.history };
    lines.push("%%", `${DATA_MARKER} ${textToB64(JSON.stringify(data))}`, "%%", "");
    return lines.join("\n");
  }
  async writeChatFile() {
    if (this.history.length === 0)
      return null;
    const folder = (0, import_obsidian2.normalizePath)(this.settings.chatSaveFolder || DEFAULT_SETTINGS.chatSaveFolder);
    const body = this.chatMarkdown();
    if (this.chatFile && this.app.vault.getAbstractFileByPath(this.chatFile.path)) {
      await this.app.vault.modify(this.chatFile, body);
      return this.chatFile;
    }
    if (!this.app.vault.getAbstractFileByPath(folder))
      await this.app.vault.createFolder(folder).catch(() => {
      });
    const base = `${this.chatTitle()} \u2014 ${moment(this.chatCreated).format("YYYY-MM-DD HH-mm-ss")}`;
    let path = (0, import_obsidian2.normalizePath)(`${folder}/${base}.md`);
    for (let n = 2; this.app.vault.getAbstractFileByPath(path); n++)
      path = (0, import_obsidian2.normalizePath)(`${folder}/${base} ${n}.md`);
    this.chatFile = await this.app.vault.create(path, body);
    return this.chatFile;
  }
  async autosave() {
    if (!this.settings.autosaveChats)
      return;
    try {
      await this.writeChatFile();
      if (this.historyOpen)
        this.renderHistory();
    } catch (e) {
      console.error("Comes:autosave failed:", e);
    }
  }
  async saveChatAndOpen() {
    if (this.history.length === 0) {
      new import_obsidian2.Notice("Nothing to save yet.");
      return;
    }
    try {
      const file = await this.writeChatFile();
      if (file)
        await this.app.workspace.getLeaf("tab").openFile(file);
    } catch (e) {
      new import_obsidian2.Notice(`Could not save the chat: ${e}`);
    }
  }
  startNewChat() {
    var _a;
    (_a = this.abortController) == null ? void 0 : _a.abort();
    this.history = [];
    this.chatFile = null;
    this.chatCreated = Date.now();
    this.additionalContextFiles = [];
    this.selectionContext = null;
    this.activeNoteDismissedPath = null;
    this.activeNoteRequested = false;
    this.closeHistory();
    this.renderChips();
    this.renderEmptyState();
    this.inputEl.focus();
  }
  // ---------- History panel ----------
  toggleHistory() {
    if (this.historyOpen)
      this.closeHistory();
    else {
      this.historyOpen = true;
      this.historyPanelEl.addClass("is-open");
      this.renderHistory();
    }
  }
  closeHistory() {
    this.historyOpen = false;
    this.historyPanelEl.removeClass("is-open");
    this.historyPanelEl.empty();
  }
  savedChatFiles() {
    const folder = this.app.vault.getAbstractFileByPath((0, import_obsidian2.normalizePath)(this.settings.chatSaveFolder));
    if (!(folder instanceof import_obsidian2.TFolder))
      return [];
    return folder.children.filter((f) => f instanceof import_obsidian2.TFile && f.extension === "md").sort((a, b) => b.stat.mtime - a.stat.mtime);
  }
  renderHistory(filter = "") {
    const panel = this.historyPanelEl;
    panel.empty();
    const head = panel.createDiv({ cls: "lc-history-head" });
    head.createSpan({ cls: "lc-history-title", text: "Chats" });
    iconButton(head, "x", "Close").addEventListener("click", () => this.closeHistory());
    const search = panel.createEl("input", { type: "text", cls: "lc-history-search", attr: { placeholder: "Search chats\u2026" } });
    search.value = filter;
    const list = panel.createDiv({ cls: "lc-history-list" });
    const draw = () => {
      var _a;
      list.empty();
      const q = search.value.toLowerCase();
      const files = this.savedChatFiles().filter((f) => f.basename.toLowerCase().includes(q));
      if (files.length === 0) {
        list.createDiv({
          cls: "lc-popup-empty",
          text: q ? "No chats match." : "No saved chats yet. Chats save themselves as you go."
        });
        return;
      }
      let lastGroup = "";
      for (const file of files) {
        const group = this.dateGroup(file.stat.mtime);
        if (group !== lastGroup) {
          list.createDiv({ cls: "lc-history-group", text: group });
          lastGroup = group;
        }
        const row = list.createDiv({ cls: "lc-history-item" });
        if (((_a = this.chatFile) == null ? void 0 : _a.path) === file.path)
          row.addClass("is-current");
        const text = row.createDiv({ cls: "lc-history-item-text" });
        text.createDiv({ cls: "lc-history-item-title", text: file.basename.replace(/ — \d{4}-\d{2}-\d{2} \d{2}-\d{2}-\d{2}( \d+)?$/, "") });
        text.createDiv({ cls: "lc-history-item-date", text: moment(file.stat.mtime).format("MMM D, HH:mm") });
        text.addEventListener("click", () => void this.loadChat(file));
        const acts = row.createDiv({ cls: "lc-history-item-actions" });
        iconButton(acts, "file-text", "Open as note").addEventListener("click", (e) => {
          e.stopPropagation();
          void this.app.workspace.getLeaf("tab").openFile(file);
        });
        const del = iconButton(acts, "trash-2", "Move to trash");
        let armed = false;
        del.addEventListener("click", (e) => void (async () => {
          var _a2;
          e.stopPropagation();
          if (!armed) {
            armed = true;
            del.addClass("is-armed");
            del.setAttr("aria-label", "Click again to move to trash");
            window.setTimeout(() => {
              armed = false;
              del.removeClass("is-armed");
            }, 2500);
            return;
          }
          await this.app.fileManager.trashFile(file);
          if (((_a2 = this.chatFile) == null ? void 0 : _a2.path) === file.path)
            this.chatFile = null;
          draw();
        })());
      }
    };
    search.addEventListener("input", draw);
    draw();
  }
  dateGroup(ts) {
    const d = moment(ts);
    if (d.isSame(moment(), "day"))
      return "Today";
    if (d.isSame(moment().subtract(1, "day"), "day"))
      return "Yesterday";
    if (d.isAfter(moment().subtract(7, "days")))
      return "This week";
    if (d.isSame(moment(), "year"))
      return d.format("MMMM");
    return d.format("MMMM YYYY");
  }
  async loadChat(file) {
    if (this.sending)
      return;
    const text = await this.app.vault.read(file);
    const parsed = parseSavedChat(text);
    if (!parsed) {
      new import_obsidian2.Notice("Could not read that chat. Opening it as a note instead.");
      void this.app.workspace.getLeaf("tab").openFile(file);
      return;
    }
    this.history = parsed.messages;
    this.chatCreated = parsed.created || file.stat.ctime;
    this.chatFile = file;
    this.additionalContextFiles = [];
    this.selectionContext = null;
    this.closeHistory();
    this.renderChips();
    this.renderAllMessages();
    this.inputEl.focus();
  }
};
function parseSavedChat(text) {
  const marker = new RegExp(`(?:${DATA_MARKER}|${OLD_DATA_MARKER})\\s*([A-Za-z0-9+/=]+)`).exec(text);
  if (marker) {
    try {
      const data = JSON.parse(b64ToText(marker[1]));
      if (Array.isArray(data.messages))
        return data;
    } catch (e) {
      console.error("Comes:bad chat data block:", e);
    }
  }
  const messages = [];
  let current = null;
  for (const line of text.split("\n")) {
    const h = /^### (You|Assistant)\s*$/.exec(line);
    if (h) {
      if (current)
        messages.push(current);
      current = { role: h[1] === "You" ? "user" : "assistant", content: "" };
    } else if (current) {
      current.content += `${line}
`;
    }
  }
  if (current)
    messages.push(current);
  messages.forEach((m) => m.content = m.content.trim());
  return messages.length ? { version: 1, created: 0, model: "", messages } : null;
}
var LocalCopilotPlugin = class extends import_obsidian2.Plugin {
  constructor() {
    super(...arguments);
    this.settings = DEFAULT_SETTINGS;
    this.lastMarkdownView = null;
  }
  async onload() {
    await this.loadSettings();
    this.index = new VaultIndex(this);
    this.registerView(VIEW_TYPE, (leaf) => new LocalCopilotView(leaf, this));
    this.addRibbonIcon("bot", "Open Comes", () => this.activateView());
    this.addCommand({ id: "open-chat", name: "Open chat", callback: () => this.activateView() });
    this.addCommand({
      id: "add-selection-to-chat",
      name: "Add selection to chat",
      editorCheckCallback: (checking, editor, view) => {
        var _a, _b;
        const text = editor.getSelection();
        if (!text.trim())
          return false;
        if (!checking)
          void this.sendSelectionToChat(text, (_b = (_a = view.file) == null ? void 0 : _a.basename) != null ? _b : "the note");
        return true;
      }
    });
    this.addCommand({ id: "new-chat", name: "New chat", callback: async () => {
      var _a;
      return (_a = await this.activateView()) == null ? void 0 : _a.startNewChat();
    } });
    this.addCommand({
      id: "add-active-note",
      name: "Add the current note to the chat",
      callback: async () => {
        const view = await this.activateView();
        if (view == null ? void 0 : view.addActiveNote())
          view.inputEl.focus();
      }
    });
    this.addCommand({
      id: "toggle-vault-mode",
      name: "Switch between Chat and Vault mode",
      callback: async () => {
        const view = await this.activateView();
        void (view == null ? void 0 : view.setMode(this.settings.mode === "vault" ? "chat" : "vault"));
      }
    });
    this.registerEvent(
      this.app.workspace.on("editor-menu", (menu, editor, view) => {
        const text = editor.getSelection();
        if (!text.trim())
          return;
        menu.addItem(
          (item) => item.setTitle("Add selection to Comes").setIcon("bot").onClick(() => {
            var _a, _b;
            return this.sendSelectionToChat(text, (_b = (_a = view.file) == null ? void 0 : _a.basename) != null ? _b : "the note");
          })
        );
      })
    );
    this.lastMarkdownView = this.app.workspace.getActiveViewOfType(import_obsidian2.MarkdownView);
    this.registerEvent(
      this.app.workspace.on("active-leaf-change", (leaf) => {
        if ((leaf == null ? void 0 : leaf.view) instanceof import_obsidian2.MarkdownView)
          this.lastMarkdownView = leaf.view;
      })
    );
    this.addSettingTab(new LocalCopilotSettingTab(this.app, this));
  }
  getMarkdownView() {
    const active = this.app.workspace.getActiveViewOfType(import_obsidian2.MarkdownView);
    if (active)
      return active;
    const v = this.lastMarkdownView;
    if (v && this.app.workspace.getLeavesOfType("markdown").some((l) => l.view === v))
      return v;
    return null;
  }
  async sendSelectionToChat(text, sourceName) {
    const view = await this.activateView();
    view == null ? void 0 : view.addSelectionContext(text, sourceName);
  }
  async activateView() {
    const { workspace } = this.app;
    let leaf = workspace.getLeavesOfType(VIEW_TYPE)[0];
    if (!leaf) {
      leaf = workspace.getRightLeaf(false);
      await leaf.setViewState({ type: VIEW_TYPE, active: true });
    }
    await workspace.revealLeaf(leaf);
    return leaf.view instanceof LocalCopilotView ? leaf.view : null;
  }
  async loadSettings() {
    var _a;
    const data = (_a = await this.loadData()) != null ? _a : {};
    this.settings = Object.assign({}, DEFAULT_SETTINGS, data);
    this.settings.customPrompts = (Array.isArray(data.customPrompts) ? data.customPrompts : DEFAULT_PROMPTS).map(
      (p) => ({ ...p })
    );
    this.settings.excludedFolders = Array.isArray(data.excludedFolders) ? [...data.excludedFolders] : [];
  }
  async saveSettings() {
    await this.saveData(this.settings);
  }
};
var LocalCopilotSettingTab = class extends import_obsidian2.PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }
  // Obsidian 1.13+ draws the tab from these and lists them in settings search.
  getSettingDefinitions() {
    const s = this.plugin.settings;
    const save = () => this.plugin.saveSettings();
    return [
      {
        type: "group",
        heading: "Ollama",
        items: [
          {
            name: "Server URL",
            desc: "Where your local Ollama server is running.",
            aliases: ["ollama", "address", "host", "port"],
            render: (setting) => {
              setting.addText(
                (t) => t.setPlaceholder(DEFAULT_SETTINGS.ollamaUrl).setValue(s.ollamaUrl).onChange(async (v) => {
                  s.ollamaUrl = v.trim() || DEFAULT_SETTINGS.ollamaUrl;
                  await save();
                })
              );
            }
          },
          {
            name: "Temperature",
            desc: "Lower is steadier and more literal, higher is looser and more creative.",
            aliases: ["creativity", "randomness"],
            render: (setting) => {
              setting.addSlider(
                (sl) => sl.setLimits(0, 1.5, 0.05).setValue(s.temperature).onChange(async (v) => {
                  s.temperature = v;
                  await save();
                })
              );
            }
          },
          {
            name: "Context window",
            desc: "How many tokens the model can see at once. Bigger fits longer notes but uses more memory. 8192 suits an 8B model.",
            aliases: ["tokens", "memory"],
            render: (setting) => {
              setting.addDropdown((d) => {
                for (const n of [4096, 8192, 16384, 32768])
                  d.addOption(String(n), n.toLocaleString());
                d.setValue(String(s.contextWindow)).onChange(async (v) => {
                  s.contextWindow = Number(v);
                  await save();
                });
              });
            }
          }
        ]
      },
      {
        type: "group",
        heading: "Chat",
        items: [
          {
            name: "Include the current note",
            desc: "Send the note you have open along with each message. It shows as a chip you can remove.",
            aliases: ["active note", "context"],
            render: (setting) => {
              setting.addToggle(
                (t) => t.setValue(s.includeActiveNote).onChange(async (v) => {
                  s.includeActiveNote = v;
                  await save();
                })
              );
            }
          },
          {
            name: "System prompt",
            desc: "Sent at the start of every conversation.",
            aliases: ["instructions", "persona"],
            render: (setting) => {
              setting.addTextArea((t) => {
                t.inputEl.rows = 4;
                t.inputEl.addClass("lc-setting-wide");
                t.setValue(s.systemPrompt).onChange(async (v) => {
                  s.systemPrompt = v || DEFAULT_SYSTEM_PROMPT;
                  await save();
                });
              });
            }
          },
          {
            name: "Save chats automatically",
            desc: "Every chat is saved as a note after each reply, so you can pick it back up from the history panel.",
            aliases: ["autosave", "history"],
            render: (setting) => {
              setting.addToggle(
                (t) => t.setValue(s.autosaveChats).onChange(async (v) => {
                  s.autosaveChats = v;
                  await save();
                })
              );
            }
          },
          {
            name: "Chat folder",
            desc: "Where chats are saved. Created if it doesn't exist. Never included in Vault mode.",
            aliases: ["history", "folder"],
            render: (setting) => {
              setting.addText(
                (t) => t.setPlaceholder(DEFAULT_SETTINGS.chatSaveFolder).setValue(s.chatSaveFolder).onChange(async (v) => {
                  s.chatSaveFolder = v.trim() || DEFAULT_SETTINGS.chatSaveFolder;
                  await save();
                })
              );
            }
          }
        ]
      },
      {
        type: "group",
        heading: "Vault mode",
        items: [
          {
            name: "Embedding model",
            desc: "The small Ollama model that turns notes into searchable vectors. Install it once with: ollama pull nomic-embed-text",
            aliases: ["embeddings", "nomic", "search"],
            render: (setting) => {
              setting.addText(
                (t) => t.setPlaceholder(DEFAULT_SETTINGS.embeddingModel).setValue(s.embeddingModel).onChange(async (v) => {
                  s.embeddingModel = v.trim() || DEFAULT_SETTINGS.embeddingModel;
                  await save();
                })
              );
            }
          },
          {
            name: "Passages per question",
            desc: "How many note excerpts the model reads for each Vault-mode question.",
            aliases: ["results", "excerpts"],
            render: (setting) => {
              setting.addSlider(
                (sl) => sl.setLimits(2, 12, 1).setValue(s.vaultResults).onChange(async (v) => {
                  s.vaultResults = v;
                  await save();
                })
              );
            }
          },
          {
            name: "Excluded folders",
            desc: "One folder per line. Notes in these folders are never indexed or searched. The chat folder is always excluded.",
            aliases: ["private", "ignore", "exclude"],
            render: (setting) => {
              setting.addTextArea((t) => {
                t.inputEl.rows = 5;
                t.inputEl.addClass("lc-setting-wide");
                t.setValue(s.excludedFolders.join("\n")).onChange(async (v) => {
                  s.excludedFolders = v.split("\n").map((x) => x.trim()).filter(Boolean);
                  await save();
                });
              });
            }
          },
          {
            name: "Index",
            desc: "Checking\u2026",
            aliases: ["rebuild", "reindex", "update"],
            render: (setting) => {
              const describe = async () => {
                await this.plugin.index.load();
                const n = this.plugin.index.fileCount;
                setting.setDesc(n ? `${n} notes indexed.` : "Not built yet. It builds itself on your first Vault-mode question.");
              };
              void describe();
              setting.addButton(
                (b) => b.setButtonText("Update now").setCta().onClick(async () => {
                  b.setDisabled(true);
                  try {
                    await this.plugin.index.update((p) => setting.setDesc(`Indexing \xB7 ${p.done} of ${p.total} notes`));
                    await describe();
                  } catch (e) {
                    setting.setDesc(String(e instanceof Error ? e.message : e));
                  }
                  b.setDisabled(false);
                })
              ).addButton(
                (b) => b.setButtonText("Delete index").onClick(async () => {
                  await this.plugin.index.clear();
                  await describe();
                })
              );
            }
          }
        ]
      },
      {
        type: "group",
        heading: "Prompts",
        items: [
          {
            name: "Slash prompts",
            desc: "Type / at the start of a message to use these. {selection} stands for the text you have highlighted (or the current note if nothing is). {activeNote} brings in the note you have open.",
            aliases: ["slash", "commands", "templates"],
            render: (setting) => {
              setting.addButton(
                (b) => b.setButtonText("Restore defaults").onClick(async () => {
                  s.customPrompts = DEFAULT_PROMPTS.map((p) => ({ ...p }));
                  await save();
                  this.redraw();
                })
              );
            }
          }
        ]
      },
      {
        type: "list",
        emptyState: "No prompts yet.",
        items: s.customPrompts.map((p) => ({
          name: p.name || "Prompt",
          searchable: false,
          render: (setting) => {
            setting.setClass("lc-prompt-setting");
            setting.addText(
              (t) => t.setPlaceholder("Name").setValue(p.name).onChange(async (v) => {
                p.name = v;
                await save();
              })
            );
            setting.addTextArea((t) => {
              t.inputEl.rows = 2;
              t.setPlaceholder("Prompt").setValue(p.prompt).onChange(async (v) => {
                p.prompt = v;
                await save();
              });
            });
          }
        })),
        onDelete: (index) => {
          s.customPrompts.splice(index, 1);
          void save().then(() => this.redraw());
        },
        addItem: {
          name: "Add prompt",
          action: () => {
            s.customPrompts.push({ name: "New prompt", prompt: "" });
            void save().then(() => this.redraw());
          }
        }
      }
    ];
  }
  // Redraw after a change that adds or removes settings.
  redraw() {
    if ((0, import_obsidian2.requireApiVersion)("1.13.0"))
      this.update();
    else
      this.display();
  }
  // For Obsidian before 1.13, which calls display() instead.
  display() {
    this.containerEl.empty();
    renderDefinitions(this.containerEl, this.getSettingDefinitions());
  }
};
