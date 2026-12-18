"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { db } from "../../../lib/supabase";
import { checkApiHealth } from "../../../lib/analysis-job";
import { money, costLabel, budgetUsage, budgetStatusLabel } from "../../../lib/admin-usage";
import styles from "./page.module.css";

type ModelUsage = {
  provider: string;
  model: string;
  event_count: number;
  success_events: number;
  failed_events: number;
  total_tokens: number;
  token_usage_incomplete_events: number;
  average_latency_ms: number | null;
  cost_status_counts: Record<string, number>;
  price_sources: string[];
  price_effective_dates: string[];
  known_cost_events: number;
  unknown_cost_events: number;
  estimated_cost_usd: string;
};
type UserUsage = {
  user_id: string;
  event_count: number;
  known_cost_events: number;
  unknown_cost_events: number;
  estimated_cost_usd: string;
};
type Summary = {
  month: string;
  currency: string;
  event_count: number;
  success_events: number;
  failed_events: number;
  success_rate_percent: number | null;
  total_tokens: number;
  token_complete_events: number;
  token_incomplete_events: number;
  average_latency_ms: number | null;
  known_cost_events: number;
  unknown_cost_events: number;
  estimated_cost_usd: string;
  monthly_budget_usd: string | null;
  budget_status: string;
  cost_coverage_complete: boolean;
  models: ModelUsage[];
  users: UserUsage[];
  truncated: boolean;
  notice: string;
};

function count(value: number) { return new Intl.NumberFormat("ko-KR").format(value); }

function priceStatusLabel(value: string) {
  const labels: Record<string, string> = {
    free_tier_confirmed: "무료 등급 확인",
    estimated_paid_standard: "유료 표준 단가 추정",
    billing_mode_unknown: "결제 등급 미확인",
    token_usage_incomplete: "토큰 정보 누락",
    price_not_found: "가격표 미등록",
    invalid_timestamp: "호출 시각 오류",
  };
  return labels[value] ?? "기타";
}

const api = process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, "");
const forbiddenMessage = "관리자 권한이 확인되지 않았습니다. 일반 사용자에게는 AI 사용량과 비용 정보가 공개되지 않습니다.";
const sessionMessage = "관리자 계정으로 다시 로그인해 주세요.";

export default function AdminAIUsagePage() {
  const [owner, setOwner] = useState<string | null>();
  const [signingOut, setSigningOut] = useState(false);
  const [authError, setAuthError] = useState("");

  useEffect(() => {
    try {
      // INITIAL_SESSION and subsequent sign-out/account changes come from the same stream.
      // The server verifies privileges separately on every read and write.
      const { data } = db().auth.onAuthStateChange((_event, session) => {
        setOwner(session?.user.id ?? null);
        setAuthError("");
      });
      return () => data.subscription.unsubscribe();
    } catch {
      setAuthError("로그인 설정을 확인할 수 없습니다.");
    }
  }, []);

  async function signOut() {
    if (signingOut) return;
    setSigningOut(true);
    try {
      const { error } = await db().auth.signOut();
      if (error) throw error;
      window.location.assign("/");
    } catch {
      setAuthError("로그아웃하지 못했습니다. 다시 시도해 주세요.");
      setSigningOut(false);
    }
  }

  return <main className={styles.shell}>
    <header className={styles.header}>
      <div>
        <p className={styles.eyebrow}>PaperSignal · 관리자</p>
        <h1>AI 사용량 및 비용 관리</h1>
      </div>
      <div className={styles.headerActions}>
        <Link className={styles.back} href="/">서비스로 돌아가기</Link>
        {owner && <button type="button" className={styles.logout} onClick={() => void signOut()} disabled={signingOut}>
          {signingOut ? "로그아웃 중…" : "로그아웃"}
        </button>}
      </div>
    </header>
    {authError && <p className={styles.error} role="alert">{authError}</p>}
    {!authError && owner === undefined && <p role="status">로그인 상태를 확인하고 있습니다.</p>}
    {owner === null && !signingOut && <p className={styles.notice} role="alert">{sessionMessage}</p>}
    {owner && !signingOut && <Dashboard key={owner} owner={owner} />}
  </main>;
}

function Dashboard({ owner }: { owner: string }) {
  const [month, setMonth] = useState(() => new Date().toISOString().slice(0, 7));
  const [revision, setRevision] = useState(0);
  const [loaded, setLoaded] = useState<{ summary: Summary; time: string } | null>(null);
  const [error, setError] = useState("");
  const [budgetInput, setBudgetInput] = useState("");
  const [saving, setSaving] = useState(false);
  const [budgetMessage, setBudgetMessage] = useState("");
  const saveRequest = useRef<AbortController | null>(null);
  const validMonth = /^\d{4}-(0[1-9]|1[0-2])$/.test(month);
  const summary = loaded?.summary.month === month ? loaded.summary : null;
  const loading = validMonth && !summary && !error;

  useEffect(() => () => saveRequest.current?.abort(), []);

  useEffect(() => {
    if (!validMonth) return;
    const request = new AbortController();
    const { signal } = request;
    async function load() {
      let failure = "관리자 사용량 정보를 불러오지 못했습니다. 새로고침해 주세요.";
      try {
        if (!api || await checkApiHealth(api, signal) === "offline") {
          failure = "분석 서버에 연결할 수 없습니다. 잠시 후 새로고침해 주세요.";
          throw new Error();
        }
        if (signal.aborted) return;
        const { data, error } = await db().auth.getSession();
        if (signal.aborted) return;
        if (error || !data.session || data.session.user.id !== owner) {
          setError(sessionMessage);
          return;
        }
        const response = await fetch(api + "/api/admin/ai-usage/summary?month=" + encodeURIComponent(month), {
          signal, cache: "no-store", headers: { Authorization: "Bearer " + data.session.access_token },
        });
        if (response.status === 403) failure = forbiddenMessage;
        if (response.status === 401) failure = sessionMessage;
        if (response.status === 503) failure = "사용량과 비용 조회를 일시적으로 이용할 수 없습니다. 잠시 후 새로고침해 주세요.";
        if (!response.ok) throw new Error();
        const payload = await response.json() as Summary;
        if (signal.aborted) return;
        if (payload.month !== month || payload.currency !== "USD" ||
          !Array.isArray(payload.users) || !Array.isArray(payload.models)) throw new Error();
        setLoaded({ summary: payload, time: new Date().toLocaleTimeString("ko-KR", { hour12: false }) });
        setBudgetInput(payload.monthly_budget_usd ?? "");
      } catch {
        if (!signal.aborted) setError(failure);
      }
    }
    void load();
    return () => request.abort();
  }, [owner, month, validMonth, revision]);

  function refresh(nextMonth: string, message = "") {
    setError("");
    setLoaded(null);
    setBudgetMessage(message);
    setMonth(nextMonth);
    setRevision(value => value + 1);
  }

  async function saveBudget(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!api || saving || !summary || saveRequest.current) return;
    const request = new AbortController();
    const { signal } = request;
    saveRequest.current = request;
    setSaving(true);
    setBudgetMessage("");
    try {
      const { data, error } = await db().auth.getSession();
      if (signal.aborted) return;
      if (error || !data.session || data.session.user.id !== owner) {
        setLoaded(null);
        setError(sessionMessage);
        return;
      }
      const response = await fetch(api + "/api/admin/ai-usage/budget", {
        signal, method: "POST",
        headers: { Authorization: "Bearer " + data.session.access_token, "Content-Type": "application/json" },
        body: JSON.stringify({ monthly_budget_usd: budgetInput }),
      });
      if (signal.aborted) return;
      if (response.status === 401 || response.status === 403) {
        setLoaded(null);
        setError(response.status === 403 ? forbiddenMessage : sessionMessage);
        return;
      }
      if (!response.ok) throw new Error();
      refresh(month, "월간 전체 AI 예산을 저장했습니다.");
    } catch {
      if (!signal.aborted) setBudgetMessage("저장 결과를 확인하지 못했습니다. 새로고침해 현재 예산을 확인하세요.");
    } finally {
      saveRequest.current = null;
      if (!signal.aborted) setSaving(false);
    }
  }

  return <>
    <section className={styles.toolbar} aria-label="조회 조건">
      <label htmlFor="month">조회 월 (UTC)</label>
      <input id="month" type="month" required value={month} disabled={saving} onChange={event => refresh(event.target.value)} />
      <button type="button" onClick={() => refresh(month)} disabled={loading || saving || !validMonth}>{loading ? "조회 중…" : "새로고침"}</button>
      <span className={styles.updated} role="status">
        {!validMonth ? "조회할 월을 선택해 주세요." : loading ? "월간 사용량을 불러오고 있습니다." :
          summary ? summary.month + " · " + loaded?.time + " 조회" : ""}
      </span>
    </section>
    {error && <p className={styles.error} role="alert">{error}</p>}
    {budgetMessage && <p role="status" className={styles.message}>{budgetMessage}</p>}
    {summary && <>
      <UsageOverview summary={summary} />
      <section className={styles.panel}>
        <h2>서비스 전체 월간 AI 예산 설정</h2>
        <p className={styles.subtle}>조회 월과 관계없이 매월 적용할 서비스 전체 기준액입니다. 예산을 초과해도 호출은 자동으로 중단되지 않습니다.</p>
        <form className={styles.budgetForm} onSubmit={saveBudget}>
          <label htmlFor="admin-monthly-budget">월간 전체 예산 (USD)</label>
          <input id="admin-monthly-budget" type="number" min="0" max="1000000000" step="0.01" required
            inputMode="decimal" disabled={saving} value={budgetInput}
            onChange={event => { setBudgetInput(event.target.value); setBudgetMessage(""); }} />
          <button type="submit" disabled={saving || !budgetInput.trim() ||
            (summary.monthly_budget_usd !== null && Number(budgetInput) === Number(summary.monthly_budget_usd))}>
            {saving ? "저장 중…" : "전체 예산 저장"}
          </button>
        </form>
      </section>
      <UsageDetails summary={summary} />
      <p className={styles.subtle}>{summary.notice}</p>
    </>}
  </>;
}

function UsageOverview({ summary }: { summary: Summary }) {
  const usage = budgetUsage(summary);
  const exceeded = summary.budget_status.startsWith("exceeded");
  return <>
    <section className={styles.cards} aria-label="전체 사용량 요약">
      <article><span>월간 추정 비용</span><strong>{costLabel(summary)}</strong><small>비용 확인 {count(summary.known_cost_events)}건</small></article>
      <article><span>월간 전체 예산</span><strong>{summary.monthly_budget_usd === null ? "미설정" : money(summary.monthly_budget_usd)}</strong><small>서비스 전체 기준</small></article>
      <article><span>비용 미확정</span><strong>{count(summary.unknown_cost_events)}건</strong><small>추정 비용에서 제외</small></article>
      <article><span>모델 호출</span><strong>{count(summary.event_count)}건</strong><small>성공 {count(summary.success_events)} · 실패 {count(summary.failed_events)}</small></article>
      <article><span>성공률</span><strong>{summary.success_rate_percent === null ? "—" : summary.success_rate_percent.toFixed(1) + "%"}</strong>
        <small>평균 응답 {summary.average_latency_ms === null ? "—" : count(summary.average_latency_ms) + " ms"}</small></article>
      <article><span>확인된 토큰</span><strong>{summary.event_count && !summary.token_complete_events ? "미확정" : count(summary.total_tokens)}</strong><small>정보 누락 {count(summary.token_incomplete_events)}건</small></article>
    </section>
    <section className={styles.panel} data-over={exceeded}>
      <div className={styles.panelTitle}><h2>월간 예산 상태</h2><strong>{budgetStatusLabel(summary.budget_status)}</strong></div>
      {usage.ratio !== null && <div className={styles.track} role="progressbar" aria-label="확인된 월간 예산 사용률"
        aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, usage.ratio)} aria-valuetext={usage.text}>
        <span style={{ width: Math.min(100, usage.ratio) + "%" }} />
      </div>}
      <p className={styles.subtle}>{usage.text}</p>
      {summary.unknown_cost_events > 0 && <p className={styles.notice}>결제 등급, 가격표 또는 토큰 정보가 부족해 {count(summary.unknown_cost_events)}건의 비용을 확인하지 못했습니다. 실제 비용은 더 클 수 있습니다.</p>}
      {summary.truncated && <p className={styles.notice}>조회 한도에 도달해 첫 {count(summary.event_count)}건만 집계했습니다. 모든 수치와 목록이 해당 범위에 한정됩니다.</p>}
    </section>
  </>;
}

function UsageDetails({ summary }: { summary: Summary }) {
  const [shown, setShown] = useState(20);
  return <>
    <section className={styles.panel}>
      <h2>모델별 사용량 및 비용</h2>
      {!summary.models.length && <p className={styles.subtle}>이 달에 기록된 모델 호출이 없습니다.</p>}
      {summary.models.map(model => <article key={model.provider + "-" + model.model} className={styles.model}>
        <div className={styles.panelTitle}>
          <h3>{model.provider} · {model.model}</h3><strong>추정 비용 {costLabel(model)}</strong>
        </div>
        <dl className={styles.metrics}>
          <div><dt>호출</dt><dd>{count(model.event_count)}건</dd></div>
          <div><dt>성공 / 실패</dt><dd>{count(model.success_events)} / {count(model.failed_events)}</dd></div>
          <div><dt>평균 응답</dt><dd>{model.average_latency_ms === null ? "—" : count(model.average_latency_ms) + " ms"}</dd></div>
          <div><dt>확인된 토큰</dt><dd>{model.token_usage_incomplete_events === model.event_count ? "미확정" : count(model.total_tokens)}</dd></div>
          <div><dt>토큰 정보 누락</dt><dd>{count(model.token_usage_incomplete_events)}건</dd></div>
          <div><dt>비용 확인 / 미확정</dt><dd>{count(model.known_cost_events)} / {count(model.unknown_cost_events)}</dd></div>
        </dl>
        <p className={styles.subtle}>{Object.entries(model.cost_status_counts).map(([status, total]) => priceStatusLabel(status) + " " + count(total) + "건").join(" · ") || "단가 미확정"}</p>
        <div className={styles.sources}>
          <span>단가 기준일 {model.price_effective_dates.join(", ") || "미확인"}</span>
          {model.price_sources.filter(source => /^https:\/\//i.test(source)).map((source, index) =>
            <a key={source} href={source} target="_blank" rel="noreferrer">공식 가격표 {index + 1} ↗</a>)}
        </div>
      </article>)}
    </section>
    <section className={styles.panel}>
      <h2>사용자별 내부 운영 집계</h2>
      <p className={styles.subtle}>{summary.users.length ? "관리자만 확인할 수 있는 사용자 ID와 사용량입니다." : "조회한 달의 사용자 기록이 없습니다."}</p>
      {summary.users.slice(0, shown).map(item => <article key={item.user_id} className={styles.user}>
        <code>{item.user_id}</code>
        <dl className={styles.metrics}>
          <div><dt>호출</dt><dd>{count(item.event_count)}건</dd></div>
          <div><dt>비용 확인</dt><dd>{count(item.known_cost_events)}건</dd></div>
          <div><dt>미확정</dt><dd>{count(item.unknown_cost_events)}건</dd></div>
          <div><dt>추정 비용</dt><dd>{costLabel(item)}</dd></div>
        </dl>
      </article>)}
      {summary.users.length > shown && <button type="button" className={styles.more} onClick={() => setShown(value => value + 20)}>
        사용자 더 보기 · {count(shown)} / {count(summary.users.length)}명
      </button>}
    </section>
  </>;
}
