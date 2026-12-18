"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import { db } from "../lib/supabase";
import { clampPdfPage, commitPdfPageInput, originalPdfPageUrl, pdfLinkNeedsRefresh } from "../lib/pdf-viewer";
import { AuthScreen } from "../components/AuthScreen";
import { Button, Badge, Card } from "../components/ui";
import { useLibrarySearch } from "../lib/use-library-search";
import { PaperSignalBrand } from "../components/WelcomePanel";
import { PdfTextSearch } from "../components/PdfTextSearch";
import { ReadingShelf } from "../components/ReadingShelf";
import { firstPaperCitation, findingReviewReasons, screenPassedFindingCandidates, paperText } from "../lib/junior-guide";
import { LibraryBig, Compass, ChartColumn, BookOpen, ArrowDown, Plus, ShieldCheck } from "lucide-react";
import { ResearchLibrary } from "../components/ResearchLibrary";
import { BetaGettingStarted } from "../components/BetaGettingStarted";
import { isAcceptedPdf, sourcePdfFailureMessage, uploadFailureMessage } from "../lib/beta-ux";
import { JuniorPaperGuide } from "../components/JuniorPaperGuide";
import { JuniorVisualReading } from "../components/JuniorVisualReading";
import { JuniorWorkplaceGuide } from "../components/JuniorWorkplaceGuide";
import { EvidencePageCount, EvidencePopover } from "../components/EvidencePopover";
import { authCallbackError, cleanAuthErrorUrl } from "../lib/auth-feedback";
import { AnalysisWatchStopped, checkApiHealth, findActiveAnalysisJob, startAnalysisJob, waitForAnalysisJob } from "../lib/analysis-job";
import type { ActiveAnalysisJob, EngineMode } from "../lib/analysis-job";
import type { User } from "@supabase/supabase-js";

type Evidence = { page: number; quote: string; contexts?: string[] };
type Claim = { text: string; evidence: Evidence[] };
type Finding = {
  claim: string;
  direction: string;
  estimate: string;
  statistical_significance: string;
  table_reference?: string;
  model_or_column?: string;
  significance_legend_evidence?: Evidence[];
  evidence: Evidence[];
  verification?: {
    status: string;
    numeric_supported: boolean;
    unsupported_numeric_tokens: string[];
    direction_consistent: boolean | null;
    significance_supported: boolean | null;
    method: string;
  };
};
type Variable = { name: string; role: string; definition: string; evidence: Evidence[] };
type SampleCountReport = {
  metric: string;
  label: string;
  count: number;
  section: string;
  evidence: Evidence[];
};
type SampleCountConflict = {
  metric: string;
  label: string;
  reported_values: number[];
  sections: string[];
  evidence: Evidence[];
};
type PanelDimensions = {
  study_design_type?: string;
  study_design_evidence?: Evidence[];
  panel_balance?: string;
  panel_balance_evidence?: Evidence[];
  cross_sectional_units_count?: number | null;
  time_periods_count?: number | null;
  reported_total_observations_count?: number | null;
  calculated_total_observations_count?: number | null;
  cross_sectional_units: string;
  time_periods: string;
  reported_total_observations: string;
  calculated_total_observations: string;
  observation_frequency: string;
  observation_unit: string;
  sample_count_reports?: SampleCountReport[];
  source_conflicts?: SampleCountConflict[];
  consistency_status: string;
  consistency_note: string;
  evidence: Evidence[];
};
type Methodology = {
  design: string;
  sample: string;
  period: string;
  data_sources: string[];
  variables: Variable[];
  empirical_strategy: string;
  identification_strategy: string;
  equations: string[];
  evidence: Evidence[];
  panel_dimensions?: PanelDimensions;
};
type Bibliographic = {
  title: string;
  authors: string[];
  year: string;
  venue: string;
  doi: string;
  evidence: Evidence[];
};
type AnalysisResult = {
  mode: string;
  analysis_version?: string;
  methodology_verification?: { repair_attempted: boolean; repair_status: string; repair_model?: string | null };
  findings_deduplication?: { duplicates_removed: number };
  findings_coverage?: {
    status: "supported" | "review_required" | "incomplete" | "not_assessable";
    supported_findings_count: number;
    review_findings_count: number;
    empirical_result_signals_detected: boolean;
    method: string;
  };
  findings_verification?: {
    repair_attempted: boolean;
    repair_status: string;
    repair_model?: string | null;
    rescue_attempted?: boolean;
    rescue_status?: string;
    rescue_model?: string | null;
  };
  summary_verification?: { status: string; unsupported_numeric_tokens?: string[] };
  summary_consistency?: { status: string; summary_mentions_results: boolean; findings_count: number; unmatched_numeric_tokens: string[]; reasons: string[]; method: string };
  summary: string;
  bibliographic?: Bibliographic;
  research_question?: string;
  research_question_evidence?: Evidence[];
  hypotheses?: Claim[];
  contributions?: Claim[];
  methodology?: Methodology;
  findings?: Finding[];
  robustness_checks?: { test: string; result: string; evidence: Evidence[] }[];
  limitations?: { description: string; evidence: Evidence[] }[];
  implications?: Claim[];
  keywords: string[];
  evidence: Evidence[];
  warnings?: string[];
  page_count: number;
  pages_analyzed?: number[];
};
type Paper = {
  id: string;
  title: string;
  status: string;
  storage_path: string;
  created_at: string;
  page_count: number | null;
};
type Analysis = { result: AnalysisResult; model: string; created_at?: string };
type PublicPaperSort = "relevance" | "citations_desc" | "title_asc" | "author_asc" | "year_desc";
type PublicPaper = {
  id: string; title: string; year: number | null; doi: string;
  authors: string[]; cited_by_count: number; citation_count_known?: boolean; category?: string;
  pdf_url: string | null; landing_url: string;
  license: string; is_open_access: boolean;
};
type PublicSearchResult = {
  query: string; page: number; apiPage: number; total: number;
  has_more: boolean; results: PublicPaper[]; sort: PublicPaperSort;
};

function sortPublicPapers(items: PublicPaper[], sort: PublicPaperSort): PublicPaper[] {
  const collator = new Intl.Collator("ko", { sensitivity: "base", numeric: true });
  if (sort === "relevance") return [...items];
  return [...items].sort((a, b) => {
    if (sort === "citations_desc") {
      if ((a.citation_count_known === false) !== (b.citation_count_known === false)) {
        return a.citation_count_known === false ? 1 : -1;
      }
      return b.cited_by_count - a.cited_by_count || collator.compare(a.title, b.title);
    }
    if (sort === "title_asc") return collator.compare(a.title, b.title);
    if (sort === "author_asc") {
      if (Boolean(a.authors[0]) !== Boolean(b.authors[0])) return a.authors[0] ? -1 : 1;
      return collator.compare(a.authors[0] ?? "", b.authors[0] ?? "") || collator.compare(a.title, b.title);
    }
    return (b.year ?? 0) - (a.year ?? 0) || collator.compare(a.title, b.title);
  });
}

function authErrorMessage(error: unknown) {
  const { code, message } = (error ?? {}) as { code?: string; message?: string };
  const detail = message?.toLowerCase() ?? "";
  if (code === "invalid_credentials" || detail.includes("invalid login credentials"))
    return "이메일 또는 비밀번호를 확인해 주세요.";
  if (code === "email_not_confirmed" || detail.includes("email not confirmed"))
    return "받은편지함에서 이메일 인증을 마친 뒤 로그인해 주세요.";
  if (code === "weak_password") return "더 긴 비밀번호를 입력해 주세요.";
  if (code === "email_address_invalid") return "이메일 주소 형식을 확인해 주세요.";
  if (code?.startsWith("over_")) return "요청이 많습니다. 잠시 후 다시 시도해 주세요.";
  if (code === "email_address_not_authorized") return "인증 메일을 보낼 수 없습니다. Google 로그인을 이용해 주세요.";
  if (/provider|redirect/.test(detail)) return "Google 로그인을 완료하지 못했습니다. 이메일 로그인을 이용해 주세요.";
  return "인증을 완료하지 못했습니다. 인터넷 연결을 확인하고 다시 시도해 주세요.";
}

function studyDesignLabel(value?: string) {
  const labels: Record<string, string> = {
    balanced_panel: "균형 패널",
    unbalanced_panel: "불균형 패널",
    repeated_cross_section: "반복 횡단면",
    time_series: "시계열",
    cross_sectional: "횡단면",
    portfolio_optimization: "포트폴리오 최적화",
    other: "기타",
    unknown: "확인 불가",
  };
  return value ? labels[value] ?? value : "확인 불가";
}
function panelBalanceLabel(value?: string) {
  const labels: Record<string, string> = {
    balanced: "균형",
    unbalanced: "불균형",
    not_applicable: "해당 없음",
    unknown: "확인 불가",
  };
  return value ? labels[value] ?? value : "확인 불가";
}
function panelStatusLabel(value?: string) {
  const labels: Record<string, string> = {
    consistent: "원문 보고값과 계산값 일치",
    calculated_only: "균형 패널 계산값만 확인",
    mismatch: "균형 패널 관측치 불일치",
    source_conflict: "원문 내 표본 수 보고 불일치",
    design_conflict: "연구 설계 분류 불일치",
    not_applicable_unbalanced: "불균형 패널 — N×T 비교 미적용",
    not_applicable_repeated_cross_section: "반복 횡단면 — N×T 비교 미적용",
    not_applicable_design: "비패널 연구 설계 — N×T 비교 미적용",
    not_assessable: "근거 부족으로 판정 불가",
  };
  return value ? labels[value] ?? value : "확인 불가";
}

function EvidenceList({
  items, sourcePdfUrl, onOpenSourcePage, children,
}: {
  items?: Evidence[];
  sourcePdfUrl?: string;
  onOpenSourcePage?: (page: number) => void;
  children?: ReactNode;
}) {
  if (!items?.length) return children ?? null;
  return <EvidencePopover items={items} sourcePdfUrl={sourcePdfUrl} onOpenSourcePage={onOpenSourcePage}>{children}</EvidencePopover>;
}

function consolidateVariableEvidence(variables: Variable[]) {
  const grouped = new Map<string, Evidence & { contexts: string[]; owners: number[] }>();
  for (const [index, variable] of variables.entries()) {
    for (const item of variable.evidence ?? []) {
      const normalizedQuote = item.quote.trim().replace(/\s+/g, " ").toLocaleLowerCase();
      const key = `${item.page}::${normalizedQuote}`;
      const existing = grouped.get(key);
      if (existing) {
        if (!existing.contexts.includes(variable.name)) existing.contexts.push(variable.name);
        if (!existing.owners.includes(index)) existing.owners.push(index);
      } else {
        grouped.set(key, { page: item.page, quote: item.quote, contexts: [variable.name], owners: [index] });
      }
    }
  }
  const parentEvidence: Evidence[] = [];
  const individualByVariable = variables.map((): Evidence[] => []);
  for (const item of grouped.values()) {
    if (item.owners.length > 1) {
      parentEvidence.push({ page: item.page, quote: item.quote, contexts: item.contexts });
    } else {
      individualByVariable[item.owners[0]].push({ page: item.page, quote: item.quote });
    }
  }
  return { parentEvidence, individualByVariable };
}


function ClaimList({
  items, sourcePdfUrl, onOpenSourcePage,
}: {
  items?: Claim[];
  sourcePdfUrl?: string;
  onOpenSourcePage?: (page: number) => void;
}) {
  if (!items?.length) return <p className="muted">원문 근거가 확인된 항목이 없습니다.</p>;
  return <div className="analysis-cards">{items.map((item, index) =>
    <article className="analysis-card" key={index}>
      <p><EvidenceList sourcePdfUrl={sourcePdfUrl} onOpenSourcePage={onOpenSourcePage} items={item.evidence}>{item.text}</EvidenceList></p>
    </article>
  )}</div>;
}

export default function Home() {
  const [user, setUser] = useState<User | null>(null);
  const [adminOwner, setAdminOwner] = useState<string | null>(null);
  const isAdmin = Boolean(user && user.id === adminOwner);
  const [boot, setBoot] = useState(true);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [signup, setSignup] = useState(false);
  const [confirmationPending, setConfirmationPending] = useState(false);
  const [resendingConfirmation, setResendingConfirmation] = useState(false);
  const [authLoading, setAuthLoading] = useState(false);
  const [signOutLoading, setSignOutLoading] = useState(false);
  const [papers, setPapers] = useState<Paper[]>([]);
  const [papersOwnerId, setPapersOwnerId] = useState<string | null>(null);
  const [selectedOwnerId, setSelectedOwnerId] = useState<string | null>(null);
  const [libraryLoading, setLibraryLoading] = useState(false);
  const [libraryError, setLibraryError] = useState("");
  const [uploadIssue, setUploadIssue] = useState(false);
  const uploadInputRef = useRef<HTMLInputElement | null>(null);
  const libraryRequestId = useRef(0);
  const previousUserIdRef = useRef<string | null>(null);
  const currentUserIdRef = useRef<string | null>(null);
  currentUserIdRef.current = user?.id ?? null;
  const { searchIndex, onSearchIntent } = useLibrarySearch(user?.id, papers);
  const [verifiedPages, setVerifiedPages] = useState<Record<string, number>>({});
  const visiblePapers = useMemo(() => papersOwnerId === user?.id ? papers.map(paper => verifiedPages[paper.id]
    ? { ...paper, page_count: verifiedPages[paper.id] } : paper) : [], [papersOwnerId, user?.id, papers, verifiedPages]);
  const [discovering, setDiscovering] = useState(false);
  useEffect(() => {
    const heading = document.getElementById("paper-discovery-heading");
    if (!heading) return;
    const update = () => setDiscovering(heading.getBoundingClientRect().top < window.innerHeight * .4
      || (window.scrollY > 0 && window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 1));
    update();
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    return () => {
      window.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, [user?.id, boot, libraryLoading]);
  const [selected, setSelected] = useState<Paper | null>(null);
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [readingScale, setReadingScale] = useState(100);
  const [readingScaleReady, setReadingScaleReady] = useState(false);
  useEffect(() => {
    try {
      const storageVersion = window.localStorage.getItem("papersignal-reading-scale-version");
      const saved = Number(window.localStorage.getItem("papersignal-reading-scale"));
      if (storageVersion !== "2") {
        // Previous values used 90 as the default. Shift the saved scale by +10 so
        // the same visual size is retained while the new default is labeled 100%.
        if ([80, 90, 100, 110, 120, 130, 140].includes(saved)) {
          setReadingScale(saved + 10);
        }
        window.localStorage.setItem("papersignal-reading-scale-version", "2");
      } else if ([90, 100, 110, 120, 130, 140, 150].includes(saved)) {
        setReadingScale(saved);
      }
    } catch {
      // Reading remains usable if browser storage is unavailable.
    }
    setReadingScaleReady(true);
  }, []);
  useEffect(() => {
    if (!readingScaleReady) return;
    try {
      window.localStorage.setItem("papersignal-reading-scale", String(readingScale));
    } catch {
      // The selected size remains active for this page even without persistent storage.
    }
  }, [readingScale, readingScaleReady]);
  const [activeJob, setActiveJob] = useState<ActiveAnalysisJob | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [jobLookupError, setJobLookupError] = useState("");
  const [sourcePdf, setSourcePdf] = useState<{ paperId: string; url: string; issuedAt: number } | null>(null);
  const [sourcePdfError, setSourcePdfError] = useState("");
  const [sourcePdfRefreshing, setSourcePdfRefreshing] = useState(false);
  const [sourceViewerOpen, setSourceViewerOpen] = useState(false);
  const [sourcePage, setSourcePage] = useState(1);
  const [sourcePageInput, setSourcePageInput] = useState("1");
  const detailsRef = useRef<HTMLElement | null>(null);
  const sourceViewerRef = useRef<HTMLDivElement | null>(null);
  const openRequestId = useRef(0);
  const pdfSignRequestId = useRef(0);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [engineMode, setEngineMode] = useState<EngineMode>("unknown");
  const [healthAttempt, setHealthAttempt] = useState(0);
  const [healthChecking, setHealthChecking] = useState(true);
  const online = engineMode !== "offline" && engineMode !== "unknown";
  const analysisPaused = engineMode === "paused";
  const canAnalyze = online && !analysisPaused;
  const [partialRecommendations, setPartialRecommendations] = useState(false);
  const [importTarget, setImportTarget] = useState("");
  const sessionEpoch = useRef(0);
  const publicRequests = useRef(new AbortController());
  const [reviewOnly, setReviewOnly] = useState(false);
  const returnToReport = useRef<HTMLElement | null>(null);
  const [publicPdfUrl, setPublicPdfUrl] = useState("");
  const [publicQuery, setPublicQuery] = useState("");
  const [publicSearch, setPublicSearch] = useState<PublicSearchResult | null>(null);
  const [publicSearchError, setPublicSearchError] = useState("");
  const [publicSearchLoading, setPublicSearchLoading] = useState(false);
  const [publicImporting, setPublicImporting] = useState(false);
  const [publicSort, setPublicSort] = useState<PublicPaperSort>("relevance");
  const [publicRecommendations, setPublicRecommendations] = useState<PublicPaper[]>([]);
  const [publicRecommendationsLoading, setPublicRecommendationsLoading] = useState(false);
  const [publicRecommendationsError, setPublicRecommendationsError] = useState("");

  useEffect(() => {
    // Failed social OAuth callbacks can carry duplicate, URL-encoded errors.
    // Explain the failure and remove stale error parameters from the address bar.
    const error = authCallbackError(window.location.search, window.location.hash);
    if (error) {
      setMessage(error);
      const clean = cleanAuthErrorUrl(window.location.href);
      if (clean) window.history.replaceState(window.history.state, "", clean);
    }
    const supabase = db();
    let disposed = false;
    let authEventReceived = false;
    // Subscribe before reading the persisted session to avoid a delayed
    // network getUser() lookup racing with SIGNED_OUT and restoring stale UI.
    const { data } = supabase.auth.onAuthStateChange((_event, session) => {
      authEventReceived = true;
      if (!disposed) {
        setUser(session?.user ?? null);
        setBoot(false);
      }
    });
    void supabase.auth.getSession().then(({ data: sessionData, error }) => {
      if (error) throw error;
      if (!disposed && !authEventReceived) setUser(sessionData.session?.user ?? null);
      if (!disposed) setBoot(false);
    }).catch(error => {
      if (!disposed) {
        setMessage(String(error));
        setBoot(false);
      }
    });
    return () => {
      disposed = true;
      data.subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    let disposed = false;
    setAdminOwner(null);
    if (!user?.id || !online) return () => { disposed = true; };

    const api = process.env.NEXT_PUBLIC_API_URL;
    if (!api) return () => { disposed = true; };

    void db().auth.getSession()
      .then(({ data, error }) => {
        if (error) throw error;
        const session = data.session;
        if (!session || session.user.id !== user.id) return null;
        return fetch(api.replace(/\/$/, "") + "/api/admin/access", {
          headers: { Authorization: "Bearer " + session.access_token },
          cache: "no-store",
        });
      })
      .then(async response => {
        if (!response?.ok) return false;
        const payload = await response.json() as { is_admin?: boolean };
        return payload.is_admin === true;
      })
      .then(value => {
        if (!disposed) setAdminOwner(value ? user.id : null);
      })
      .catch(() => {
        if (!disposed) setAdminOwner(null);
      });

    return () => { disposed = true; };
  }, [user?.id, online]);

  useEffect(() => {
    const api = process.env.NEXT_PUBLIC_API_URL;
    const controller = new AbortController();
    setHealthChecking(true);
    void checkApiHealth(api, controller.signal).then(mode => {
      if (controller.signal.aborted) return;
      setEngineMode(mode);
      setHealthChecking(false);
    });
    const reconnect = () => setHealthAttempt(value => value + 1);
    window.addEventListener("online", reconnect);
    return () => {
      controller.abort();
      window.removeEventListener("online", reconnect);
    };
  }, [healthAttempt]);

  useEffect(() => {
    if (user?.id && online) void loadPublicRecommendations();
  }, [user?.id, online]);

  useEffect(() => {
    const panel = detailsRef.current;
    const toolbar = panel?.querySelector(".detail-toolbar");
    if (!panel || !toolbar || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      panel.style.setProperty("--report-toolbar", toolbar.getBoundingClientRect().height + "px");
    });
    observer.observe(toolbar);
    return () => observer.disconnect();
  }, [selected?.id, selectedOwnerId]);

  // The table of contents follows the section being read inside the dialog.
  useEffect(() => {
    const panel = detailsRef.current;
    const overlay = panel?.parentElement;
    const nav = panel?.querySelector<HTMLElement>(".analysis-toc");
    if (!panel || !overlay || !nav) return;
    const links = Array.from(nav.querySelectorAll("a"));
    const sections = links.map(link => panel.querySelector<HTMLElement>(link.hash));
    let active = -1;
    let frame = 0;
    const update = () => {
      frame = 0;
      const edge = Math.min(nav.getBoundingClientRect().bottom, (panel.querySelector(".detail-toolbar")?.getBoundingClientRect().bottom ?? 0) + nav.offsetHeight) + 40;
      let index = -1;
      sections.forEach((section, i) => {
        if (section && section.getBoundingClientRect().top <= edge) index = i;
      });
      if (index === active) return;
      links[active]?.removeAttribute("aria-current");
      active = index;
      const link = links[index];
      if (!link) return;
      link.setAttribute("aria-current", "location");
      if (link.offsetLeft < nav.scrollLeft || link.offsetLeft + link.offsetWidth > nav.scrollLeft + nav.clientWidth) {
        nav.scrollLeft = link.offsetLeft - 12;
      }
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(update); };
    schedule();
    overlay.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    return () => {
      cancelAnimationFrame(frame);
      overlay.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
    };
  }, [selected?.id, analysis]);

  useLayoutEffect(() => {
    // Invalidate all private UI data whenever auth identity changes, including
    // account-to-account switches without an intervening null session.
    if (previousUserIdRef.current && previousUserIdRef.current !== user?.id) setMessage("");
    previousUserIdRef.current = user?.id ?? null;
    libraryRequestId.current += 1;
    openRequestId.current += 1;
    pdfSignRequestId.current += 1;
    setPapers([]);
    setVerifiedPages({});
    setPapersOwnerId(null);
    setLibraryError("");
    setLibraryLoading(false);
    setUploadIssue(false);
    setSelected(null);
    setSelectedOwnerId(null);
    setAnalysis(null);
    setActiveJob(null);
    setJobLookupError("");
    setSourcePdf(null);
    setSourcePdfError("");
    setSourcePdfRefreshing(false);
    setSourceViewerOpen(false);
    setPassword("");
    setEmail("");
    setConfirmationPending(false);
    setSignup(false);
    setAuthLoading(false);
    setSignOutLoading(false);
    setPublicQuery("");
    setPublicPdfUrl("");
    setPublicSearch(null);
    setPublicSort("relevance");
    setPublicSearchError("");
    setPublicSearchLoading(false);
    setPublicImporting(false);
    setImportTarget("");
    setPublicRecommendations([]);
    setPublicRecommendationsError("");
    setPublicRecommendationsLoading(false);
    setPartialRecommendations(false);
    setBusy(false);
    setDetailLoading(false);
    returnToReport.current = null;
    if (user?.id) void refresh();
    return () => {
      sessionEpoch.current++;
      publicRequests.current.abort();
      publicRequests.current = new AbortController();
    };
  }, [user?.id]);

  useEffect(() => { setSourcePageInput(String(sourcePage)); }, [sourcePage]);

  // Keep keyboard navigation inside the authenticated paper dialog, including on mobile.
  useEffect(() => {
    if (!selected || selectedOwnerId !== user?.id) return;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    detailsRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (event.key === "Escape") { event.preventDefault(); closeDetails(); return; }
      if (event.key !== "Tab" || !detailsRef.current) return;
      const focusables = Array.from(detailsRef.current.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), iframe, [tabindex]:not([tabindex="-1"])',
      )).filter((element) => element.getClientRects().length > 0);
      if (!focusables.length) { event.preventDefault(); detailsRef.current.focus(); return; }
      const first = focusables[0], last = focusables[focusables.length - 1];
      if (event.shiftKey && (document.activeElement === first || document.activeElement === detailsRef.current)) {
        event.preventDefault(); last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault(); first.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = previousOverflow;
      previousFocus?.focus();
    };
  }, [selected?.id, selectedOwnerId, user?.id]);

  async function refresh() {
    const ownerId = currentUserIdRef.current;
    if (!ownerId) return;
    const requestId = ++libraryRequestId.current;
    setLibraryLoading(true);
    setLibraryError("");
    try {
      const { data, error } = await db().from("papers")
        .select("id,title,status,storage_path,created_at,page_count")
        .eq("user_id", ownerId)
        .order("created_at", { ascending: false });
      if (requestId !== libraryRequestId.current || ownerId !== currentUserIdRef.current) return;
      if (error) throw error;
      setPapers((data ?? []) as Paper[]);
      setPapersOwnerId(ownerId);
    } catch {
      if (requestId === libraryRequestId.current && ownerId === currentUserIdRef.current) {
        setLibraryError("논문 목록을 불러오지 못했습니다. 네트워크와 로그인 상태를 확인하고 다시 시도해 주세요.");
      }
    } finally {
      if (requestId === libraryRequestId.current && ownerId === currentUserIdRef.current) {
        setLibraryLoading(false);
      }
    }
  }

  function choosePdfFile() {
    if (!busy && !publicImporting) uploadInputRef.current?.click();
  }

  async function auth(event: React.FormEvent) {
    event.preventDefault();
    setAuthLoading(true);
    setMessage("");
    try {
      if (signup) {
        const { data, error } = await db().auth.signUp({
          email: email.trim(),
          password,
        });
        if (error) throw error;
        if (data.session) {
          setConfirmationPending(false);
          setMessage("회원가입과 이메일 인증이 완료됐습니다.");
        } else {
          setConfirmationPending(true);
          setMessage("가입 요청을 받았습니다. 받은 편지함에서 인증 메일을 열어 이메일 인증을 완료해 주세요.");
        }
        return;
      }

      const { error } = await db().auth.signInWithPassword({
        email: email.trim(),
        password,
      });
      if (error) {
        if ((error as { code?: string }).code === "email_not_confirmed") {
          setConfirmationPending(true);
          setMessage("이메일 인증이 아직 완료되지 않았습니다. 인증 메일을 다시 보내 주세요.");
          return;
        }
        throw error;
      }
      setConfirmationPending(false);
      setMessage("");
    } catch (error) {
      setMessage(authErrorMessage(error));
    } finally {
      setAuthLoading(false);
    }
  }

  async function googleAuth() {
    setAuthLoading(true);
    setMessage("");
    try {
      const { error } = await db().auth.signInWithOAuth({
        provider: "google",
        options: {
          redirectTo: window.location.origin + "/",
          queryParams: { prompt: "select_account" },
        },
      });
      if (error) throw error;
    } catch (error) {
      setMessage(authErrorMessage(error));
      setAuthLoading(false);
    }
  }

  async function signOut() {
    if (signOutLoading) return;
    setSignOutLoading(true);
    setMessage("");
    try {
      const { error } = await db().auth.signOut();
      if (error) throw error;
      setUser(null);
      setPapers([]);
      setPapersOwnerId(null);
      setSelectedOwnerId(null);
      setSelected(null);
      setAnalysis(null);
      setActiveJob(null);
      setSourcePdf(null);
      setSourcePdfError("");
      setSourceViewerOpen(false);
      setLibraryError("");
      setJobLookupError("");
      setBusy(false);
      setMessage("로그아웃되었습니다.");
    } catch (error) {
      setMessage(authErrorMessage(error));
    } finally {
      setSignOutLoading(false);
    }
  }

  async function resendConfirmation() {
    if (!email.trim()) {
      setMessage("인증 메일을 받을 이메일 주소를 먼저 입력해 주세요.");
      return;
    }
    setResendingConfirmation(true);
    setMessage("");
    try {
      const { error } = await db().auth.resend({
        type: "signup",
        email: email.trim(),
      });
      if (error) throw error;
      setConfirmationPending(true);
      setMessage("인증 메일 재전송을 요청했습니다. 받은 편지함과 스팸함을 확인해 주세요.");
    } catch (error) {
      setMessage(authErrorMessage(error));
    } finally {
      setResendingConfirmation(false);
    }
  }

  async function loadPublicRecommendations() {
    const ownerId = currentUserIdRef.current;
    if (!ownerId) return;
    const epoch = sessionEpoch.current;
    const isCurrent = () => currentUserIdRef.current === ownerId && epoch === sessionEpoch.current;
    setPublicRecommendationsLoading(true);
    setPublicRecommendationsError("");
    try {
      const { data } = await db().auth.getSession();
      if (!data.session || data.session.user.id !== ownerId) throw new Error("추천 논문을 불러오려면 다시 로그인해 주세요.");
      if (!isCurrent()) return;
      const api = process.env.NEXT_PUBLIC_API_URL;
      if (!api) throw new Error("논문 추천 API가 연결되지 않았습니다.");
      const response = await fetch(api.replace(/[/]$/, "") + "/api/public-papers/recommendations", {
        headers: { Authorization: "Bearer " + data.session.access_token },
        signal: publicRequests.current.signal, cache: "no-store",
      });
      const payload = await response.json().catch(() => ({})) as { results?: PublicPaper[]; detail?: string; partial?: boolean };
      if (!response.ok) throw new Error(payload.detail || "추천 논문을 불러오지 못했습니다.");
      if (!isCurrent()) return;
      setPartialRecommendations(payload.partial === true);
      setPublicRecommendations(Array.isArray(payload.results) ? payload.results : []);
    } catch (cause) {
      if (isCurrent()) {
        setPublicRecommendationsError(cause instanceof TypeError ? "추천 서버에 연결할 수 없습니다. 잠시 후 다시 시도해 주세요." : (cause as Error).message || "추천 논문을 불러오지 못했습니다.");
      }
    } finally {
      if (isCurrent()) setPublicRecommendationsLoading(false);
    }
  }

  async function searchPublicPapers(
    apiPage = 1,
    queryOverride?: string,
    sortOverride: PublicPaperSort = publicSort,
    append = false,
    targetUiPage = 1,
  ) {
    if (!user || !online || publicSearchLoading) return;
    // Pagination always uses the immutable query stored with the result set.
    // Editing/clearing the input must not invalidate already displayed results.
    const term = (queryOverride ?? publicQuery).trim();
    if (term.length < 2) {
      setPublicSearchError("검색어를 두 글자 이상 입력해 주세요.");
      return;
    }
    const ownerId = user.id;
    const epoch = sessionEpoch.current;
    const isCurrent = () => currentUserIdRef.current === ownerId && epoch === sessionEpoch.current;
    setPublicSearchLoading(true);
    setPublicSearchError("");
    try {
      const { data } = await db().auth.getSession();
      if (!data.session || data.session.user.id !== ownerId) throw new Error("검색하려면 다시 로그인해 주세요.");
      if (!isCurrent()) return;
      const api = process.env.NEXT_PUBLIC_API_URL;
      if (!api) throw new Error("논문 검색 API가 연결되지 않았습니다.");
      const params = new URLSearchParams({
        query: term,
        page: String(apiPage),
        sort: sortOverride,
      });
      const response = await fetch(
        api.replace(/[/]$/, "") + "/api/public-papers/search?" + params.toString(),
        { headers: { Authorization: "Bearer " + data.session.access_token }, signal: publicRequests.current.signal, cache: "no-store" },
      );
      const payload = await response.json().catch(() => ({})) as {
        query?: string; page?: number; total?: number; has_more?: boolean;
        results?: PublicPaper[]; detail?: string;
      };
      if (!response.ok) throw new Error(payload.detail || "공개 논문 검색에 실패했습니다.");
      if (!isCurrent()) return;
      setPublicSearch(previous => {
        if (append && previous && previous.query === term && previous.sort === sortOverride) {
          const knownIds = new Set(previous.results.map(item => item.id));
          const knownDois = new Set(previous.results.map(item => item.doi?.toLowerCase()).filter(Boolean));
          const additional = (payload.results ?? []).filter(item =>
            !knownIds.has(item.id) && !(item.doi && knownDois.has(item.doi.toLowerCase())));
          const lastPage = Math.max(1, Math.ceil((previous.results.length + additional.length) / 10));
          return {
            ...previous,
            results: [...previous.results, ...additional],
            apiPage: payload.page ?? apiPage,
            total: payload.total ?? previous.total,
            has_more: Boolean(payload.has_more),
            page: Math.min(lastPage, targetUiPage, Math.floor(previous.results.length / 10) + 1),
          };
        }
        return {
          query: term,
          page: 1,
          apiPage: payload.page ?? apiPage,
          total: payload.total ?? 0,
          has_more: Boolean(payload.has_more),
          results: Array.isArray(payload.results) ? payload.results : [],
          sort: sortOverride,
        };
      });
    } catch (cause) {
      if (isCurrent()) {
        if (publicSearch) setPublicSort(publicSearch.sort);
        setPublicSearchError(cause instanceof TypeError ? "검색 서버에 연결하지 못했습니다. 잠시 후 다시 검색해 주세요." : (cause as Error).message || "논문 검색 중 오류가 발생했습니다.");
      }
    } finally {
      if (isCurrent()) setPublicSearchLoading(false);
    }
  }

  function changePublicSearchPage(nextPage: number) {
    if (!publicSearch || publicSearchLoading || nextPage < 1) return;
    const loadedPages = Math.max(1, Math.ceil(publicSearch.results.length / 10));
    if (nextPage <= loadedPages) {
      setPublicSearch(previous => previous ? { ...previous, page: nextPage } : previous);
      return;
    }
    if (nextPage === loadedPages + 1 && publicSearch.has_more) {
      void searchPublicPapers(
        publicSearch.apiPage + 1,
        publicSearch.query,
        publicSearch.sort,
        true,
        nextPage,
      );
    }
  }

  function changePublicSort(nextSort: PublicPaperSort) {
    setPublicSort(nextSort);
    if (publicSearch) {
      void searchPublicPapers(1, publicSearch.query, nextSort);
    }
  }

  async function importPublicPdf(url: string, title?: string) {
    if (!user || !online || busy || publicImporting) return;
    const ownerId = user.id;
    const epoch = sessionEpoch.current;
    const isCurrent = () => currentUserIdRef.current === ownerId && epoch === sessionEpoch.current;
    setPublicImporting(true);
    setImportTarget(url);
    setUploadIssue(false);
    setMessage("공개 PDF 원문을 안전하게 가져오고 있습니다...");
    try {
      const { data } = await db().auth.getSession();
      if (!data.session || data.session.user.id !== ownerId) throw new Error("가져오려면 다시 로그인해 주세요.");
      if (!isCurrent()) return;
      const api = process.env.NEXT_PUBLIC_API_URL;
      if (!api) throw new Error("PDF 가져오기 API가 연결되지 않았습니다.");
      const response = await fetch(api.replace(/[/]$/, "") + "/api/public-papers/download", {
        method: "POST",
        headers: {
          Authorization: "Bearer " + data.session.access_token,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ url }),
        signal: publicRequests.current.signal, cache: "no-store",
      });
      if (!response.ok) {
        const failure = await response.json().catch(() => ({})) as { detail?: string };
        throw new Error(failure.detail || "공개 PDF 다운로드에 실패했습니다.");
      }
      const fileBlob = await response.blob();
      if (!isCurrent()) return;
      const baseName = (title || "공개 금융논문").replace(/[\\/<>|?"*:]/g, "_").trim().slice(0, 150) || "public-finance-paper";
      const file = new File([fileBlob], baseName + ".pdf", { type: "application/pdf" });
      // Reuse the existing user's private Storage upload and owner-scoped
      // metadata INSERT path; no privileged server-side paper write is needed.
      if (await upload(file) && isCurrent()) setPublicPdfUrl("");
    } catch (cause) {
      if (isCurrent()) {
        setMessage(cause instanceof TypeError ? "서버에 연결하지 못했습니다. 공개 PDF를 직접 내려받아 추가할 수 있습니다." : (cause as Error).message || "PDF 가져오기에 실패했습니다.");
        setUploadIssue(true);
      }
    } finally {
      if (isCurrent()) { setPublicImporting(false); setImportTarget(""); }
    }
  }

  async function upload(file?: File) {
    if (!file || !user || busy) return;
    const ownerId = user.id;
    let stage: "validation" | "storage" | "metadata" = "validation";
    const epoch = sessionEpoch.current;
    const isCurrent = () => currentUserIdRef.current === ownerId && epoch === sessionEpoch.current;
    setBusy(true);
    setUploadIssue(false);
    setMessage("");
    try {
      const signature = new TextDecoder().decode(await file.slice(0, 5).arrayBuffer());
      if (!isCurrent()) return;
      if (!isAcceptedPdf(file.name, file.size, signature)) {
        setMessage("30MB 이하의 유효한 PDF 파일을 선택해 주세요.");
        setUploadIssue(true);
        return;
      }
      const path = ownerId + "/" + crypto.randomUUID() + ".pdf";
      stage = "storage";
      const storage = await db().storage.from("papers").upload(path, file, {
        contentType: "application/pdf", upsert: false,
      });
      if (!isCurrent()) return;
      if (storage.error) throw storage.error;
      stage = "metadata";
      const inserted = await db().from("papers").insert({
        user_id: ownerId,
        title: file.name.replace(/\.pdf$/i, "").slice(0, 500),
        original_filename: file.name,
        storage_path: path,
        size_bytes: file.size,
      }).select("id,title,status,storage_path,created_at,page_count").single();
      if (inserted.error) {
        // Insert might have committed before a response was lost. Never delete
        // the uploaded source automatically and leave a valid paper without its PDF.
        // Private orphan cleanup requires a separately verified admin procedure.
        throw inserted.error;
      }
      if (!isCurrent()) return;
      await refresh();
      if (!isCurrent()) return;
      const previousId = openRequestId.current;
      await open(inserted.data as Paper);
      if (!isCurrent() || previousId + 1 !== openRequestId.current) return;
      setMessage("논문을 저장했습니다. 원문 PDF를 열어 확인하세요.");
      return true;
    } catch (error) {
      if (isCurrent()) {
        setMessage(uploadFailureMessage(stage, error));
        setUploadIssue(true);
      }
    } finally {
      if (isCurrent()) setBusy(false);
    }
  }

  async function getActiveJob(paperId: string): Promise<ActiveAnalysisJob | null> {
    // The authenticated server database is authoritative; browser storage isn't.
    const { data, error } = await db().from("analysis_jobs")
      .select("id,paper_id,status,stage,created_at")
      .eq("paper_id", paperId)
      .in("status", ["queued", "processing"])
      .order("created_at", { ascending: false })
      .limit(1);
    if (error) throw new Error("진행 중인 분석 작업을 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.");
    return findActiveAnalysisJob(data);
  }

  function closeDetails() {
    openRequestId.current += 1;
    pdfSignRequestId.current += 1;
    setSelected(null);
    setSelectedOwnerId(null);
    setSourcePdf(null);
    setSourcePdfError("");
    setSourcePdfRefreshing(false);
    setSourceViewerOpen(false);
  }

  async function renewPdfLink(paper: Paper) {
    const requestId = openRequestId.current;
    const signRequestId = ++pdfSignRequestId.current;
    setSourcePdfRefreshing(true);
    setSourcePdfError("");
    try {
      const { data, error } = await db().storage.from("papers").createSignedUrl(paper.storage_path, 3600);
      if (openRequestId.current !== requestId || pdfSignRequestId.current !== signRequestId) return;
      if (error || !data?.signedUrl) {
        setSourcePdfError(sourcePdfFailureMessage(error));
      } else {
        setSourcePdf({ paperId: paper.id, url: data.signedUrl, issuedAt: Date.now() });
      }
    } catch {
      if (openRequestId.current === requestId && pdfSignRequestId.current === signRequestId) {
        setSourcePdfError("원문 PDF 연결 중 네트워크 오류가 발생했습니다. 다시 연결을 눌러주세요.");
      }
    } finally {
      if (openRequestId.current === requestId && pdfSignRequestId.current === signRequestId) setSourcePdfRefreshing(false);
    }
  }

  async function open(paper: Paper) {
    if (!user || user.id !== currentUserIdRef.current) return;
    setReviewOnly(false);
    setDetailLoading(true);
    setMessage("");
    returnToReport.current = null;
    const requestId = ++openRequestId.current;
    setSelected(paper);
    setSelectedOwnerId(currentUserIdRef.current);
    setAnalysis(null);
    setActiveJob(null);
    setJobLookupError("");
    setSourcePdf(null);
    setSourceViewerOpen(false);
    setSourcePage(1);
    setSourcePageInput("1");
    // A delayed Storage response must not hide an already saved report.
    void renewPdfLink(paper);
    try {
      const [result, job] = await Promise.allSettled([
        db().from("analyses").select("result,model,created_at")
          .eq("user_id", user.id).eq("paper_id", paper.id).eq("status", "completed")
          .order("created_at", { ascending: false }).limit(1),
        getActiveJob(paper.id),
      ]);
      if (openRequestId.current !== requestId) return;
      if (job.status === "fulfilled") setActiveJob(job.value);
      if (result.status === "rejected" || result.value.error) {
        setJobLookupError("저장된 분석 결과를 불러오지 못했습니다. 새 분석을 시작하기 전에 다시 확인해 주세요.");
      } else {
        const saved = result.value.data?.[0] as Analysis | undefined;
        if (saved?.result) setAnalysis(saved);
        if (job.status === "rejected") {
          setJobLookupError("진행 중인 작업을 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.");
        } else if (!saved?.result && (saved || paper.status === "completed")) {
          setJobLookupError("완료된 분석의 내용을 확인할 수 없습니다. 분석 정보를 다시 불러와 주세요.");
        }
      }
    } finally {
      if (openRequestId.current === requestId) setDetailLoading(false);
    }
  }

  function maybeRenewSourcePdf() {
    if (selected && sourcePdf?.paperId === selected.id && pdfLinkNeedsRefresh(sourcePdf.issuedAt) && !sourcePdfRefreshing) {
      void renewPdfLink(selected);
    }
  }

  function showOriginalPdfPage(page: number) {
    if (!selected) return;
    const maxPage = resultPages;
    if (!Number.isInteger(page) || page < 1 || (maxPage && page > maxPage)) {
      setMessage("근거의 페이지 번호가 원문 범위를 벗어나 직접 대조가 필요합니다.");
      return;
    }
    const anchor = document.activeElement;
    if (anchor instanceof HTMLElement && detailsRef.current?.contains(anchor)) {
      returnToReport.current = anchor.matches('[data-testid="first-evidence"], #junior-brief button:not([aria-haspopup])')
        ? anchor : anchor.closest<HTMLElement>(".analysis-section, .analysis-anchor, [aria-label='PDF 본문 탐색']") ?? anchor;
    }
    maybeRenewSourcePdf();
    setSourcePage(page);
    setSourceViewerOpen(true);
    window.setTimeout(() => {
      sourceViewerRef.current?.focus({ preventScroll: true });
      sourceViewerRef.current?.scrollIntoView({ block: "start" });
    }, 0);
  }

  function backToFinding() {
    const anchor = returnToReport.current;
    setSourceViewerOpen(false);
    requestAnimationFrame(() => {
      if (!anchor?.isConnected) return;
      if (anchor.tabIndex < 0 && !anchor.hasAttribute("tabindex")) anchor.tabIndex = -1;
      anchor.focus({ preventScroll: true });
      anchor.scrollIntoView({ block: "start" });
    });
  }

  function toggleSourceViewer() {
    if (!selected) return;
    if (!sourceViewerOpen) maybeRenewSourcePdf();
    setSourceViewerOpen((value) => !value);
  }

  async function monitorJob(paper: Paper, jobId: string, token: string, openedRequestId: number) {
    const api = process.env.NEXT_PUBLIC_API_URL;
    if (!api) throw new Error("분석 API가 아직 연결되지 않았습니다.");
    const base = api.replace(/\/$/, "");
    await waitForAnalysisJob({
      url: base + "/api/analyze/" + paper.id + "/status?job_id=" + encodeURIComponent(jobId),
      token,
      shouldContinue: () => openRequestId.current === openedRequestId,
      onProgress: (progress) => {
        if (openRequestId.current === openedRequestId) setMessage(progress);
      },
    });
    if (openRequestId.current !== openedRequestId) return;
    await refresh();
    if (openRequestId.current === openedRequestId) {
      await open({ ...paper, status: "completed" });
      if (openRequestId.current === openedRequestId + 1) setMessage("분석 작업이 끝났습니다. 원문 페이지와 결과를 대조해 보세요.");
    }
  }

  async function resumeAnalysis(paper: Paper, jobId: string) {
    if (busy) return;
    if (!online) { await open(paper); return; }
    const epoch = sessionEpoch.current;
    setBusy(true);
    try {
      if (selected?.id !== paper.id) {
        const previousId = openRequestId.current;
        await open(paper);
        if (openRequestId.current !== previousId + 1) return;
      }
      const openedRequestId = openRequestId.current;
      const { data } = await db().auth.getSession();
      if (epoch !== sessionEpoch.current || openRequestId.current !== openedRequestId) return;
      if (!data.session || data.session.user.id !== currentUserIdRef.current) throw new Error("로그인이 필요합니다.");
      setMessage("기존 분석 작업을 다시 확인하고 있습니다. 새 작업을 등록하지 않습니다...");
      await monitorJob(paper, jobId, data.session.access_token, openedRequestId);
    } catch (error) {
      if (epoch !== sessionEpoch.current) return;
      if (!(error instanceof AnalysisWatchStopped)) setMessage((error as Error).message);
      await refresh();
    } finally {
      if (epoch === sessionEpoch.current) setBusy(false);
    }
  }

  async function analyze() {
    if (!selected || busy || detailLoading || jobLookupError || activeJob || !canAnalyze || healthChecking) return;
    const epoch = sessionEpoch.current;
    const paper = selected;
    const openedRequestId = openRequestId.current;
    setBusy(true);
    setMessage("이미 진행 중인 분석이 있는지 확인하고 있습니다...");
    try {
      const { data } = await db().auth.getSession();
      if (epoch !== sessionEpoch.current || openRequestId.current !== openedRequestId) return;
      if (!data.session || data.session.user.id !== currentUserIdRef.current) throw new Error("로그인이 필요합니다.");
      const api = process.env.NEXT_PUBLIC_API_URL;
      if (!api) throw new Error("분석 API가 아직 연결되지 않았습니다.");
      const base = api.replace(/\/$/, "");
      const token = data.session.access_token;
      // If this lookup fails, do not risk registering a duplicate job.
      const existing = await getActiveJob(paper.id);
      if (openRequestId.current !== openedRequestId) return;
      setJobLookupError("");
      if (existing) setActiveJob(existing);
      const jobId = existing?.id ?? await startAnalysisJob({
        url: base + "/api/analyze/" + paper.id,
        token,
      });
      await monitorJob(paper, jobId, token, openedRequestId);
    } catch (error) {
      if (epoch !== sessionEpoch.current) return;
      if (!(error instanceof AnalysisWatchStopped) && openRequestId.current === openedRequestId) {
        setMessage((error as Error).message);
      }
      await refresh();
    } finally {
      if (epoch === sessionEpoch.current) setBusy(false);
    }
  }

  if (boot) return <main className="shell"><p>연구 공간을 불러오는 중...</p></main>;

  if (!user) return (
    <AuthScreen
      email={email}
      password={password}
      signup={signup}
      loading={authLoading}
      message={message}
      confirmationPending={confirmationPending}
      resending={resendingConfirmation}
      onSubmit={auth}
      onGoogle={googleAuth}
      onEmailChange={value => {
        setEmail(value);
        setConfirmationPending(false);
        setMessage("");
      }}
      onPasswordChange={setPassword}
      onToggle={() => {
        setSignup(!signup);
        setConfirmationPending(false);
        setPassword("");
        setMessage("");
      }}
      onResend={resendConfirmation}
    />
  );

  const retryHealth = <button type="button" disabled={healthChecking} onClick={() => setHealthAttempt(value => value + 1)}>
    {healthChecking ? "연결 확인 중…" : "연결 다시 확인"}
  </button>;
  const offline = engineMode === "offline";
  const readingOnly = offline || analysisPaused;
  const sortedSearchResults = publicSearch
    ? sortPublicPapers(publicSearch.results, publicSearch.sort)
    : [];
  const visibleSearchResults = sortedSearchResults.slice(
    (publicSearch?.page ?? 1) * 10 - 10,
    (publicSearch?.page ?? 1) * 10,
  );
  const loadedSearchPages = publicSearch ? Math.max(1, Math.ceil(publicSearch.results.length / 10)) : 0;

  function renderPublicPaper(item: PublicPaper) {
    return <li key={item.id} className="public-paper-result">
      <div className="public-paper-result-info">
        <strong>{item.title}</strong>
        <span>{[item.year, ...item.authors].filter(Boolean).join(" · ") || "서지정보 확인 필요"}</span>
        <span className="public-paper-citation">{item.citation_count_known === false ? "OpenAlex 인용 수 미확인" : "OpenAlex 인용 " + item.cited_by_count.toLocaleString("ko-KR") + "회"}</span>
        <small>{item.category ? item.category + " · " : ""}원문 이용 허락: {item.license}</small>
      </div>
      <div className="public-paper-result-actions">
        {item.landing_url.startsWith("https://") &&
          <a href={item.landing_url} target="_blank" rel="noopener noreferrer">원문 ↗</a>}
        {item.pdf_url
          ? <button type="button" onClick={() => void importPublicPdf(item.pdf_url!, item.title)}
              disabled={busy || publicImporting}>
              {publicImporting && importTarget === item.pdf_url ? "가져오는 중..." : "PDF 가져오기"}
            </button>
          : <span>공개 PDF 링크 없음</span>}
      </div>
    </li>;
  }

  // Prefer the parsed PDF. Until then, never link past the shorter stored length.
  const lengths = [selected?.page_count, analysis?.result.page_count]
    .filter((n): n is number => typeof n === "number" && Number.isSafeInteger(n) && n > 0);
  const resultPages = (selected && verifiedPages[selected.id]) || (lengths.length ? Math.min(...lengths) : undefined);
  const readingResult = analysis ? { ...analysis.result, page_count: resultPages ?? 0 } : null;
  const eligible = readingResult ? screenPassedFindingCandidates(readingResult) : [];
  const firstFinding = eligible[0];
  const passedCount = eligible.length;
  const reportEpoch = sessionEpoch.current;
  const needsReview = (analysis?.result.findings?.length ?? 0) - passedCount;
  const variableEvidenceGroups = analysis?.result.methodology?.variables
    ? consolidateVariableEvidence(analysis.result.methodology.variables)
    : null;

  return <EvidencePageCount.Provider value={resultPages ?? 0}><main className="workspace">
    <a href="#workspace-content" className="skip-link">연구 공간 본문으로 이동</a>
    <aside>
      <PaperSignalBrand />
      <p className="eyebrow">WORKSPACE</p>
      <nav aria-label="주요 메뉴">
        <a className="nav" href="#workspace-content" aria-current={!discovering ? "page" : undefined}><LibraryBig size={17} aria-hidden="true" /> 논문 라이브러리</a>
        <a className="nav" href="#paper-discovery-heading" aria-current={discovering ? "page" : undefined}><Compass size={17} aria-hidden="true" /> 공개 논문 찾기</a>
        {isAdmin && <a className="nav admin-nav" href="/admin/ai-usage"><ChartColumn size={17} aria-hidden="true" /> AI 사용량 및 비용 관리</a>}
      </nav>
    </aside>
    <div className="content">
      <header className="workspace-header">
        <div className="workspace-mobile-brand"><PaperSignalBrand /></div>
        <span className="workspace-breadcrumbs">연구 공간 / <b>{discovering ? "공개 논문 찾기" : "논문 라이브러리"}</b></span>
        <span className={"workspace-engine " + (engineMode === "gemini" || engineMode === "openai" ? "engine-ready" : "engine-pending")}>
          ● {engineMode === "gemini" ? "Gemini AI 분석 활성화" : engineMode === "openai" ? "OpenAI 분석 활성화" : engineMode === "extractive" ? "텍스트 추출 모드" : analysisPaused ? "새 분석 일시 중단" : offline ? "분석 서버 연결 끊김" : "서버 확인 중"}
        </span>
        <span className="workspace-account" title={user.email ?? ""}>{user.email}</span>
        {isAdmin && <a className="workspace-admin-link" href="/admin/ai-usage">관리자 대시보드</a>}
        <button type="button" className="workspace-sign-out" onClick={() => void signOut()} disabled={signOutLoading}>{signOutLoading ? "로그아웃 중..." : "로그아웃"}</button>
      </header>
      <div className="body" id="workspace-content" tabIndex={-1}>
        {readingOnly && <div className="provider-notice service-offline" role="status">
          <b>{analysisPaused ? "새 분석 요청을 잠시 받지 않습니다" : "기존 분석과 원문을 계속 읽을 수 있습니다"}</b>
          <p>{analysisPaused
            ? "공개 논문 검색과 PDF 가져오기, 저장된 분석 열람은 계속 이용할 수 있습니다. ‘분석 작업’에서 기존 요청의 상태를 확인하세요."
            : "새 AI 분석과 실시간 검색은 현재 이용할 수 없습니다. PDF를 올린 뒤 ‘본문 검색 준비’를 누르면 내 기기에서 원문을 검색할 수 있습니다."}</p>
          {retryHealth}
        </div>}
        <div className="heading">
          <div><p className="eyebrow">RESEARCH LIBRARY</p><h1 id="paper-library-heading" tabIndex={-1}>나의 연구 라이브러리</h1><p>저장한 논문을 이어 읽거나 <a href="#paper-discovery-heading">공개 논문을 찾아보세요.</a></p></div>
          <Button className="upload-button" disabled={busy || publicImporting} onClick={choosePdfFile}><Plus size={18} aria-hidden="true" />논문 추가</Button>
          <input ref={uploadInputRef} type="file" accept=".pdf,application/pdf" hidden
            aria-label="분석할 PDF 파일 선택" disabled={busy || publicImporting}
            onChange={event => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = ""; // allow re-selecting the same PDF
              void upload(file);
            }}/>
        </div>

        {engineMode === "gemini" && <div className="data-notice">
          <ShieldCheck size={18} aria-hidden="true" />
          <span><b>공개·비기밀 논문만 올려 주세요.</b> Gemini 무료 버전에서는 추출한 본문과 AI 응답이 Google의 제품 개선과 사람의 검토에 사용될 수 있습니다.</span>
        </div>}
        <section id="personal-research-workspace" className="personal-research-workspace" aria-label="내 작업 공간">
        {libraryLoading && <p role="status" className="library-loading">논문 목록을 불러오는 중입니다...</p>}
        {libraryError && <div className="library-recovery no-print" role="alert">
          <p>{libraryError}</p>
          <button type="button" disabled={libraryLoading} onClick={() => void refresh()}>목록 다시 불러오기</button>
        </div>}
        {message && !selected && <div className="message" role="status" aria-live="polite">{message}</div>}
        {uploadIssue && <div className="recovery-actions no-print" aria-label="업로드 오류 복구">
          <button type="button" disabled={libraryLoading} onClick={() => void refresh()}>저장된 논문 목록 확인</button>
          <button type="button" disabled={busy} onClick={choosePdfFile}>PDF 다시 선택</button>
        </div>}
        <ResearchLibrary searchIndex={searchIndex} onSearchIntent={onSearchIntent} key={user.id} userId={user.id} loading={libraryLoading} loadError={Boolean(libraryError)}
          openedPaperId={selectedOwnerId === user.id ? selected?.id : undefined} papers={visiblePapers} busy={busy || publicImporting} onOpen={open} onResume={resumeAnalysis} />
        <BetaGettingStarted offline={!online} canAnalyze={canAnalyze} key={"guide-" + user.id} userId={user.id} paperCount={visiblePapers.length}
          readyCount={visiblePapers.filter(paper => paper.status === "completed").length}
          busy={busy || publicImporting} onChoosePdf={choosePdfFile}/>
        </section>
        <section className="public-paper-discovery" aria-labelledby="paper-discovery-heading">
          <div className="public-paper-discovery-header">
            <div>
              <p className="eyebrow">DISCOVER & IMPORT</p>
              <h2 id="paper-discovery-heading" tabIndex={-1}>공개 금융 논문 찾아보기</h2>
              {online && <p>주제를 선택하거나 제목을 검색하세요. 공개 PDF 주소를 알고 있다면 바로 가져올 수 있습니다.</p>}
            </div>
          </div>
          {engineMode === "unknown" ? <p role="status">공개 논문 검색 서버에 연결하고 있습니다…</p>
            : offline ? <ReadingShelf key={user.id} onChoosePdf={choosePdfFile} /> : <>
          <form className="public-paper-url-form" onSubmit={event => {
            event.preventDefault();
            void importPublicPdf(publicPdfUrl.trim());
          }}>
            <label htmlFor="public-pdf-url">공개 PDF 주소로 가져오기</label>
            <div className="public-paper-input-row">
              <input id="public-pdf-url" type="url" required placeholder="https://.../paper.pdf"
                value={publicPdfUrl} onChange={event => setPublicPdfUrl(event.target.value)}
                maxLength={2048} disabled={busy || publicImporting}/>
              <button type="submit" disabled={busy || publicImporting || !publicPdfUrl.trim()}>
                {publicImporting && importTarget === publicPdfUrl.trim() ? "가져오는 중..." : "내 라이브러리에 가져오기"}
              </button>
            </div>
          </form>
          <form className="public-paper-search-form" onSubmit={event => {
            event.preventDefault();
            void searchPublicPapers(1, publicQuery, publicSort);
          }}>
            <label htmlFor="public-paper-search-query">공개 학술 논문 검색 (OpenAlex)</label>
            <div className="public-paper-input-row">
              <input id="public-paper-search-query" type="search" maxLength={200}
                placeholder="예: ETF arbitrage, asset pricing, portfolio risk"
                value={publicQuery} onChange={event => setPublicQuery(event.target.value)}
                disabled={publicSearchLoading}/>
              <button type="submit" disabled={publicSearchLoading || publicQuery.trim().length < 2}>
                {publicSearchLoading ? "검색 중..." : "논문 검색"}
              </button>
            </div>
          </form>
          <div className="public-topics" role="group" aria-label="금융 주제로 바로 검색">
            {[
              ["ETF 차익거래", "ETF arbitrage"], ["자산 가격", "asset pricing"],
              ["포트폴리오 위험", "portfolio risk"], ["시장 유동성", "market liquidity"],
            ].map(([label, query]) => <button key={query} type="button" disabled={publicSearchLoading}
              aria-pressed={publicSearch?.query === query} onClick={() => {
                setPublicQuery(query);
                void searchPublicPapers(1, query);
              }}>{label}</button>)}
          </div>
          <p className="public-paper-disclaimer">
            원문 이용 조건은 논문마다 다릅니다. 재배포 전에 허용 범위를 확인하세요.
            인용 수는 OpenAlex 기준이며 다른 학술 데이터베이스와 차이가 있을 수 있습니다.
          </p>
          <div className="public-paper-list-toolbar">
            <label htmlFor="public-paper-sort">정렬 기준</label>
            <select id="public-paper-sort" aria-label="논문 정렬" value={publicSort}
              onChange={event => changePublicSort(event.target.value as PublicPaperSort)}
              disabled={publicSearchLoading}>
              <option value="relevance">추천순 / 관련도순</option>
              <option value="citations_desc">인용 수 높은 순</option>
              <option value="title_asc">논문 제목 가나다순</option>
              <option value="author_asc">첫 번째 저자 이름순</option>
              <option value="year_desc">최신 발표순</option>
            </select>
          </div>
          {publicSort === "author_asc" && <p className="public-paper-query-snapshot">저자 이름순은 불러온 논문에 적용됩니다.</p>}
          {publicSearchError && <p role="alert" className="public-paper-error">{publicSearchError}</p>}
          {publicSearch ? <div className="public-paper-search-results" aria-label="공개 논문 검색 결과">
            <div className="public-paper-results-heading">
              <p className="public-paper-search-count">
                “{publicSearch.query}” 검색 결과 {publicSearch.total.toLocaleString("ko-KR")}편 ·
                {publicSearch.results.length.toLocaleString("ko-KR")}편 불러옴
              </p>
              <button type="button" className="public-paper-reset" disabled={publicSearchLoading}
                onClick={() => {
                  setPublicSearch(null);
                  setPublicQuery("");
                  setPublicSearchError("");
                  setPublicSort("relevance");
                }}>추천 논문 보기</button>
            </div>
            {publicQuery.trim() !== publicSearch.query && <p className="public-paper-query-snapshot">
              현재 목록은 “{publicSearch.query}” 검색 당시의 결과입니다. 검색창을 수정하거나 비워도 이 목록의 페이지 이동은 유지됩니다.
              새 검색어를 적용하려면 검색 버튼을 눌러 주세요.
            </p>}
            {visibleSearchResults.length === 0 && <p>검색 결과가 없습니다. 다른 키워드를 입력해 보세요.</p>}
            <ul className="public-paper-result-list">
              {visibleSearchResults.map(renderPublicPaper)}
            </ul>
            <div className="public-paper-pagination">
              <button type="button" disabled={publicSearchLoading || publicSearch.page <= 1}
                onClick={() => changePublicSearchPage(publicSearch.page - 1)}>이전</button>
              <span>{publicSearch.page}페이지 · {loadedSearchPages}페이지 불러옴</span>
              <button type="button"
                disabled={publicSearchLoading || (publicSearch.page >= loadedSearchPages && !publicSearch.has_more)}
                onClick={() => changePublicSearchPage(publicSearch.page + 1)}>
                {publicSearch.page === loadedSearchPages && publicSearch.has_more && publicSearch.results.length % 10 !== 0 ? "더 불러오기" : "다음"}
              </button>
            </div>
          </div> : <div className="public-paper-search-results" aria-label="추천 공개 금융 논문">
            <div className="public-paper-results-heading">
              <div>
                <h3 className="public-paper-recommendation-title">어떤 논문을 읽을지 모르겠다면, 여기서 시작하세요</h3>
                <p className="public-paper-search-count">금융·경제 분야에서 인용이 많은 공개 논문을 분야별로 추천합니다.</p>
              </div>
              <button type="button" className="public-paper-refresh" disabled={publicRecommendationsLoading}
                onClick={() => void loadPublicRecommendations()}>
                {publicRecommendationsLoading ? "불러오는 중..." : "추천 새로고침"}
              </button>
            </div>
            {partialRecommendations && <p role="status">일부 분야를 불러오지 못해 확인된 논문만 표시합니다.</p>}
            {publicRecommendationsLoading && <p role="status">분야별 추천 논문을 불러오고 있습니다...</p>}
            {publicRecommendationsError && <p role="alert" className="public-paper-error">
              {publicRecommendationsError}
              <button type="button" onClick={() => void loadPublicRecommendations()}>다시 시도</button>
            </p>}
            {!publicRecommendationsLoading && !publicRecommendationsError && publicRecommendations.length === 0 &&
              <p>현재 추천할 수 있는 공개 PDF 논문이 없습니다. 검색어를 입력해 직접 찾아보세요.</p>}
            <ul className="public-paper-result-list">
              {sortPublicPapers(publicRecommendations, publicSort).map(renderPublicPaper)}
            </ul>
          </div>}
          {(publicSearchError || (!publicSearch && publicRecommendationsError)) &&
            <ReadingShelf key={user.id} onChoosePdf={choosePdfFile} />}
          </>}
        </section>
      </div>
    </div>

    {selected && selectedOwnerId === user.id && <div className="overlay" onClick={closeDetails}>
      <section className="details" role="dialog" aria-modal="true" aria-labelledby="paper-detail-title" tabIndex={-1} ref={detailsRef}
        onClick={event => event.stopPropagation()}>
        <div className="detail-toolbar no-print">
          <div className="detail-toolbar-left">
            <button type="button" className="detail-back" onClick={closeDetails}>← 라이브러리</button>
            <span className="detail-account" title={user.email ?? ""}>{user.email}</span>
          </div>
          <div className="detail-toolbar-actions">
            <div className="reading-size-controls" role="group" aria-label="보고서 글자 크기">
              <span className="reading-size-label">글자 크기</span>
              <button type="button" className="reading-size-button" aria-label="글자 크기 줄이기"
                title="글자 크기 줄이기" disabled={readingScale <= 90}
                onClick={() => setReadingScale(value => Math.max(90, value - 10))}>A−</button>
              <output className="reading-size-value" aria-live="polite">{readingScale}%</output>
              <button type="button" className="reading-size-button" aria-label="글자 크기 키우기"
                title="글자 크기 키우기" disabled={readingScale >= 150}
                onClick={() => setReadingScale(value => Math.min(150, value + 10))}>A+</button>
              <button type="button" className="reading-size-reset" aria-label="글자 크기 기본값으로"
                title="글자 크기 기본값으로" disabled={readingScale === 100}
                onClick={() => setReadingScale(100)}>기본</button>
            </div>
          {sourcePdf?.paperId === selected.id
            ? <div className="source-pdf-actions">
                <button type="button" className="source-pdf-button" aria-controls="paper-original-pdf" aria-expanded={sourceViewerOpen}
                  onClick={toggleSourceViewer}>
                  {sourceViewerOpen ? "원문 PDF 접기" : "원문 PDF 함께 보기"}
                </button>
                <a className="source-pdf-button source-pdf-external" href={originalPdfPageUrl(sourcePdf.url, sourcePage, resultPages)}
                  target="_blank" rel="noreferrer" onClick={event => {
                    if (pdfLinkNeedsRefresh(sourcePdf.issuedAt)) {
                      event.preventDefault();
                      if (!sourcePdfRefreshing) void renewPdfLink(selected);
                    }
                  }}>새 탭 ↗</a>
                <button type="button" className="source-pdf-button" disabled={sourcePdfRefreshing}
                  onClick={() => void renewPdfLink(selected)} aria-label="원문 PDF 보안 링크 갱신">
                  {sourcePdfRefreshing ? "갱신 중..." : "링크 갱신"}
                </button>
                {sourcePdfError && <span className="source-pdf-status source-pdf-error" role="alert">{sourcePdfError}</span>}
              </div>
            : <div className="source-pdf-actions">
                <span className="source-pdf-status" role="status">{sourcePdfRefreshing ? "원문 PDF 다시 연결 중..." : sourcePdfError || "원문 PDF 연결 준비 중..."}</span>
                {sourcePdfError && <button type="button" className="source-pdf-button" disabled={sourcePdfRefreshing}
                  onClick={() => void renewPdfLink(selected)}>다시 연결</button>}
              </div>}

            {analysis && <button type="button" className="detail-report-button" onClick={() => window.print()}>보고서 PDF 저장</button>}
            <button type="button" className="detail-sign-out" onClick={() => void signOut()} disabled={signOutLoading}>{signOutLoading ? "로그아웃 중..." : "로그아웃"}</button>
            <button type="button" className="close" aria-label="논문 상세 화면 닫기" onClick={closeDetails}>×</button>
          </div>
        </div>
        <p className="eyebrow">{!analysis ? "논문 열람" : analysis.result.mode === "llm" ? "AI 분석 보고서" : "원문 텍스트 추출"}</p>
        <h2 id="paper-detail-title">{selected.title}</h2>
        {message && <div className="message no-print" role="status">{message}</div>}
        {detailLoading && <p role="status" className="library-loading">저장된 분석 결과와 진행 상황을 확인하고 있습니다…</p>}
        {readingOnly && <div className="provider-notice service-offline no-print" role="status">
          <p>{analysisPaused ? "새 분석 요청을 잠시 받지 않습니다." : "분석 서버에 연결할 수 없습니다."} 원문과 저장된 분석은 그대로 열어볼 수 있습니다.</p>
          {retryHealth}
        </div>}
        {activeJob && online && <div className="active-job-banner no-print" role="status">
          <strong>이미 진행 중인 분석이 있습니다.</strong>
          <p>{activeJob.status === "queued" ? "대기 중" : activeJob.stage === "gemini_analysis" || activeJob.stage === "ai_analysis" ? "AI 분석 중" : "처리 중"} · 기존 요청의 진행 상황을 다시 확인할 수 있습니다.</p>
          <button type="button" className="primary" disabled={busy} onClick={() => void resumeAnalysis(selected, activeJob.id)}>
            {busy ? "작업 상태 확인 중..." : "진행 중인 분석 이어 확인 →"}
          </button>
        </div>}
        {sourceViewerOpen && sourcePdf?.paperId === selected.id && <section className="inline-pdf-viewer no-print" id="paper-original-pdf" tabIndex={-1} ref={sourceViewerRef} aria-label="업로드한 원본 PDF">
          <div className="inline-pdf-heading">
            <div><b>원본 PDF</b><span>인용된 문장과 표의 수치, 단위를 원문에서 확인하세요.</span></div>
            <div className="inline-pdf-controls">
              {returnToReport.current && <button type="button" onClick={backToFinding}>읽던 부분으로</button>}
              <button type="button" disabled={sourcePage <= 1} onClick={() => { maybeRenewSourcePdf(); setSourcePage((value) => clampPdfPage(value - 1, resultPages)); }}>이전</button>
              <label>페이지
                <input type="text" inputMode="numeric" pattern="[0-9]*" maxLength={6}
                  value={sourcePageInput}
                  onFocus={event => event.currentTarget.select()}
                  onChange={event => setSourcePageInput(event.target.value.replace(/\D/g, "").slice(0, 6))}
                  onKeyDown={event => { if (event.key === "Enter") event.currentTarget.blur(); }}
                  onBlur={() => {
                    const page = commitPdfPageInput(sourcePageInput, sourcePage, resultPages);
                    if (page !== sourcePage) maybeRenewSourcePdf();
                    setSourcePage(page);
                    setSourcePageInput(String(page));
                  }}
                  aria-label="원문 PDF 페이지 번호"/>
                <span>/ {resultPages ?? "?"}</span>
              </label>
              <button type="button" disabled={Boolean(resultPages && sourcePage >= resultPages)}
                onClick={() => { maybeRenewSourcePdf(); setSourcePage((value) => clampPdfPage(value + 1, resultPages)); }}>다음</button>
            </div>
          </div>
          <iframe
            key={selected.id + "-" + sourcePage}
            className="inline-pdf-frame"
            title={selected.title + " 원본 PDF " + sourcePage + "페이지"}
            src={originalPdfPageUrl(sourcePdf.url, sourcePage, resultPages)}
            loading="lazy"
            referrerPolicy="no-referrer"
          />
          <p className="inline-pdf-fallback">모바일 브라우저에서 PDF가 작게 보이거나 열리지 않으면 위의 <b>새 탭</b>으로 원본을 확인하세요. 링크가 만료되면 <b>링크 갱신</b>을 누르세요.</p>
        </section>}
        {sourcePdf?.paperId === selected.id && !detailLoading && (
          <PdfTextSearch key={selected.id} url={sourcePdf.url} onOpen={showOriginalPdfPage}
            onPageCount={count => {
              if (reportEpoch !== sessionEpoch.current || !Number.isSafeInteger(count) || count < 1) return;
              setVerifiedPages(previous => ({ ...previous, [selected.id]: count }));
              setSourcePage(page => clampPdfPage(page, count));
            }} />
        )}
        {jobLookupError && <div className="library-recovery no-print" role="alert">
          <p>{jobLookupError}</p>
          <button type="button" disabled={busy || detailLoading} onClick={() => void open(selected)}>분석 정보 다시 불러오기</button>
        </div>}
        {!analysis
          ? !detailLoading && !jobLookupError && !activeJob && <div className="prompt">
              <h3>{readingOnly ? "원문 읽기" : "논문 분석 준비"}</h3>
              <p>{engineMode === "gemini" || engineMode === "openai"
                ? "연구 질문, 분석 방법, 주요 결과와 페이지별 인용 근거를 정리합니다."
                : readingOnly ? "PDF를 열어 논문의 초록과 결론, 주요 표부터 살펴보세요."
                : online ? "현재는 원문 텍스트를 추출할 수 있습니다." : "분석 서버 상태를 확인하고 있습니다."}</p>
              {readingOnly && sourcePdf && !sourceViewerOpen && <button type="button" className="primary" onClick={toggleSourceViewer}>원문 읽기 시작</button>}
              {canAnalyze && <button disabled={busy || healthChecking} className="primary" onClick={() => void analyze()}>{busy ? "작업 상태 확인 중..." : "분석 시작 →"}</button>}
            </div>
          : <div className="result" data-reading-scale={readingScale} style={{ "--reading-scale": readingScale / 100 - 0.1 } as CSSProperties}>
              {analysis.result.bibliographic && (
                <section id="analysis-bibliography" className="analysis-section" aria-label="논문 서지정보">
                  {analysis.result.bibliographic.title && analysis.result.bibliographic.title.trim() !== selected.title.trim()
                    && <p><b>{analysis.result.bibliographic.title}</b></p>}
                  <p><EvidenceList sourcePdfUrl={sourcePdf?.paperId === selected.id ? sourcePdf.url : undefined} onOpenSourcePage={showOriginalPdfPage} items={analysis.result.bibliographic.evidence}>{[analysis.result.bibliographic.authors?.join(", ") || "저자 확인 불가", analysis.result.bibliographic.year, analysis.result.bibliographic.venue].filter(Boolean).join(" · ")}</EvidenceList></p>
                </section>
              )}
              <section id="analysis-summary" className="analysis-section">
                <h3>핵심 요약</h3><p>{analysis.result.summary}</p>
                {firstFinding ? <Card className="first-finding">
                  <div className="finding-label">
                    <Badge variant="secondary">원문과 대조할 결과</Badge>
                    <strong>{[firstFinding.reference, firstFinding.column].filter(Boolean).join(" · ") || "실증 결과"}</strong>
                  </div>
                  <p><EvidenceList items={[{ page: firstFinding.page, quote: firstFinding.quote }]}
                    sourcePdfUrl={sourcePdf?.paperId === selected.id ? sourcePdf.url : undefined}
                    onOpenSourcePage={showOriginalPdfPage}>{firstFinding.claim}</EvidenceList></p>
                  <div className="finding-actions no-print">
                    <Button data-testid="first-evidence" disabled={sourcePdf?.paperId !== selected.id}
                      onClick={() => showOriginalPdfPage(firstFinding.page)}>
                      <BookOpen size={17} aria-hidden="true" />원문 {firstFinding.page}쪽 대조하기
                    </Button>
                    <a href="#junior-brief">브리핑 작성 <ArrowDown size={15} aria-hidden="true" /></a>
                  </div>
                </Card> : needsReview > 0 && <Card className="first-finding review-finding">
                  <strong>원문 확인이 필요한 결과 {needsReview}건</strong>
                  <p>{resultPages ? "전체 " + resultPages + "쪽에서 근거와 수치를 함께 확인하지 못해 브리핑에서 제외했습니다."
                    : "PDF 본문 검색을 준비해 전체 쪽수를 확인하면 인용 위치를 대조할 수 있습니다."}</p>
                  <a className="no-print" href="#analysis-findings" onClick={() => setReviewOnly(true)}>확인이 필요한 항목으로 이동 ↓</a>
                </Card>}
                {analysis.result.summary_verification && <p className={analysis.result.summary_verification.status === "model_summary" ? "muted" : "verification-note"}>
                  요약 검증: {analysis.result.summary_verification.status === "model_summary" ? "원문 수치 1차 대조 통과" : analysis.result.summary_verification.status.startsWith("reconstructed") ? "검증된 방법론·실증 결과로 재구성" : "원문 근거 확인 필요"}
                </p>}
                {!!analysis.result.summary_verification?.unsupported_numeric_tokens?.length && <p className="warning">요약에서 인용 페이지로 확인되지 않은 숫자: {analysis.result.summary_verification.unsupported_numeric_tokens.join(", ")}</p>}
                {analysis.result.summary_consistency && <p className={analysis.result.summary_consistency.status === "review" ? "warning" : "verification-note"}>
                  요약·실증 결과 일관성: {analysis.result.summary_consistency.status === "review" ? "구조화 결과와 추가 대조 필요" : "1차 일관성 검사 통과"}
                  {!!analysis.result.summary_consistency.unmatched_numeric_tokens.length && <span>{" · 구조화 항목에서 찾지 못한 숫자: " + analysis.result.summary_consistency.unmatched_numeric_tokens.join(", ")}</span>}
                </p>}
              </section>

              <section className="analysis-overview" aria-label="논문 핵심 정보">
                <article><span>연구 질문</span><p>{analysis.result.research_question || "확인 불가"}</p></article>
                <article><span>연구 설계</span><p>{analysis.result.methodology?.design || "확인 불가"}</p></article>
                <article><span>표본 · 연구 기간</span><p>{[analysis.result.methodology?.sample, analysis.result.methodology?.period].filter(Boolean).join(" · ") || "확인 불가"}</p></article>
                <article><span>페이지 근거 확인 결과</span><strong>{passedCount}건</strong><small>자동 대조 통과 · 추가 확인 {needsReview}건</small></article>
              </section>
              <nav className="analysis-toc no-print" aria-label="분석 보고서 목차">
                {analysis.result.bibliographic && <a href="#analysis-bibliography">서지정보</a>}
                <a href="#analysis-summary">핵심 요약</a>
                <a href="#analysis-junior-guide">3분 논문 읽기</a>
                <a href="#analysis-visual-reading">표·그래프 읽기</a>
                <a href="#analysis-workplace">직무 활용</a>
                <a href="#analysis-research-question">연구 질문</a>
                <a href="#analysis-hypotheses">가설</a>
                <a href="#analysis-contributions">학술적 기여</a>
                {analysis.result.methodology && <a href="#analysis-methodology">방법론</a>}
                <a href="#analysis-findings">실증 결과</a>
                <a href="#analysis-robustness">강건성</a>
                <a href="#analysis-limitations">연구 한계</a>
                <a href="#analysis-implications">시사점</a>
                <a href="#analysis-keywords">키워드</a>
                <a href="#analysis-source-evidence">원문 근거</a>
              </nav>
              <div id="analysis-junior-guide" className="analysis-anchor">
                <JuniorPaperGuide
                  result={readingResult!}
                  sourcePdfUrl={sourcePdf?.paperId === selected.id ? sourcePdf.url : undefined}
                  onOpenSourcePage={showOriginalPdfPage}
                />
              </div>
              <div id="analysis-visual-reading" className="analysis-anchor">
                <JuniorVisualReading result={readingResult!}
                  sourcePdfReady={sourcePdf?.paperId === selected.id}
                  onOpenSourcePage={showOriginalPdfPage}
                />
              </div>
              <div id="analysis-workplace" className="analysis-anchor">
                <JuniorWorkplaceGuide result={readingResult!} analysisCreatedAt={analysis.created_at} paperTitle={selected.title}
                  userId={user?.id ?? ""} paperId={selected.id}
                  sourcePdfReady={sourcePdf?.paperId === selected.id}
                  onOpenSourcePage={showOriginalPdfPage}
                />
              </div>

              <section id="analysis-research-question" className="analysis-section">
                <h3>연구 질문</h3><p><EvidenceList sourcePdfUrl={sourcePdf?.paperId === selected.id ? sourcePdf.url : undefined} onOpenSourcePage={showOriginalPdfPage} items={analysis.result.research_question_evidence}>{analysis.result.research_question || "확인 불가"}</EvidenceList></p>
              </section>
              <section id="analysis-hypotheses" className="analysis-section"><h3>연구 가설</h3><ClaimList sourcePdfUrl={sourcePdf?.paperId === selected.id ? sourcePdf.url : undefined} onOpenSourcePage={showOriginalPdfPage} items={analysis.result.hypotheses}/></section>
              <section id="analysis-contributions" className="analysis-section"><h3>학술적 기여</h3><ClaimList sourcePdfUrl={sourcePdf?.paperId === selected.id ? sourcePdf.url : undefined} onOpenSourcePage={showOriginalPdfPage} items={analysis.result.contributions}/></section>
              {analysis.result.methodology && (
                <section id="analysis-methodology" className="analysis-section">
                  <h3>연구 방법론 및 데이터 <EvidenceList sourcePdfUrl={sourcePdf?.paperId === selected.id ? sourcePdf.url : undefined} onOpenSourcePage={showOriginalPdfPage} items={analysis.result.methodology.evidence}/></h3>
                  {analysis.result.methodology_verification?.repair_attempted && <p className="muted">2차 방법론 검증: {analysis.result.methodology_verification.repair_status === "recovered" ? "누락 방법론 복구 완료" : analysis.result.methodology_verification.repair_status === "reviewed" ? "기존 방법론 재검토 완료" : analysis.result.methodology_verification.repair_status === "partial" ? "일부 항목만 복구" : analysis.result.methodology_verification.repair_status === "no_supported_methodology" ? "추가 근거 확인 불가" : "검증 미완료"}</p>}
                  <div className="method-grid">
                    <div><b>연구 설계</b><p>{analysis.result.methodology.design}</p></div>
                    <div><b>표본</b><p>{analysis.result.methodology.sample}</p></div>
                    <div><b>분석 기간</b><p>{analysis.result.methodology.period}</p></div>
                    <div><b>추정 전략</b><p>{analysis.result.methodology.empirical_strategy}</p></div>
                    <div><b>식별 전략</b><p>{analysis.result.methodology.identification_strategy}</p></div>
                  </div>
                  {!!analysis.result.methodology.data_sources?.length && <p><b>데이터 출처:</b> {analysis.result.methodology.data_sources.join(" · ")}</p>}
                  {analysis.result.methodology.panel_dimensions && analysis.result.methodology.panel_dimensions.evidence?.length > 0 && <>
                    <h4>연구 설계 및 표본 구조 검증 <EvidenceList sourcePdfUrl={sourcePdf?.paperId === selected.id ? sourcePdf.url : undefined} onOpenSourcePage={showOriginalPdfPage} items={analysis.result.methodology.panel_dimensions.evidence}/></h4>
                    <div className="method-grid">
                      <div><b>연구 설계 유형</b><p><EvidenceList sourcePdfUrl={sourcePdf?.paperId === selected.id ? sourcePdf.url : undefined} onOpenSourcePage={showOriginalPdfPage} items={analysis.result.methodology.panel_dimensions.study_design_evidence}>{studyDesignLabel(analysis.result.methodology.panel_dimensions.study_design_type)}</EvidenceList></p></div>
                      <div><b>패널 균형 여부</b><p><EvidenceList sourcePdfUrl={sourcePdf?.paperId === selected.id ? sourcePdf.url : undefined} onOpenSourcePage={showOriginalPdfPage} items={analysis.result.methodology.panel_dimensions.panel_balance_evidence}>{panelBalanceLabel(analysis.result.methodology.panel_dimensions.panel_balance)}</EvidenceList></p></div>
                      <div><b>횡단면 단위 수</b><p>{analysis.result.methodology.panel_dimensions.cross_sectional_units_count || analysis.result.methodology.panel_dimensions.cross_sectional_units}</p></div>
                      <div><b>관측 기간 수</b><p>{analysis.result.methodology.panel_dimensions.time_periods_count || analysis.result.methodology.panel_dimensions.time_periods}</p></div>
                      <div><b>원문 보고 총관측치</b><p>{analysis.result.methodology.panel_dimensions.reported_total_observations_count || analysis.result.methodology.panel_dimensions.reported_total_observations}</p></div>
                      <div><b>계산 총관측치</b><p>{analysis.result.methodology.panel_dimensions.calculated_total_observations_count || analysis.result.methodology.panel_dimensions.calculated_total_observations}</p></div>
                      <div><b>관측 빈도</b><p>{analysis.result.methodology.panel_dimensions.observation_frequency}</p></div>
                      <div><b>관측 단위</b><p>{analysis.result.methodology.panel_dimensions.observation_unit}</p></div>
                    </div>
                    <p className={["mismatch", "source_conflict", "design_conflict"].includes(analysis.result.methodology.panel_dimensions.consistency_status) ? "warning" : "verification-note"}>
                      표본 구조 검사: {panelStatusLabel(analysis.result.methodology.panel_dimensions.consistency_status)}
                      {" · "}{analysis.result.methodology.panel_dimensions.consistency_note}
                    </p>
                    {!!analysis.result.methodology.panel_dimensions.source_conflicts?.length && <>
                      <h4>원문 내 표본 수 불일치</h4>
                      {analysis.result.methodology.panel_dimensions.source_conflicts.map((conflict, index) =>
                        <article className="analysis-card" key={index}>
                          <b>{conflict.label} · {conflict.metric}</b>
                          <p><EvidenceList sourcePdfUrl={sourcePdf?.paperId === selected.id ? sourcePdf.url : undefined} onOpenSourcePage={showOriginalPdfPage} items={conflict.evidence}>원문 보고값: {conflict.reported_values.join(" / ")} · 출처 위치: {conflict.sections.join(" · ")}</EvidenceList></p>
                        </article>
                      )}
                    </>}
                    {!!analysis.result.methodology.panel_dimensions.sample_count_reports?.length && <>
                      <h4>원문 표본 수 기록</h4>
                      {analysis.result.methodology.panel_dimensions.sample_count_reports.map((report, index) =>
                        <article className="analysis-card" key={index}>
                          <b>{report.label} · {report.metric}</b>
                          <p><EvidenceList sourcePdfUrl={sourcePdf?.paperId === selected.id ? sourcePdf.url : undefined} onOpenSourcePage={showOriginalPdfPage} items={report.evidence}>{report.count.toLocaleString()} · {report.section}</EvidenceList></p>
                        </article>
                      )}
                    </>}
                  </>}
                  {!!analysis.result.methodology.variables?.length && <>
                    <h4>주요 변수 <EvidenceList
                      sourcePdfUrl={sourcePdf?.paperId === selected.id ? sourcePdf.url : undefined}
                      onOpenSourcePage={showOriginalPdfPage}
                      items={variableEvidenceGroups?.parentEvidence}
                    /></h4>
                    {analysis.result.methodology.variables.map((variable, index) =>
                      <article className="analysis-card" key={index}>
                        <b>{variable.name}</b><span className="tag">{variable.role}</span>
                        <p><EvidenceList
                          sourcePdfUrl={sourcePdf?.paperId === selected.id ? sourcePdf.url : undefined}
                          onOpenSourcePage={showOriginalPdfPage}
                          items={variableEvidenceGroups?.individualByVariable[index]}
                        >{variable.definition}</EvidenceList></p>
                      </article>
                    )}
                  </>}
                  {!!analysis.result.methodology.equations?.length && <>
                    <h4>모형 및 수식</h4>
                    <div className="equation-list">
                      {analysis.result.methodology.equations.map((equation, index) =>
                        <pre className="equation" key={index}>{equation}</pre>
                      )}
                    </div>
                  </>}
                </section>
              )}
              <section id="analysis-findings" className="analysis-section">
                <h3>주요 실증 결과 <small>{analysis.result.findings?.length ?? 0}</small></h3>
                {needsReview > 0 && <button className="finding-source-tag no-print" type="button" aria-pressed={reviewOnly}
                  onClick={() => setReviewOnly(value => !value)}>
                  {reviewOnly ? "전체 결과 보기" : "추가 확인이 필요한 결과만 보기 · " + needsReview + "건"}
                </button>}
                {!!analysis.result.findings_deduplication?.duplicates_removed && <p className="muted">유사·중복 결과 {analysis.result.findings_deduplication.duplicates_removed}개를 통합했습니다.</p>}
                {analysis.result.findings_verification?.repair_attempted && <p className="muted">2차 실증 결과 검증: {analysis.result.findings_verification.repair_status === "recovered" || analysis.result.findings_verification.repair_status === "recovered_by_rescue" ? "누락 결과 복구 완료" : analysis.result.findings_verification.repair_status === "reviewed" ? "기존 결과 재검토 완료" : analysis.result.findings_verification.repair_status === "no_supported_findings" ? "추가 근거 확인 불가" : "검증 미완료"}</p>}
                {analysis.result.findings_verification?.rescue_attempted && <p className="muted">결과표 중심 3차 검증: {analysis.result.findings_verification.rescue_status === "recovered" ? "복구 완료" : analysis.result.findings_verification.rescue_status === "no_supported_findings" ? "근거 있는 결과 미확보" : "검증 미완료"}</p>}
                {analysis.result.findings_coverage && <p className={analysis.result.findings_coverage.status === "incomplete" ? "warning" : analysis.result.findings_coverage.status === "review_required" ? "verification-note" : "muted"}>
                  실증 결과 추출 품질: {analysis.result.findings_coverage.status === "supported" ? "원문 인용과 수치 자동 대조 통과 " + passedCount + "건" : analysis.result.findings_coverage.status === "review_required" ? "연구자 검토가 필요한 결과 " + needsReview + "건" : analysis.result.findings_coverage.status === "incomplete" ? "실증 결과 신호가 있으나 검증된 결과가 없어 불완전" : "실증 결과 추출 가능 여부 확인 불가"}
                </p>}
                {!analysis.result.findings?.length
                  ? <p className="muted">검증된 실증 결과가 없습니다.</p>
                  : analysis.result.findings.map((finding, index) => {
                    const citation = firstPaperCitation(finding.evidence, resultPages ?? 0);
                    const passed = Boolean(paperText(finding.claim)) && !findingReviewReasons(finding.verification, citation).length;
                    return <article className={"analysis-card" + (reviewOnly && passed ? " print-only-finding" : "")} key={index}>
                      <p><EvidenceList sourcePdfUrl={sourcePdf?.paperId === selected.id ? sourcePdf.url : undefined} onOpenSourcePage={showOriginalPdfPage} items={finding.evidence}>{finding.claim}</EvidenceList></p>
                      <div className="finding-meta">
                        <span>방향: {finding.direction}</span><span>추정치: {finding.estimate}</span><span>통계적 유의성: {finding.statistical_significance}</span>
                        {paperText(finding.table_reference) && (() => {
                          const page = citation?.page;
                          return page && sourcePdf
                            ? <button type="button" className="finding-source-tag"
                                onClick={() => showOriginalPdfPage(page)}>
                                표·그림: {finding.table_reference} · 원문 p.{page} 보기 ↓
                              </button>
                            : <span>표·그림: {finding.table_reference}</span>;
                        })()}
                        {finding.model_or_column && <span>모형·열: {finding.model_or_column}</span>}
                        <span className={passed ? "verification-ok" : "verification-review"}>
                          수치·표 맥락: {passed ? "1차 대조 통과" : "연구자 확인 필요"}
                        </span>
                      </div>
                      {finding.verification?.unsupported_numeric_tokens?.length ? <p className="warning">인용 페이지에서 확인되지 않은 숫자: {finding.verification.unsupported_numeric_tokens.join(", ")}</p> : null}
                      {finding.verification?.direction_consistent === false && <p className="warning">추정치의 부호와 결과 방향이 일치하지 않습니다.</p>}
                      {finding.verification?.significance_supported === false && <p className="warning">통계적 유의성 표기가 인용 페이지에서 확인되지 않습니다.</p>}
                      {!!finding.significance_legend_evidence?.length && <p className="muted"><EvidenceList sourcePdfUrl={sourcePdf?.paperId === selected.id ? sourcePdf.url : undefined} onOpenSourcePage={showOriginalPdfPage} items={finding.significance_legend_evidence}>통계적 유의성 표 주석</EvidenceList></p>}
                    </article>;
                  })}
              </section>
              <section id="analysis-robustness" className="analysis-section">
                <h3>강건성 검증</h3>
                {!analysis.result.robustness_checks?.length ? <p className="muted">본문에서 검증 가능한 강건성 검증을 찾지 못했습니다.</p>
                  : analysis.result.robustness_checks.map((item, index) =>
                    <article className="analysis-card" key={index}><b>{item.test}</b><p><EvidenceList sourcePdfUrl={sourcePdf?.paperId === selected.id ? sourcePdf.url : undefined} onOpenSourcePage={showOriginalPdfPage} items={item.evidence}>{item.result}</EvidenceList></p></article>
                  )}
              </section>
              <section id="analysis-limitations" className="analysis-section">
                <h3>연구 한계</h3>
                {!analysis.result.limitations?.length ? <p className="muted">원문 근거가 확인된 한계가 없습니다.</p>
                  : analysis.result.limitations.map((item, index) =>
                    <article className="analysis-card" key={index}><p><EvidenceList sourcePdfUrl={sourcePdf?.paperId === selected.id ? sourcePdf.url : undefined} onOpenSourcePage={showOriginalPdfPage} items={item.evidence}>{item.description}</EvidenceList></p></article>
                  )}
              </section>
              <section id="analysis-implications" className="analysis-section"><h3>금융·경제적 시사점</h3><ClaimList sourcePdfUrl={sourcePdf?.paperId === selected.id ? sourcePdf.url : undefined} onOpenSourcePage={showOriginalPdfPage} items={analysis.result.implications}/></section>
              <section id="analysis-keywords" className="analysis-section"><h3>핵심 키워드</h3><div className="tags">{(analysis.result.keywords ?? []).map(keyword => <span key={keyword}>{keyword}</span>)}</div></section>
              <section id="analysis-source-evidence" className="analysis-section"><h3>검증된 원문 근거 <small>{analysis.result.evidence?.length ?? 0}</small> <EvidenceList sourcePdfUrl={sourcePdf?.paperId === selected.id ? sourcePdf.url : undefined} onOpenSourcePage={showOriginalPdfPage} items={analysis.result.evidence}/></h3></section>
              {(analysis.result.warnings ?? []).map((warning, index) => <p className="warning" key={index}>{warning}</p>)}
              <p className="muted">분석 모델: {analysis.model} · 버전: {analysis.result.analysis_version ?? "legacy"}</p>
              {canAnalyze && !jobLookupError && !activeJob && <button disabled={busy || healthChecking} className="primary no-print" onClick={() => void analyze()}>{busy ? "분석 중..." : "다시 분석하기"}</button>}
            </div>}
      </section>
    </div>}
  </main></EvidencePageCount.Provider>;
}
