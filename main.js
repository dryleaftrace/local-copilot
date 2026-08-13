/* local-copilot — built from src/main.ts, do not edit main.js by hand */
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
var import_obsidian = require("obsidian");
var VIEW_TYPE = "local-copilot-view";
var DEFAULT_SYSTEM_PROMPT = "You are a helpful assistant running locally via Ollama inside Obsidian. Answer concisely. Use Markdown formatting.";
var DEFAULT_SETTINGS = {
  ollamaUrl: "http://localhost:11434",
  model: "",
  systemPrompt: DEFAULT_SYSTEM_PROMPT,
  includeActiveNote: true,
  chatSaveFolder: "Local Copilot Chats"
};
async function fetchOllamaModels(baseUrl) {
  var _a;
  const res = await fetch(`${baseUrl}/api/tags`);
  if (!res.ok)
    throw new Error(`Ollama error (${res.status})`);
  const data = await res.json();
  return ((_a = data.models) != null ? _a : []).map((m) => m.name);
}
async function streamOllamaChat(baseUrl, model, messages, onChunk) {
  var _a, _b;
  const res = await fetch(`${baseUrl}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model, messages, stream: true })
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
      if ((_b = obj.message) == null ? void 0 : _b.content) {
        full += obj.message.content;
        onChunk(full);
      }
      if (obj.error)
        throw new Error(obj.error);
    }
  }
  return full;
}
var LocalCopilotView = class extends import_obsidian.ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    this.history = [];
    this.contextIncluded = true;
    this.sending = false;
    this.ollamaPollTimer = null;
    this.additionalContextFiles = [];
    this.activeNoteDismissedPath = null;
    this.mentionActive = false;
    this.mentionStartIndex = -1;
    this.mentionResults = [];
    this.mentionSelectedIndex = 0;
    this.historyOpen = false;
    this.plugin = plugin;
    this.contextIncluded = plugin.settings.includeActiveNote;
  }
  getViewType() {
    return VIEW_TYPE;
  }
  getDisplayText() {
    return "Local Copilot";
  }
  getIcon() {
    return "bot";
  }
  async onOpen() {
    const container = this.containerEl.children[1];
    container.empty();
    container.addClass("lc-container");
    this.headerEl = container.createDiv({ cls: "lc-header" });
    this.headerEl.createDiv({ cls: "lc-title", text: "Local Copilot" });
    const headerActions = this.headerEl.createDiv({ cls: "lc-header-actions" });
    const saveChatBtn = headerActions.createEl("button", { cls: "lc-icon-btn", text: "\u{1F4BE}", attr: { "aria-label": "Save chat as a note" } });
    saveChatBtn.addEventListener("click", () => this.saveChatToNote());
    const historyBtn = headerActions.createEl("button", { cls: "lc-icon-btn", text: "\u{1F550}", attr: { "aria-label": "Saved chats" } });
    historyBtn.addEventListener("click", () => this.toggleHistoryPopup());
    const newChatBtn = headerActions.createEl("button", { cls: "lc-icon-btn", text: "+", attr: { "aria-label": "New chat" } });
    newChatBtn.addEventListener("click", () => this.startNewChat());
    this.modelSelectEl = this.headerEl.createEl("select", { cls: "lc-model-select" });
    this.modelSelectEl.addEventListener("change", async () => {
      this.plugin.settings.model = this.modelSelectEl.value;
      await this.plugin.saveSettings();
    });
    const refreshModelsBtn = headerActions.createEl("button", {
      cls: "lc-icon-btn",
      text: "\u27F3",
      attr: { "aria-label": "Reload model list" }
    });
    refreshModelsBtn.addEventListener("click", () => this.loadModelList());
    this.loadModelList();
    this.historyPopupEl = container.createDiv({ cls: "lc-history-popup" });
    this.historyPopupEl.style.display = "none";
    this.contextChipRowEl = container.createDiv({ cls: "lc-context-row" });
    this.renderContextChips();
    this.registerEvent(this.app.workspace.on("active-leaf-change", () => this.renderContextChips()));
    this.registerEvent(this.app.workspace.on("file-open", () => this.renderContextChips()));
    this.mentionPopupEl = container.createDiv({ cls: "lc-mention-popup" });
    this.mentionPopupEl.style.display = "none";
    this.messagesEl = container.createDiv({ cls: "lc-messages" });
    this.renderEmptyState();
    this.inputWrapperEl = container.createDiv({ cls: "lc-input-wrapper" });
    const inputRow = this.inputWrapperEl.createDiv({ cls: "lc-input-row" });
    this.inputEl = inputRow.createEl("textarea", {
      cls: "lc-input",
      attr: { placeholder: "Ask your local model\u2026 (@ to add a note, Enter to send, Shift+Enter for a new line)", rows: "1" }
    });
    this.inputEl.addEventListener("keydown", (e) => this.handleInputKeydown(e));
    this.inputEl.addEventListener("input", () => {
      this.autoResizeInput();
      this.updateMentionPopup();
    });
    this.sendBtn = inputRow.createEl("button", { cls: "lc-send-btn", text: "\u27A4", attr: { "aria-label": "Send" } });
    this.sendBtn.addEventListener("click", () => this.handleSend());
    this.inputEl.focus();
  }
  async onClose() {
    this.stopOllamaPolling();
  }
  renderEmptyState() {
    this.messagesEl.empty();
    this.messagesEl.createDiv({
      cls: "lc-empty",
      text: `Your local AI assistant, running entirely through Ollama at ${this.plugin.settings.ollamaUrl}. Nothing leaves this machine.`
    });
  }
  renderContextChips() {
    this.contextChipRowEl.empty();
    const addBtn = this.contextChipRowEl.createEl("button", { cls: "lc-add-context-btn", text: "@ Add context" });
    addBtn.addEventListener("click", () => this.openContextPicker());
    const activeFile = this.app.workspace.getActiveFile();
    if (activeFile instanceof import_obsidian.TFile && this.plugin.settings.includeActiveNote && activeFile.path !== this.activeNoteDismissedPath) {
      this.contextIncluded = true;
      this.renderChip(activeFile, true);
    } else {
      this.contextIncluded = false;
    }
    for (const file of this.additionalContextFiles) {
      this.renderChip(file, false);
    }
  }
  renderChip(file, isActiveNoteChip) {
    const chip = this.contextChipRowEl.createDiv({ cls: "lc-chip" });
    if (isActiveNoteChip)
      chip.addClass("lc-chip-active-note");
    chip.createSpan({ cls: "lc-chip-icon", text: "\u{1F4C4}" });
    chip.createSpan({ cls: "lc-chip-label", text: file.basename });
    const dismiss = chip.createSpan({ cls: "lc-chip-dismiss", text: "\u2715" });
    dismiss.addEventListener("click", () => {
      if (isActiveNoteChip) {
        this.activeNoteDismissedPath = file.path;
        this.contextIncluded = false;
        this.renderContextChips();
      } else {
        this.additionalContextFiles = this.additionalContextFiles.filter((f) => f.path !== file.path);
        this.renderContextChips();
      }
    });
  }
  // ---------- @ mention picker ----------
  handleInputKeydown(e) {
    if (this.mentionActive) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        this.mentionSelectedIndex = (this.mentionSelectedIndex + 1) % this.mentionResults.length;
        this.renderMentionResultsList();
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        this.mentionSelectedIndex = (this.mentionSelectedIndex - 1 + this.mentionResults.length) % this.mentionResults.length;
        this.renderMentionResultsList();
        return;
      }
      if (e.key === "Enter" || e.key === "Tab") {
        if (this.mentionResults.length > 0) {
          e.preventDefault();
          this.selectMention(this.mentionResults[this.mentionSelectedIndex]);
          return;
        }
      }
      if (e.key === "Escape") {
        e.preventDefault();
        this.closeMentionPopup();
        return;
      }
    }
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      this.handleSend();
    }
  }
  updateMentionPopup() {
    var _a;
    const value = this.inputEl.value;
    const cursor = (_a = this.inputEl.selectionStart) != null ? _a : value.length;
    const uptoCursor = value.slice(0, cursor);
    const atIndex = uptoCursor.lastIndexOf("@");
    if (atIndex === -1) {
      this.closeMentionPopup();
      return;
    }
    const query = uptoCursor.slice(atIndex + 1);
    const charBefore = atIndex > 0 ? uptoCursor[atIndex - 1] : " ";
    if (query.includes("\n") || query.length > 60 || !/\s/.test(charBefore) && atIndex !== 0) {
      this.closeMentionPopup();
      return;
    }
    this.mentionStartIndex = atIndex;
    this.filterMentionResults(query);
    this.renderMentionPopup();
  }
  // Opens the same picker via the "@ Add context" button instead of typing "@" —
  // gets its own dedicated search input since there's no message text driving it.
  openContextPicker() {
    this.mentionStartIndex = -1;
    this.filterMentionResults("");
    this.renderMentionPopup();
  }
  filterMentionResults(query) {
    const q = query.toLowerCase();
    this.mentionResults = this.app.vault.getMarkdownFiles().filter((f) => f.basename.toLowerCase().includes(q)).sort((a, b) => a.basename.length - b.basename.length).slice(0, 8);
    this.mentionSelectedIndex = 0;
  }
  renderMentionPopup() {
    this.mentionPopupEl.empty();
    this.mentionActive = true;
    this.mentionPopupEl.style.display = "block";
    let searchInput = null;
    if (this.mentionStartIndex === -1) {
      searchInput = this.mentionPopupEl.createEl("input", {
        type: "text",
        cls: "lc-mention-search",
        attr: { placeholder: "Search notes\u2026" }
      });
      searchInput.addEventListener("input", () => {
        this.filterMentionResults(searchInput.value);
        this.renderMentionResultsList();
      });
      searchInput.addEventListener("keydown", (e) => this.handleMentionSearchKeydown(e));
    }
    this.mentionListEl = this.mentionPopupEl.createDiv({ cls: "lc-mention-list" });
    this.renderMentionResultsList();
    if (searchInput)
      searchInput.focus();
  }
  renderMentionResultsList() {
    this.mentionListEl.empty();
    if (this.mentionResults.length === 0) {
      if (this.mentionStartIndex === -1) {
        this.mentionListEl.createDiv({ cls: "lc-empty", text: "No matching notes." });
      } else {
        this.closeMentionPopup();
      }
      return;
    }
    this.mentionResults.forEach((file, idx) => {
      const item = this.mentionListEl.createDiv({ cls: "lc-mention-item" });
      if (idx === this.mentionSelectedIndex)
        item.addClass("lc-mention-item-active");
      item.createSpan({ cls: "lc-mention-item-icon", text: "\u{1F4C4}" });
      item.createSpan({ cls: "lc-mention-item-label", text: file.basename });
      item.addEventListener("mousedown", (e) => {
        e.preventDefault();
        this.selectMention(file);
      });
    });
  }
  handleMentionSearchKeydown(e) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (this.mentionResults.length > 0) {
        this.mentionSelectedIndex = (this.mentionSelectedIndex + 1) % this.mentionResults.length;
        this.renderMentionResultsList();
      }
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (this.mentionResults.length > 0) {
        this.mentionSelectedIndex = (this.mentionSelectedIndex - 1 + this.mentionResults.length) % this.mentionResults.length;
        this.renderMentionResultsList();
      }
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (this.mentionResults.length > 0)
        this.selectMention(this.mentionResults[this.mentionSelectedIndex]);
    } else if (e.key === "Escape") {
      e.preventDefault();
      this.closeMentionPopup();
    }
  }
  closeMentionPopup() {
    this.mentionActive = false;
    this.mentionPopupEl.style.display = "none";
    this.mentionPopupEl.empty();
  }
  selectMention(file) {
    var _a;
    if (this.mentionStartIndex >= 0) {
      const value = this.inputEl.value;
      const cursor = (_a = this.inputEl.selectionStart) != null ? _a : value.length;
      const before = value.slice(0, this.mentionStartIndex);
      const after = value.slice(cursor);
      this.inputEl.value = `${before}${after}`;
      const newCursor = before.length;
      this.inputEl.setSelectionRange(newCursor, newCursor);
      this.autoResizeInput();
    }
    this.closeMentionPopup();
    if (!this.additionalContextFiles.some((f) => f.path === file.path)) {
      this.additionalContextFiles.push(file);
      this.renderContextChips();
    }
    this.inputEl.focus();
  }
  async loadModelList() {
    this.modelSelectEl.empty();
    try {
      const models = await fetchOllamaModels(this.plugin.settings.ollamaUrl);
      this.stopOllamaPolling();
      if (models.length === 0) {
        this.modelSelectEl.createEl("option", { text: "No models found" });
        return;
      }
      for (const name of models) {
        this.modelSelectEl.createEl("option", { text: name, value: name });
      }
      const current = this.plugin.settings.model;
      if (current && models.includes(current)) {
        this.modelSelectEl.value = current;
      } else {
        this.modelSelectEl.value = models[0];
        this.plugin.settings.model = models[0];
        await this.plugin.saveSettings();
      }
    } catch (e) {
      this.modelSelectEl.createEl("option", { text: "Ollama unreachable" });
      console.error("Local Copilot: could not load model list:", e);
      this.startOllamaPolling();
    }
  }
  // Retries in the background every 5s until Ollama becomes reachable, so the
  // panel self-heals (e.g. if it was opened before Ollama finished starting)
  // without the user having to notice and click the manual refresh button.
  startOllamaPolling() {
    if (this.ollamaPollTimer)
      return;
    this.ollamaPollTimer = window.setInterval(() => this.loadModelList(), 5e3);
  }
  stopOllamaPolling() {
    if (this.ollamaPollTimer) {
      window.clearInterval(this.ollamaPollTimer);
      this.ollamaPollTimer = null;
    }
  }
  async saveChatToNote() {
    var _a, _b;
    if (this.history.length === 0) {
      new import_obsidian.Notice("Nothing to save yet.");
      return;
    }
    const folder = this.plugin.settings.chatSaveFolder;
    if (folder && !this.app.vault.getAbstractFileByPath(folder)) {
      await this.app.vault.createFolder(folder).catch(() => {
      });
    }
    const firstUserMsg = (_b = (_a = this.history.find((m) => m.role === "user")) == null ? void 0 : _a.content) != null ? _b : "chat";
    const titleSnippet = firstUserMsg.slice(0, 50).replace(/[\\/:*?"<>|#^[\]]/g, "").trim() || "chat";
    const stamp = (0, import_obsidian.moment)().format("YYYY-MM-DD HH-mm-ss");
    const filename = `${titleSnippet} \u2014 ${stamp}.md`;
    const path = folder ? `${folder}/${filename}` : filename;
    const lines = [
      `# ${titleSnippet}`,
      "",
      `*Saved from Local Copilot \u2014 model: ${this.plugin.settings.model || "unknown"} \u2014 ${(0, import_obsidian.moment)().format("YYYY-MM-DD HH:mm")}*`,
      ""
    ];
    for (const turn of this.history) {
      lines.push(`### ${turn.role === "user" ? "You" : "Assistant"}`, "", turn.content, "");
    }
    try {
      const file = await this.app.vault.create(path, lines.join("\n"));
      new import_obsidian.Notice(`Chat saved to ${file.path}`);
      if (this.historyOpen)
        this.renderHistoryPopup();
    } catch (e) {
      console.error("Local Copilot: failed to save chat:", e);
      new import_obsidian.Notice(`Could not save chat: ${e}`);
    }
  }
  // ---------- Saved chat history (browse / open / delete) ----------
  toggleHistoryPopup() {
    if (this.historyOpen) {
      this.closeHistoryPopup();
    } else {
      this.historyOpen = true;
      this.renderHistoryPopup();
    }
  }
  closeHistoryPopup() {
    this.historyOpen = false;
    this.historyPopupEl.style.display = "none";
    this.historyPopupEl.empty();
  }
  renderHistoryPopup() {
    this.historyPopupEl.empty();
    this.historyPopupEl.style.display = "block";
    const folder = this.app.vault.getAbstractFileByPath(this.plugin.settings.chatSaveFolder);
    const files = folder instanceof import_obsidian.TFolder ? folder.children.filter((f) => f instanceof import_obsidian.TFile) : [];
    files.sort((a, b) => b.stat.mtime - a.stat.mtime);
    if (files.length === 0) {
      this.historyPopupEl.createDiv({ cls: "lc-empty", text: "No saved chats yet \u2014 use \u{1F4BE} to save the current conversation." });
      return;
    }
    for (const file of files) {
      const row = this.historyPopupEl.createDiv({ cls: "lc-history-item" });
      const label = row.createSpan({ cls: "lc-history-item-label", text: file.basename });
      label.addEventListener("click", () => {
        this.app.workspace.getLeaf(false).openFile(file);
        this.closeHistoryPopup();
      });
      const del = row.createSpan({ cls: "lc-history-item-delete", text: "\u{1F5D1}", attr: { "aria-label": "Delete saved chat" } });
      del.addEventListener("click", async (e) => {
        e.stopPropagation();
        await this.app.vault.trash(file, true);
        this.renderHistoryPopup();
      });
    }
  }
  startNewChat() {
    this.history = [];
    this.additionalContextFiles = [];
    this.activeNoteDismissedPath = null;
    this.renderContextChips();
    this.renderEmptyState();
  }
  autoResizeInput() {
    this.inputEl.style.height = "auto";
    this.inputEl.style.height = `${Math.min(this.inputEl.scrollHeight, 160)}px`;
  }
  async handleSend() {
    const text = this.inputEl.value.trim();
    if (!text || this.sending)
      return;
    if (!this.plugin.settings.model) {
      await this.loadModelList();
    }
    if (!this.plugin.settings.model) {
      new import_obsidian.Notice("Local Copilot: no model available \u2014 is Ollama running?");
      return;
    }
    this.inputEl.value = "";
    this.autoResizeInput();
    this.clearTrailingError();
    if (this.messagesEl.querySelector(".lc-empty"))
      this.messagesEl.empty();
    this.appendUserTurn(text);
    await this.runAssistantTurn();
  }
  // Removes a leftover failed-attempt bubble (which was never added to history)
  // before starting a fresh send/edit/regenerate, so it doesn't linger stale.
  clearTrailingError() {
    const last = this.messagesEl.lastElementChild;
    if (last == null ? void 0 : last.classList.contains("lc-bubble-error"))
      last.remove();
  }
  appendUserTurn(text) {
    const index = this.history.length;
    this.history.push({ role: "user", content: text });
    this.renderUserBubble(text, index);
  }
  renderUserBubble(text, index) {
    const bubble = this.messagesEl.createDiv({ cls: "lc-bubble lc-bubble-user" });
    bubble.dataset.msgIndex = String(index);
    const content = bubble.createDiv({ cls: "lc-bubble-content" });
    import_obsidian.MarkdownRenderer.render(this.app, text, content, "", this);
    this.addBubbleActions(bubble, index, "user");
    this.messagesEl.scrollTo({ top: this.messagesEl.scrollHeight });
  }
  // Streams a fresh assistant reply based on whatever this.history currently
  // holds — shared by normal sends, post-edit resends, and regeneration.
  async runAssistantTurn() {
    this.sending = true;
    this.sendBtn.disabled = true;
    const index = this.history.length;
    const bubble = this.messagesEl.createDiv({ cls: "lc-bubble lc-bubble-assistant lc-bubble-pending" });
    const content = bubble.createDiv({ cls: "lc-bubble-content" });
    this.messagesEl.scrollTo({ top: this.messagesEl.scrollHeight });
    try {
      const messages = await this.buildMessages();
      let lastRender = 0;
      const reply = await streamOllamaChat(this.plugin.settings.ollamaUrl, this.plugin.settings.model, messages, (partial) => {
        const now = Date.now();
        if (now - lastRender < 60)
          return;
        lastRender = now;
        content.empty();
        import_obsidian.MarkdownRenderer.render(this.app, partial, content, "", this);
        this.messagesEl.scrollTo({ top: this.messagesEl.scrollHeight });
      });
      content.empty();
      await import_obsidian.MarkdownRenderer.render(this.app, reply, content, "", this);
      this.history.push({ role: "assistant", content: reply });
      bubble.dataset.msgIndex = String(index);
      this.addBubbleActions(bubble, index, "assistant");
    } catch (e) {
      console.error("Local Copilot: send failed:", e);
      bubble.addClass("lc-bubble-error");
      content.empty();
      await import_obsidian.MarkdownRenderer.render(this.app, `\u26A0\uFE0F ${e}`, content, "", this);
    } finally {
      bubble.removeClass("lc-bubble-pending");
      this.sending = false;
      this.sendBtn.disabled = false;
    }
  }
  addBubbleActions(bubble, index, role) {
    const actions = bubble.createDiv({ cls: "lc-bubble-actions" });
    const copyBtn = actions.createEl("button", { cls: "lc-bubble-action-btn", text: "\u{1F4CB}", attr: { "aria-label": "Copy" } });
    copyBtn.addEventListener("click", async () => {
      var _a, _b;
      await navigator.clipboard.writeText((_b = (_a = this.history[index]) == null ? void 0 : _a.content) != null ? _b : "");
      copyBtn.setText("\u2713");
      window.setTimeout(() => copyBtn.setText("\u{1F4CB}"), 1200);
    });
    if (role === "user") {
      const editBtn = actions.createEl("button", { cls: "lc-bubble-action-btn", text: "\u270E", attr: { "aria-label": "Edit" } });
      editBtn.addEventListener("click", () => this.beginEditMessage(bubble, index));
    } else {
      const regenBtn = actions.createEl("button", { cls: "lc-bubble-action-btn", text: "\u27F3", attr: { "aria-label": "Regenerate" } });
      regenBtn.addEventListener("click", () => this.regenerateResponse(index));
    }
  }
  beginEditMessage(bubble, index) {
    var _a, _b;
    if (this.sending)
      return;
    const original = (_b = (_a = this.history[index]) == null ? void 0 : _a.content) != null ? _b : "";
    const content = bubble.querySelector(".lc-bubble-content");
    content.empty();
    bubble.addClass("lc-bubble-editing");
    const textarea = content.createEl("textarea", { cls: "lc-bubble-edit-input" });
    textarea.value = original;
    const controls = content.createDiv({ cls: "lc-bubble-edit-controls" });
    const cancelBtn = controls.createEl("button", { text: "Cancel" });
    const saveBtn = controls.createEl("button", { cls: "mod-cta", text: "Save & resend" });
    cancelBtn.addEventListener("click", () => {
      bubble.removeClass("lc-bubble-editing");
      content.empty();
      import_obsidian.MarkdownRenderer.render(this.app, original, content, "", this);
    });
    saveBtn.addEventListener("click", () => this.commitEdit(index, textarea.value.trim()));
    textarea.focus();
    textarea.setSelectionRange(textarea.value.length, textarea.value.length);
  }
  // Truncates history (and the matching bubbles) from the edited message onward,
  // then resends with the new text — same as ChatGPT/Copilot's "edit and resend".
  async commitEdit(index, newText) {
    if (!newText || this.sending)
      return;
    this.history = this.history.slice(0, index);
    this.messagesEl.querySelectorAll(".lc-bubble").forEach((el) => {
      const idxAttr = el.dataset.msgIndex;
      if (idxAttr !== void 0 && Number(idxAttr) >= index)
        el.remove();
    });
    this.appendUserTurn(newText);
    await this.runAssistantTurn();
  }
  // Drops this assistant reply and re-runs the same request for a fresh one.
  async regenerateResponse(index) {
    var _a;
    if (this.sending)
      return;
    this.clearTrailingError();
    (_a = this.messagesEl.querySelector(`.lc-bubble[data-msg-index="${index}"]`)) == null ? void 0 : _a.remove();
    this.history = this.history.slice(0, index);
    await this.runAssistantTurn();
  }
  async buildMessages() {
    const messages = [{ role: "system", content: this.plugin.settings.systemPrompt }];
    if (this.contextIncluded) {
      const file = this.app.workspace.getActiveFile();
      if (file instanceof import_obsidian.TFile) {
        const content = await this.app.vault.read(file);
        messages.push({
          role: "system",
          content: `The user currently has the note "${file.basename}" open. Its content:

${content}`
        });
      }
    }
    for (const file of this.additionalContextFiles) {
      const content = await this.app.vault.read(file);
      messages.push({
        role: "system",
        content: `The user added the note "${file.basename}" as extra context. Its content:

${content}`
      });
    }
    for (const turn of this.history) {
      messages.push({ role: turn.role, content: turn.content });
    }
    return messages;
  }
};
var LocalCopilotPlugin = class extends import_obsidian.Plugin {
  constructor() {
    super(...arguments);
    this.settings = DEFAULT_SETTINGS;
  }
  async onload() {
    await this.loadSettings();
    this.registerView(VIEW_TYPE, (leaf) => new LocalCopilotView(leaf, this));
    this.addRibbonIcon("bot", "Open Local Copilot", () => {
      this.activateView();
    });
    this.addCommand({
      id: "open-local-copilot",
      name: "Open Local Copilot",
      callback: () => this.activateView()
    });
    this.addSettingTab(new LocalCopilotSettingTab(this.app, this));
  }
  onunload() {
    this.app.workspace.detachLeavesOfType(VIEW_TYPE);
  }
  async activateView() {
    const { workspace } = this.app;
    let leaf = workspace.getLeavesOfType(VIEW_TYPE)[0];
    if (!leaf) {
      leaf = workspace.getRightLeaf(false);
      await leaf.setViewState({ type: VIEW_TYPE, active: true });
    }
    workspace.revealLeaf(leaf);
  }
  async loadSettings() {
    this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
  }
  async saveSettings() {
    await this.saveData(this.settings);
  }
};
var LocalCopilotSettingTab = class extends import_obsidian.PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }
  display() {
    const { containerEl } = this;
    containerEl.empty();
    new import_obsidian.Setting(containerEl).setName("Ollama server URL").setDesc("Where your local Ollama server is running.").addText(
      (text) => text.setPlaceholder(DEFAULT_SETTINGS.ollamaUrl).setValue(this.plugin.settings.ollamaUrl).onChange(async (value) => {
        this.plugin.settings.ollamaUrl = value.trim() || DEFAULT_SETTINGS.ollamaUrl;
        await this.plugin.saveSettings();
      })
    );
    new import_obsidian.Setting(containerEl).setName("Include active note as context").setDesc("Automatically send the currently open note's content along with each message (shown as a dismissible chip in the chat).").addToggle(
      (toggle) => toggle.setValue(this.plugin.settings.includeActiveNote).onChange(async (value) => {
        this.plugin.settings.includeActiveNote = value;
        await this.plugin.saveSettings();
      })
    );
    new import_obsidian.Setting(containerEl).setName("System prompt").setDesc("Sent as the system message on every conversation.").addTextArea((text) => {
      text.inputEl.rows = 4;
      text.setValue(this.plugin.settings.systemPrompt).onChange(async (value) => {
        this.plugin.settings.systemPrompt = value || DEFAULT_SYSTEM_PROMPT;
        await this.plugin.saveSettings();
      });
    });
    new import_obsidian.Setting(containerEl).setName("Save chats to folder").setDesc("Where the \u{1F4BE} button saves the current conversation as a note. Created automatically if it doesn't exist.").addText(
      (text) => text.setPlaceholder(DEFAULT_SETTINGS.chatSaveFolder).setValue(this.plugin.settings.chatSaveFolder).onChange(async (value) => {
        this.plugin.settings.chatSaveFolder = value.trim() || DEFAULT_SETTINGS.chatSaveFolder;
        await this.plugin.saveSettings();
      })
    );
  }
};
