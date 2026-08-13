import {
	App,
	ItemView,
	MarkdownRenderer,
	Notice,
	Plugin,
	PluginSettingTab,
	Setting,
	TFile,
	TFolder,
	WorkspaceLeaf,
	moment,
} from 'obsidian';

const VIEW_TYPE = 'local-copilot-view';
const DEFAULT_SYSTEM_PROMPT =
	'You are a helpful assistant running locally via Ollama inside Obsidian. Answer concisely. Use Markdown formatting.';

interface LocalCopilotSettings {
	ollamaUrl: string;
	model: string;
	systemPrompt: string;
	includeActiveNote: boolean;
	chatSaveFolder: string;
}

const DEFAULT_SETTINGS: LocalCopilotSettings = {
	ollamaUrl: 'http://localhost:11434',
	model: '',
	systemPrompt: DEFAULT_SYSTEM_PROMPT,
	includeActiveNote: true,
	chatSaveFolder: 'Local Copilot Chats',
};

interface ChatMessage {
	role: 'user' | 'assistant';
	content: string;
}

async function fetchOllamaModels(baseUrl: string): Promise<string[]> {
	const res = await fetch(`${baseUrl}/api/tags`);
	if (!res.ok) throw new Error(`Ollama error (${res.status})`);
	const data = await res.json();
	return (data.models ?? []).map((m: any) => m.name);
}

// Streams an Ollama /api/chat response (newline-delimited JSON chunks),
// calling onChunk with the accumulated text so far after each token.
async function streamOllamaChat(
	baseUrl: string,
	model: string,
	messages: { role: string; content: string }[],
	onChunk: (fullText: string) => void
): Promise<string> {
	const res = await fetch(`${baseUrl}/api/chat`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ model, messages, stream: true }),
	});
	if (!res.ok || !res.body) {
		let detail = '';
		try {
			detail = await res.text();
		} catch {
			// ignore
		}
		throw new Error(`Ollama error (${res.status})${detail ? ` — ${detail}` : ''}`);
	}

	const reader = res.body.getReader();
	const decoder = new TextDecoder();
	let full = '';
	let buffer = '';

	while (true) {
		const { done, value } = await reader.read();
		if (done) break;
		buffer += decoder.decode(value, { stream: true });
		const lines = buffer.split('\n');
		buffer = lines.pop() ?? '';
		for (const line of lines) {
			if (!line.trim()) continue;
			const obj = JSON.parse(line);
			if (obj.message?.content) {
				full += obj.message.content;
				onChunk(full);
			}
			if (obj.error) throw new Error(obj.error);
		}
	}
	return full;
}

class LocalCopilotView extends ItemView {
	plugin: LocalCopilotPlugin;
	history: ChatMessage[] = [];
	contextIncluded = true;
	sending = false;
	ollamaPollTimer: number | null = null;

	additionalContextFiles: TFile[] = [];
	activeNoteDismissedPath: string | null = null;
	mentionActive = false;
	mentionStartIndex = -1;
	mentionResults: TFile[] = [];
	mentionSelectedIndex = 0;

	headerEl!: HTMLDivElement;
	modelSelectEl!: HTMLSelectElement;
	historyPopupEl!: HTMLDivElement;
	historyOpen = false;
	contextChipRowEl!: HTMLDivElement;
	messagesEl!: HTMLDivElement;
	inputWrapperEl!: HTMLDivElement;
	mentionPopupEl!: HTMLDivElement;
	mentionListEl!: HTMLDivElement;
	inputEl!: HTMLTextAreaElement;
	sendBtn!: HTMLButtonElement;

	constructor(leaf: WorkspaceLeaf, plugin: LocalCopilotPlugin) {
		super(leaf);
		this.plugin = plugin;
		this.contextIncluded = plugin.settings.includeActiveNote;
	}

	getViewType(): string {
		return VIEW_TYPE;
	}

	getDisplayText(): string {
		return 'Local Copilot';
	}

	getIcon(): string {
		return 'bot';
	}

	async onOpen(): Promise<void> {
		const container = this.containerEl.children[1] as HTMLElement;
		container.empty();
		container.addClass('lc-container');

		this.headerEl = container.createDiv({ cls: 'lc-header' });
		this.headerEl.createDiv({ cls: 'lc-title', text: 'Local Copilot' });

		const headerActions = this.headerEl.createDiv({ cls: 'lc-header-actions' });
		const saveChatBtn = headerActions.createEl('button', { cls: 'lc-icon-btn', text: '💾', attr: { 'aria-label': 'Save chat as a note' } });
		saveChatBtn.addEventListener('click', () => this.saveChatToNote());
		const historyBtn = headerActions.createEl('button', { cls: 'lc-icon-btn', text: '🕐', attr: { 'aria-label': 'Saved chats' } });
		historyBtn.addEventListener('click', () => this.toggleHistoryPopup());
		const newChatBtn = headerActions.createEl('button', { cls: 'lc-icon-btn', text: '+', attr: { 'aria-label': 'New chat' } });
		newChatBtn.addEventListener('click', () => this.startNewChat());

		this.modelSelectEl = this.headerEl.createEl('select', { cls: 'lc-model-select' });
		this.modelSelectEl.addEventListener('change', async () => {
			this.plugin.settings.model = this.modelSelectEl.value;
			await this.plugin.saveSettings();
		});
		const refreshModelsBtn = headerActions.createEl('button', {
			cls: 'lc-icon-btn',
			text: '⟳',
			attr: { 'aria-label': 'Reload model list' },
		});
		refreshModelsBtn.addEventListener('click', () => this.loadModelList());
		this.loadModelList();

		this.historyPopupEl = container.createDiv({ cls: 'lc-history-popup' });
		this.historyPopupEl.style.display = 'none';

		this.contextChipRowEl = container.createDiv({ cls: 'lc-context-row' });
		this.renderContextChips();
		this.registerEvent(this.app.workspace.on('active-leaf-change', () => this.renderContextChips()));
		this.registerEvent(this.app.workspace.on('file-open', () => this.renderContextChips()));

		this.mentionPopupEl = container.createDiv({ cls: 'lc-mention-popup' });
		this.mentionPopupEl.style.display = 'none';

		this.messagesEl = container.createDiv({ cls: 'lc-messages' });
		this.renderEmptyState();

		this.inputWrapperEl = container.createDiv({ cls: 'lc-input-wrapper' });
		const inputRow = this.inputWrapperEl.createDiv({ cls: 'lc-input-row' });
		this.inputEl = inputRow.createEl('textarea', {
			cls: 'lc-input',
			attr: { placeholder: 'Ask your local model… (@ to add a note, Enter to send, Shift+Enter for a new line)', rows: '1' },
		});
		this.inputEl.addEventListener('keydown', (e: KeyboardEvent) => this.handleInputKeydown(e));
		this.inputEl.addEventListener('input', () => {
			this.autoResizeInput();
			this.updateMentionPopup();
		});

		this.sendBtn = inputRow.createEl('button', { cls: 'lc-send-btn', text: '➤', attr: { 'aria-label': 'Send' } });
		this.sendBtn.addEventListener('click', () => this.handleSend());

		this.inputEl.focus();
	}

	async onClose(): Promise<void> {
		this.stopOllamaPolling();
	}

	renderEmptyState(): void {
		this.messagesEl.empty();
		this.messagesEl.createDiv({
			cls: 'lc-empty',
			text: `Your local AI assistant, running entirely through Ollama at ${this.plugin.settings.ollamaUrl}. Nothing leaves this machine.`,
		});
	}

	renderContextChips(): void {
		this.contextChipRowEl.empty();

		const addBtn = this.contextChipRowEl.createEl('button', { cls: 'lc-add-context-btn', text: '@ Add context' });
		addBtn.addEventListener('click', () => this.openContextPicker());

		const activeFile = this.app.workspace.getActiveFile();
		if (
			activeFile instanceof TFile &&
			this.plugin.settings.includeActiveNote &&
			activeFile.path !== this.activeNoteDismissedPath
		) {
			this.contextIncluded = true;
			this.renderChip(activeFile, true);
		} else {
			this.contextIncluded = false;
		}

		for (const file of this.additionalContextFiles) {
			this.renderChip(file, false);
		}
	}

	renderChip(file: TFile, isActiveNoteChip: boolean): void {
		const chip = this.contextChipRowEl.createDiv({ cls: 'lc-chip' });
		if (isActiveNoteChip) chip.addClass('lc-chip-active-note');
		chip.createSpan({ cls: 'lc-chip-icon', text: '📄' });
		chip.createSpan({ cls: 'lc-chip-label', text: file.basename });
		const dismiss = chip.createSpan({ cls: 'lc-chip-dismiss', text: '✕' });
		dismiss.addEventListener('click', () => {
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

	handleInputKeydown(e: KeyboardEvent): void {
		if (this.mentionActive) {
			if (e.key === 'ArrowDown') {
				e.preventDefault();
				this.mentionSelectedIndex = (this.mentionSelectedIndex + 1) % this.mentionResults.length;
				this.renderMentionResultsList();
				return;
			}
			if (e.key === 'ArrowUp') {
				e.preventDefault();
				this.mentionSelectedIndex = (this.mentionSelectedIndex - 1 + this.mentionResults.length) % this.mentionResults.length;
				this.renderMentionResultsList();
				return;
			}
			if (e.key === 'Enter' || e.key === 'Tab') {
				if (this.mentionResults.length > 0) {
					e.preventDefault();
					this.selectMention(this.mentionResults[this.mentionSelectedIndex]);
					return;
				}
			}
			if (e.key === 'Escape') {
				e.preventDefault();
				this.closeMentionPopup();
				return;
			}
		}

		if (e.key === 'Enter' && !e.shiftKey) {
			e.preventDefault();
			this.handleSend();
		}
	}

	updateMentionPopup(): void {
		const value = this.inputEl.value;
		const cursor = this.inputEl.selectionStart ?? value.length;
		const uptoCursor = value.slice(0, cursor);
		const atIndex = uptoCursor.lastIndexOf('@');

		if (atIndex === -1) {
			this.closeMentionPopup();
			return;
		}
		const query = uptoCursor.slice(atIndex + 1);
		const charBefore = atIndex > 0 ? uptoCursor[atIndex - 1] : ' ';
		if (query.includes('\n') || query.length > 60 || (!/\s/.test(charBefore) && atIndex !== 0)) {
			this.closeMentionPopup();
			return;
		}

		this.mentionStartIndex = atIndex;
		this.filterMentionResults(query);
		this.renderMentionPopup();
	}

	// Opens the same picker via the "@ Add context" button instead of typing "@" —
	// gets its own dedicated search input since there's no message text driving it.
	openContextPicker(): void {
		this.mentionStartIndex = -1; // sentinel: button-triggered, selecting won't touch the textarea
		this.filterMentionResults('');
		this.renderMentionPopup();
	}

	filterMentionResults(query: string): void {
		const q = query.toLowerCase();
		this.mentionResults = this.app.vault
			.getMarkdownFiles()
			.filter((f) => f.basename.toLowerCase().includes(q))
			.sort((a, b) => a.basename.length - b.basename.length)
			.slice(0, 8);
		this.mentionSelectedIndex = 0;
	}

	renderMentionPopup(): void {
		this.mentionPopupEl.empty();
		this.mentionActive = true;
		this.mentionPopupEl.style.display = 'block';

		let searchInput: HTMLInputElement | null = null;
		if (this.mentionStartIndex === -1) {
			searchInput = this.mentionPopupEl.createEl('input', {
				type: 'text',
				cls: 'lc-mention-search',
				attr: { placeholder: 'Search notes…' },
			});
			searchInput.addEventListener('input', () => {
				this.filterMentionResults(searchInput!.value);
				this.renderMentionResultsList();
			});
			searchInput.addEventListener('keydown', (e: KeyboardEvent) => this.handleMentionSearchKeydown(e));
		}

		this.mentionListEl = this.mentionPopupEl.createDiv({ cls: 'lc-mention-list' });
		this.renderMentionResultsList();

		if (searchInput) searchInput.focus();
	}

	renderMentionResultsList(): void {
		this.mentionListEl.empty();
		if (this.mentionResults.length === 0) {
			if (this.mentionStartIndex === -1) {
				this.mentionListEl.createDiv({ cls: 'lc-empty', text: 'No matching notes.' });
			} else {
				this.closeMentionPopup();
			}
			return;
		}
		this.mentionResults.forEach((file, idx) => {
			const item = this.mentionListEl.createDiv({ cls: 'lc-mention-item' });
			if (idx === this.mentionSelectedIndex) item.addClass('lc-mention-item-active');
			item.createSpan({ cls: 'lc-mention-item-icon', text: '📄' });
			item.createSpan({ cls: 'lc-mention-item-label', text: file.basename });
			item.addEventListener('mousedown', (e) => {
				e.preventDefault(); // keep focus on the search/textarea instead of the popup item
				this.selectMention(file);
			});
		});
	}

	handleMentionSearchKeydown(e: KeyboardEvent): void {
		if (e.key === 'ArrowDown') {
			e.preventDefault();
			if (this.mentionResults.length > 0) {
				this.mentionSelectedIndex = (this.mentionSelectedIndex + 1) % this.mentionResults.length;
				this.renderMentionResultsList();
			}
		} else if (e.key === 'ArrowUp') {
			e.preventDefault();
			if (this.mentionResults.length > 0) {
				this.mentionSelectedIndex = (this.mentionSelectedIndex - 1 + this.mentionResults.length) % this.mentionResults.length;
				this.renderMentionResultsList();
			}
		} else if (e.key === 'Enter') {
			e.preventDefault();
			if (this.mentionResults.length > 0) this.selectMention(this.mentionResults[this.mentionSelectedIndex]);
		} else if (e.key === 'Escape') {
			e.preventDefault();
			this.closeMentionPopup();
		}
	}

	closeMentionPopup(): void {
		this.mentionActive = false;
		this.mentionPopupEl.style.display = 'none';
		this.mentionPopupEl.empty();
	}

	selectMention(file: TFile): void {
		if (this.mentionStartIndex >= 0) {
			const value = this.inputEl.value;
			const cursor = this.inputEl.selectionStart ?? value.length;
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

	async loadModelList(): Promise<void> {
		this.modelSelectEl.empty();
		try {
			const models = await fetchOllamaModels(this.plugin.settings.ollamaUrl);
			this.stopOllamaPolling(); // reachable now — stop any background retry loop
			if (models.length === 0) {
				this.modelSelectEl.createEl('option', { text: 'No models found' });
				return;
			}
			for (const name of models) {
				this.modelSelectEl.createEl('option', { text: name, value: name });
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
			this.modelSelectEl.createEl('option', { text: 'Ollama unreachable' });
			console.error('Local Copilot: could not load model list:', e);
			this.startOllamaPolling();
		}
	}

	// Retries in the background every 5s until Ollama becomes reachable, so the
	// panel self-heals (e.g. if it was opened before Ollama finished starting)
	// without the user having to notice and click the manual refresh button.
	startOllamaPolling(): void {
		if (this.ollamaPollTimer) return; // already polling
		this.ollamaPollTimer = window.setInterval(() => this.loadModelList(), 5000);
	}

	stopOllamaPolling(): void {
		if (this.ollamaPollTimer) {
			window.clearInterval(this.ollamaPollTimer);
			this.ollamaPollTimer = null;
		}
	}

	async saveChatToNote(): Promise<void> {
		if (this.history.length === 0) {
			new Notice('Nothing to save yet.');
			return;
		}

		const folder = this.plugin.settings.chatSaveFolder;
		if (folder && !this.app.vault.getAbstractFileByPath(folder)) {
			await this.app.vault.createFolder(folder).catch(() => {});
		}

		const firstUserMsg = this.history.find((m) => m.role === 'user')?.content ?? 'chat';
		const titleSnippet =
			firstUserMsg
				.slice(0, 50)
				.replace(/[\\/:*?"<>|#^[\]]/g, '')
				.trim() || 'chat';
		const stamp = moment().format('YYYY-MM-DD HH-mm-ss');
		const filename = `${titleSnippet} — ${stamp}.md`;
		const path = folder ? `${folder}/${filename}` : filename;

		const lines: string[] = [
			`# ${titleSnippet}`,
			'',
			`*Saved from Local Copilot — model: ${this.plugin.settings.model || 'unknown'} — ${moment().format('YYYY-MM-DD HH:mm')}*`,
			'',
		];
		for (const turn of this.history) {
			lines.push(`### ${turn.role === 'user' ? 'You' : 'Assistant'}`, '', turn.content, '');
		}

		try {
			const file = await this.app.vault.create(path, lines.join('\n'));
			new Notice(`Chat saved to ${file.path}`);
			if (this.historyOpen) this.renderHistoryPopup();
		} catch (e) {
			console.error('Local Copilot: failed to save chat:', e);
			new Notice(`Could not save chat: ${e}`);
		}
	}

	// ---------- Saved chat history (browse / open / delete) ----------

	toggleHistoryPopup(): void {
		if (this.historyOpen) {
			this.closeHistoryPopup();
		} else {
			this.historyOpen = true;
			this.renderHistoryPopup();
		}
	}

	closeHistoryPopup(): void {
		this.historyOpen = false;
		this.historyPopupEl.style.display = 'none';
		this.historyPopupEl.empty();
	}

	renderHistoryPopup(): void {
		this.historyPopupEl.empty();
		this.historyPopupEl.style.display = 'block';

		const folder = this.app.vault.getAbstractFileByPath(this.plugin.settings.chatSaveFolder);
		const files = folder instanceof TFolder ? folder.children.filter((f): f is TFile => f instanceof TFile) : [];
		files.sort((a, b) => b.stat.mtime - a.stat.mtime);

		if (files.length === 0) {
			this.historyPopupEl.createDiv({ cls: 'lc-empty', text: 'No saved chats yet — use 💾 to save the current conversation.' });
			return;
		}

		for (const file of files) {
			const row = this.historyPopupEl.createDiv({ cls: 'lc-history-item' });
			const label = row.createSpan({ cls: 'lc-history-item-label', text: file.basename });
			label.addEventListener('click', () => {
				this.app.workspace.getLeaf(false).openFile(file);
				this.closeHistoryPopup();
			});
			const del = row.createSpan({ cls: 'lc-history-item-delete', text: '🗑', attr: { 'aria-label': 'Delete saved chat' } });
			del.addEventListener('click', async (e) => {
				e.stopPropagation();
				await this.app.vault.trash(file, true);
				this.renderHistoryPopup();
			});
		}
	}

	startNewChat(): void {
		this.history = [];
		this.additionalContextFiles = [];
		this.activeNoteDismissedPath = null;
		this.renderContextChips();
		this.renderEmptyState();
	}

	autoResizeInput(): void {
		this.inputEl.style.height = 'auto';
		this.inputEl.style.height = `${Math.min(this.inputEl.scrollHeight, 160)}px`;
	}

	async handleSend(): Promise<void> {
		const text = this.inputEl.value.trim();
		if (!text || this.sending) return;

		if (!this.plugin.settings.model) {
			await this.loadModelList(); // Ollama may have started after this panel was opened
		}
		if (!this.plugin.settings.model) {
			new Notice('Local Copilot: no model available — is Ollama running?');
			return;
		}

		this.inputEl.value = '';
		this.autoResizeInput();
		this.clearTrailingError();

		if (this.messagesEl.querySelector('.lc-empty')) this.messagesEl.empty();

		this.appendUserTurn(text);
		await this.runAssistantTurn();
	}

	// Removes a leftover failed-attempt bubble (which was never added to history)
	// before starting a fresh send/edit/regenerate, so it doesn't linger stale.
	clearTrailingError(): void {
		const last = this.messagesEl.lastElementChild;
		if (last?.classList.contains('lc-bubble-error')) last.remove();
	}

	appendUserTurn(text: string): void {
		const index = this.history.length;
		this.history.push({ role: 'user', content: text });
		this.renderUserBubble(text, index);
	}

	renderUserBubble(text: string, index: number): void {
		const bubble = this.messagesEl.createDiv({ cls: 'lc-bubble lc-bubble-user' });
		bubble.dataset.msgIndex = String(index);
		const content = bubble.createDiv({ cls: 'lc-bubble-content' });
		MarkdownRenderer.render(this.app, text, content, '', this);
		this.addBubbleActions(bubble, index, 'user');
		this.messagesEl.scrollTo({ top: this.messagesEl.scrollHeight });
	}

	// Streams a fresh assistant reply based on whatever this.history currently
	// holds — shared by normal sends, post-edit resends, and regeneration.
	async runAssistantTurn(): Promise<void> {
		this.sending = true;
		this.sendBtn.disabled = true;

		const index = this.history.length;
		const bubble = this.messagesEl.createDiv({ cls: 'lc-bubble lc-bubble-assistant lc-bubble-pending' });
		const content = bubble.createDiv({ cls: 'lc-bubble-content' });
		this.messagesEl.scrollTo({ top: this.messagesEl.scrollHeight });

		try {
			const messages = await this.buildMessages();
			let lastRender = 0;
			const reply = await streamOllamaChat(this.plugin.settings.ollamaUrl, this.plugin.settings.model, messages, (partial) => {
				const now = Date.now();
				if (now - lastRender < 60) return; // light throttle so streaming doesn't thrash the DOM
				lastRender = now;
				content.empty();
				MarkdownRenderer.render(this.app, partial, content, '', this);
				this.messagesEl.scrollTo({ top: this.messagesEl.scrollHeight });
			});
			content.empty();
			await MarkdownRenderer.render(this.app, reply, content, '', this);
			this.history.push({ role: 'assistant', content: reply });
			bubble.dataset.msgIndex = String(index);
			this.addBubbleActions(bubble, index, 'assistant');
		} catch (e) {
			console.error('Local Copilot: send failed:', e);
			bubble.addClass('lc-bubble-error');
			content.empty();
			await MarkdownRenderer.render(this.app, `⚠️ ${e}`, content, '', this);
		} finally {
			bubble.removeClass('lc-bubble-pending');
			this.sending = false;
			this.sendBtn.disabled = false;
		}
	}

	addBubbleActions(bubble: HTMLDivElement, index: number, role: 'user' | 'assistant'): void {
		const actions = bubble.createDiv({ cls: 'lc-bubble-actions' });

		const copyBtn = actions.createEl('button', { cls: 'lc-bubble-action-btn', text: '📋', attr: { 'aria-label': 'Copy' } });
		copyBtn.addEventListener('click', async () => {
			await navigator.clipboard.writeText(this.history[index]?.content ?? '');
			copyBtn.setText('✓');
			window.setTimeout(() => copyBtn.setText('📋'), 1200);
		});

		if (role === 'user') {
			const editBtn = actions.createEl('button', { cls: 'lc-bubble-action-btn', text: '✎', attr: { 'aria-label': 'Edit' } });
			editBtn.addEventListener('click', () => this.beginEditMessage(bubble, index));
		} else {
			const regenBtn = actions.createEl('button', { cls: 'lc-bubble-action-btn', text: '⟳', attr: { 'aria-label': 'Regenerate' } });
			regenBtn.addEventListener('click', () => this.regenerateResponse(index));
		}
	}

	beginEditMessage(bubble: HTMLDivElement, index: number): void {
		if (this.sending) return;
		const original = this.history[index]?.content ?? '';
		const content = bubble.querySelector('.lc-bubble-content') as HTMLElement;
		content.empty();
		bubble.addClass('lc-bubble-editing');

		const textarea = content.createEl('textarea', { cls: 'lc-bubble-edit-input' });
		textarea.value = original;

		const controls = content.createDiv({ cls: 'lc-bubble-edit-controls' });
		const cancelBtn = controls.createEl('button', { text: 'Cancel' });
		const saveBtn = controls.createEl('button', { cls: 'mod-cta', text: 'Save & resend' });

		cancelBtn.addEventListener('click', () => {
			bubble.removeClass('lc-bubble-editing');
			content.empty();
			MarkdownRenderer.render(this.app, original, content, '', this);
		});
		saveBtn.addEventListener('click', () => this.commitEdit(index, textarea.value.trim()));

		textarea.focus();
		textarea.setSelectionRange(textarea.value.length, textarea.value.length);
	}

	// Truncates history (and the matching bubbles) from the edited message onward,
	// then resends with the new text — same as ChatGPT/Copilot's "edit and resend".
	async commitEdit(index: number, newText: string): Promise<void> {
		if (!newText || this.sending) return;

		this.history = this.history.slice(0, index);
		this.messagesEl.querySelectorAll('.lc-bubble').forEach((el) => {
			const idxAttr = (el as HTMLElement).dataset.msgIndex;
			if (idxAttr !== undefined && Number(idxAttr) >= index) el.remove();
		});

		this.appendUserTurn(newText);
		await this.runAssistantTurn();
	}

	// Drops this assistant reply and re-runs the same request for a fresh one.
	async regenerateResponse(index: number): Promise<void> {
		if (this.sending) return;
		this.clearTrailingError();
		this.messagesEl.querySelector(`.lc-bubble[data-msg-index="${index}"]`)?.remove();
		this.history = this.history.slice(0, index);
		await this.runAssistantTurn();
	}

	async buildMessages(): Promise<{ role: string; content: string }[]> {
		const messages: { role: string; content: string }[] = [{ role: 'system', content: this.plugin.settings.systemPrompt }];

		if (this.contextIncluded) {
			const file = this.app.workspace.getActiveFile();
			if (file instanceof TFile) {
				const content = await this.app.vault.read(file);
				messages.push({
					role: 'system',
					content: `The user currently has the note "${file.basename}" open. Its content:\n\n${content}`,
				});
			}
		}

		for (const file of this.additionalContextFiles) {
			const content = await this.app.vault.read(file);
			messages.push({
				role: 'system',
				content: `The user added the note "${file.basename}" as extra context. Its content:\n\n${content}`,
			});
		}

		for (const turn of this.history) {
			messages.push({ role: turn.role, content: turn.content });
		}
		return messages;
	}

}

export default class LocalCopilotPlugin extends Plugin {
	settings: LocalCopilotSettings = DEFAULT_SETTINGS;

	async onload(): Promise<void> {
		await this.loadSettings();

		this.registerView(VIEW_TYPE, (leaf) => new LocalCopilotView(leaf, this));

		this.addRibbonIcon('bot', 'Open Local Copilot', () => {
			this.activateView();
		});

		this.addCommand({
			id: 'open-local-copilot',
			name: 'Open Local Copilot',
			callback: () => this.activateView(),
		});

		this.addSettingTab(new LocalCopilotSettingTab(this.app, this));
	}

	onunload(): void {
		this.app.workspace.detachLeavesOfType(VIEW_TYPE);
	}

	async activateView(): Promise<void> {
		const { workspace } = this.app;
		let leaf = workspace.getLeavesOfType(VIEW_TYPE)[0];
		if (!leaf) {
			leaf = workspace.getRightLeaf(false)!;
			await leaf.setViewState({ type: VIEW_TYPE, active: true });
		}
		workspace.revealLeaf(leaf);
	}

	async loadSettings(): Promise<void> {
		this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
	}

	async saveSettings(): Promise<void> {
		await this.saveData(this.settings);
	}
}

class LocalCopilotSettingTab extends PluginSettingTab {
	plugin: LocalCopilotPlugin;

	constructor(app: App, plugin: LocalCopilotPlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	display(): void {
		const { containerEl } = this;
		containerEl.empty();

		new Setting(containerEl)
			.setName('Ollama server URL')
			.setDesc('Where your local Ollama server is running.')
			.addText((text) =>
				text
					.setPlaceholder(DEFAULT_SETTINGS.ollamaUrl)
					.setValue(this.plugin.settings.ollamaUrl)
					.onChange(async (value) => {
						this.plugin.settings.ollamaUrl = value.trim() || DEFAULT_SETTINGS.ollamaUrl;
						await this.plugin.saveSettings();
					})
			);

		new Setting(containerEl)
			.setName('Include active note as context')
			.setDesc('Automatically send the currently open note\'s content along with each message (shown as a dismissible chip in the chat).')
			.addToggle((toggle) =>
				toggle.setValue(this.plugin.settings.includeActiveNote).onChange(async (value) => {
					this.plugin.settings.includeActiveNote = value;
					await this.plugin.saveSettings();
				})
			);

		new Setting(containerEl)
			.setName('System prompt')
			.setDesc('Sent as the system message on every conversation.')
			.addTextArea((text) => {
				text.inputEl.rows = 4;
				text
					.setValue(this.plugin.settings.systemPrompt)
					.onChange(async (value) => {
						this.plugin.settings.systemPrompt = value || DEFAULT_SYSTEM_PROMPT;
						await this.plugin.saveSettings();
					});
			});

		new Setting(containerEl)
			.setName('Save chats to folder')
			.setDesc('Where the 💾 button saves the current conversation as a note. Created automatically if it doesn\'t exist.')
			.addText((text) =>
				text
					.setPlaceholder(DEFAULT_SETTINGS.chatSaveFolder)
					.setValue(this.plugin.settings.chatSaveFolder)
					.onChange(async (value) => {
						this.plugin.settings.chatSaveFolder = value.trim() || DEFAULT_SETTINGS.chatSaveFolder;
						await this.plugin.saveSettings();
					})
			);
	}
}
