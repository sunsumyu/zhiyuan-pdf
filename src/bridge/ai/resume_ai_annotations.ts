/**
 * AI annotation suggestions (`[annot-ai]` protocol MVP — Ticket 02).
 *
 * Reuses `PdfPageAnnotationTarget` from `pdf_comment_contracts.ts` and
 * `extractJsonObject` from `resume_ai_planner.ts` so AI can propose
 * non-destructive comment/highlight annotations without mutating body text.
 */
import type { PdfPageAnnotationTarget } from '../comment/pdf_comment_contracts';
import { extractJsonObject } from './resume_ai_planner';

export type ResumeAiAnnotationKind = 'comment' | 'highlight';

export interface ResumeAiAnnotationSuggestion {
  id: string;
  path: string;
  pageIndex: number;
  targetId: string;
  targetLabel: string;
  annotationKind: ResumeAiAnnotationKind;
  contents: string;
  summary: string;
  state: 'pending' | 'applied' | 'failed';
  errorMessage?: string;
}

export interface PlanResumeAiAnnotationsRequest {
  apiKey: string;
  path: string;
  currentPage: number;
  prompt: string;
  targets: PdfPageAnnotationTarget[];
}

export interface PlanResumeAiAnnotationsResult {
  reply: string;
  suggestions: ResumeAiAnnotationSuggestion[];
  warnings: string[];
}

export interface ApplyResumeAiAnnotationPayload {
  pageIndex: number;
  targetId: string;
  annotationKind: ResumeAiAnnotationKind;
  contents: string;
}

interface RawAiAnnotationItem {
  pageIndex?: number;
  targetId?: string;
  annotationKind?: string;
  contents?: string;
  summary?: string;
}

interface RawAiAnnotationPayload {
  reply?: string;
  annotations?: RawAiAnnotationItem[];
}

function buildAnnotationPlanningPrompt(
  userPrompt: string,
  currentPage: number,
  targets: PdfPageAnnotationTarget[],
): string {
  const payload = targets.map((t) => ({
    pageIndex: t.pageIndex,
    targetId: t.id,
    kind: t.kind,
    label: t.label,
  }));
  return [
    '你是 PDF 文档批注助手。请严格返回一个 JSON 对象，不要输出多余解释文字。',
    'JSON 格式：',
    '{"reply":"给用户的中文说明","annotations":[{"pageIndex":0,"targetId":"...","annotationKind":"comment","contents":"批注内容","summary":"简短标题"}]}',
    '约束：',
    '1. 只能引用下面列表中的 (pageIndex, targetId)。',
    '2. annotationKind 仅支持 "comment" 或 "highlight"。',
    '3. contents 必须是非空中文或英文批注文本。',
    `当前页：第 ${currentPage + 1} 页。`,
    `可用批注目标 JSON：\n${JSON.stringify(payload)}`,
    `用户需求：${userPrompt}`,
  ].join('\n\n');
}

let annotSeq = 0;

export async function planResumeAiAnnotations(
  request: PlanResumeAiAnnotationsRequest,
  completePrompt: (apiKey: string, prompt: string) => Promise<string>,
): Promise<PlanResumeAiAnnotationsResult> {
  if (request.targets.length === 0) {
    return {
      reply: '当前页没有可用的批注目标',
      suggestions: [],
      warnings: ['NO_ANNOT_TARGETS: 当前页没有可挂载批注的区域目标'],
    };
  }

  const rawReply = await completePrompt(
    request.apiKey,
    buildAnnotationPlanningPrompt(request.prompt, request.currentPage, request.targets),
  );
  const parsed = extractJsonObject<RawAiAnnotationPayload>(rawReply);
  if (!parsed) {
    return {
      reply: rawReply,
      suggestions: [],
      warnings: ['INVALID_ANNOT_PLAN_JSON: 模型未返回合法的批注 JSON'],
    };
  }

  const targetMap = new Map(
    request.targets.map((t) => [`${t.pageIndex}:${t.id}`, t]),
  );
  const suggestions: ResumeAiAnnotationSuggestion[] = [];
  const warnings: string[] = [];

  for (const item of Array.isArray(parsed.annotations) ? parsed.annotations : []) {
    const pageIndex = typeof item.pageIndex === 'number' && Number.isInteger(item.pageIndex) && item.pageIndex >= 0
      ? item.pageIndex
      : request.currentPage;
    const targetId = typeof item.targetId === 'string' ? item.targetId.trim() : '';
    const target = targetMap.get(`${pageIndex}:${targetId}`);
    if (!target) {
      warnings.push(
        `ANNOT_TARGET_NOT_FOUND: 未在第 ${pageIndex + 1} 页找到批注目标 ${targetId || '(empty)'}`,
      );
      continue;
    }

    if (item.annotationKind !== 'comment' && item.annotationKind !== 'highlight') {
      warnings.push(
        `UNSUPPORTED_ANNOT_KIND: 不支持的批注类型 ${String(item.annotationKind)}（仅支持 comment / highlight）`,
      );
      continue;
    }

    const contents = typeof item.contents === 'string' ? item.contents.trim() : '';
    if (!contents) {
      warnings.push(`EMPTY_ANNOT_CONTENTS: 目标 ${targetId} 的批注内容为空`);
      continue;
    }

    annotSeq += 1;
    suggestions.push({
      id: `ai-annot-${Date.now()}-${annotSeq}`,
      path: request.path,
      pageIndex: target.pageIndex,
      targetId: target.id,
      targetLabel: target.label,
      annotationKind: item.annotationKind,
      contents,
      summary: typeof item.summary === 'string' && item.summary.trim().length > 0
        ? item.summary.trim()
        : item.annotationKind === 'highlight'
          ? '高亮重点'
          : '批注建议',
      state: 'pending',
    });
  }

  return {
    reply: typeof parsed.reply === 'string' && parsed.reply.trim().length > 0
      ? parsed.reply.trim()
      : suggestions.length > 0
        ? `已生成 ${suggestions.length} 条批注建议`
        : '已完成审阅，暂无可应用的批注建议',
    suggestions,
    warnings,
  };
}

export interface CommentBridgeWriter {
  addRegionCommentRequest: (path: string, request: Record<string, unknown>) => Promise<void>;
}

export async function applyAnnotationViaCommentBridge(
  suggestion: ResumeAiAnnotationSuggestion,
  bridge: CommentBridgeWriter,
): Promise<ResumeAiAnnotationSuggestion> {
  return applyResumeAiAnnotation(suggestion, async (payload) => {
    await bridge.addRegionCommentRequest(suggestion.path, {
      pageIndex: payload.pageIndex,
      targetId: payload.targetId,
      kind: payload.annotationKind,
      contents: payload.contents,
    });
  });
}

export async function applyResumeAiAnnotation(
  suggestion: ResumeAiAnnotationSuggestion,
  applyTarget: (payload: ApplyResumeAiAnnotationPayload) => Promise<void>,
): Promise<ResumeAiAnnotationSuggestion> {
  if (suggestion.state === 'applied') {
    return suggestion;
  }
  try {
    await applyTarget({
      pageIndex: suggestion.pageIndex,
      targetId: suggestion.targetId,
      annotationKind: suggestion.annotationKind,
      contents: suggestion.contents,
    });
    return {
      ...suggestion,
      state: 'applied',
      errorMessage: undefined,
    };
  } catch (error) {
    return {
      ...suggestion,
      state: 'failed',
      errorMessage: error instanceof Error ? error.message : String(error),
    };
  }
}
