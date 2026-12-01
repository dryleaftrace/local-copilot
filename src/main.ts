import {
	App,
	Editor,
	ItemView,
	MarkdownRenderer,
	MarkdownView,
	Notice,
	Plugin,
	PluginSettingTab,
	Setting,
	TFile,
	TFolder,
	WorkspaceLeaf,
	moment as obsidianMoment,
	normalizePath,
	requestUrl,
	requireApiVersion,
	setIcon,
} from 'obsidian';
import type { SettingDefinitionItem } from 'obsidian';
import { renderDefinitions } from './settings-compat';

// Obsidian bundles moment.js. Its types live in a package Comes doesn't list
// (the directory's checker bans listing moment), so the few methods used here
// are typed locally instead.
interface Moment {
	subtract(amount: number, unit: string): Moment;
	isSame(other: Moment, unit?: string): boolean;
	isAfter(other: Moment, unit?: string): boolean;
	format(format?: string): string;
}
const moment = obsidianMoment as unknown as (input?: number) => Moment;

const VIEW_TYPE = 'comes-view';
// Saved chats end with a hidden block holding the chat as data. Chats saved
// before the rename to Comes use the old marker, which is still read.
const DATA_MARKER = 'comes-data:';
const OLD_DATA_MARKER = 'local-copilot-data:';
const DEFAULT_SYSTEM_PROMPT =
	'You are a helpful assistant running locally via Ollama inside Obsidian. Answer concisely. Use Markdown formatting.';
const VAULT_INSTRUCTIONS =
	'Answer the question using the excerpts from the user\'s notes below. When you use a note, cite it as a wikilink, e.g. [[Note name]]. ' +
	'If the excerpts don\'t contain the answer, say so plainly instead of guessing.';

// ---------- Settings ----------

interface CustomPrompt {
	name: string;
	prompt: string;
}

type ChatMode = 'chat' | 'vault';

interface LocalCopilotSettings {
	ollamaUrl: string;
	model: string;
	systemPrompt: string;
	includeActiveNote: boolean;
	chatSaveFolder: string;
	autosaveChats: boolean;
	temperature: number;
	contextWindow: number;
	mode: ChatMode;
	embeddingModel: string;
	vaultResults: number;
	excludedFolders: string[];
	customPrompts: CustomPrompt[];
}

const DEFAULT_PROMPTS: CustomPrompt[] = [
	{ name: 'Summarize', prompt: 'Summarize {selection} in a few tight bullet points.' },
	{ name: 'Explain', prompt: 'Explain {selection} simply, as if I were learning it for the first time.' },
	{
		name: 'Fix grammar',
		prompt: 'Fix the grammar and spelling in {selection}. Keep my wording and voice; change only what is wrong. Reply with the corrected text only.',
	},
	{
		name: 'Make shorter',
		prompt: 'Rewrite {selection} to about half its length without losing anything important. Reply with the rewritten text only.',
	},
	{ name: 'Quiz me', prompt: 'Write five questions that test whether I really understood {selection}. Don\'t give the answers yet.' },
];

const DEFAULT_SETTINGS: LocalCopilotSettings = {
	ollamaUrl: 'http://localhost:11434',
	model: '',
	systemPrompt: DEFAULT_SYSTEM_PROMPT,
	includeActiveNote: true,
	chatSaveFolder: 'Comes chats',
	autosaveChats: true,
	temperature: 0.7,
	contextWindow: 8192,
	mode: 'chat',
	embeddingModel: 'nomic-embed-text',
	vaultResults: 6,
	excludedFolders: [],
	customPrompts: DEFAULT_PROMPTS,
};

// ---------- Chat data ----------

interface ChatMessage {
	role: 'user' | 'assistant';
	content: string;
	sources?: string[]; // vault paths used to answer (Vault mode)
	stopped?: boolean;
}

interface SavedChat {
	version: 1;
	created: number;
	model: string;
	messages: ChatMessage[];
}

interface SelectionContext {
	text: string;
	sourceName: string;
}

// ---------- Small helpers ----------

function bytesToB64(bytes: Uint8Array): string {
	let s = '';
	for (let i = 0; i < bytes.length; i += 0x8000) {
		s += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + 0x8000)));
	}
	return btoa(s);
}

function b64ToBytes(b64: string): Uint8Array {
	const bin = atob(b64);
	const out = new Uint8Array(bin.length);
	for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
	return out;
}

function textToB64(text: string): string {
	return bytesToB64(new TextEncoder().encode(text));
}

function b64ToText(b64: string): string {
	return new TextDecoder().decode(b64ToBytes(b64));
}

function vecToB64(v: Float32Array): string {
	return bytesToB64(new Uint8Array(v.buffer, v.byteOffset, v.byteLength));
}

function b64ToVec(b64: string): Float32Array {
	const bytes = b64ToBytes(b64);
	return new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4);
}

function normalize(v: number[]): Float32Array {
	let sum = 0;
	for (const x of v) sum += x * x;
	const len = Math.sqrt(sum) || 1;
	const out = new Float32Array(v.length);
	for (let i = 0; i < v.length; i++) out[i] = v[i] / len;
	return out;
}

function dot(a: Float32Array, b: Float32Array): number {
	let s = 0;
	const n = Math.min(a.length, b.length);
	for (let i = 0; i < n; i++) s += a[i] * b[i];
	return s;
}

function icon(el: HTMLElement, name: string): HTMLElement {
	setIcon(el, name);
	return el;
}

function iconButton(parent: HTMLElement, iconName: string, label: string, cls = ''): HTMLButtonElement {
	const btn = parent.createEl('button', { cls: `lc-icon-btn clickable-icon ${cls}`.trim(), attr: { 'aria-label': label } });
	setIcon(btn, iconName);
	return btn;
}

function isAbortError(e: unknown): boolean {
	if (e instanceof DOMException) return e.name === 'AbortError';
	return typeof e === 'object' && e !== null && (e as { name?: unknown }).name === 'AbortError';
}

// ---------- Ollama ----------

// The parts of Ollama's replies this plugin reads.
interface OllamaTags {
	models?: { name: string }[];
}
interface OllamaChatChunk {
	error?: string;
	message?: { content?: string };
}
interface OllamaEmbedReply {
	embeddings?: number[][];
}

// The model list and embeddings go through Obsidian's requestUrl. Chat
// replies use fetch, because only fetch can stream a reply as it's written.
async function fetchOllamaModels(baseUrl: string): Promise<string[]> {
	const res = await requestUrl({ url: `${baseUrl}/api/tags`, throw: false });
	if (res.status >= 400) throw new Error(`Ollama error (${res.status})`);
	const data = res.json as OllamaTags;
	return (data.models ?? []).map((m) => m.name);
}

// Streams an Ollama /api/chat response (newline-delimited JSON chunks),
// calling onChunk with the accumulated text so far after each token.
async function streamOllamaChat(
	baseUrl: string,
	body: Record<string, unknown>,
	signal: AbortSignal,
	onChunk: (fullText: string) => void
): Promise<string> {
	const res = await fetch(`${baseUrl}/api/chat`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ ...body, stream: true }),
		signal,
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
			const obj = JSON.parse(line) as OllamaChatChunk;
			if (obj.error) throw new Error(obj.error);
			if (obj.message?.content) {
				full += obj.message.content;
				onChunk(full);
			}
		}
	}
	return full;
}

async function ollamaEmbed(baseUrl: string, model: string, inputs: string[]): Promise<number[][]> {
	const res = await requestUrl({
		url: `${baseUrl}/api/embed`,
		method: 'POST',
		contentType: 'application/json',
		body: JSON.stringify({ model, input: inputs, truncate: true }),
		throw: false,
	});
	if (res.status >= 400) {
		const detail = res.text ?? '';
		if (res.status === 404 || /not found/i.test(detail)) {
			throw new Error(
				`The embedding model "${model}" isn't installed. In Terminal run: ollama pull ${model}`
			);
		}
		throw new Error(`Ollama embedding error (${res.status})${detail ? ` — ${detail}` : ''}`);
	}
	const data = res.json as OllamaEmbedReply;
	return data.embeddings ?? [];
}

// ---------- Vault index (for Vault mode) ----------

interface Chunk {
	path: string;
	heading: string;
	text: string;
	vec: Float32Array;
}

interface StoredFile {
	mtime: number;
	chunks: { heading: string; text: string; vec: string }[];
}

interface StoredIndex {
	version: 1;
	model: string;
	files: Record<string, StoredFile>;
}

interface IndexProgress {
	done: number;
	total: number;
}

// Splits a note into heading-scoped passages of roughly 1,200 characters, so a
// search can land on the paragraph that matters instead of the whole note.
function chunkMarkdown(raw: string): { heading: string; text: string }[] {
	const text = raw.replace(/^---\n[\s\S]*?\n---\n?/, '').replace(/%%[\s\S]*?%%/g, '');
	const out: { heading: string; text: string }[] = [];
	let heading = '';
	let buf: string[] = [];
	let size = 0;

	const flush = () => {
		const body = buf.join('\n').trim();
		if (body.length > 20) out.push({ heading, text: body });
		buf = [];
		size = 0;
	};

	for (const line of text.split('\n')) {
		const h = /^(#{1,6})\s+(.*)$/.exec(line);
		if (h) {
			flush();
			heading = h[2].trim();
			continue;
		}
		if (size + line.length > 1200 && size > 0 && line.trim() === '') {
			flush();
			continue;
		}
		buf.push(line);
		size += line.length + 1;
		if (size > 2000) flush(); // one giant paragraph: cut it anyway
	}
	flush();
	return out;
}

class VaultIndex {
	plugin: LocalCopilotPlugin;
	chunks: Chunk[] = [];
	stored: StoredIndex | null = null;
	loaded = false;
	running: Promise<IndexProgress> | null = null;

	constructor(plugin: LocalCopilotPlugin) {
		this.plugin = plugin;
	}

	get path(): string {
		return normalizePath(`${this.plugin.manifest.dir}/vault-index.json`);
	}

	get app(): App {
		return this.plugin.app;
	}

	get fileCount(): number {
		return this.stored ? Object.keys(this.stored.files).length : 0;
	}

	isExcluded(path: string): boolean {
		const p = path.toLowerCase();
		const folders = [this.plugin.settings.chatSaveFolder, ...this.plugin.settings.excludedFolders]
			.map((f) => normalizePath(f.trim()).toLowerCase())
			.filter((f) => f && f !== '/');
		return folders.some((f) => p === f || p.startsWith(`${f}/`));
	}

	async load(): Promise<void> {
		if (this.loaded) return;
		this.loaded = true;
		try {
			if (await this.app.vault.adapter.exists(this.path)) {
				const parsed = JSON.parse(await this.app.vault.adapter.read(this.path)) as StoredIndex;
				if (parsed.version === 1) this.stored = parsed;
			}
		} catch (e) {
			console.error('Comes:could not read the vault index, starting fresh:', e);
			this.stored = null;
		}
		this.rebuildChunkCache();
	}

	rebuildChunkCache(): void {
		this.chunks = [];
		if (!this.stored) return;
		for (const [path, file] of Object.entries(this.stored.files)) {
			for (const c of file.chunks) {
				this.chunks.push({ path, heading: c.heading, text: c.text, vec: b64ToVec(c.vec) });
			}
		}
	}

	async save(): Promise<void> {
		if (this.stored) await this.app.vault.adapter.write(this.path, JSON.stringify(this.stored));
	}

	async clear(): Promise<void> {
		this.stored = null;
		this.chunks = [];
		if (await this.app.vault.adapter.exists(this.path)) await this.app.vault.adapter.remove(this.path);
	}

	docPrefix(): string {
		return /nomic/i.test(this.plugin.settings.embeddingModel) ? 'search_document: ' : '';
	}

	queryPrefix(): string {
		return /nomic/i.test(this.plugin.settings.embeddingModel) ? 'search_query: ' : '';
	}

	// Brings the index up to date: embeds new or changed notes, drops deleted
	// and excluded ones. Only changed notes cost anything, so it runs before
	// every Vault-mode question.
	update(onProgress?: (p: IndexProgress) => void): Promise<IndexProgress> {
		if (!this.running) {
			this.running = this.doUpdate(onProgress).finally(() => {
				this.running = null;
			});
		}
		return this.running;
	}

	private async doUpdate(onProgress?: (p: IndexProgress) => void): Promise<IndexProgress> {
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

		const todo = files.filter((f) => stored.files[f.path]?.mtime !== f.stat.mtime);
		const progress = { done: 0, total: todo.length };
		onProgress?.(progress);

		let sinceSave = 0;
		for (const file of todo) {
			const pieces = chunkMarkdown(await this.app.vault.cachedRead(file));
			const entry: StoredFile = { mtime: file.stat.mtime, chunks: [] };
			for (let i = 0; i < pieces.length; i += 32) {
				const batch = pieces.slice(i, i + 32);
				const vecs = await ollamaEmbed(
					settings.ollamaUrl,
					settings.embeddingModel,
					batch.map((p) => `${this.docPrefix()}${file.basename}${p.heading ? ` › ${p.heading}` : ''}\n${p.text}`)
				);
				batch.forEach((p, j) => {
					if (vecs[j]) entry.chunks.push({ heading: p.heading, text: p.text, vec: vecToB64(normalize(vecs[j])) });
				});
			}
			stored.files[file.path] = entry;
			changed = true;
			progress.done++;
			onProgress?.(progress);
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

	async search(query: string, k: number): Promise<Chunk[]> {
		const { settings } = this.plugin;
		const [q] = await ollamaEmbed(settings.ollamaUrl, settings.embeddingModel, [`${this.queryPrefix()}${query}`]);
		if (!q) return [];
		const qv = normalize(q);
		const scored = this.chunks
			.filter((c) => !this.isExcluded(c.path))
			.map((c) => ({ c, score: dot(qv, c.vec) }))
			.sort((a, b) => b.score - a.score);

		// At most two passages per note, so one long note can't crowd out the rest.
		const perFile = new Map<string, number>();
		const out: Chunk[] = [];
		for (const { c } of scored) {
			const n = perFile.get(c.path) ?? 0;
			if (n >= 2) continue;
			perFile.set(c.path, n + 1);
			out.push(c);
			if (out.length >= k) break;
		}
		return out;
	}
}

// ---------- Popup items (@ mentions, / prompts, note picker) ----------

interface PopupItem {
	icon: string;
	label: string;
	detail?: string;
	onSelect: () => void;
}

type PopupKind = 'mention' | 'slash' | 'picker';

// ---------- The chat view ----------

class LocalCopilotView extends ItemView {
	plugin: LocalCopilotPlugin;
	history: ChatMessage[] = [];
	chatFile: TFile | null = null;
	chatCreated = Date.now();

	sending = false;
	abortController: AbortController | null = null;
	ollamaPollTimer: number | null = null;
	availableModels: string[] = [];

	additionalContextFiles: TFile[] = [];
	activeNoteDismissedPath: string | null = null;
	// Set when you add the current note by hand, so it follows whatever note
	// is open even with "Include the current note" off in settings.
	activeNoteRequested = false;
	selectionContext: SelectionContext | null = null;

	popupKind: PopupKind | null = null;
	popupStartIndex = -1;
	popupItems: PopupItem[] = [];
	popupSelected = 0;

	rootEl!: HTMLElement;
	modelSelectEl!: HTMLSelectElement;
	modeButtons: Partial<Record<ChatMode, HTMLButtonElement>> = {};
	historyPanelEl!: HTMLDivElement;
	historyOpen = false;
	messagesEl!: HTMLDivElement;
	composerEl!: HTMLDivElement;
	chipsEl!: HTMLDivElement;
	popupEl!: HTMLDivElement;
	popupListEl!: HTMLDivElement;
	inputEl!: HTMLTextAreaElement;
	sendBtn!: HTMLButtonElement;

	constructor(leaf: WorkspaceLeaf, plugin: LocalCopilotPlugin) {
		super(leaf);
		this.plugin = plugin;
	}

	getViewType(): string {
		return VIEW_TYPE;
	}

	getDisplayText(): string {
		return 'Comes';
	}

	getIcon(): string {
		return 'bot';
	}

	get settings(): LocalCopilotSettings {
		return this.plugin.settings;
	}

	async onOpen(): Promise<void> {
		const container = this.containerEl.children[1] as HTMLElement;
		container.empty();
		container.addClass('lc-container');
		this.rootEl = container;

		// Header
		const header = container.createDiv({ cls: 'lc-header' });
		const brand = header.createDiv({ cls: 'lc-brand' });
		icon(brand.createSpan({ cls: 'lc-brand-icon' }), 'bot');
		brand.createSpan({ cls: 'lc-title', text: 'Comes' });
		const actions = header.createDiv({ cls: 'lc-header-actions' });
		iconButton(actions, 'square-pen', 'New chat').addEventListener('click', () => this.startNewChat());
		iconButton(actions, 'history', 'Chat history').addEventListener('click', () => this.toggleHistory());
		iconButton(actions, 'file-down', 'Save chat as a note and open it').addEventListener('click', () =>
			void this.saveChatAndOpen()
		);

		// Body: messages + history panel overlay
		const body = container.createDiv({ cls: 'lc-body' });
		this.messagesEl = body.createDiv({ cls: 'lc-messages' });
		this.messagesEl.addEventListener('click', (e) => this.handleMessageLinkClick(e));
		this.historyPanelEl = body.createDiv({ cls: 'lc-history-panel' });

		// Composer
		this.composerEl = container.createDiv({ cls: 'lc-composer' });
		this.popupEl = this.composerEl.createDiv({ cls: 'lc-popup' });
		this.chipsEl = this.composerEl.createDiv({ cls: 'lc-chips' });
		this.inputEl = this.composerEl.createEl('textarea', {
			cls: 'lc-input',
			attr: { placeholder: 'Ask anything…  @ adds a note, / runs a prompt', rows: '1' },
		});
		this.inputEl.addEventListener('keydown', (e: KeyboardEvent) => this.handleInputKeydown(e));
		this.inputEl.addEventListener('input', () => {
			this.autoResizeInput();
			this.updateInlinePopup();
		});
		this.inputEl.addEventListener('blur', () => {
			window.setTimeout(() => {
				if (this.popupKind !== 'picker') this.closePopup();
			}, 120);
		});

		const toolbar = this.composerEl.createDiv({ cls: 'lc-toolbar' });
		const left = toolbar.createDiv({ cls: 'lc-toolbar-left' });
		iconButton(left, 'at-sign', 'Add a note as context').addEventListener('click', () => this.openNotePicker());

		const modeSwitch = left.createDiv({ cls: 'lc-mode-switch' });
		(['chat', 'vault'] as ChatMode[]).forEach((mode) => {
			const btn = modeSwitch.createEl('button', {
				cls: 'lc-mode-btn',
				text: mode === 'chat' ? 'Chat' : 'Vault',
				attr: { 'aria-label': mode === 'chat' ? 'Chat with the model' : 'Answer from your whole vault' },
			});
			btn.addEventListener('click', () => void this.setMode(mode));
			this.modeButtons[mode] = btn;
		});

		const modelWrap = left.createDiv({ cls: 'lc-model-wrap' });
		this.modelSelectEl = modelWrap.createEl('select', { cls: 'lc-model-select' });
		this.modelSelectEl.addEventListener('change', () => void (async () => {
			this.settings.model = this.modelSelectEl.value;
			await this.plugin.saveSettings();
			if (this.history.length === 0) this.renderEmptyState();
		})());

		this.sendBtn = toolbar.createEl('button', { cls: 'lc-send-btn', attr: { 'aria-label': 'Send' } });
		setIcon(this.sendBtn, 'arrow-up');
		this.sendBtn.addEventListener('click', () => {
			if (this.sending) this.stopGenerating();
			else void this.handleSend();
		});

		this.registerEvent(this.app.workspace.on('active-leaf-change', () => this.renderChips()));
		this.registerEvent(this.app.workspace.on('file-open', () => this.renderChips()));

		this.refreshModeButtons();
		this.renderChips();
		this.renderEmptyState();
		void this.loadModelList();
		this.inputEl.focus();
	}

	async onClose(): Promise<void> {
		this.stopOllamaPolling();
		this.abortController?.abort();
	}

	// ---------- Mode ----------

	async setMode(mode: ChatMode): Promise<void> {
		this.settings.mode = mode;
		await this.plugin.saveSettings();
		this.refreshModeButtons();
		if (this.history.length === 0) this.renderEmptyState();
	}

	refreshModeButtons(): void {
		for (const [mode, btn] of Object.entries(this.modeButtons)) {
			btn?.toggleClass('is-active', mode === this.settings.mode);
		}
		this.composerEl.toggleClass('lc-vault-mode', this.settings.mode === 'vault');
	}

	// ---------- Empty state ----------

	renderEmptyState(): void {
		this.messagesEl.empty();
		const wrap = this.messagesEl.createDiv({ cls: 'lc-empty-state' });
		icon(wrap.createDiv({ cls: 'lc-empty-icon' }), this.settings.mode === 'vault' ? 'library' : 'bot');
		wrap.createDiv({
			cls: 'lc-empty-title',
			text: this.settings.mode === 'vault' ? 'Ask your vault' : 'How can I help?',
		});
		const model = this.settings.model || 'your local model';
		wrap.createDiv({
			cls: 'lc-empty-sub',
			text:
				this.settings.mode === 'vault'
					? `Finds the notes that answer your question and hands them to ${model}. Nothing leaves this computer.`
					: `Running ${model} through Ollama. Nothing leaves this computer.`,
		});

		if (this.settings.mode === 'vault') {
			const status = wrap.createDiv({ cls: 'lc-index-status' });
			void this.plugin.index.load().then(() => {
				const n = this.plugin.index.fileCount;
				status.setText(
					n > 0
						? `${n} notes indexed. New and changed notes are picked up automatically.`
						: 'Not indexed yet. The first question builds the index, which can take a few minutes.'
				);
			});
		}

		const suggestions = wrap.createDiv({ cls: 'lc-suggestions' });
		for (const p of this.settings.customPrompts.slice(0, 4)) {
			const s = suggestions.createEl('button', { cls: 'lc-suggestion' });
			icon(s.createSpan({ cls: 'lc-suggestion-icon' }), 'sparkles');
			s.createSpan({ text: p.name });
			s.addEventListener('click', () => this.applyPrompt(p, -1));
		}
	}

	// ---------- Context chips ----------

	// The note open in the editor, even while the chat panel has focus.
	get currentNote(): TFile | null {
		const f = this.app.workspace.getActiveFile() ?? this.plugin.getMarkdownView()?.file ?? null;
		return f instanceof TFile && f.extension === 'md' ? f : null;
	}

	get activeNoteInContext(): TFile | null {
		const f = this.currentNote;
		if (f && (this.settings.includeActiveNote || this.activeNoteRequested) && f.path !== this.activeNoteDismissedPath) return f;
		return null;
	}

	// Puts the open note back in the chat: undoes a dismissed chip, or turns
	// it on for this chat if the setting is off. It then follows the open note.
	addActiveNote(): boolean {
		const f = this.currentNote;
		if (!f) {
			new Notice('Open a note first.');
			return false;
		}
		this.activeNoteRequested = true;
		this.activeNoteDismissedPath = null;
		this.additionalContextFiles = this.additionalContextFiles.filter((x) => x.path !== f.path);
		this.renderChips();
		return true;
	}

	renderChips(): void {
		if (!this.chipsEl) return;
		this.chipsEl.empty();

		const active = this.activeNoteInContext;
		if (active) {
			this.renderChip('file-text', active.basename, 'Current note', () => {
				this.activeNoteDismissedPath = active.path;
				this.renderChips();
			}, true);
		} else {
			const open = this.currentNote;
			if (open && !this.additionalContextFiles.some((f) => f.path === open.path)) {
				const add = this.chipsEl.createDiv({ cls: 'lc-chip lc-chip-add', attr: { 'aria-label': 'Add the current note to the chat' } });
				icon(add.createSpan({ cls: 'lc-chip-icon' }), 'plus');
				add.createSpan({ cls: 'lc-chip-label', text: open.basename });
				add.addEventListener('click', () => {
					this.addActiveNote();
					this.inputEl.focus();
				});
			}
		}
		for (const file of this.additionalContextFiles) {
			this.renderChip('file-text', file.basename, file.path, () => {
				this.additionalContextFiles = this.additionalContextFiles.filter((f) => f.path !== file.path);
				this.renderChips();
			});
		}
		if (this.selectionContext) {
			const words = this.selectionContext.text.trim().split(/\s+/).length;
			this.renderChip('text-select', `Selection · ${words} words`, `From ${this.selectionContext.sourceName}`, () => {
				this.selectionContext = null;
				this.renderChips();
			});
		}
		this.chipsEl.toggleClass('is-empty', this.chipsEl.childElementCount === 0);
	}

	renderChip(iconName: string, label: string, tooltip: string, onDismiss: () => void, isCurrent = false): void {
		const chip = this.chipsEl.createDiv({ cls: 'lc-chip', attr: { 'aria-label': tooltip } });
		if (isCurrent) chip.addClass('lc-chip-current');
		icon(chip.createSpan({ cls: 'lc-chip-icon' }), iconName);
		chip.createSpan({ cls: 'lc-chip-label', text: label });
		const x = chip.createSpan({ cls: 'lc-chip-dismiss', attr: { 'aria-label': 'Remove' } });
		setIcon(x, 'x');
		x.addEventListener('click', onDismiss);
	}

	addSelectionContext(text: string, sourceName: string): void {
		this.selectionContext = { text, sourceName };
		this.renderChips();
		this.inputEl.focus();
	}

	// Grabs the selection from the note you were last in, if there is one.
	captureEditorSelection(): boolean {
		const view = this.plugin.getMarkdownView();
		const text = view?.editor.getSelection() ?? '';
		if (!view || !text.trim()) return false;
		this.addSelectionContext(text, view.file?.basename ?? 'the note');
		return true;
	}

	// ---------- Popups: @ mention, / prompts, note picker ----------

	handleInputKeydown(e: KeyboardEvent): void {
		if (this.popupKind && this.popupItems.length > 0) {
			if (e.key === 'ArrowDown') {
				e.preventDefault();
				this.popupSelected = (this.popupSelected + 1) % this.popupItems.length;
				this.renderPopupList();
				return;
			}
			if (e.key === 'ArrowUp') {
				e.preventDefault();
				this.popupSelected = (this.popupSelected - 1 + this.popupItems.length) % this.popupItems.length;
				this.renderPopupList();
				return;
			}
			if (e.key === 'Enter' || e.key === 'Tab') {
				e.preventDefault();
				this.popupItems[this.popupSelected]?.onSelect();
				return;
			}
		}
		if (e.key === 'Escape') {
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
		if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
			e.preventDefault();
			void this.handleSend();
		}
	}

	updateInlinePopup(): void {
		const value = this.inputEl.value;
		const cursor = this.inputEl.selectionStart ?? value.length;
		const upto = value.slice(0, cursor);

		// "/" at the very start of the message → saved prompts
		const slash = /^\/([^\s/]*)$/.exec(upto);
		if (slash) {
			this.popupKind = 'slash';
			this.popupStartIndex = 0;
			this.setPopupItems(this.slashItems(slash[1]));
			return;
		}

		// "@" after a space (or at the start) → note mention
		const at = upto.lastIndexOf('@');
		if (at !== -1) {
			const query = upto.slice(at + 1);
			const before = at > 0 ? upto[at - 1] : ' ';
			if (!query.includes('\n') && query.length <= 60 && /\s/.test(before)) {
				this.popupKind = 'mention';
				this.popupStartIndex = at;
				this.setPopupItems(this.noteItems(query));
				return;
			}
		}
		if (this.popupKind !== 'picker') this.closePopup();
	}

	slashItems(query: string): PopupItem[] {
		const q = query.toLowerCase();
		return this.settings.customPrompts
			.filter((p) => p.name.toLowerCase().includes(q))
			.map((p) => ({
				icon: 'sparkles',
				label: p.name,
				detail: p.prompt.replace(/\{selection\}/g, '…'),
				onSelect: () => this.applyPrompt(p, 0),
			}));
	}

	noteItems(query: string): PopupItem[] {
		const q = query.toLowerCase();
		const items: PopupItem[] = [];
		// The open note comes first, so you never have to search for it.
		const open = this.currentNote;
		if (open && !this.activeNoteInContext && (!q || 'current note'.includes(q) || open.basename.toLowerCase().includes(q))) {
			items.push({
				icon: 'file-check',
				label: `Current note · ${open.basename}`,
				detail: 'Follows whichever note you have open',
				onSelect: () => {
					this.removeTrigger();
					this.closePopup();
					this.addActiveNote();
					this.autoResizeInput();
					this.inputEl.focus();
				},
			});
		}
		return items.concat(this.app.vault
			.getMarkdownFiles()
			.filter((f) => f.basename.toLowerCase().includes(q))
			.sort((a, b) => {
				const aStarts = a.basename.toLowerCase().startsWith(q) ? 0 : 1;
				const bStarts = b.basename.toLowerCase().startsWith(q) ? 0 : 1;
				return aStarts - bStarts || b.stat.mtime - a.stat.mtime;
			})
			.filter((f) => f.path !== open?.path) // shown above, or already in the chat
			.slice(0, 8)
			.map((f) => ({
				icon: 'file-text',
				label: f.basename,
				detail: f.parent && f.parent.path !== '/' ? f.parent.path : undefined,
				onSelect: () => this.selectNote(f),
			})));
	}

	openNotePicker(): void {
		this.popupKind = 'picker';
		this.popupStartIndex = -1;
		this.popupEl.empty();
		this.popupEl.addClass('is-open');
		const search = this.popupEl.createEl('input', {
			type: 'text',
			cls: 'lc-popup-search',
			attr: { placeholder: 'Search notes…' },
		});
		search.addEventListener('input', () => this.setPopupItems(this.noteItems(search.value), false));
		search.addEventListener('keydown', (e) => this.handleInputKeydown(e));
		search.addEventListener('blur', () => window.setTimeout(() => this.closePopup(), 150));
		this.popupListEl = this.popupEl.createDiv({ cls: 'lc-popup-list' });
		this.setPopupItems(this.noteItems(''), false);
		search.focus();
	}

	setPopupItems(items: PopupItem[], rebuild = true): void {
		this.popupItems = items;
		this.popupSelected = 0;
		if (rebuild) {
			if (items.length === 0) {
				this.closePopup();
				return;
			}
			this.popupEl.empty();
			this.popupEl.addClass('is-open');
			this.popupListEl = this.popupEl.createDiv({ cls: 'lc-popup-list' });
		}
		this.renderPopupList();
	}

	renderPopupList(): void {
		this.popupListEl.empty();
		if (this.popupItems.length === 0) {
			this.popupListEl.createDiv({ cls: 'lc-popup-empty', text: 'Nothing matches.' });
			return;
		}
		this.popupItems.forEach((item, i) => {
			const row = this.popupListEl.createDiv({ cls: 'lc-popup-item' });
			if (i === this.popupSelected) row.addClass('is-selected');
			icon(row.createSpan({ cls: 'lc-popup-item-icon' }), item.icon);
			const text = row.createDiv({ cls: 'lc-popup-item-text' });
			text.createDiv({ cls: 'lc-popup-item-label', text: item.label });
			if (item.detail) text.createDiv({ cls: 'lc-popup-item-detail', text: item.detail });
			row.addEventListener('mousedown', (e) => {
				e.preventDefault(); // keep focus where it is
				item.onSelect();
			});
			row.addEventListener('mouseenter', () => {
				this.popupSelected = i;
				this.popupListEl.querySelectorAll('.lc-popup-item').forEach((el, j) => el.toggleClass('is-selected', j === i));
			});
		});
		(this.popupListEl.children[this.popupSelected] as HTMLElement | undefined)?.scrollIntoView({ block: 'nearest' });
	}

	closePopup(): void {
		this.popupKind = null;
		this.popupItems = [];
		this.popupEl.removeClass('is-open');
		this.popupEl.empty();
	}

	// Removes the typed "@query" or "/query" trigger from the textarea.
	removeTrigger(): void {
		if (this.popupStartIndex < 0) return;
		const value = this.inputEl.value;
		const cursor = this.inputEl.selectionStart ?? value.length;
		this.inputEl.value = value.slice(0, this.popupStartIndex) + value.slice(cursor);
		this.inputEl.setSelectionRange(this.popupStartIndex, this.popupStartIndex);
	}

	selectNote(file: TFile): void {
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
	applyPrompt(p: CustomPrompt, triggerStart: number): void {
		if (triggerStart >= 0) this.removeTrigger();
		this.closePopup();
		if (p.prompt.includes('{selection}') && !this.selectionContext) this.captureEditorSelection();
		const rest = this.inputEl.value.trim();
		this.inputEl.value = rest ? `${p.prompt}\n\n${rest}` : p.prompt;
		this.autoResizeInput();
		this.inputEl.focus();
		this.inputEl.setSelectionRange(this.inputEl.value.length, this.inputEl.value.length);
	}

	resolvePlaceholders(text: string): string {
		// {activeNote}, as in the API Copilot: brings the open note in and names it.
		if (/\{activenote\}/i.test(text) && (this.activeNoteInContext || this.addActiveNote())) {
			const name = this.activeNoteInContext?.basename;
			text = text.replace(/\{activenote\}/gi, name ? `the note "${name}"` : 'the current note');
		}
		if (!text.includes('{selection}')) return text;
		const target = this.selectionContext
			? 'the selected text'
			: this.activeNoteInContext
			? `the note "${this.activeNoteInContext.basename}"`
			: 'this';
		return text.replace(/\{selection\}/g, target);
	}

	// ---------- Models ----------

	async loadModelList(): Promise<void> {
		try {
			const models = (await fetchOllamaModels(this.settings.ollamaUrl)).filter((m) => !/embed/i.test(m));
			this.stopOllamaPolling();
			this.availableModels = models;
			this.modelSelectEl.empty();
			if (models.length === 0) {
				this.modelSelectEl.createEl('option', { text: 'No models found' });
				return;
			}
			for (const name of models) this.modelSelectEl.createEl('option', { text: name, value: name });
			const current = this.settings.model;
			if (current && models.includes(current)) {
				this.modelSelectEl.value = current;
			} else {
				this.modelSelectEl.value = models[0];
				this.settings.model = models[0];
				await this.plugin.saveSettings();
			}
			this.composerEl.removeClass('lc-offline');
			if (this.history.length === 0) this.renderEmptyState();
		} catch (e) {
			this.modelSelectEl.empty();
			this.modelSelectEl.createEl('option', { text: 'Ollama offline' });
			this.composerEl.addClass('lc-offline');
			console.error('Comes:could not load model list:', e);
			this.startOllamaPolling();
		}
	}

	// Retries every 5 s until Ollama answers, so the panel heals itself if it
	// opened before Ollama finished starting.
	startOllamaPolling(): void {
		if (this.ollamaPollTimer) return;
		this.ollamaPollTimer = window.setInterval(() => void this.loadModelList(), 5000);
	}

	stopOllamaPolling(): void {
		if (this.ollamaPollTimer) {
			window.clearInterval(this.ollamaPollTimer);
			this.ollamaPollTimer = null;
		}
	}

	// ---------- Sending ----------

	autoResizeInput(): void {
		// Shrink to fit first, so the box can get smaller as well as bigger.
		this.inputEl.setCssProps({ '--lc-input-height': 'auto' });
		this.inputEl.setCssProps({ '--lc-input-height': `${Math.min(this.inputEl.scrollHeight, 220)}px` });
	}

	setSending(sending: boolean): void {
		this.sending = sending;
		this.sendBtn.empty();
		setIcon(this.sendBtn, sending ? 'square' : 'arrow-up');
		this.sendBtn.setAttr('aria-label', sending ? 'Stop (Esc)' : 'Send');
		this.sendBtn.toggleClass('is-stop', sending);
	}

	stopGenerating(): void {
		this.abortController?.abort();
	}

	async handleSend(): Promise<void> {
		const raw = this.inputEl.value.trim();
		if (!raw || this.sending) return;

		if (!this.settings.model || !this.availableModels.includes(this.settings.model)) await this.loadModelList();
		if (!this.settings.model) {
			new Notice('Comes:no model available. Is Ollama running?');
			return;
		}

		this.inputEl.value = '';
		this.autoResizeInput();
		this.closePopup();
		if (this.history.length === 0) this.messagesEl.empty();
		this.clearTrailingError();

		this.history.push({ role: 'user', content: this.resolvePlaceholders(raw) });
		this.renderMessage(this.history.length - 1);
		await this.runAssistantTurn();
	}

	clearTrailingError(): void {
		this.messagesEl.querySelectorAll('.lc-msg-error').forEach((el) => el.remove());
	}

	// Streams a fresh assistant reply for whatever this.history holds. Shared by
	// normal sends, edit-and-resend and regenerate.
	async runAssistantTurn(): Promise<void> {
		this.setSending(true);
		this.abortController = new AbortController();
		const signal = this.abortController.signal;

		const msgEl = this.messagesEl.createDiv({ cls: 'lc-msg lc-msg-assistant is-pending' });
		const statusEl = msgEl.createDiv({ cls: 'lc-status' });
		const content = msgEl.createDiv({ cls: 'lc-msg-content markdown-rendered' });
		this.setStatus(statusEl, 'Thinking');
		this.scrollToBottom();

		let partial = '';
		let sources: string[] = [];
		try {
			const built = await this.buildMessages(statusEl, signal);
			sources = built.sources;
			this.setStatus(statusEl, sources.length ? `Read ${sources.length} notes` : 'Thinking');

			let lastRender = 0;
			const reply = await streamOllamaChat(
				this.settings.ollamaUrl,
				{
					model: this.settings.model,
					messages: built.messages,
					options: { temperature: this.settings.temperature, num_ctx: this.settings.contextWindow },
				},
				signal,
				(text) => {
					partial = text;
					statusEl.empty();
					statusEl.hide();
					const now = Date.now();
					if (now - lastRender < 60) return; // light throttle so streaming doesn't thrash the DOM
					lastRender = now;
					content.empty();
					void MarkdownRenderer.render(this.app, text, content, '', this);
					this.scrollToBottom(true);
				}
			);
			this.history.push({ role: 'assistant', content: reply, sources });
		} catch (e) {
			if (isAbortError(e)) {
				if (partial.trim()) {
					this.history.push({ role: 'assistant', content: partial, sources, stopped: true });
				} else {
					msgEl.remove();
					this.finishTurn();
					return;
				}
			} else {
				console.error('Comes:send failed:', e);
				msgEl.empty();
				msgEl.removeClass('is-pending');
				msgEl.addClass('lc-msg-error');
				const err = msgEl.createDiv({ cls: 'lc-msg-content' });
				icon(err.createSpan({ cls: 'lc-error-icon' }), 'alert-triangle');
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

	finishTurn(): void {
		this.abortController = null;
		this.setSending(false);
	}

	setStatus(el: HTMLElement, text: string): void {
		el.empty();
		el.show();
		el.createSpan({ cls: 'lc-status-text', text });
		const dots = el.createSpan({ cls: 'lc-dots' });
		for (let i = 0; i < 3; i++) dots.createSpan();
	}

	scrollToBottom(onlyIfNear = false): void {
		const el = this.messagesEl;
		if (onlyIfNear && el.scrollHeight - el.scrollTop - el.clientHeight > 160) return;
		el.scrollTo({ top: el.scrollHeight });
	}

	async buildMessages(
		statusEl: HTMLElement,
		signal: AbortSignal
	): Promise<{ messages: { role: string; content: string }[]; sources: string[] }> {
		const messages: { role: string; content: string }[] = [{ role: 'system', content: this.settings.systemPrompt }];
		const sources: string[] = [];

		const active = this.activeNoteInContext;
		if (active) {
			messages.push({
				role: 'system',
				content: `The user currently has the note "${active.basename}" open. Its content:\n\n${await this.app.vault.cachedRead(active)}`,
			});
		}
		for (const file of this.additionalContextFiles) {
			messages.push({
				role: 'system',
				content: `The user added the note "${file.basename}" as extra context. Its content:\n\n${await this.app.vault.cachedRead(file)}`,
			});
		}
		if (this.selectionContext) {
			messages.push({
				role: 'system',
				content: `The user selected this passage from "${this.selectionContext.sourceName}":\n\n"""\n${this.selectionContext.text}\n"""`,
			});
		}

		if (this.settings.mode === 'vault') {
			const question = [...this.history].reverse().find((m) => m.role === 'user')?.content ?? '';
			const index = this.plugin.index;
			await index.update((p) => {
				if (p.total > 3) this.setStatus(statusEl, `Indexing your vault · ${p.done} of ${p.total} notes`);
			});
			if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
			this.setStatus(statusEl, 'Searching your notes');
			const hits = await index.search(question, this.settings.vaultResults);
			if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
			const excerpts = hits.map((c) => {
				const name = c.path.replace(/\.md$/, '').split('/').pop();
				if (!sources.includes(c.path)) sources.push(c.path);
				return `### [[${name}]]${c.heading ? ` › ${c.heading}` : ''}\n${c.text}`;
			});
			messages.push({
				role: 'system',
				content: excerpts.length
					? `${VAULT_INSTRUCTIONS}\n\n${excerpts.join('\n\n')}`
					: `${VAULT_INSTRUCTIONS}\n\n(No matching notes were found.)`,
			});
		}

		for (const turn of this.history) messages.push({ role: turn.role, content: turn.content });
		return { messages, sources };
	}

	// ---------- Rendering messages ----------

	renderAllMessages(): void {
		this.messagesEl.empty();
		if (this.history.length === 0) {
			this.renderEmptyState();
			return;
		}
		this.history.forEach((_, i) => this.renderMessage(i));
		this.scrollToBottom();
	}

	renderMessage(index: number): void {
		const msg = this.history[index];
		const el = this.messagesEl.createDiv({ cls: `lc-msg lc-msg-${msg.role}` });
		el.dataset.msgIndex = String(index);
		const content = el.createDiv({ cls: 'lc-msg-content markdown-rendered' });
		void MarkdownRenderer.render(this.app, msg.content, content, '', this);

		if (msg.role === 'assistant') {
			if (msg.stopped) el.createDiv({ cls: 'lc-stopped', text: 'Stopped' });
			if (msg.sources && msg.sources.length) {
				const src = el.createDiv({ cls: 'lc-sources' });
				src.createSpan({ cls: 'lc-sources-label', text: 'Sources' });
				for (const path of msg.sources) {
					const name = path.replace(/\.md$/, '').split('/').pop() ?? path;
					const link = src.createEl('a', { cls: 'lc-source', text: name, attr: { 'aria-label': path } });
					icon(link.createSpan({ cls: 'lc-source-icon' }), 'file-text');
					link.prepend(link.lastChild as Node);
					link.addEventListener('click', (e) => {
						e.preventDefault();
						void this.app.workspace.openLinkText(path, '', e.metaKey || e.ctrlKey);
					});
				}
			}
		}
		this.addMessageActions(el, index, msg.role);
	}

	addMessageActions(el: HTMLElement, index: number, role: 'user' | 'assistant'): void {
		const actions = el.createDiv({ cls: 'lc-msg-actions' });

		const copy = iconButton(actions, 'copy', 'Copy');
		copy.addEventListener('click', () => void (async () => {
			await navigator.clipboard.writeText(this.history[index]?.content ?? '');
			copy.empty();
			setIcon(copy, 'check');
			window.setTimeout(() => {
				copy.empty();
				setIcon(copy, 'copy');
			}, 1200);
		})());

		if (role === 'user') {
			iconButton(actions, 'pencil', 'Edit and resend').addEventListener('click', () => this.beginEdit(el, index));
			return;
		}
		iconButton(actions, 'text-cursor-input', 'Insert at cursor').addEventListener('click', () =>
			this.insertIntoNote(index, 'insert')
		);
		iconButton(actions, 'replace', 'Replace selection').addEventListener('click', () =>
			this.insertIntoNote(index, 'replace')
		);
		iconButton(actions, 'refresh-cw', 'Regenerate').addEventListener('click', () => void this.regenerate(index));
	}

	handleMessageLinkClick(e: MouseEvent): void {
		const a = (e.target as HTMLElement).closest<HTMLAnchorElement>('a.internal-link');
		if (!a) return;
		e.preventDefault();
		const target = a.dataset.href ?? a.getAttribute('href') ?? '';
		if (target) void this.app.workspace.openLinkText(target, '', e.metaKey || e.ctrlKey);
	}

	// ---------- Insert into note ----------

	insertIntoNote(index: number, how: 'insert' | 'replace'): void {
		const text = this.history[index]?.content ?? '';
		const view = this.plugin.getMarkdownView();
		if (!view) {
			new Notice('Open a note first, then try again.');
			return;
		}
		const editor: Editor = view.editor;
		if (how === 'replace') {
			if (!editor.getSelection()) {
				new Notice('Select the text you want replaced in your note first.');
				return;
			}
			editor.replaceSelection(text);
		} else {
			const pos = editor.getCursor('to');
			editor.replaceRange(text, pos);
			const lines = text.split('\n');
			editor.setCursor({
				line: pos.line + lines.length - 1,
				ch: (lines.length === 1 ? pos.ch : 0) + lines[lines.length - 1].length,
			});
		}
		this.app.workspace.setActiveLeaf(view.leaf, { focus: true });
		new Notice(how === 'replace' ? 'Selection replaced.' : 'Inserted into the note.');
	}

	// ---------- Edit / regenerate ----------

	beginEdit(el: HTMLElement, index: number): void {
		if (this.sending) return;
		const original = this.history[index]?.content ?? '';
		el.empty();
		el.addClass('is-editing');

		const textarea = el.createEl('textarea', { cls: 'lc-edit-input' });
		textarea.value = original;
		const controls = el.createDiv({ cls: 'lc-edit-controls' });
		const cancel = controls.createEl('button', { text: 'Cancel' });
		const save = controls.createEl('button', { cls: 'mod-cta', text: 'Save & resend' });

		cancel.addEventListener('click', () => this.renderAllMessages());
		save.addEventListener('click', () => void this.commitEdit(index, textarea.value.trim()));
		textarea.addEventListener('keydown', (e) => {
			if (e.key === 'Enter' && !e.shiftKey) {
				e.preventDefault();
				void this.commitEdit(index, textarea.value.trim());
			} else if (e.key === 'Escape') {
				this.renderAllMessages();
			}
		});
		textarea.style.height = `${Math.min(textarea.scrollHeight + 4, 240)}px`;
		textarea.focus();
		textarea.setSelectionRange(textarea.value.length, textarea.value.length);
	}

	// Cuts the chat back to the edited message and resends it.
	async commitEdit(index: number, newText: string): Promise<void> {
		if (!newText || this.sending) return;
		this.history = this.history.slice(0, index);
		this.history.push({ role: 'user', content: this.resolvePlaceholders(newText) });
		this.renderAllMessages();
		await this.runAssistantTurn();
	}

	async regenerate(index: number): Promise<void> {
		if (this.sending) return;
		this.history = this.history.slice(0, index);
		this.renderAllMessages();
		await this.runAssistantTurn();
	}

	// ---------- Saving chats ----------

	chatTitle(): string {
		const first = this.history.find((m) => m.role === 'user')?.content ?? 'Chat';
		return (
			first
				.split('\n')[0]
				.replace(/[\\/:*?"<>|#^[\]{}]/g, '')
				.replace(/\s+/g, ' ')
				.trim()
				.slice(0, 60)
				.trim() || 'Chat'
		);
	}

	chatMarkdown(): string {
		const title = this.chatTitle();
		const lines = [
			`# ${title}`,
			'',
			`*Comes · ${this.settings.model || 'unknown model'} · ${moment(this.chatCreated).format('YYYY-MM-DD HH:mm')}*`,
			'',
		];
		for (const m of this.history) {
			lines.push(`### ${m.role === 'user' ? 'You' : 'Assistant'}`, '', m.content, '');
			if (m.sources?.length) {
				lines.push(`Sources: ${m.sources.map((p) => `[[${p.replace(/\.md$/, '')}]]`).join(', ')}`, '');
			}
		}
		const data: SavedChat = { version: 1, created: this.chatCreated, model: this.settings.model, messages: this.history };
		lines.push('%%', `${DATA_MARKER} ${textToB64(JSON.stringify(data))}`, '%%', '');
		return lines.join('\n');
	}

	async writeChatFile(): Promise<TFile | null> {
		if (this.history.length === 0) return null;
		const folder = normalizePath(this.settings.chatSaveFolder || DEFAULT_SETTINGS.chatSaveFolder);
		const body = this.chatMarkdown();

		if (this.chatFile && this.app.vault.getAbstractFileByPath(this.chatFile.path)) {
			await this.app.vault.modify(this.chatFile, body);
			return this.chatFile;
		}
		if (!this.app.vault.getAbstractFileByPath(folder)) await this.app.vault.createFolder(folder).catch(() => {});
		const base = `${this.chatTitle()} — ${moment(this.chatCreated).format('YYYY-MM-DD HH-mm-ss')}`;
		let path = normalizePath(`${folder}/${base}.md`);
		for (let n = 2; this.app.vault.getAbstractFileByPath(path); n++) path = normalizePath(`${folder}/${base} ${n}.md`);
		this.chatFile = await this.app.vault.create(path, body);
		return this.chatFile;
	}

	async autosave(): Promise<void> {
		if (!this.settings.autosaveChats) return;
		try {
			await this.writeChatFile();
			if (this.historyOpen) this.renderHistory();
		} catch (e) {
			console.error('Comes:autosave failed:', e);
		}
	}

	async saveChatAndOpen(): Promise<void> {
		if (this.history.length === 0) {
			new Notice('Nothing to save yet.');
			return;
		}
		try {
			const file = await this.writeChatFile();
			if (file) await this.app.workspace.getLeaf('tab').openFile(file);
		} catch (e) {
			new Notice(`Could not save the chat: ${e}`);
		}
	}

	startNewChat(): void {
		this.abortController?.abort();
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

	toggleHistory(): void {
		if (this.historyOpen) this.closeHistory();
		else {
			this.historyOpen = true;
			this.historyPanelEl.addClass('is-open');
			this.renderHistory();
		}
	}

	closeHistory(): void {
		this.historyOpen = false;
		this.historyPanelEl.removeClass('is-open');
		this.historyPanelEl.empty();
	}

	savedChatFiles(): TFile[] {
		const folder = this.app.vault.getAbstractFileByPath(normalizePath(this.settings.chatSaveFolder));
		if (!(folder instanceof TFolder)) return [];
		return folder.children
			.filter((f): f is TFile => f instanceof TFile && f.extension === 'md')
			.sort((a, b) => b.stat.mtime - a.stat.mtime);
	}

	renderHistory(filter = ''): void {
		const panel = this.historyPanelEl;
		panel.empty();

		const head = panel.createDiv({ cls: 'lc-history-head' });
		head.createSpan({ cls: 'lc-history-title', text: 'Chats' });
		iconButton(head, 'x', 'Close').addEventListener('click', () => this.closeHistory());

		const search = panel.createEl('input', { type: 'text', cls: 'lc-history-search', attr: { placeholder: 'Search chats…' } });
		search.value = filter;
		const list = panel.createDiv({ cls: 'lc-history-list' });

		const draw = () => {
			list.empty();
			const q = search.value.toLowerCase();
			const files = this.savedChatFiles().filter((f) => f.basename.toLowerCase().includes(q));
			if (files.length === 0) {
				list.createDiv({
					cls: 'lc-popup-empty',
					text: q ? 'No chats match.' : 'No saved chats yet. Chats save themselves as you go.',
				});
				return;
			}
			let lastGroup = '';
			for (const file of files) {
				const group = this.dateGroup(file.stat.mtime);
				if (group !== lastGroup) {
					list.createDiv({ cls: 'lc-history-group', text: group });
					lastGroup = group;
				}
				const row = list.createDiv({ cls: 'lc-history-item' });
				if (this.chatFile?.path === file.path) row.addClass('is-current');
				const text = row.createDiv({ cls: 'lc-history-item-text' });
				text.createDiv({ cls: 'lc-history-item-title', text: file.basename.replace(/ — \d{4}-\d{2}-\d{2} \d{2}-\d{2}-\d{2}( \d+)?$/, '') });
				text.createDiv({ cls: 'lc-history-item-date', text: moment(file.stat.mtime).format('MMM D, HH:mm') });
				text.addEventListener('click', () => void this.loadChat(file));

				const acts = row.createDiv({ cls: 'lc-history-item-actions' });
				iconButton(acts, 'file-text', 'Open as note').addEventListener('click', (e) => {
					e.stopPropagation();
					void this.app.workspace.getLeaf('tab').openFile(file);
				});
				const del = iconButton(acts, 'trash-2', 'Move to trash');
				let armed = false;
				del.addEventListener('click', (e) => void (async () => {
					e.stopPropagation();
					if (!armed) {
						armed = true;
						del.addClass('is-armed');
						del.setAttr('aria-label', 'Click again to move to trash');
						window.setTimeout(() => {
							armed = false;
							del.removeClass('is-armed');
						}, 2500);
						return;
					}
					await this.app.fileManager.trashFile(file);
					if (this.chatFile?.path === file.path) this.chatFile = null;
					draw();
				})());
			}
		};
		search.addEventListener('input', draw);
		draw();
	}

	dateGroup(ts: number): string {
		const d = moment(ts);
		if (d.isSame(moment(), 'day')) return 'Today';
		if (d.isSame(moment().subtract(1, 'day'), 'day')) return 'Yesterday';
		if (d.isAfter(moment().subtract(7, 'days'))) return 'This week';
		if (d.isSame(moment(), 'year')) return d.format('MMMM');
		return d.format('MMMM YYYY');
	}

	async loadChat(file: TFile): Promise<void> {
		if (this.sending) return;
		const text = await this.app.vault.read(file);
		const parsed = parseSavedChat(text);
		if (!parsed) {
			new Notice('Could not read that chat. Opening it as a note instead.');
			void this.app.workspace.getLeaf('tab').openFile(file);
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
}

// Reads a saved chat back: the hidden data block if it's there, otherwise the
// "### You" / "### Assistant" headings (chats saved by older versions).
function parseSavedChat(text: string): SavedChat | null {
	const marker = new RegExp(`(?:${DATA_MARKER}|${OLD_DATA_MARKER})\\s*([A-Za-z0-9+/=]+)`).exec(text);
	if (marker) {
		try {
			const data = JSON.parse(b64ToText(marker[1])) as SavedChat;
			if (Array.isArray(data.messages)) return data;
		} catch (e) {
			console.error('Comes:bad chat data block:', e);
		}
	}
	const messages: ChatMessage[] = [];
	let current: ChatMessage | null = null;
	for (const line of text.split('\n')) {
		const h = /^### (You|Assistant)\s*$/.exec(line);
		if (h) {
			if (current) messages.push(current);
			current = { role: h[1] === 'You' ? 'user' : 'assistant', content: '' };
		} else if (current) {
			current.content += `${line}\n`;
		}
	}
	if (current) messages.push(current);
	messages.forEach((m) => (m.content = m.content.trim()));
	return messages.length ? { version: 1, created: 0, model: '', messages } : null;
}

// ---------- Plugin ----------

export default class LocalCopilotPlugin extends Plugin {
	settings: LocalCopilotSettings = DEFAULT_SETTINGS;
	index!: VaultIndex;
	lastMarkdownView: MarkdownView | null = null;

	async onload(): Promise<void> {
		await this.loadSettings();
		this.index = new VaultIndex(this);

		this.registerView(VIEW_TYPE, (leaf) => new LocalCopilotView(leaf, this));
		this.addRibbonIcon('bot', 'Open Comes', () => this.activateView());

		this.addCommand({ id: 'open-chat', name: 'Open chat', callback: () => this.activateView() });
		this.addCommand({
			id: 'add-selection-to-chat',
			name: 'Add selection to chat',
			editorCheckCallback: (checking, editor, view) => {
				const text = editor.getSelection();
				if (!text.trim()) return false;
				if (!checking) void this.sendSelectionToChat(text, view.file?.basename ?? 'the note');
				return true;
			},
		});
		this.addCommand({ id: 'new-chat', name: 'New chat', callback: async () => (await this.activateView())?.startNewChat() });
		this.addCommand({
			id: 'add-active-note',
			name: 'Add the current note to the chat',
			callback: async () => {
				// Capture the note before the panel takes focus.
				const view = await this.activateView();
				if (view?.addActiveNote()) view.inputEl.focus();
			},
		});
		this.addCommand({
			id: 'toggle-vault-mode',
			name: 'Switch between Chat and Vault mode',
			callback: async () => {
				const view = await this.activateView();
				void view?.setMode(this.settings.mode === 'vault' ? 'chat' : 'vault');
			},
		});

		this.registerEvent(
			this.app.workspace.on('editor-menu', (menu, editor, view) => {
				const text = editor.getSelection();
				if (!text.trim()) return;
				menu.addItem((item) =>
					item
						.setTitle('Add selection to Comes')
						.setIcon('bot')
						.onClick(() => this.sendSelectionToChat(text, view.file?.basename ?? 'the note'))
				);
			})
		);

		// Remember the last note editor, so "Insert at cursor" still knows where
		// to go after you click into the chat panel.
		this.lastMarkdownView = this.app.workspace.getActiveViewOfType(MarkdownView);
		this.registerEvent(
			this.app.workspace.on('active-leaf-change', (leaf) => {
				if (leaf?.view instanceof MarkdownView) this.lastMarkdownView = leaf.view;
			})
		);

		this.addSettingTab(new LocalCopilotSettingTab(this.app, this));
	}

	getMarkdownView(): MarkdownView | null {
		const active = this.app.workspace.getActiveViewOfType(MarkdownView);
		if (active) return active;
		const v = this.lastMarkdownView;
		if (v && this.app.workspace.getLeavesOfType('markdown').some((l) => l.view === v)) return v;
		return null;
	}

	async sendSelectionToChat(text: string, sourceName: string): Promise<void> {
		const view = await this.activateView();
		view?.addSelectionContext(text, sourceName);
	}

	async activateView(): Promise<LocalCopilotView | null> {
		const { workspace } = this.app;
		let leaf = workspace.getLeavesOfType(VIEW_TYPE)[0];
		if (!leaf) {
			leaf = workspace.getRightLeaf(false)!;
			await leaf.setViewState({ type: VIEW_TYPE, active: true });
		}
		await workspace.revealLeaf(leaf);
		return leaf.view instanceof LocalCopilotView ? leaf.view : null;
	}

	async loadSettings(): Promise<void> {
		const data = ((await this.loadData()) ?? {}) as Partial<LocalCopilotSettings>;
		this.settings = Object.assign({}, DEFAULT_SETTINGS, data);
		// Fresh copies, so editing prompts in settings never mutates the defaults.
		this.settings.customPrompts = (Array.isArray(data.customPrompts) ? data.customPrompts : DEFAULT_PROMPTS).map(
			(p) => ({ ...p })
		);
		this.settings.excludedFolders = Array.isArray(data.excludedFolders) ? [...data.excludedFolders] : [];
	}

	async saveSettings(): Promise<void> {
		await this.saveData(this.settings);
	}
}

// ---------- Settings tab ----------

class LocalCopilotSettingTab extends PluginSettingTab {
	plugin: LocalCopilotPlugin;

	constructor(app: App, plugin: LocalCopilotPlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	// Obsidian 1.13+ draws the tab from these and lists them in settings search.
	getSettingDefinitions(): SettingDefinitionItem[] {
		const s = this.plugin.settings;
		const save = () => this.plugin.saveSettings();
		return [
			{
				type: 'group',
				heading: 'Ollama',
				items: [
					{
						name: 'Server URL',
						desc: 'Where your local Ollama server is running.',
						aliases: ['ollama', 'address', 'host', 'port'],
						render: (setting) => {
							setting.addText((t) =>
								t
									.setPlaceholder(DEFAULT_SETTINGS.ollamaUrl)
									.setValue(s.ollamaUrl)
									.onChange(async (v) => {
										s.ollamaUrl = v.trim() || DEFAULT_SETTINGS.ollamaUrl;
										await save();
									})
							);
						},
					},
					{
						name: 'Temperature',
						desc: 'Lower is steadier and more literal, higher is looser and more creative.',
						aliases: ['creativity', 'randomness'],
						render: (setting) => {
							setting.addSlider((sl) =>
								sl
									.setLimits(0, 1.5, 0.05)
									.setValue(s.temperature)
									.onChange(async (v) => {
										s.temperature = v;
										await save();
									})
							);
						},
					},
					{
						name: 'Context window',
						desc: 'How many tokens the model can see at once. Bigger fits longer notes but uses more memory. 8192 suits an 8B model.',
						aliases: ['tokens', 'memory'],
						render: (setting) => {
							setting.addDropdown((d) => {
								for (const n of [4096, 8192, 16384, 32768]) d.addOption(String(n), n.toLocaleString());
								d.setValue(String(s.contextWindow)).onChange(async (v) => {
									s.contextWindow = Number(v);
									await save();
								});
							});
						},
					},
				],
			},
			{
				type: 'group',
				heading: 'Chat',
				items: [
					{
						name: 'Include the current note',
						desc: 'Send the note you have open along with each message. It shows as a chip you can remove.',
						aliases: ['active note', 'context'],
						render: (setting) => {
							setting.addToggle((t) =>
								t.setValue(s.includeActiveNote).onChange(async (v) => {
									s.includeActiveNote = v;
									await save();
								})
							);
						},
					},
					{
						name: 'System prompt',
						desc: 'Sent at the start of every conversation.',
						aliases: ['instructions', 'persona'],
						render: (setting) => {
							setting.addTextArea((t) => {
								t.inputEl.rows = 4;
								t.inputEl.addClass('lc-setting-wide');
								t.setValue(s.systemPrompt).onChange(async (v) => {
									s.systemPrompt = v || DEFAULT_SYSTEM_PROMPT;
									await save();
								});
							});
						},
					},
					{
						name: 'Save chats automatically',
						desc: 'Every chat is saved as a note after each reply, so you can pick it back up from the history panel.',
						aliases: ['autosave', 'history'],
						render: (setting) => {
							setting.addToggle((t) =>
								t.setValue(s.autosaveChats).onChange(async (v) => {
									s.autosaveChats = v;
									await save();
								})
							);
						},
					},
					{
						name: 'Chat folder',
						desc: 'Where chats are saved. Created if it doesn\'t exist. Never included in Vault mode.',
						aliases: ['history', 'folder'],
						render: (setting) => {
							setting.addText((t) =>
								t
									.setPlaceholder(DEFAULT_SETTINGS.chatSaveFolder)
									.setValue(s.chatSaveFolder)
									.onChange(async (v) => {
										s.chatSaveFolder = v.trim() || DEFAULT_SETTINGS.chatSaveFolder;
										await save();
									})
							);
						},
					},
				],
			},
			{
				type: 'group',
				heading: 'Vault mode',
				items: [
					{
						name: 'Embedding model',
						desc: 'The small Ollama model that turns notes into searchable vectors. Install it once with: ollama pull nomic-embed-text',
						aliases: ['embeddings', 'nomic', 'search'],
						render: (setting) => {
							setting.addText((t) =>
								t
									.setPlaceholder(DEFAULT_SETTINGS.embeddingModel)
									.setValue(s.embeddingModel)
									.onChange(async (v) => {
										s.embeddingModel = v.trim() || DEFAULT_SETTINGS.embeddingModel;
										await save();
									})
							);
						},
					},
					{
						name: 'Passages per question',
						desc: 'How many note excerpts the model reads for each Vault-mode question.',
						aliases: ['results', 'excerpts'],
						render: (setting) => {
							setting.addSlider((sl) =>
								sl
									.setLimits(2, 12, 1)
									.setValue(s.vaultResults)
									.onChange(async (v) => {
										s.vaultResults = v;
										await save();
									})
							);
						},
					},
					{
						name: 'Excluded folders',
						desc: 'One folder per line. Notes in these folders are never indexed or searched. The chat folder is always excluded.',
						aliases: ['private', 'ignore', 'exclude'],
						render: (setting) => {
							setting.addTextArea((t) => {
								t.inputEl.rows = 5;
								t.inputEl.addClass('lc-setting-wide');
								t.setValue(s.excludedFolders.join('\n')).onChange(async (v) => {
									s.excludedFolders = v
										.split('\n')
										.map((x) => x.trim())
										.filter(Boolean);
									await save();
								});
							});
						},
					},
					{
						name: 'Index',
						desc: 'Checking…',
						aliases: ['rebuild', 'reindex', 'update'],
						render: (setting) => {
							const describe = async () => {
								await this.plugin.index.load();
								const n = this.plugin.index.fileCount;
								setting.setDesc(n ? `${n} notes indexed.` : 'Not built yet. It builds itself on your first Vault-mode question.');
							};
							void describe();
							setting
								.addButton((b) =>
									b
										.setButtonText('Update now')
										.setCta()
										.onClick(async () => {
											b.setDisabled(true);
											try {
												await this.plugin.index.update((p) => setting.setDesc(`Indexing · ${p.done} of ${p.total} notes`));
												await describe();
											} catch (e) {
												setting.setDesc(String(e instanceof Error ? e.message : e));
											}
											b.setDisabled(false);
										})
								)
								.addButton((b) =>
									b.setButtonText('Delete index').onClick(async () => {
										await this.plugin.index.clear();
										await describe();
									})
								);
						},
					},
				],
			},
			{
				type: 'group',
				heading: 'Prompts',
				items: [
					{
						name: 'Slash prompts',
						desc: 'Type / at the start of a message to use these. {selection} stands for the text you have highlighted (or the current note if nothing is). {activeNote} brings in the note you have open.',
						aliases: ['slash', 'commands', 'templates'],
						render: (setting) => {
							setting.addButton((b) =>
								b.setButtonText('Restore defaults').onClick(async () => {
									s.customPrompts = DEFAULT_PROMPTS.map((p) => ({ ...p }));
									await save();
									this.redraw();
								})
							);
						},
					},
				],
			},
			{
				type: 'list',
				emptyState: 'No prompts yet.',
				items: s.customPrompts.map((p) => ({
					name: p.name || 'Prompt',
					searchable: false,
					render: (setting: Setting) => {
						setting.setClass('lc-prompt-setting');
						setting.addText((t) =>
							t
								.setPlaceholder('Name')
								.setValue(p.name)
								.onChange(async (v) => {
									p.name = v;
									await save();
								})
						);
						setting.addTextArea((t) => {
							t.inputEl.rows = 2;
							t.setPlaceholder('Prompt')
								.setValue(p.prompt)
								.onChange(async (v) => {
									p.prompt = v;
									await save();
								});
						});
					},
				})),
				onDelete: (index) => {
					s.customPrompts.splice(index, 1);
					void save().then(() => this.redraw());
				},
				addItem: {
					name: 'Add prompt',
					action: () => {
						s.customPrompts.push({ name: 'New prompt', prompt: '' });
						void save().then(() => this.redraw());
					},
				},
			},
		];
	}

	// Redraw after a change that adds or removes settings.
	private redraw(): void {
		if (requireApiVersion('1.13.0')) this.update();
		else this.display();
	}

	// For Obsidian before 1.13, which calls display() instead.
	display(): void {
		this.containerEl.empty();
		renderDefinitions(this.containerEl, this.getSettingDefinitions());
	}
}
