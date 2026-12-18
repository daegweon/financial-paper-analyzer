import test from "node:test";
import assert from "node:assert/strict";
import { juniorGuideSummary, screenPassedFindingCandidates } from "../lib/junior-guide.ts";
import { buildStudySteps, buildStudyQuiz, gradeStudyQuiz, prepareStudyRetry, serializeStudyProgress } from "../lib/junior-learning.ts";
import { buildVisualReadingCards, readingExercises } from "../lib/junior-visuals.ts";
import { composeJuniorBrief, explainPaperMethods, roleOptions } from "../lib/junior-workflow.ts";

const supported = {
  table_reference: "Table 4",
  model_or_column: "Model A",
  claim: "Positive association",
  estimate: "0.14",
  evidence: [{ page: 5, quote: "Model A, 0.14" }],
  verification: { status: "screen_passed", numeric_supported: true },
};

test("unknown table references or method metadata never create placeholder paper facts", () => {
  for (const table_reference of ["확인 불가", "N/A", "not reported", "—"]) {
    assert.deepEqual(buildVisualReadingCards({ findings: [{ ...supported, table_reference }] }), []);
  }
  const paper = { methodology: { design: "확인 불가" }, bibliographic: { doi: "확인 불가" } };
  assert.equal(juniorGuideSummary(paper).method.design, null);
  assert.doesNotMatch(composeJuniorBrief(paper, "Test"), /DOI:/);
});

test("out-of-bounds main citations cannot be promoted anywhere, including the export", () => {
  for (const page of [0, -1, 8, Number.MAX_SAFE_INTEGER + 1, "3", 1.5]) {
    const evidence = [{ page, quote: "Model A, 0.14" }];
    const paper = { page_count: 7, findings: [{ ...supported, evidence }], research_question_evidence: evidence,
      methodology: { evidence } };
    assert.equal(buildVisualReadingCards(paper)[0].screening, "review_required");
    assert.equal(buildVisualReadingCards(paper)[0].sourcePage, null);
    assert.deepEqual(screenPassedFindingCandidates(paper), []);
    assert.ok(buildStudySteps(paper, "risk").every(step => step.sourcePage === null));
    assert.doesNotMatch(composeJuniorBrief(paper, "Test"), /Positive association/);
    assert.match(buildStudyQuiz(paper, "risk")[3].question, /없다면/);
  }
});

test("main citation and significance legend use their own in-range pages", () => {
  const item = {
    ...supported,
    evidence: [{ page: 65, quote: "Outside" }, ...supported.evidence],
    significance_legend_evidence: [{ page: 6, quote: "Significance levels" }],
  };
  const [card] = buildVisualReadingCards({ page_count: 6, findings: [item] });
  assert.equal(card.sourcePage, 5);
  assert.equal(card.legendPage, 6);
  assert.equal(card.screening, "screen_passed");
  assert.deepEqual(card.reviewReasons, []);
  assert.equal(buildVisualReadingCards({ page_count: 5, findings: [item] })[0].legendPage, null);
  const [legendOnly] = buildVisualReadingCards({ findings: [{ ...item, evidence: [] }] });
  assert.equal(legendOnly.screening, "review_required");
  assert.match(legendOnly.reviewReasons[0], /인용문/);
});

test("numeric, direction and significance conflicts each explain a review flag", () => {
  const verification = { ...supported.verification, unsupported_numeric_tokens: ["2.5"],
    direction_consistent: false, significance_supported: false };
  const paper = { findings: [{ ...supported, verification }] };
  const [card] = buildVisualReadingCards(paper);
  assert.equal(card.screening, "review_required");
  const message = card.reviewReasons.join(" ");
  for (const reason of [/숫자/, /부호/, /유의수준/]) assert.match(message, reason);
  assert.deepEqual(juniorGuideSummary(paper).findings, []);
});

test("a status without a completed numeric check is never treated as a pass", () => {
  const paper = { findings: [{ ...supported, verification: { status: "screen_passed" } }] };
  assert.equal(buildVisualReadingCards(paper)[0].screening, "review_required");
  assert.deepEqual(screenPassedFindingCandidates(paper), []);
});

test("distinct reported estimates or source notes remain visible for a repeated model", () => {
  const cards = buildVisualReadingCards({ findings: [
    supported, supported, { ...supported, estimate: "0.19" },
    { ...supported, significance_legend_evidence: [{ page: 7, quote: "legend" }] },
  ] });
  assert.deepEqual(cards.map(card => card.estimate), ["0.14", "0.19", "0.14"]);
  assert.equal(cards[2].legendPage, 7);
});

test("panel caveats, units and frequency follow original analysis into the practice and briefing", () => {
  const panel_dimensions = { observation_unit: "기업", observation_frequency: "분기", consistency_status: "source_conflict" };
  const paper = { methodology: { panel_dimensions } };
  const guide = juniorGuideSummary(paper);
  assert.equal(guide.method.unit, "기업");
  assert.equal(guide.method.frequency, "분기");
  assert.match(guide.sampleCheck, /표본 수/);
  assert.equal(buildStudySteps(paper, "technology")[1].task, guide.sampleCheck);
  const brief = composeJuniorBrief(paper, "Test");
  assert.ok(brief.includes(guide.sampleCheck));
  assert.match(brief, /관측 단위.*기업/);
  assert.match(brief, /관측 주기.*분기/);
  assert.equal(juniorGuideSummary({}).sampleCheck, null);
});

test("unbalanced and repeated cross-sectional samples are never multiplied by the whole period", () => {
  for (const consistency_status of ["not_applicable_unbalanced", "not_applicable_repeated_cross_section"]) {
    const paper = { methodology: { panel_dimensions: { consistency_status } } };
    assert.ok(juniorGuideSummary(paper).sampleCheck);
    assert.doesNotMatch(composeJuniorBrief(paper, "Test"), /×|곱한/);
  }
});

test("VaR, VAR and the English verb did trigger separate or no lessons", () => {
  const methods = design => explainPaperMethods({ methodology: { design } }).map(item => item.id);
  assert.deepEqual(methods("Value at Risk (VaR)"), ["value-at-risk"]);
  assert.deepEqual(methods("TVP-VAR"), ["var"]);
  assert.deepEqual(methods("VAR and VaR"), ["value-at-risk", "var"]);
  assert.deepEqual(methods("did not include a trend"), []);
  assert.deepEqual(methods("DiD regression"), ["difference-in-differences"]);
});

test("practice examples are distinct from paper facts, quizzes and exported briefings", () => {
  assert.deepEqual(readingExercises.map(q => q.topic), ["단위", "표본", "유의성", "그래프"]);
  assert.equal(readingExercises[0].options[readingExercises[0].correctIndex], "1%p");
  assert.match(readingExercises[0].explanation, /100bp/);
  for (const exercise of readingExercises) {
    assert.ok(exercise.options[exercise.correctIndex]);
    assert.ok(!composeJuniorBrief({}, "Test").includes(exercise.explanation));
  }
});

test("retry retains only correct answers, handles all error patterns and omits answers from storage", () => {
  for (const role of roleOptions) {
    const quiz = buildStudyQuiz({ findings: [supported] }, role.key);
    for (let mask = 0; mask < 16; mask++) {
      const answers = Object.fromEntries(quiz.map((q, index) => [q.id,
        mask & (1 << index) ? q.correctIndex : (q.correctIndex + 1) % 3]));
      const { retained, retryIds } = prepareStudyRetry(quiz, answers);
      assert.equal(retryIds.length, 4 - gradeStudyQuiz(quiz, answers).correct);
      assert.equal(gradeStudyQuiz(quiz, retained).correct, 4 - retryIds.length);
      for (const q of quiz.filter(q => retryIds.includes(q.id))) {
        assert.ok(!(q.id in retained));
        retained[q.id] = q.correctIndex;
      }
      assert.equal(gradeStudyQuiz(quiz, retained).correct, 4);
    }
  }
  const stored = serializeStudyProgress({ completed: [], bestScore: 4, answers: { role: 2 }, retryIds: ["source"] });
  assert.deepEqual(JSON.parse(stored), { version: 1, completed: [], bestScore: 4 });
});
