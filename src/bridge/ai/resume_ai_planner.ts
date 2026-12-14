/**
 * Resume AI edit planner: region lookup, prompt building, strict JSON parsing,
 * scoped `(pageIndex, regionId)` validation, and zero-side-effect WASM preflight.
 *
 * Extracted from `resume_ai_client.ts` to keep transport/session state separate
 * from planning & validation logic (single responsibility).
 */
import type {
  PdfPersistableRegionPatch,
  ResumeAiPlanResult,
  ResumeAiScope,
  ResumeAiStyleSuggestion,
  ResumeAiSuggestion,
  ResumeChatTurn,
  ResumeRegionKind,
} from './resume_ai_types';
import { getDocumentSession } from '../shared/session_singletons';
import { getWasmApi } from '../shared/wasm_loader';

export interface EditableRegionSummary {
  pageIndex: number;
  regionId: string;
  kind: ResumeRegionKind;
  text: string;
}

export interface PreflightValidationResult {
  ok: boolean;
  failureCode?: string;
  retryable?: boolean;
  message?: string;
  nextAction?: string;
}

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

export type CompletePromptFn = (
  apiKey: string,
  history: ResumeChatTurn[],
  prompt: string,
) => Promise<string>;

const MAX_WHOLE_DOC_PAGES = 20;

interface RawAiEditItem {
  pageIndex?: number;
  regionId?: string;
  originalText?: string;
  suggestedText?: string;
  style?: Record<string, unknown>;
  summary?: string;
  confidence?: number;
}

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

function sanitizeStyleSuggestion(
  raw: unknown,
  warnings: string[],
): ResumeAiStyleSuggestion | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return undefined;
  }
  const src = raw as Record<string, unknown>;
  const out: ResumeAiStyleSuggestion = {};
  if (typeof src.bold === 'boolean') out.bold = src.bold;
  if (typeof src.italic === 'boolean') out.italic = src.italic;
  if (typeof src.underline === 'boolean') out.underline = src.underline;
  if (src.color !== undefined) {
    if (typeof src.color === 'string' && HEX_COLOR_RE.test(src.color.trim())) {
      out.color = src.color.trim();
    } else {
      warnings.push(`INVALID_STYLE_COLOR: 忽略非法颜色值 ${String(src.color)}`);
    }
  }
  if (src.fontSize !== undefined) {
    if (typeof src.fontSize === 'number' && Number.isFinite(src.fontSize) && src.fontSize >= 6 && src.fontSize <= 96) {
      out.fontSize = src.fontSize;
    } else {
      warnings.push(`INVALID_STYLE_FONT_SIZE: 忽略越界字号 ${String(src.fontSize)}（有效范围 6–96）`);
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

interface RawAiPlanPayload {
  reply?: string;
  edits?: RawAiEditItem[];
}

function normalizeWhitespace(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function regionTextFallback(value: unknown): string {
  return typeof value === 'string' ? value : '';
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

function classifyPreflightError(
  error?: { type?: string; message?: string } | null,
): Omit<PreflightValidationResult, 'ok'> {
  const errorType = error?.type;
  const message = error?.message || errorType || 'validatePatch 预检失败';

  if (errorType === 'notFound') {
    return {
      failureCode: 'TARGET_NOT_FOUND',
      retryable: false,
      message,
      nextAction: 'refresh-page-content',
    };
  }
  if (errorType === 'invalidState') {
    if (/UNENCODABLE_FONT_MISSING_TOUNICODE|missing.*tounicode|lacks.*tounicode/i.test(message)) {
      return {
        failureCode: 'UNENCODABLE_FONT_MISSING_TOUNICODE',
        retryable: false,
        message: '该区域字体缺少 ToUnicode 映射，暂不可安全自动改写，请手动编辑或替换字体',
        nextAction: 'manual-edit-or-replace-font',
      };
    }
    const isTextMismatch = /originaltext|mismatch|原文不匹配/i.test(message);
    return isTextMismatch
      ? {
          failureCode: 'ORIGINAL_TEXT_MISMATCH',
          retryable: false,
          message,
          nextAction: 'refresh-page-content',
        }
      : {
          failureCode: 'EDIT_DENIED',
          retryable: false,
          message,
          nextAction: 'check-edit-state',
        };
  }
  if (errorType === 'ioError') {
    return {
      failureCode: 'IO_ERROR',
      retryable: true,
      message,
      nextAction: 'retry',
    };
  }
  return {
    failureCode: 'PREFLIGHT_REJECTED',
    retryable: false,
    message,
    nextAction: 'refresh-page-content',
  };
}

export function validatePatchPreflight(patch: unknown): PreflightValidationResult {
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
    if (!resp || typeof resp.ok !== 'boolean' || resp.ok) {
      return { ok: true };
    }
    return {
      ok: false,
      ...classifyPreflightError(resp.error),
    };
  } catch (error) {
    return {
      ok: false,
      failureCode: 'PREFLIGHT_ERROR',
      retryable: true,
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
    '{"reply":"给用户的中文说明","edits":[{"pageIndex":0,"regionId":"...","originalText":"...","suggestedText":"...","style":{"bold":true,"color":"#1D4ED8","fontSize":14},"summary":"修改理由","confidence":0.9}]}',
    '约束：',
    '1. 只能修改下面列表中的 (pageIndex, regionId)；originalText 必须与对应文本完全一致。',
    '2. style 为可选字段，支持 bold / italic / underline（布尔）、color（#RRGGBB）、fontSize（6–96）；仅调整样式时 suggestedText 可省略。',
    '3. 如果无需修改或无法安全修改，edits 返回空数组 []，并在 reply 中说明原因。',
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

export function extractJsonObject<T = RawAiPlanPayload>(rawText: string): T | null {
  const trimmed = rawText.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  try {
    const parsed = JSON.parse(candidate) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as T;
    }
    return null;
  } catch {
    const start = candidate.indexOf('{');
    const end = candidate.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        const parsed = JSON.parse(candidate.slice(start, end + 1)) as unknown;
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          return parsed as T;
        }
      } catch {
        return null;
      }
    }
    return null;
  }
}

let suggestionSeq = 0;

export async function planResumeAiEditsWith(
  request: PlanResumeAiRequest,
  completePrompt: CompletePromptFn,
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
    const reply = await completePrompt(request.apiKey, request.history, request.prompt);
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
  const rawReply = await completePrompt(request.apiKey, request.history, planningPrompt);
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
    const style = sanitizeStyleSuggestion(edit.style, warnings);
    const suggestedText = typeof edit.suggestedText === 'string'
      ? edit.suggestedText
      : style
        ? regionTextFallback(edit.originalText)
        : '';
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
    const effectiveSuggestedText = suggestedText || (style ? region.text : '');
    if (!style && normalizeWhitespace(effectiveSuggestedText) === normalizeWhitespace(region.text)) {
      continue;
    }

    let finalPatch: PdfPersistableRegionPatch;
    if (region.pageIndex === request.currentPage) {
      const rawPatch = docSession?.buildRegionPatch?.(
        region.pageIndex,
        region.regionId,
        region.kind,
        region.text,
        effectiveSuggestedText,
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
      finalPatch = buildDeferredRegionPatch(region, effectiveSuggestedText);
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
      suggestedText: effectiveSuggestedText,
      ...(style ? { style } : {}),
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
