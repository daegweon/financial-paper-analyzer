import test from "node:test";
import assert from "node:assert/strict";
import {
  filterLibrary, decodeIds, jobFailureMessage, libraryStorageKey, rememberPaper, comparisonCsv,
  countLibrary, comparisonFinding,
} from "../lib/library-tools.ts";

const papers = [
  { id: "a", title: "ＥＴＦ_투자-10", status: "uploaded", created_at: "2026-03-02" },
  { id: "b", title: "ETF 투자 2", status: "completed", created_at: "2026-03-03" },
  { id: "c", title: "금리와 환율", status: "uploaded", created_at: "2026-03-01" },
];
const defaults = {
  query: "", status: "all", sort: "newest", favoritesOnly: false,
  favorites: new Set(["a", "b"]), history: ["c", "a"], jobs: new Map([["a", { status: "queued" }]]),
};
const matches = options => filterLibrary(papers, { ...defaults, ...options }).map(paper => paper.id);

test("matches multiple title fragments independent of sequence, width, spacing and case", () => {
  assert.deepEqual(matches({ query: " 투자   etF " }), ["b", "a"]);
  assert.deepEqual(matches({ query: "ETF_투자-10" }), ["a"]);
  assert.deepEqual(matches({ query: "투자 환율" }), []);
  assert.deepEqual(matches({ query: "_" }), ["a"]);
});

test("combines favorites, search and the latest job status with paper fallback", () => {
  assert.deepEqual(matches({ status: "processing", query: "ETF", favoritesOnly: true }), ["a"]);
  assert.deepEqual(matches({ status: "uploaded", favoritesOnly: true }), []);
  assert.deepEqual(matches({ status: "uploaded" }), ["c"]);
  assert.deepEqual(matches({ status: "failed", jobs: new Map([["b", { status: "failed" }]]) }), ["b"]);
});

test("orders by date, title and recent reading without mutating the original array", () => {
  assert.deepEqual(matches({ sort: "recent" }), ["c", "a", "b"]);
  assert.deepEqual(matches({ sort: "recent", history: ["missing"] }), ["b", "a", "c"]);
  assert.deepEqual(matches({ sort: "oldest" }), ["c", "a", "b"]);
  assert.deepEqual(matches({ sort: "title" }).filter(id => id !== "c"), ["b", "a"]);
  assert.deepEqual(papers.map(paper => paper.id), ["a", "b", "c"]);
});

test("reading and bookmark keys are account-specific and corrupt local values are ignored", () => {
  assert.notEqual(libraryStorageKey("a", "recent"), libraryStorageKey("b", "recent"));
  assert.notEqual(libraryStorageKey("a", "recent"), libraryStorageKey("a", "favorites"));
  for (const value of [null, "{", "7", "{}"]) assert.deepEqual(decodeIds(value), []);
  assert.deepEqual(decodeIds('[null,"a","a",1,"",{},"b"]'), ["a", "b"]);
  assert.deepEqual(matches({ favoritesOnly: true, favorites: new Set(["missing"]) }), []);
});

test("only the 20 most recently opened distinct paper IDs are kept", () => {
  assert.deepEqual(rememberPaper(["a", "b"], "b"), ["b", "a"]);
  const updated = rememberPaper(Array.from({ length: 20 }, (_, i) => String(i)), "new");
  assert.equal(updated.length, 20);
  assert.equal(updated.at(-1), "18");
});

test("CSV protects formula-like titles and preserves Korean, quotes, commas and line breaks", () => {
  for (const value of ["=1", "-1+1", "+123", "\t@SUM(A1)", " \r\n＝1", "\u200B+1"]) {
    assert.equal(comparisonCsv([[value]]), "\ufeff\"'" + value + "\"");
  }
  assert.equal(comparisonCsv([["논문", '값 "1", 2'], ["3.4%", "두\n줄"]]),
    '\ufeff"논문","값 ""1"", 2"\r\n"3.4%","두\n줄"');
});

test("job recovery text avoids rendering untrusted worker exception details", () => {
  assert.match(jobFailureMessage("30MB 이하 PDF만 분석할 수 있습니다."), /30MB/);
  assert.match(jobFailureMessage("텍스트 추출 오류"), /글자/);
  assert.match(jobFailureMessage("quota 429"), /한도/);
  for (const message of ["timeout /private/path", "internal error /private/path", null]) {
    assert.doesNotMatch(jobFailureMessage(message), /private|internal/);
  }
});

test("library statistics agree with status filters during reanalysis and queueing", () => {
  const jobs = new Map([["a", { status: "queued" }], ["b", { status: "processing" }], ["stale", { status: "completed" }]]);
  const counts = countLibrary(papers, jobs);
  assert.deepEqual(counts, { total: 3, processing: 2, completed: 0 });
  for (const status of ["processing", "completed"]) {
    assert.equal(counts[status], matches({ jobs, status }).length);
  }
});

test("comparison shows only cited pages, excludes placeholders and merges duplicate page numbers", () => {
  const row = comparisonFinding({
    claim: "거래량이 증가했다.", estimate: "2%", table_reference: "Table 1", model_or_column: "unknown",
    evidence: [{ page: 9, quote: "outside" }, { page: 2, quote: "2%" }, { page: 2, quote: "volume" },
      { page: 4, quote: "미확인" }, { page: 5, quote: "2% increase" }],
    verification: { status: "screen_passed", numeric_supported: true },
  }, 5);
  assert.match(row, /Table 1 · PDF 2, 5쪽/);
  assert.doesNotMatch(row, /unknown/);
  assert.match(row, /1차 대조 통과/);
});

test("comparison cannot pass unsupported, missing or contradictory findings", () => {
  const verification = { status: "screen_passed", numeric_supported: true };
  const valid = { claim: "증가했다.", evidence: [{ page: 2, quote: "Growth" }], verification };
  for (const overrides of [
    { claim: "확인 불가" }, { evidence: [] }, { evidence: [{ page: 3, quote: "Growth" }] },
    { evidence: [{ page: 2, quote: "N/A" }] }, { verification: { status: "screen_passed" } },
    { verification: { ...verification, direction_consistent: false } },
    { verification: { ...verification, unsupported_numeric_tokens: ["3.2"] } },
    { verification: { ...verification, significance_supported: false } },
  ]) {
    const row = comparisonFinding({ ...valid, ...overrides }, 2);
    assert.match(row, /원문 대조 필요/);
    assert.doesNotMatch(row, /1차 대조 통과/);
  }
});

test("search joins only matching paper metadata and tolerates partial index coverage", () => {
  const searchIndex = { b: "가나다 2024 패널 회귀분석", c: "라마바 2017 EVENT STUDY", stale: "금리 ETF 가나다" };
  assert.deepEqual(matches({ query: "ETF 가나다 ２０２４ 회귀", searchIndex }), ["b"]);
  assert.deepEqual(matches({ query: "환율 EVENT", searchIndex }), ["c"]);
  assert.deepEqual(matches({ query: "가나다 환율", searchIndex }), []);
  assert.deepEqual(matches({ query: "ETF", searchIndex }), ["b", "a"]);
  assert.deepEqual(matches({ query: "가나다" }), []);
});
