"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, Bookmark, BookOpen, Clock3, Download, FileText, ListChecks, Search, X } from "lucide-react";
import { Badge, Button, Input } from "./ui";
import {
  comparisonCsv, comparisonFinding, countLibrary, decodeIds, filterLibrary, jobFailureMessage, libraryStorageKey,
  rememberPaper, type ComparisonFinding, type LibrarySort,
} from "../lib/library-tools";
import { db } from "../lib/supabase";
import { ACTIVE_ANALYSIS_LIMIT, DAILY_ANALYSIS_LIMIT, getAnalysisQuotaUsage } from "../lib/analysis-quota";
import styles from "./ResearchLibrary.module.css";

type Paper = {
  id: string;
  title: string;
  status: string;
  storage_path: string;
  created_at: string;
  page_count: number | null;
};

type AnalysisResult = {
  analysis_version?: string;
  bibliographic?: {
    title?: string;
    authors?: string[];
    year?: string;
    venue?: string;
    doi?: string;
  };
  research_question?: string;
  methodology?: {
    design?: string;
    sample?: string;
    period?: string;
    data_sources?: string[];
    empirical_strategy?: string;
    identification_strategy?: string;
    panel_dimensions?: { observation_unit?: string; observation_frequency?: string };
    variables?: { name?: string; role?: string; definition?: string }[];
  };
  page_count?: number;
  findings?: ComparisonFinding[];
  robustness_checks?: { test?: string; result?: string }[];
  limitations?: { description?: string }[];
  keywords?: string[];
};

type AnalysisRecord = {
  paper_id: string;
  result: AnalysisResult;
  model: string;
  created_at: string;
};

type Job = {
  id: string;
  paper_id: string;
  status: string;
  stage: string;
  error_message: string | null;
  created_at: string;
  updated_at: string;
  completed_at?: string | null;
};

type ComparisonEntry = {
  paper: Paper;
  analysis: AnalysisRecord | null;
};

type ComparisonRow = {
  label: string;
  values: string[];
};

function textOrDash(value?: string | null) {
  return String(value ?? "").trim() || "—";
}

function listOrDash(values?: string[]) {
  return values?.filter(Boolean).join(" / ") || "—";
}

function formatDate(value: string) {
  return new Date(value).toLocaleString("ko-KR", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function jobStatusLabel(status?: string, paperStatus?: string) {
  const value = status || paperStatus || "uploaded";
  const labels: Record<string, string> = {
    queued: "분석 대기",
    processing: "분석 중",
    completed: "분석 완료",
    failed: "분석 실패",
    uploaded: "미분석",
  };
  return labels[value] || value;
}

function jobStageLabel(stage?: string) {
  const labels: Record<string, string> = {
    queued: "대기열",
    claimed: "분석 준비",
    pdf_extracted: "텍스트 추출 완료",
    pdf_download: "PDF 다운로드 및 텍스트 추출",
    gemini_analysis: "AI 분석",
    ai_analysis: "AI 분석",
    completed: "완료",
    failed: "실패",
  };
  return stage ? labels[stage] || stage : "—";
}

function buildComparisonRows(entries: ComparisonEntry[]): ComparisonRow[] {
  const values = (getValue: (result: AnalysisResult, entry: ComparisonEntry) => string) =>
    entries.map((entry) => entry.analysis ? getValue(entry.analysis.result || {}, entry) : "—");

  return [
    {
      label: "분석 상태",
      values: entries.map((entry) => entry.analysis ? "분석 결과 있음" : "분석 결과 없음"),
    },
    {
      label: "최근 분석일",
      values: values((_, entry) => entry.analysis?.created_at ? formatDate(entry.analysis.created_at) : "—"),
    },
    {
      label: "서지정보",
      values: values((result) => {
        const bib = result.bibliographic;
        if (!bib) return "—";
        return [
          bib.authors?.join(", "),
          bib.year,
          bib.venue,
          bib.doi ? "DOI: " + bib.doi : "",
        ].filter(Boolean).join(" · ") || "—";
      }),
    },
    {
      label: "연구 질문",
      values: values((result) => textOrDash(result.research_question)),
    },
    {
      label: "연구 설계",
      values: values((result) => textOrDash(result.methodology?.design)),
    },
    {
      label: "표본",
      values: values((result) => textOrDash(result.methodology?.sample)),
    },
    {
      label: "연구 기간",
      values: values((result) => textOrDash(result.methodology?.period)),
    },
    {
      label: "관측 단위",
      values: values((result) => textOrDash(result.methodology?.panel_dimensions?.observation_unit)),
    },
    {
      label: "관측 주기",
      values: values((result) => textOrDash(result.methodology?.panel_dimensions?.observation_frequency)),
    },
    {
      label: "데이터 출처",
      values: values((result) => listOrDash(result.methodology?.data_sources)),
    },
    {
      label: "추정 전략",
      values: values((result) => textOrDash(result.methodology?.empirical_strategy)),
    },
    {
      label: "식별 전략",
      values: values((result) => textOrDash(result.methodology?.identification_strategy)),
    },
    {
      label: "주요 변수",
      values: values((result) => result.methodology?.variables?.length
        ? result.methodology.variables.map((item) =>
            [item.name, item.role ? "(" + item.role + ")" : "", item.definition].filter(Boolean).join(" ")
          ).join("\n")
        : "—"),
    },
    {
      label: "주요 실증 결과",
      values: values((result, entry) => {
        const pageCount = result.page_count != null && entry.paper.page_count != null
          ? Math.min(result.page_count, entry.paper.page_count)
          : result.page_count ?? entry.paper.page_count ?? undefined;
        return Array.isArray(result.findings) && result.findings.length
          ? result.findings.map((item, index) => (index + 1) + ". " + comparisonFinding(item ?? {}, pageCount)).join("\n\n")
          : "—";
      }),
    },
    {
      label: "강건성 검증",
      values: values((result) => result.robustness_checks?.length
        ? result.robustness_checks.map((item) =>
            textOrDash(item.test) + ": " + textOrDash(item.result)
          ).join("\n")
        : "—"),
    },
    {
      label: "연구 한계",
      values: values((result) => result.limitations?.length
        ? result.limitations.map((item) => textOrDash(item.description)).join("\n")
        : "—"),
    },
    {
      label: "핵심 키워드",
      values: values((result) => listOrDash(result.keywords)),
    },
    {
      label: "분석 버전 및 모델",
      values: entries.map((entry) => entry.analysis
        ? textOrDash(entry.analysis.result?.analysis_version) + " · " + textOrDash(entry.analysis.model)
        : "—"),
    },
  ];
}

function JobBadge({ status }: { status: string }) {
  const variant = status === "completed" ? "default"
    : ["failed", "queued", "processing"].includes(status) ? "warning" : "secondary";
  return <Badge className={styles.paperStatus} variant={variant} data-status={status}>
    {jobStatusLabel(status)}
  </Badge>;
}

function LoadingRows() {
  return <div className={styles.skeleton} aria-hidden="true">
    <span /><span /><span />
  </div>;
}

export function ResearchLibrary({
  papers,
  searchIndex,
  onSearchIntent,
  userId,
  loading,
  loadError,
  openedPaperId,
  busy,
  onOpen,
  onResume,
}: {
  papers: Paper[];
  searchIndex?: Record<string, string>;
  onSearchIntent?: () => void;
  userId: string;
  loading: boolean;
  loadError: boolean;
  openedPaperId?: string;
  busy: boolean;
  onOpen: (paper: Paper) => void | Promise<void>;
  onResume: (paper: Paper, jobId: string) => void | Promise<void>;
}) {
  const [activeTab, setActiveTab] = useState<"library" | "jobs">("library");
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [sortOrder, setSortOrder] = useState<LibrarySort>("newest");
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [favorites, setFavorites] = useState<Set<string>>(new Set());
  const [history, setHistory] = useState<string[]>([]);
  const [storageNotice, setStorageNotice] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);
  const latestJobRequest = useRef(0);
  const comparisonRequest = useRef(0);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [selectionNotice, setSelectionNotice] = useState("");
  const [jobs, setJobs] = useState<Job[]>([]);
  const [jobsLoading, setJobsLoading] = useState(false);
  const [jobsError, setJobsError] = useState("");
  const [comparison, setComparison] = useState<ComparisonEntry[] | null>(null);
  const comparisonDialogRef = useRef<HTMLDialogElement | null>(null);
  const [differentOnly, setDifferentOnly] = useState(false);
  const [jobLimit, setJobLimit] = useState(20);
  const comparisonTriggerRef = useRef<HTMLElement | null>(null);
  const [compareLoading, setCompareLoading] = useState(false);
  const [compareError, setCompareError] = useState("");

  const quotaUsage = getAnalysisQuotaUsage(jobs, Date.now());
  const favoriteKey = libraryStorageKey(userId, "favorites");
  const recentKey = libraryStorageKey(userId, "recent");

  // Persist IDs only. Titles are always resolved against the signed-in user's live library.
  useEffect(() => {
    try { setFavorites(new Set(decodeIds(window.localStorage.getItem(favoriteKey)))); }
    catch { setFavorites(new Set()); }
    try { setHistory(decodeIds(window.sessionStorage.getItem(recentKey)).slice(0, 20)); }
    catch { setHistory([]); }
  }, [favoriteKey, recentKey]);

  useEffect(() => {
    if (!openedPaperId) return;
    setHistory((ids) => rememberPaper(ids, openedPaperId));
    try {
      const recent = rememberPaper(decodeIds(window.sessionStorage.getItem(recentKey)), openedPaperId);
      window.sessionStorage.setItem(recentKey, JSON.stringify(recent));
    } catch { /* Browsers with storage disabled still have in-memory history. */ }
  }, [openedPaperId, recentKey]);

  useEffect(() => {
    // Ignore a late comparison response after opening a report or leaving this tab.
    if (openedPaperId || activeTab !== "library") {
      comparisonRequest.current += 1;
      setCompareLoading(false);
    }
  }, [openedPaperId, activeTab]);

  function toggleFavorite(id: string) {
    const next = new Set(favorites);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setFavorites(next);
    try {
      window.localStorage.setItem(favoriteKey, JSON.stringify([...next]));
      setStorageNotice("");
    } catch {
      setStorageNotice("이 브라우저에서는 즐겨찾기를 저장할 수 없어 현재 화면에서만 유지됩니다.");
    }
  }

  function resetFilters() {
    setFavoritesOnly(false);
    setStatusFilter("all");
    setQuery("");
    searchRef.current?.focus();
  }

  const refreshJobs = useCallback(async () => {
    const request = ++latestJobRequest.current;
    setJobsLoading(true);
    try {
      const { data, error } = await db()
        .from("analysis_jobs")
        .select("id,paper_id,status,stage,error_message,created_at,updated_at,completed_at")
        .eq("user_id", userId)
        .order("created_at", { ascending: false })
        .limit(100);
      if (request !== latestJobRequest.current) return;
      if (error) throw error;
      setJobs((data ?? []) as Job[]);
      setJobsError("");
    } catch {
      if (request === latestJobRequest.current) {
        setJobsError("작업 이력을 갱신하지 못했습니다. 분석 상태가 실제와 다를 수 있습니다.");
      }
    } finally {
      if (request === latestJobRequest.current) setJobsLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    void refreshJobs();
    const onVisible = () => {
      if (!document.hidden) void refreshJobs();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      latestJobRequest.current += 1;
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [refreshJobs, busy]);

  useEffect(() => {
    const hasActiveJobs = jobs.some((job) => job.status === "queued" || job.status === "processing");
    if (!hasActiveJobs || jobsLoading) return;
    const timer = window.setTimeout(() => {
      if (!document.hidden) void refreshJobs();
    }, jobsError ? 15000 : 5000);
    return () => window.clearTimeout(timer);
  }, [jobs, jobsLoading, jobsError, refreshJobs]);

  useEffect(() => {
    if (!comparison) return;
    const dialog = comparisonDialogRef.current;
    if (!dialog) return;

    const previousFocus = comparisonTriggerRef.current
      ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    // The native top layer keeps background content inert for touch, keyboard and screen readers.
    dialog.showModal();
    return () => {
      dialog.close();
      document.body.style.overflow = previousOverflow;
      previousFocus?.focus();
      comparisonTriggerRef.current = null;
    };
  }, [comparison]);

  const latestJobByPaper = useMemo(() => {
    const latest = new Map<string, Job>();
    for (const job of jobs) {
      if (!latest.has(job.paper_id)) latest.set(job.paper_id, job);
    }
    return latest;
  }, [jobs]);

  const counts = useMemo(() => countLibrary(papers, latestJobByPaper), [papers, latestJobByPaper]);
  const displayCount = (value: number) => (loading || loadError) && !papers.length ? "—" : String(value).padStart(2, "0");
  const visiblePapers = useMemo(() => filterLibrary(papers, {
    query, searchIndex, status: statusFilter, sort: sortOrder, jobs: latestJobByPaper, favoritesOnly, favorites, history,
  }), [papers, query, searchIndex, statusFilter, sortOrder, latestJobByPaper, favoritesOnly, favorites, history]);
  const papersById = useMemo(() => new Map(papers.map((paper) => [paper.id, paper])), [papers]);
  const recentPaper = history.map((id) => papersById.get(id)).find(Boolean);
  const selectedPapers = selectedIds.map((id) => papersById.get(id)).filter((paper): paper is Paper => !!paper);
  const hasMetadata = !!searchIndex && Object.keys(searchIndex).length > 0;
  const filtering = !!query.trim() || statusFilter !== "all" || favoritesOnly;

  function toggleSelected(paperId: string) {
    const ids = selectedPapers.map((paper) => paper.id);
    setCompareError("");
    setSelectionNotice("");
    if (ids.includes(paperId)) setSelectedIds(ids.filter((id) => id !== paperId));
    else if (ids.length >= 4) setSelectionNotice("비교는 한 번에 최대 4편까지 가능합니다.");
    else setSelectedIds([...ids, paperId]);
  }

  async function openComparison(trigger: HTMLButtonElement) {
    if (selectedPapers.length < 2 || compareLoading) return;
    comparisonTriggerRef.current = trigger;
    setDifferentOnly(false);
    const request = ++comparisonRequest.current;
    setCompareLoading(true);
    setCompareError("");
    try {
      // Limit per paper, so a frequently reanalyzed paper cannot crowd out the others.
      const entries = await Promise.all(selectedPapers.map(async (paper) => {
        const { data, error } = await db()
          .from("analyses")
          .select("paper_id,result,model,created_at")
          .eq("user_id", userId)
          .eq("paper_id", paper.id)
          .eq("status", "completed")
          .order("created_at", { ascending: false })
          .limit(1);
        if (error) throw error;
        const record = data?.[0] as AnalysisRecord | undefined;
        return { paper, analysis: record?.paper_id === paper.id ? record : null };
      }));
      if (request === comparisonRequest.current) setComparison(entries);
    } catch {
      if (request !== comparisonRequest.current) return;
      setCompareError("분석 결과를 가져오지 못했습니다. 연결을 확인한 뒤 다시 비교해 주세요.");
    } finally {
      if (request === comparisonRequest.current) setCompareLoading(false);
    }
  }

  const comparisonRows = useMemo(() => comparison ? buildComparisonRows(comparison) : [], [comparison]);
  const differentRows = comparisonRows.filter(row => new Set(row.values).size > 1);
  const visibleRows = differentOnly ? differentRows : comparisonRows;
  const differingScope = differentRows
    .filter(row => ["표본", "연구 기간", "관측 단위", "관측 주기"].includes(row.label))
    .filter(row => new Set(row.values.filter(value => value !== "—")).size > 1)
    .map(row => row.label);

  function downloadComparison() {
    if (!comparison?.length) return;
    const rows = [
      ["비교 항목", ...comparison.map((entry) => entry.paper.title)],
      ...visibleRows.map((row) => [row.label, ...row.values]),
    ];
    const blob = new Blob([comparisonCsv(rows)], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "PaperSignal_논문비교_" + new Date().toISOString().slice(0, 10) + ".csv";
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <>
    <div className="stats">
      <div><p>전체 논문</p><strong>{displayCount(counts.total)}</strong><small>보관 중인 논문</small></div>
      <div><p>완료된 분석</p><strong>{displayCount(counts.completed)}</strong><small>분석 결과가 있는 논문</small></div>
      <div className="highlight"><p>분석 대기·진행</p><strong>{displayCount(counts.processing)}</strong><small>최근 작업 기준</small></div>
    </div>
    <section className={styles.panel} aria-label="논문 라이브러리">
      <div className={styles.tabs} role="tablist" aria-label="연구 공간 보기"
        onKeyDown={(event) => {
          if (!["ArrowRight", "ArrowLeft", "Home", "End"].includes(event.key)) return;
          event.preventDefault();
          const next = event.key === "Home" ? "library" : event.key === "End" ? "jobs"
            : activeTab === "library" ? "jobs" : "library";
          setActiveTab(next);
          document.getElementById("tab-" + next)?.focus();
        }}>
        {(["library", "jobs"] as const).map((tab) => (
          <button type="button" key={tab} id={"tab-" + tab} role="tab" className={styles.tab}
            aria-controls={"panel-" + tab} aria-selected={activeTab === tab}
            tabIndex={activeTab === tab ? 0 : -1} onClick={() => setActiveTab(tab)}>
            {tab === "library" ? <BookOpen size={16} aria-hidden="true" /> : <ListChecks size={16} aria-hidden="true" />}
            {tab === "library" ? "논문 목록" : "분석 작업"}
            <span>{tab === "library" ? papers.length : jobs.length === 100 ? "100+" : jobs.length}</span>
          </button>
        ))}
      </div>

      {jobsError && (
        <div className={styles.error} role="alert">
          {jobsError} <button type="button" className={styles.linkButton} disabled={jobsLoading}
            onClick={() => void refreshJobs()}>다시 확인</button>
        </div>
      )}

      <div role="tabpanel" id="panel-library" aria-labelledby="tab-library" hidden={activeTab !== "library"}>
        {papers.length === 0 ? (
          loading ? <LoadingRows /> : !loadError && <div className={styles.empty}>
            <FileText size={28} aria-hidden="true" />
            <strong>첫 논문을 추가해 보세요.</strong>
            <span>‘논문 추가’로 PDF를 올리거나 공개 논문을 찾아보세요.</span>
            <a href="#paper-discovery-heading">공개 논문 둘러보기 <ArrowRight size={15} aria-hidden="true" /></a>
          </div>
        ) : (
          <>
            {recentPaper && (
              <button type="button" className={styles.recent} onClick={() => void onOpen(recentPaper)}
                aria-label="최근 논문 다시 열기" aria-describedby="library-recent-title">
                <Clock3 size={16} aria-hidden="true" />
                <span>최근 논문 다시 열기</span>
                <strong id="library-recent-title">{recentPaper.title}</strong>
                <ArrowRight size={16} aria-hidden="true" />
              </button>
            )}

            <div className={styles.controls}>
              <div className={styles.searchBox}>
                <Search size={17} aria-hidden="true" />
                <Input ref={searchRef} type="search" value={query} onFocus={onSearchIntent}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder={hasMetadata ? "제목·저자·연도·방법 검색" : "논문 제목 검색"} aria-label="논문 제목 검색"
                  aria-describedby={hasMetadata ? "library-search-scope" : undefined} />
                {query && <Button variant="ghost" size="icon" type="button" className={styles.clearSearch}
                  aria-label="검색어 지우기" onClick={() => { setQuery(""); searchRef.current?.focus(); }}>
                  <X size={16} aria-hidden="true" />
                </Button>}
              </div>
              <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)} aria-label="분석 상태 필터">
                <option value="all">모든 상태</option>
                <option value="completed">분석 완료</option>
                <option value="processing">분석 중·대기</option>
                <option value="failed">분석 실패</option>
                <option value="uploaded">미분석</option>
              </select>
              <select value={sortOrder} onChange={(event) => setSortOrder(event.target.value as LibrarySort)} aria-label="논문 정렬">
                <option value="newest">최신순</option>
                <option value="oldest">오래된순</option>
                <option value="title">제목순</option>
                <option value="recent">최근 열람순</option>
              </select>
              <Button variant="outline" type="button" className={styles.filterButton} aria-pressed={favoritesOnly}
                onClick={() => setFavoritesOnly((current) => !current)} title="이 브라우저에 저장한 논문만 보기" aria-label="즐겨찾기만 보기">
                <Bookmark size={17} aria-hidden="true" fill={favoritesOnly ? "currentColor" : "none"} />
                <span>즐겨찾기</span>
              </Button>
            </div>
            {hasMetadata && <p className={styles.searchScope} id="library-search-scope">
              분석한 논문의 저자·발행연도·연구 방법까지 검색
            </p>}
            {storageNotice && <p className={styles.notice} role="status">{storageNotice}</p>}

            <div className={styles.selectionBar}>
              <span role="status">{filtering ? "검색 결과 " + visiblePapers.length + "편" : "전체 " + papers.length + "편"}</span>
              {filtering && (
                <button type="button" className={styles.linkButton} onClick={resetFilters}>필터 초기화</button>
              )}
              {selectedPapers.length ? (
                <div className={styles.comparisonActions} role="group" aria-label="선택한 논문 비교 도구">
                  <span role="status" className={styles.selectionStatus}>
                    {selectedPapers.length === 1 ? "한 편 더 선택하세요" : selectedPapers.length + "편 선택"}
                  </span>
                  <button type="button" className={styles.linkButton} disabled={compareLoading}
                    onClick={() => { setSelectedIds([]); setSelectionNotice(""); setCompareError(""); }}>
                    선택 해제
                  </button>
                  <Button type="button" className={styles.compareButton} disabled={selectedPapers.length < 2 || compareLoading}
                    aria-haspopup="dialog" onClick={event => void openComparison(event.currentTarget)}>
                    {compareLoading ? "비교 준비 중..." : "선택 논문 비교 (" + selectedPapers.length + "/4)"}
                  </Button>
                </div>
              ) : <small>체크한 논문 2~4편을 비교할 수 있어요.</small>}
            </div>
            {selectedPapers.length > 0 && (
              <div className={styles.chips} role="group" aria-label="비교 대상">
                {selectedPapers.map((paper) => (
                  <button key={paper.id} type="button" disabled={compareLoading} title={paper.title}
                    aria-label={paper.title + " 비교 대상에서 제외"} onClick={() => toggleSelected(paper.id)}>
                    <span>{paper.title}</span><X size={14} aria-hidden="true" />
                  </button>
                ))}
              </div>
            )}
            {selectionNotice && <p className={styles.notice} role="status">{selectionNotice}</p>}
            {compareError && <p className={styles.error} role="alert">{compareError}</p>}
            {visiblePapers.length === 0 ? (
              <div className={styles.empty}>
                {favoritesOnly && !favorites.size ? <Bookmark size={23} aria-hidden="true" /> : <Search size={23} aria-hidden="true" />}
                <strong>{favoritesOnly && !favorites.size ? "즐겨찾기에 추가한 논문이 없습니다." : "검색 결과가 없습니다."}</strong>
                <span>{favoritesOnly && !favorites.size ? "필터를 초기화하고 논문 옆 북마크를 눌러 보세요." : "검색어를 줄이거나 필터를 초기화해 보세요."}</span>
              </div>
            ) : visiblePapers.map((paper) => {
              const job = latestJobByPaper.get(paper.id);
              const status = job?.status || paper.status;
              const saved = favorites.has(paper.id);
              return (
                <article className={styles.paperRow} key={paper.id} data-selected={selectedIds.includes(paper.id)}>
                  <label className={styles.checkboxWrap}>
                    <input type="checkbox" aria-label={paper.title + " 비교 대상으로 선택"}
                      checked={selectedIds.includes(paper.id)} disabled={compareLoading}
                      onChange={() => toggleSelected(paper.id)} />
                  </label>
                  <button type="button" className={styles.paperButton} data-paper-id={paper.id}
                    onClick={() => void onOpen(paper)}>
                    <FileText className={styles.pdfIcon} aria-hidden="true" size={21} />
                    <span className={styles.paperInfo}>
                      <strong>{paper.title}</strong>
                      <small>{formatDate(paper.created_at)}{paper.page_count ? " · " + paper.page_count + "쪽" : ""}</small>
                    </span>
                    <JobBadge status={status} />
                  </button>
                  <button type="button" className={styles.bookmark} aria-label={paper.title + " 즐겨찾기"}
                    title={saved ? "즐겨찾기 해제" : "이 브라우저에 즐겨찾기 저장"} aria-pressed={saved}
                    onClick={() => toggleFavorite(paper.id)}>
                    <Bookmark size={18} aria-hidden="true" fill={saved ? "currentColor" : "none"} />
                  </button>
                  {(job?.status === "queued" || job?.status === "processing") && (
                    <button type="button" className={styles.resumeJobButton} disabled={busy}
                      onClick={() => void onResume(paper, job.id)}>
                      이어 확인 · {jobStageLabel(job.stage)}
                    </button>
                  )}
                  {job?.status === "failed" && (
                    <p className={styles.jobError}>{jobFailureMessage(job.error_message)}</p>
                  )}
                </article>
              );
            })}
          </>
        )}
      </div>
      <div id="panel-jobs" role="tabpanel" aria-labelledby="tab-jobs" hidden={activeTab !== "jobs"}>
        {activeTab === "jobs" && <>
          <div className={styles.jobHeading}>
            <strong>최근 분석 작업</strong>
            <button type="button" className={styles.refreshButton} onClick={() => void refreshJobs()} disabled={jobsLoading}>
              {jobsLoading ? "새로고침 중..." : "새로고침"}
            </button>
          </div>
          {!jobsError && (!jobsLoading || jobs.length > 0) && (
            <p className={styles.quotaUsage} role="status">
              최근 24시간 {quotaUsage.dailyUsed}/{DAILY_ANALYSIS_LIMIT}회 사용 · 동시 진행 {quotaUsage.activeCount}/{ACTIVE_ANALYSIS_LIMIT}건
            </p>
          )}
          {jobs.length === 0 ? (
            jobsLoading ? <LoadingRows /> : !jobsError && <div className={styles.empty}>
              <ListChecks size={25} aria-hidden="true" />
              <strong>아직 분석한 논문이 없습니다.</strong>
              <span>요청한 논문의 분석 상태와 결과를 이곳에서 확인할 수 있어요.</span>
            </div>
          ) : (
            <>
              {jobs.slice(0, jobLimit).map((job) => {
                const paper = papersById.get(job.paper_id);
                const active = job.status === "queued" || job.status === "processing";
                return (
                  <article className={styles.jobRow} key={job.id}>
                    <div className={styles.jobMain}>
                      <JobBadge status={job.status} />
                      <strong>{paper?.title || "논문 정보 없음"}</strong>
                      <small>{formatDate(job.created_at)} · {jobStageLabel(job.stage)}</small>
                      {job.status === "failed" && <p className={styles.jobError}>{jobFailureMessage(job.error_message)}</p>}
                    </div>
                    {paper && (
                      <button type="button" className={styles.openJobButton} disabled={busy}
                        onClick={() => void (active ? onResume(paper, job.id) : onOpen(paper))}>
                        {active ? "진행 확인" : "논문 열기"}
                      </button>
                    )}
                  </article>
                );
              })}
              <div className={styles.listFooter}>
                <span role="status">최근 {Math.min(jobs.length, jobLimit)}건 표시</span>
                {jobs.length > jobLimit && <Button variant="outline" size="sm" type="button"
                  onClick={() => setJobLimit(limit => limit + 20)}>이전 작업 더 보기</Button>}
              </div>
            </>
          )}
        </>}
      </div>

      {comparison && (
        <dialog className={styles.modal} aria-labelledby="paper-comparison-title"
          aria-describedby="paper-comparison-caption" ref={comparisonDialogRef}
          onCancel={event => { event.preventDefault(); setComparison(null); }}
          onClick={event => {
            if (event.target !== event.currentTarget) return;
            const rect = event.currentTarget.getBoundingClientRect();
            if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) {
              setComparison(null);
            }
          }}>
            <div className={styles.modalHeading}>
              <div>
                <h3 id="paper-comparison-title">논문 비교 분석</h3>
                <p id="paper-comparison-caption">{comparison.length}편 · 각 논문의 최근 완료 결과</p>
              </div>
              <Button variant="ghost" size="icon" type="button" className={styles.closeButton} onClick={() => setComparison(null)} aria-label="비교 창 닫기">
                <X size={20} aria-hidden="true" />
              </Button>
            </div>
            <p className={styles.compareHelp}>{differingScope.length > 0
              ? differingScope.join("·") + " 정보가 서로 다릅니다. 수치를 비교하기 전에 각 논문의 조건을 확인하세요."
              : "추정치의 단위와 연구 기간이 같은지 먼저 확인하세요."}</p>
            <div className={styles.modalActions}>
              <Button variant="outline" type="button" aria-pressed={differentOnly} className={styles.filterButton}
                disabled={!differentRows.length} onClick={() => setDifferentOnly(value => !value)}>
                다른 항목만 보기 ({differentRows.length})
              </Button>
              <Button type="button" className={styles.exportButton} onClick={downloadComparison}>
                <Download size={16} aria-hidden="true" /> {differentOnly ? "표시 항목 CSV" : "CSV 내보내기"}
              </Button>
            </div>
            <div className={styles.tableWrap} role="region" aria-label="논문 비교 표" tabIndex={0}>
              <table className={styles.compareTable}>
                <thead>
                  <tr>
                    <th scope="col">비교 항목</th>
                    {comparison.map((entry) => (
                      <th scope="col" key={entry.paper.id}>
                        <span className={styles.columnTitle} title={entry.paper.title}>{entry.paper.title}</span>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {visibleRows.map((row) => (
                    <tr key={row.label}>
                      <th scope="row">{row.label}</th>
                      {row.values.map((value, index) => <td key={comparison[index].paper.id}>
                        <span className={styles.inlineTitle} aria-hidden="true">{index + 1} · {comparison[index].paper.title}</span>
                        {value}
                      </td>)}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className={styles.modalFootnote} role="status">
              {visibleRows.length}개 항목 표시 · — 는 정보 없음 · CSV에는 현재 표시한 항목만 저장됩니다.
            </p>
        </dialog>
      )}
    </section>
    </>
  );
}
