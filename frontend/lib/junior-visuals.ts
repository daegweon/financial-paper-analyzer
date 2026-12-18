/**
 * Pure presentation helpers for cited visual results. No image detection, AI,
 * inferred numerical values, or invented locations.
 */
import { findingReviewReasons, firstPaperCitation, paperText } from "./junior-guide.ts";
import type { JuniorEvidence, JuniorFinding } from "./junior-guide.ts";

export type VisualEvidence = JuniorEvidence;
export type VisualFinding = {
  claim?: string;
  table_reference?: string;
  model_or_column?: string;
  direction?: string;
  estimate?: string;
  statistical_significance?: string;
  evidence?: VisualEvidence[];
  significance_legend_evidence?: VisualEvidence[];
  verification?: JuniorFinding["verification"];
};
export type VisualCard = {
  kind: "table" | "chart";
  reference: string; claim: string; column: string; direction: string;
  estimate: string; significance: string; sourcePage: number | null;
  sourceQuote: string; legendPage: number | null; legendQuote: string;
  reviewReasons: string[];
  screening: "screen_passed" | "review_required";
};

function readable(value: unknown, max = 500): string {
  if (typeof value !== "string") return "";
  const normalized = value.replace(/\s+/g, " ").trim();
  return normalized.length > max ? normalized.slice(0, max - 1) + "…" : normalized;
}

/** Show only explicit references. Never infer image pixels, graph axes, units or significance. */
export function buildVisualReadingCards(
  result: { findings?: VisualFinding[]; page_count?: number } | null | undefined,
  maxCards = 6,
): VisualCard[] {
  const entries = Array.isArray(result?.findings) ? result.findings : [];
  const limit = Number.isFinite(maxCards) ? Math.max(0, Math.min(10, Math.floor(maxCards))) : 6;
  if (limit === 0) return [];
  const cards: VisualCard[] = [];
  const seen = new Set<string>();
  for (const finding of entries) {
    if (!finding || typeof finding !== "object") continue;
    const reference = readable(paperText(finding.table_reference), 120);
    if (!reference) continue;
    const claim = readable(paperText(finding.claim), 550);
    const column = readable(paperText(finding.model_or_column), 160);
    const cite = firstPaperCitation(finding.evidence, result?.page_count);
    const legend = firstPaperCitation(finding.significance_legend_evidence, result?.page_count);
    const reviewReasons = findingReviewReasons(finding.verification, cite);
    const estimate = readable(paperText(finding.estimate), 130);
    const direction = readable(paperText(finding.direction), 130);
    const significance = readable(paperText(finding.statistical_significance), 150);
    // Two rows may refer to the same model but report different estimates or footnotes.
    const key = JSON.stringify([reference, column, claim, estimate, direction, significance, cite, legend, reviewReasons]);
    if (seen.has(key)) continue;
    seen.add(key);
    cards.push({
      kind: /(?:\bfigure\b|\bfig\b\.?|\bchart\b|\bplot\b|그림|그래프)/i.test(reference) ? "chart" : "table",
      reference, claim, column, estimate, direction, significance, reviewReasons,
      sourcePage: cite?.page ?? null,
      sourceQuote: readable(cite?.quote, 300),
      legendPage: legend?.page ?? null,
      legendQuote: readable(legend?.quote, 300),
      screening: reviewReasons.length ? "review_required" : "screen_passed",
    });
    if (cards.length >= limit) break;
  }
  return cards;
}

// Illustrative exercises are kept separate from paper-derived cards and scores.
export const readingExercises = [
  {
    topic: "단위",
    question: "수익률 4%가 5%가 됐습니다. 두 수익률의 차이는 몇 퍼센트포인트인가요?",
    options: ["0.01%p", "1%p", "25%p"],
    correctIndex: 1,
    explanation: "5%에서 4%를 빼면 1%p입니다. 1%p는 100bp이고, 처음 4%를 기준으로 한 상대 증가율은 25%입니다.",
  },
  {
    topic: "표본",
    question: "기업 100곳을 5년간 매년 한 번씩 조사했지만 일부 연도의 자료가 빠졌습니다. 관측치 수는 어떻게 확인할까요?",
    options: ["500개로 계산", "기업 수인 100개로 계산", "해당 모형의 관측치 수 확인"],
    correctIndex: 2,
    explanation: "자료가 모두 있어야 100 × 5 = 500개가 됩니다. 결측치나 표본 제외 기준이 다르면 같은 표에서도 모형마다 관측치 수가 달라집니다.",
  },
  {
    topic: "유의성",
    question: "관찰 자료로 추정한 회귀계수의 p값이 0.03입니다. 미리 정한 유의수준이 5%일 때 할 수 있는 해석은 무엇인가요?",
    options: ["검정 가정하에 귀무가설 기각", "효과의 크기가 3%", "인과관계가 성립할 확률이 97%"],
    correctIndex: 0,
    explanation: "0.03이 기준인 0.05보다 작습니다. 효과의 크기는 계수와 변수 단위로 살펴보고, 인과관계는 연구 설계와 가정을 따로 검토합니다.",
  },
  {
    topic: "그래프",
    question: "두 선그래프에 같은 수익률 자료를 그렸는데 한쪽이 더 가파릅니다. 먼저 무엇을 확인할까요?",
    options: ["선의 색상", "두 축의 범위와 간격", "수익률이 더 높은 쪽"],
    correctIndex: 1,
    explanation: "세로축 범위를 좁히거나 가로축 기간을 압축하면 같은 변화도 가파르게 보입니다. 같은 기간과 단위로 맞추고 수치를 대조하세요.",
  },
] as const;
