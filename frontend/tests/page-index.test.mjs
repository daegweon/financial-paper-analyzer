import test from "node:test";
import assert from "node:assert/strict";
import { pageExcerpts, pageText } from "../lib/page-index.ts";

test("preserve PDF text runs and normalize fullwidth digits, ligatures and line breaks", () => {
  assert.equal(pageText([{str:"ﬁnan"}, {str:"ce",hasEOL:true}, {str:" Table  ２"}]), "finance Table 2");
  assert.equal(pageText([{str:"a".repeat(75000)}]).length, 60000);
});
test("section filters search actual pages in order, with one literal match per page", () => {
  const pages = [
    {page: 1, text: "Abstract Volatility of stocks"},
    {page: 4, text: "그림 2. VOLATILITY [0.5%]"},
    {page: 6, text: "결론 주가 수익률"},
  ];
  assert.deepEqual(pageExcerpts(pages,"volatility",null).map(row=>row.page), [1,4]);
  assert.deepEqual(pageExcerpts(pages,"volatility",2).map(row=>row.page), [4]);
  assert.equal(pageExcerpts(pages,"[0.5%]",null)[0].hit,"[0.5%]");
  assert.equal(pageExcerpts(pages,"",3)[0].hit,"결론");
  assert.deepEqual(pageExcerpts(pages,".*",null), []);
  assert.deepEqual(pageExcerpts(pages,"",1), []);
});
