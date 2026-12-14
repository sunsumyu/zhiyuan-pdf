/**
 * Resume AI client (Stage C — minimum viable chat).
 *
 * 历史背景: 这一层原本是 9 个 `targetInvokeV3` 调用，对应 Rust 后端 `submit_resume_prompt`
 * 等命令。但 Rust 端命令处理器从未实现 (`src-tauri/src/lib.rs::invoke_handler!` 中无注册),
 * 导致前端发送任何请求都会 silently 失败。
 *
 * 本实现绕开 Rust 后端, 直接在 TS 侧:
 *   - 用 `fetch` 调 Gemini REST API (Generative Language API v1beta)
 *   - 维护 per-path 内存会话状态 (turns / suggestions / scope)
 *   - 不生成 PDF 修改 patch (suggestions 始终为空), 仅做对话
 *
 * 后续如果要加 PDF 改写能力, 在 `submitResumeAiPrompt` 里把 Gemini 返回的修改建议
 * 翻译成 `ResumeAiSuggestion[]` 即可 — 控制器代码无需改动。
 */
import type {
  PdfPersistableRegionPatch,
  ResumeAiScope,
  ResumeAiSuggestion,
  ResumeChatTurn,
  ResumeAiPlanResult,
  ResumeAiThreadView,
  ResumeRegionKind,
} from './resume_ai_types';
import { getDocumentSession } from '../shared/session_singletons';
import { getWasmApi } from '../shared/wasm_loader';

export interface PlanResumeAiRequest {
  apiKey: string;
  currentPage: number;
  pageCount?: number;
  loadPageRegions?: (pageIndex: number) => Promise<EditableRegionSummary[]>;
  history: ResumeChatTurn[];
  path: string;
  prompt: string;
  scope: ResumeAiScope;
}

export interface ApplyResumeAiRequest {
  path: string;
  suggestions: ResumeAiSuggestion[];
  targetPath?: string;
}

export interface SyncResumeAiSessionRequest {
  path?: string;
  currentPage?: number;
  scope?: ResumeAiScope;
}

export interface SubmitResumeAiPromptRequest {
  apiKey: string;
  path: string;
  prompt: string;
  currentPage: number;
  pageCount?: number;
  loadPageRegions?: (pageIndex: number) => Promise<EditableRegionSummary[]>;
  scope: ResumeAiScope;
}

export interface ApplyResumeAiSuggestionRequest {
  path: string;
  suggestionId: string;
}

// ── In-memory session state ──────────────────────────────────────────────

interface SessionState {
  scope: ResumeAiScope;
  currentPage: number;
  turns: ResumeChatTurn[];
  suggestions: ResumeAiSuggestion[];
}

const SESSIONS = new Map<string, SessionState>();
const EMPTY_SESSION_KEY = '__no_path__';

function sessionKey(path?: string): string {
  return path && path.length > 0 ? path : EMPTY_SESSION_KEY;
}

function getOrCreateSession(path?: string, scope: ResumeAiScope = 'current-page', currentPage = 0): SessionState {
  const key = sessionKey(path);
  let state = SESSIONS.get(key);
  if (!state) {
    state = { scope, currentPage, turns: [], suggestions: [] };
    SESSIONS.set(key, state);
  }
  return state;
}

function makeView(state: SessionState, path: string | undefined, notice?: string): ResumeAiThreadView {
  return {
    path,
    currentPage: state.currentPage,
    scope: state.scope,
    turns: [...state.turns],
    suggestions: [...state.suggestions],
    phase: 'idle',
    busy: false,
    notice,
  };
}

// ── Gemini REST call ─────────────────────────────────────────────────────

const GEMINI_MODEL = 'gemini-2.5-flash';
const GEMINI_ENDPOINT = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`;

interface GeminiPart { text: string }
interface GeminiContent { role?: 'user' | 'model'; parts: GeminiPart[] }
interface GeminiResponse {
  candidates?: Array<{
    content?: { parts?: GeminiPart[] };
    finishReason?: string;
  }>;
  promptFeedback?: { blockReason?: string };
  error?: { message?: string };
}

function toGeminiContents(history: ResumeChatTurn[], userPrompt: string): GeminiContent[] {
  const contents: GeminiContent[] = history.map((turn) => ({
    role: turn.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: turn.text }],
  }));
  contents.push({ role: 'user', parts: [{ text: userPrompt }] });
  return contents;
}

async function callGemini(apiKey: string, contents: GeminiContent[]): Promise<string> {
  const url = `${GEMINI_ENDPOINT}?key=${encodeURIComponent(apiKey)}`;
  const body = JSON.stringify({ contents });
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body,
  });

  let payload: GeminiResponse;
  try {
    payload = (await response.json()) as GeminiResponse;
  } catch {
    throw new Error(`Gemini 响应不是合法 JSON (HTTP ${response.status})`);
  }

  if (!response.ok) {
    const apiMsg = payload.error?.message || `HTTP ${response.status}`;
    throw new Error(`Gemini API 错误: ${apiMsg}`);
  }
  if (payload.promptFeedback?.blockReason) {
    throw new Error(`请求被 Gemini 拦截: ${payload.promptFeedback.blockReason}`);
  }
  const text = payload.candidates?.[0]?.content?.parts?.map((p) => p.text).join('') ?? '';
  if (!text.trim()) {
    throw new Error('Gemini 返回空内容');
  }
  return text.trim();
}

// ── Editable region lookup & preflight validation ────────────────────────

export interface EditableRegionSummary {
  pageIndex: number;
  regionId: string;
  kind: ResumeRegionKind;
  text: string;
}

const MAX_WHOLE_DOC_PAGES = 20;

interface RawAiEditItem {
  pageIndex?: number;
  regionId?: string;
  originalText?: string;
  suggestedText?: string;
  summary?: string;
  confidence?: number;
}

interface RawAiPlanPayload {
  reply?: string;
  edits?: RawAiEditItem[];
}

interface PreflightValidationResult {
  ok: boolean;
  failureCode?: string;
  message?: string;
  nextAction?: string;
}

function normalizeWhitespace(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

export function readActiveEditableRegions(): EditableRegionSummary[] {
  const session = getDocumentSession() as
    | (ReturnType<typeof getDocumentSession> & { readEditableRegions?: () => unknown })
    | null;
  if (!session || typeof session.readEditableRegions !== 'function') {
    return [];
  }
  try {
    const raw = session.readEditableRegions();
    if (!Array.isArray(raw)) return [];
    return raw
      .filter((item): item is Record<string, unknown> => !!item && typeof item === 'object')
      .map((item) => ({
        pageIndex: typeof item.pageIndex === 'number' ? item.pageIndex : 0,
        regionId: typeof item.regionId === 'string' ? item.regionId : '',
        kind: (item.kind === 'list-item-region' ? 'list-item-region' : 'paragraph-region') as ResumeRegionKind,
        text: typeof item.text === 'string' ? item.text : '',
      }))
      .filter((item) => item.regionId.length > 0 && item.text.trim().length > 0);
  } catch {
    return [];
  }
}

function validatePatchPreflight(patch: unknown): PreflightValidationResult {
  try {
    const api = getWasmApi() as { EditorSession?: new () => { validatePatch?: (p: unknown) => unknown } } | null;
    if (!api || typeof api.EditorSession !== 'function') {
      return { ok: true };
    }
    const editorSession = new api.EditorSession();
    if (typeof editorSession.validatePatch !== 'function') {
      return { ok: true };
    }
    const resp = editorSession.validatePatch(patch) as
      | { ok?: boolean; error?: { type?: string; message?: string } | null }
      | null
      | undefined;
    if (!resp || typeof resp.ok !== 'boolean') {
      return { ok: true };
    }
    if (resp.ok) {
      return { ok: true };
    }
    return {
      ok: false,
      failureCode: 'PREFLIGHT_REJECTED',
      message: resp.error?.message || resp.error?.type || 'validatePatch 预检失败',
      nextAction: 'refresh-page-content',
    };
  } catch (error) {
    return {
      ok: false,
      failureCode: 'PREFLIGHT_ERROR',
      message: error instanceof Error ? error.message : String(error),
      nextAction: 'retry-after-init',
    };
  }
}

function buildEditPlanningPrompt(
  userPrompt: string,
  currentPage: number,
  scope: ResumeAiScope,
  regions: EditableRegionSummary[],
): string {
  const regionPayload = regions.map((r) => ({
    pageIndex: r.pageIndex,
    regionId: r.regionId,
    kind: r.kind,
    originalText: r.text,
  }));
  return [
    '你是 PDF 文档编辑助手。请严格返回一个 JSON 对象，不要输出多余解释文字。',
    'JSON 格式：',
    '{"reply":"给用户的中文说明","edits":[{"pageIndex":0,"regionId":"...","originalText":"...","suggestedText":"...","summary":"修改理由","confidence":0.9}]}',
    '约束：',
    '1. 只能修改下面列表中的 (pageIndex, regionId)；originalText 必须与对应文本完全一致。',
    '2. 如果无需修改或无法安全修改，edits 返回空数组 []，并在 reply 中说明原因。',
    `范围：${scope}，当前页：第 ${currentPage + 1} 页。`,
    `可编辑段落 JSON：\n${JSON.stringify(regionPayload)}`,
    `用户需求：${userPrompt}`,
  ].join('\n\n');
}

function scopedRegionKey(pageIndex: number, regionId: string): string {
  return `${pageIndex}:${regionId}`;
}

function buildDeferredRegionPatch(
  region: EditableRegionSummary,
  newText: string,
): PdfPersistableRegionPatch {
  return {
    patchKey: scopedRegionKey(region.pageIndex, region.regionId),
    pageIndex: region.pageIndex,
    regionId: region.regionId,
    originalText: region.text,
    newText,
    source: region.kind,
    snapshot: {},
    targetIndices: [],
  };
}

function extractJsonObject(rawText: string): RawAiPlanPayload | null {
  const trimmed = rawText.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  try {
    const parsed = JSON.parse(candidate) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as RawAiPlanPayload;
    }
    return null;
  } catch {
    const start = candidate.indexOf('{');
    const end = candidate.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        const parsed = JSON.parse(candidate.slice(start, end + 1)) as unknown;
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          return parsed as RawAiPlanPayload;
        }
      } catch {
        return null;
      }
    }
    return null;
  }
}

let suggestionSeq = 0;

// ── Public API (signatures kept identical to original Rust-backed version) ──

export async function planResumeAiEdits(
  request: PlanResumeAiRequest,
): Promise<ResumeAiPlanResult> {
  const warnings: string[] = [];
  let regions: EditableRegionSummary[] = [];

  if (
    request.scope === 'whole-document'
    && typeof request.pageCount === 'number'
    && request.pageCount > 1
    && typeof request.loadPageRegions === 'function'
  ) {
    const pagesToScan = Math.min(request.pageCount, MAX_WHOLE_DOC_PAGES);
    if (request.pageCount > MAX_WHOLE_DOC_PAGES) {
      warnings.push(
        `WHOLE_DOC_PAGE_CAP: 文档共 ${request.pageCount} 页，整份规划已截断至前 ${MAX_WHOLE_DOC_PAGES} 页`,
      );
    }
    for (let pageIndex = 0; pageIndex < pagesToScan; pageIndex += 1) {
      const pageRegions = await request.loadPageRegions(pageIndex);
      if (Array.isArray(pageRegions) && pageRegions.length > 0) {
        regions.push(
          ...pageRegions
            .filter((r) => r.regionId.length > 0 && r.text.trim().length > 0)
            .map((r) => ({ ...r, pageIndex: typeof r.pageIndex === 'number' ? r.pageIndex : pageIndex })),
        );
      }
    }
  } else {
    regions = readActiveEditableRegions();
  }

  if (regions.length === 0) {
    const reply = await callGemini(request.apiKey, toGeminiContents(request.history, request.prompt));
    return {
      reply,
      suggestions: [],
      warnings: [...warnings, 'NO_EDITABLE_REGIONS: 未加载到可编辑段落，已退回纯对话模式'],
    };
  }

  const planningPrompt = buildEditPlanningPrompt(
    request.prompt,
    request.currentPage,
    request.scope,
    regions,
  );
  const rawReply = await callGemini(request.apiKey, toGeminiContents(request.history, planningPrompt));
  const parsed = extractJsonObject(rawReply);
  if (!parsed) {
    return {
      reply: rawReply,
      suggestions: [],
      warnings: [...warnings, 'INVALID_PLAN_JSON: 模型未返回结构化修改 JSON，已按纯回复展示'],
    };
  }

  const docSession = getDocumentSession();
  const regionMap = new Map(regions.map((r) => [scopedRegionKey(r.pageIndex, r.regionId), r]));
  const suggestions: ResumeAiSuggestion[] = [];

  for (const edit of Array.isArray(parsed.edits) ? parsed.edits : []) {
    const editPageIndex = typeof edit.pageIndex === 'number' && Number.isInteger(edit.pageIndex) && edit.pageIndex >= 0
      ? edit.pageIndex
      : request.currentPage;
    const regionId = typeof edit.regionId === 'string' ? edit.regionId.trim() : '';
    const originalText = typeof edit.originalText === 'string' ? edit.originalText : '';
    const suggestedText = typeof edit.suggestedText === 'string' ? edit.suggestedText : '';
    const summary = typeof edit.summary === 'string' && edit.summary.trim().length > 0
      ? edit.summary.trim()
      : 'AI 文本优化建议';
    const confidence = typeof edit.confidence === 'number' && Number.isFinite(edit.confidence)
      ? Math.max(0, Math.min(1, edit.confidence))
      : 0.8;

    const region = regionMap.get(scopedRegionKey(editPageIndex, regionId));
    if (!region) {
      warnings.push(
        `REGION_NOT_FOUND: 未在第 ${editPageIndex + 1} 页找到区域 ${regionId || '(empty)'} (nextAction=refresh-page-content)`,
      );
      continue;
    }
    if (normalizeWhitespace(originalText) !== normalizeWhitespace(region.text)) {
      warnings.push(
        `ORIGINAL_TEXT_MISMATCH: 第 ${region.pageIndex + 1} 页区域 ${regionId} 原文不匹配 (nextAction=refresh-page-content)`,
      );
      continue;
    }
    if (normalizeWhitespace(suggestedText) === normalizeWhitespace(region.text)) {
      continue;
    }

    let finalPatch: PdfPersistableRegionPatch;
    if (region.pageIndex === request.currentPage) {
      const rawPatch = docSession?.buildRegionPatch?.(
        region.pageIndex,
        region.regionId,
        region.kind,
        region.text,
        suggestedText,
      ) as PdfPersistableRegionPatch | null | undefined;
      if (!rawPatch) {
        warnings.push(`PATCH_BUILD_FAILED: 无法为区域 ${regionId} 构造补丁 (nextAction=refresh-page-content)`);
        continue;
      }

      const preflight = validatePatchPreflight(rawPatch);
      if (!preflight.ok) {
        warnings.push(`${preflight.failureCode || 'PREFLIGHT_REJECTED'}: ${preflight.message || '预检未通过'} (nextAction=${preflight.nextAction || 'refresh-page-content'})`);
        continue;
      }
      finalPatch = rawPatch;
    } else {
      // Off-page regions cannot be materialized against the active single-page
      // WASM cache; defer concrete patch construction until resume_ai_apply
      // navigates to region.pageIndex and calls documentEdits.editRegionText.
      finalPatch = buildDeferredRegionPatch(region, suggestedText);
    }

    suggestionSeq += 1;
    suggestions.push({
      id: `ai-sug-${Date.now()}-${suggestionSeq}`,
      path: request.path,
      pageIndex: region.pageIndex,
      regionId: region.regionId,
      kind: region.kind,
      summary,
      originalText: region.text,
      suggestedText,
      confidence,
      patch: finalPatch,
      state: 'pending',
    });
  }

  return {
    reply: typeof parsed.reply === 'string' && parsed.reply.trim().length > 0
      ? parsed.reply.trim()
      : suggestions.length > 0
        ? `已生成 ${suggestions.length} 条可安全应用的修改建议`
        : '已完成分析，但未生成需要修改的段落建议',
    suggestions,
    warnings,
  };
}

export async function applyResumeAiEdits(
  request: ApplyResumeAiRequest,
): Promise<{
  path: string;
  appliedCount: number;
  failed: Array<{ id: string; failureCode: string; message: string; nextAction: string }>;
}> {
  const docSession = getDocumentSession();
  const failed: Array<{ id: string; failureCode: string; message: string; nextAction: string }> = [];
  let appliedCount = 0;

  for (const suggestion of request.suggestions) {
    if (!Array.isArray(suggestion.patch.targetIndices) || suggestion.patch.targetIndices.length === 0) {
      failed.push({
        id: suggestion.id,
        failureCode: 'DEFERRED_PATCH_NOT_MATERIALIZED',
        message: `第 ${suggestion.pageIndex + 1} 页建议尚未物化为实体补丁，请通过编辑应用流程跳页构造`,
        nextAction: 'navigate-and-materialize-via-editRegionText',
      });
      continue;
    }
    const preflight = validatePatchPreflight(suggestion.patch);
    if (!preflight.ok) {
      failed.push({
        id: suggestion.id,
        failureCode: preflight.failureCode || 'PREFLIGHT_REJECTED',
        message: preflight.message || '补丁预检未通过',
        nextAction: preflight.nextAction || 'refresh-page-content',
      });
      continue;
    }
    try {
      docSession?.applyPatch?.(suggestion.patch);
      appliedCount += 1;
    } catch (error) {
      failed.push({
        id: suggestion.id,
        failureCode: 'APPLY_PATCH_FAILED',
        message: error instanceof Error ? error.message : String(error),
        nextAction: 'retry-after-refresh',
      });
    }
  }

  return {
    path: request.targetPath ?? request.path,
    appliedCount,
    failed,
  };
}

export async function syncResumeAiSession(
  request: SyncResumeAiSessionRequest,
): Promise<ResumeAiThreadView> {
  const state = getOrCreateSession(
    request.path,
    request.scope ?? 'current-page',
    request.currentPage ?? 0,
  );
  if (request.scope) state.scope = request.scope;
  if (typeof request.currentPage === 'number') state.currentPage = request.currentPage;
  return makeView(state, request.path);
}

export async function submitResumeAiPrompt(
  request: SubmitResumeAiPromptRequest,
): Promise<ResumeAiThreadView> {
  const state = getOrCreateSession(request.path, request.scope, request.currentPage);
  state.scope = request.scope;
  state.currentPage = request.currentPage;

  // 先记录用户消息, 即便后续 API 失败用户也能看到自己说了什么
  state.turns.push({ role: 'user', text: request.prompt });

  try {
    const plan = await planResumeAiEdits({
      apiKey: request.apiKey,
      currentPage: request.currentPage,
      pageCount: request.pageCount,
      loadPageRegions: request.loadPageRegions,
      history: state.turns.slice(0, -1),
      path: request.path,
      prompt: request.prompt,
      scope: request.scope,
    });
    state.turns.push({ role: 'assistant', text: plan.reply });
    if (plan.suggestions.length > 0) {
      state.suggestions = [...state.suggestions, ...plan.suggestions];
    }
    const notice = plan.warnings && plan.warnings.length > 0
      ? `部分建议未通过校验 (${plan.warnings.length}): ${plan.warnings.join('；')}`
      : undefined;
    return makeView(state, request.path, notice);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    state.turns.push({ role: 'assistant', text: `[出错] ${message}` });
    return makeView(state, request.path, `请求失败: ${message}`);
  }
}

export async function applyResumeAiSuggestion(
  request: ApplyResumeAiSuggestionRequest,
): Promise<ResumeAiThreadView> {
  const state = getOrCreateSession(request.path);
  const suggestion = state.suggestions.find((s) => s.id === request.suggestionId);
  if (suggestion) suggestion.state = 'applied';
  return makeView(state, request.path);
}

export async function markResumeAiSuggestionApplied(
  request: ApplyResumeAiSuggestionRequest,
): Promise<ResumeAiThreadView> {
  return applyResumeAiSuggestion(request);
}

export async function markResumeAiSuggestionFailed(
  request: { path: string; suggestionId: string; errorMessage: string },
): Promise<ResumeAiThreadView> {
  const state = getOrCreateSession(request.path);
  const suggestion = state.suggestions.find((s) => s.id === request.suggestionId);
  if (suggestion) {
    suggestion.state = 'failed';
    suggestion.errorMessage = request.errorMessage;
  }
  return makeView(state, request.path);
}

export async function applyAllResumeAiSuggestions(
  request: { path: string },
): Promise<ResumeAiThreadView> {
  const state = getOrCreateSession(request.path);
  for (const s of state.suggestions) {
    if (s.state === 'pending') s.state = 'applied';
  }
  return makeView(state, request.path);
}

export async function markAllResumeAiSuggestionsApplied(
  request: { path: string },
): Promise<ResumeAiThreadView> {
  return applyAllResumeAiSuggestions(request);
}

export async function clearResumeAiSuggestions(
  request: { path?: string },
): Promise<ResumeAiThreadView> {
  const state = getOrCreateSession(request.path);
  state.suggestions = [];
  return makeView(state, request.path, '建议列表已清空');
}

