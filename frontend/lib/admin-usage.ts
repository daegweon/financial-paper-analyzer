/** The server sends decimal US dollar strings with up to eight places. */
const dollars = new Intl.NumberFormat("en-US", {
  style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 8,
});

export function money(value: string | null): string {
  return value !== null && /^\d+(?:\.\d{1,8})?$/.test(value) && Number.isFinite(Number(value))
    ? dollars.format(Number(value)) : "미확정";
}

type CostGroup = {
  event_count: number;
  known_cost_events: number;
  unknown_cost_events: number;
  estimated_cost_usd: string;
};

export function costLabel(group: CostGroup) {
  if (group.event_count === 0) return "호출 없음";
  if (!group.known_cost_events) return "미확정";
  const amount = money(group.estimated_cost_usd);
  return group.unknown_cost_events > 0 && amount !== "미확정" ? amount + " (일부)" : amount;
}

export function budgetUsage(group: CostGroup & {
  monthly_budget_usd: string | null;
  truncated: boolean;
  cost_coverage_complete: boolean;
}) {
  const limit = group.monthly_budget_usd;
  if (limit === null) return { ratio: null, text: "예산을 설정하면 사용률을 확인할 수 있습니다." };
  if (money(limit) === "미확정") return { ratio: null, text: "예산 설정을 확인해 주세요." };
  if (Number(limit) === 0) return { ratio: null, text: "예산이 0달러여서 사용률을 계산할 수 없습니다." };
  if (!group.event_count) return { ratio: null, text: "조회한 달에 기록된 호출이 없습니다." };
  if (!group.known_cost_events || money(group.estimated_cost_usd) === "미확정") {
    return { ratio: null, text: "비용이 확인된 호출이 없어 사용률이 미확정입니다." };
  }
  const ratio = Number(group.estimated_cost_usd) / Number(limit) * 100;
  const partial = group.truncated || group.unknown_cost_events > 0 || !group.cost_coverage_complete;
  const percent = ratio > 0 && ratio < 0.1 ? "0.1% 미만" : ratio.toFixed(1) + "%";
  return { ratio, text: (partial ? "확인된 비용만 반영한 사용률 " : "예산 사용률 ") + percent };
}

const budgetLabels: Record<string, string> = {
  not_configured: "예산 미설정",
  within_budget: "예산 범위 내",
  exceeded: "예산 초과",
  exceeded_with_unknown_costs: "예산 초과 · 미확정 비용 있음",
  exceeded_with_incomplete_data: "예산 초과 · 집계 일부 누락",
  exceeded_with_truncated_data: "예산 초과 · 조회 한도 도달",
  incomplete_unknown_costs: "미확정 비용 있음",
  incomplete_truncated: "조회 한도 도달 · 전체 비용 미확인",
};

export function budgetStatusLabel(value: string) {
  return Object.hasOwn(budgetLabels, value) ? budgetLabels[value] : "상태 확인 필요";
}
