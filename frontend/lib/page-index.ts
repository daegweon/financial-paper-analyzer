// Only literal page excerpts are shown. Section labels are search suggestions.
export type IndexedPage = { page: number; text: string };
export const sectionSearches = [
  { label: "초록", pattern: /\babstract\b|국문\s*초록|초록|요약/iu },
  { label: "데이터·방법", pattern: /\b(?:data(?:set)?s?|sample|method(?:ology|s)?|research design|empirical strategy)\b|자료|연구\s*방법|표본|데이터/iu },
  { label: "표·그림", pattern: /(?:\b(?:table|fig(?:ure)?\.?)|표|그림)\s*[.:\-]?[\s(]*[0-9ⅰ-ⅹIVX]/iu },
  { label: "결과·결론", pattern: /\b(?:results?|findings?|conclusions?|discussion)\b|실증\s*결과|분석\s*결과|결론/iu },
];
export function pageExcerpts(pages: IndexedPage[], term: string, section: number | null) {
  const query = term.normalize("NFKC").replace(/\s+/g, " ").trim().toLowerCase();
  const pattern = section == null ? undefined : sectionSearches[section]?.pattern;
  return pages.flatMap(({ page, text }) => {
    if (!text) return [];
    const where = pattern?.exec(text);
    if (pattern && !where) return [];
    const pos = query ? text.toLowerCase().indexOf(query) : where?.index ?? 0;
    if (pos < 0) return [];
    const length = query.length || where?.[0].length || 0;
    return [{
      page,
      before: (pos > 56 ? "…" : "") + text.slice(Math.max(0, pos - 56), pos),
      hit: text.slice(pos, pos + length),
      after: text.slice(pos + length, pos + length + 132) + (text.length > pos + length + 132 ? "…" : ""),
    }];
  });
}

export function pageText(items: readonly { str?: string; hasEOL?: boolean }[]) {
  let value = "";
  for (const item of items) {
    if (typeof item.str !== "string") continue;
    value += item.str + (item.hasEOL ? " " : "");
    if (value.length >= 60_000) break;
  }
  return value.normalize("NFKC").replace(/\s+/gu, " ").trim().slice(0, 60_000);
}
