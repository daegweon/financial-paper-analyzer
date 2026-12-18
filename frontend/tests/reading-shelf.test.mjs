import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { readingShelf, readingTopics, findReadings } from "../lib/reading-shelf.ts";

test("shelf only links to audited publisher articles, with matching bibliographic details", () => {
  const { papers } = JSON.parse(readFileSync(new URL("../../benchmark/manifest.json", import.meta.url), "utf8"));
  const audit = readFileSync(new URL("../../benchmark/results/license-audit-2026-11-20.md", import.meta.url), "utf8");
  assert.equal(readingShelf.length, 10);
  assert.equal(new Set(readingShelf.map(item => item.doi)).size, readingShelf.length);
  for (const item of readingShelf) {
    const entry = papers.find(paper => paper.doi === item.doi);
    assert.ok(entry);
    assert.equal(item.url, entry.article_url);
    assert.equal(new URL(item.url).protocol, "https:");
    assert.ok(["www.mdpi.com", "journals.plos.org"].includes(new URL(item.url).hostname));
    assert.equal(item.title, entry.title);
    assert.deepEqual(item.authors, entry.authors);
    assert.equal(item.year, entry.year);
    assert.equal(item.publisher, entry.publisher);
    assert.match(entry.access, /Open Access/i);
    assert.ok(audit.includes("[" + item.doi + "](https://doi.org/" + item.doi + ")"));
    assert.ok(item.question.endsWith("?") && item.keywords.trim());
  }
});

test("matches Korean questions, keywords and mixed fragments in any order", () => {
  assert.equal(findReadings("   ").length, 10);
  assert.equal(findReadings("국내  거시경제")[0].publisher, "PLOS ONE");
  assert.equal(findReadings("ｅｓｇ  2025 미국").length, 1);
  assert.equal(findReadings("Stereńczak 2020")[0].doi, findReadings("sterenczak")[0].doi);
  assert.equal(findReadings("Fama-French 모로코")[0].year, 2023);
  assert.equal(findReadings("10.1371/journal.pone.0300393")[0].publisher, "PLOS ONE");
  assert.deepEqual(findReadings("???"), []);
  assert.deepEqual(findReadings("국내  1990"), []);
});

test("topic filters intersect queries without losing curated order", () => {
  assert.equal(findReadings("ESG", "한국 증시").length, 0);
  assert.equal(findReadings("ESG", "포트폴리오·위험").length, 1);
  assert.equal(findReadings("", "한국 증시").length, 2);
  assert.deepEqual(new Set(readingShelf.slice(0, 4).map(item => item.topic)), new Set(readingTopics.slice(1)));
  assert.deepEqual(findReadings("", "전체"), readingShelf);
});
