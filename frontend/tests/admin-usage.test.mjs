import test from "node:test";
import assert from "node:assert/strict";
import { budgetStatusLabel, budgetUsage, costLabel, money } from "../lib/admin-usage.ts";

const sample = {
  event_count: 2, known_cost_events: 2, unknown_cost_events: 0,
  estimated_cost_usd: "3.25000000", monthly_budget_usd: "10.00",
  cost_coverage_complete: true, truncated: false,
};

test("the cost card distinguishes no calls, unpriced calls and confirmed free usage", () => {
  const free = { ...sample, estimated_cost_usd: "0.00000000" };
  assert.equal(costLabel(free), "$0.00");
  assert.equal(budgetUsage(free).ratio, 0);
  const unknown = { ...free, known_cost_events: 0, unknown_cost_events: 2 };
  assert.equal(costLabel(unknown), "미확정");
  assert.equal(budgetUsage(unknown).ratio, null);
  const empty = { ...free, event_count: 0, known_cost_events: 0 };
  assert.equal(costLabel(empty), "호출 없음");
  assert.equal(budgetUsage(empty).ratio, null);
});

test("eight-place charges survive formatting and are not reported as zero usage", () => {
  const tiny = { ...sample, estimated_cost_usd: "0.00000001" };
  assert.equal(costLabel(tiny), "$0.00000001");
  assert.match(budgetUsage(tiny).text, /0.1% 미만/);
  assert.equal(money(""), "미확정");
  assert.equal(money("NaN"), "미확정");
  assert.equal(money(null), "미확정");
});

test("an unset budget and a zero budget have independent explanations and no percentage", () => {
  const unset = budgetUsage({ ...sample, monthly_budget_usd: null });
  const zero = budgetUsage({ ...sample, monthly_budget_usd: "0.00" });
  assert.equal(unset.ratio, null);
  assert.equal(zero.ratio, null);
  assert.match(unset.text, /설정/);
  assert.match(zero.text, /0달러/);
  assert.doesNotMatch(zero.text, /%/);
});

test("partially priced or truncated usage reports the known share, including an overrun", () => {
  assert.equal(budgetUsage(sample).ratio, 32.5);
  const partial = { ...sample, known_cost_events: 1, unknown_cost_events: 1, monthly_budget_usd: "2.00" };
  assert.equal(costLabel(partial), "$3.25 (일부)");
  assert.equal(budgetUsage(partial).ratio, 162.5);
  assert.match(budgetUsage(partial).text, /확인된 비용만/);
  assert.match(budgetUsage({ ...sample, truncated: true }).text, /확인된 비용만/);
  for (const code of ["exceeded", "exceeded_with_unknown_costs", "exceeded_with_truncated_data", "exceeded_with_incomplete_data"]) {
    assert.match(budgetStatusLabel(code), /예산 초과/);
  }
  assert.equal(budgetStatusLabel("unsupported"), "상태 확인 필요");
});
