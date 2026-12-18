import { findingReviewReasons, firstPaperCitation, paperText, type JuniorFinding } from "./junior-guide.ts";

export type LibrarySort = "newest" | "oldest" | "title" | "recent";
type LibraryPaper = { id: string; title: string; status: string; created_at: string };
type LibraryOptions = {
  query: string;
  searchIndex?: Readonly<Record<string, string>>;
  status: string;
  sort: LibrarySort;
  favoritesOnly: boolean;
  favorites: ReadonlySet<string>;
  history: readonly string[];
  jobs: ReadonlyMap<string, { status: string }>;
};

function currentStatus(paper: LibraryPaper, jobs: LibraryOptions["jobs"]) {
  const status = jobs.get(paper.id)?.status ?? paper.status;
  return status === "queued" ? "processing" : status;
}

export function countLibrary(papers: readonly LibraryPaper[], jobs: LibraryOptions["jobs"]) {
  let completed = 0;
  let processing = 0;
  for (const paper of papers) {
    const status = currentStatus(paper, jobs);
    if (status === "completed") completed++;
    if (status === "processing") processing++;
  }
  return { total: papers.length, completed, processing };
}

function normalize(value: string) {
  return value.normalize("NFKC").toLowerCase().trim();
}

export function filterLibrary<T extends LibraryPaper>(papers: readonly T[], options: LibraryOptions): T[] {
  const query = normalize(options.query);
  const terms = query.split(/[\s_./()–—-]+/u).filter(Boolean);
  if (query && !terms.length) terms.push(query);
  const recent = new Map(options.history.map((id, index) => [id, index]));
  const rank = (id: string) => recent.get(id) ?? recent.size;

  return papers.filter((paper) => {
    if (options.favoritesOnly && !options.favorites.has(paper.id)) return false;
    if (options.status !== "all" && currentStatus(paper, options.jobs) !== options.status) return false;
    if (!terms.length) return true;
    const metadata = options.searchIndex?.[paper.id];
    const searchable = normalize(typeof metadata === "string" ? paper.title + " " + metadata : paper.title);
    return terms.every((term) => searchable.includes(term));
  }).sort((a, b) => {
    if (options.sort === "title") return a.title.localeCompare(b.title, "ko", { numeric: true });
    if (options.sort === "recent" && rank(a.id) !== rank(b.id)) return rank(a.id) - rank(b.id);
    const diff = Date.parse(a.created_at) - Date.parse(b.created_at);
    return options.sort === "oldest" ? diff : -diff;
  });
}

export function libraryStorageKey(userId: string, kind: "recent" | "favorites") {
  return "papersignal.library." + kind + "." + userId;
}

export function decodeIds(raw: string | null): string[] {
  try {
    const ids: unknown = JSON.parse(raw ?? "[]");
    if (!Array.isArray(ids)) return [];
    return [...new Set(ids.filter((id): id is string => typeof id === "string" && !!id.trim()))];
  } catch {
    return [];
  }
}

export function rememberPaper(ids: readonly string[], id: string) {
  return [id, ...ids.filter((value) => value !== id)].slice(0, 20);
}

export function comparisonCsv(rows: readonly (readonly string[])[]) {
  // Spreadsheet applications can evaluate formula-like text even inside quoted CSV cells.
  const quote = (value: string) => {
    const safe = /^[\s\p{Cf}]*[=+@\-＝＋＠－]/u.test(value) ? "'" + value : value;
    return '"' + safe.replace(/"/g, '""') + '"';
  };
  return "\ufeff" + rows.map((row) => row.map(quote).join(",")).join("\r\n");
}

// Worker exceptions can contain internal paths and provider responses.
export function jobFailureMessage(error: string | null) {
  const message = error ?? "";
  if (/30\s*MB/i.test(message)) return "파일 크기를 확인하고 30MB 이하의 PDF를 올려 주세요.";
  if (/권한|인증|로그인/.test(message)) return "로그인 상태와 원문 PDF 접근 권한을 확인해 주세요.";
  if (/텍스트 추출|스캔|암호화|암호가/.test(message)) return "잠금을 해제하고 글자를 선택할 수 있는 PDF를 올려 주세요.";
  if (/할당량|사용 한도|429|quota/i.test(message)) return "분석 한도를 확인한 뒤 잠시 후 다시 시도해 주세요.";
  if (/시간 초과|timeout|혼잡|일시적/i.test(message)) return "서버 응답이 지연됐습니다. 잠시 후 작업 상태를 다시 확인해 주세요.";
  return "논문을 열어 원문과 분석 상태를 확인한 뒤 다시 시도해 주세요.";
}

export type ComparisonFinding = JuniorFinding & {
  direction?: string;
  estimate?: string;
  statistical_significance?: string;
  table_reference?: string;
  model_or_column?: string;
};

export function comparisonFinding(item: ComparisonFinding, pageCount?: number) {
  const claim = paperText(item.claim);
  const evidence = Array.isArray(item.evidence) ? item.evidence : [];
  const citations = evidence.flatMap((entry) => {
    const citation = firstPaperCitation([entry], pageCount);
    return citation ? [citation] : [];
  });
  const pages = [...new Set(citations.map((cite) => cite.page))];
  const reasons = findingReviewReasons(item.verification, citations[0] ?? null);
  if (!claim) reasons.push("논문에서 결과에 해당하는 문장을 확인하세요.");
  const source = [
    paperText(item.table_reference), paperText(item.model_or_column),
    pages.length ? "PDF " + pages.join(", ") + "쪽" : "",
  ].filter(Boolean).join(" · ");
  return [
    claim || "주장 미확인",
    "방향: " + (paperText(item.direction) || "—") + " · 추정치: " + (paperText(item.estimate) || "—") +
      " · 유의성: " + (paperText(item.statistical_significance) || "—"),
    source,
    reasons.length ? "원문 대조 필요 · " + reasons.join(" ") : "수치·표 맥락 1차 대조 통과",
  ].filter(Boolean).join("\n");
}
