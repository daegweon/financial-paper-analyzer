"use client";

import { useEffect, useState } from "react";
import { betaGuideStorageKey } from "../lib/beta-ux";
import styles from "./BetaGettingStarted.module.css";

type Props = { offline: boolean; canAnalyze: boolean; userId: string; paperCount: number; readyCount: number; busy: boolean; onChoosePdf: () => void };

export function BetaGettingStarted({ offline, canAnalyze, userId, paperCount, readyCount, busy, onChoosePdf }: Props) {
  const [expanded, setExpanded] = useState(false);
  const [ready, setReady] = useState(false);
  const key = betaGuideStorageKey(userId);
  useEffect(() => {
    setReady(false);
    try { setExpanded(!key || window.localStorage.getItem(key) !== "dismissed"); }
    catch { setExpanded(true); }
    setReady(true);
  }, [key]);

  function toggle() {
    setExpanded(!expanded);
    if (!key) return;
    try {
      if (expanded) window.localStorage.setItem(key, "dismissed");
      else window.localStorage.removeItem(key);
    } catch { /* The guide works without persistent storage. */ }
  }

  return <section className={styles.panel + " no-print"} aria-label="PaperSignal 베타 시작 안내">
    <div className={styles.top}>
      <h2>PaperSignal 처음 사용하기</h2>
      {ready && <button type="button" aria-controls="papersignal-start-steps" aria-expanded={expanded}
        className={styles.toggle} onClick={toggle}>{expanded ? "안내 접기" : "사용법 보기"}</button>}
    </div>
    <div id="papersignal-start-steps" hidden={!ready || !expanded}>
      <ol className={styles.steps}>
        <li><b>논문 추가하기</b><p>30MB 이하의 PDF를 올리거나 공개 논문을 검색해 보세요. {!offline && "공개 PDF 주소로도 가져올 수 있습니다."}</p></li>
        <li><b>원문과 대조하기</b><p>{canAnalyze ? "논문을 열고 분석을 시작하세요. " : "본문 검색에서 원하는 표현을 찾아 해당 쪽을 여세요. 저장된 분석 "}결과 옆의 <strong>ⓘ</strong>를 누르면 인용문을 읽고 해당 PDF 페이지로 이동할 수 있습니다.</p></li>
        <li><b>실무에 적용하기</b><p>표와 그래프에서 수치의 의미를 확인하세요. 내 직무에 맞는 학습 경로를 따라 읽고 문제를 풀어 보세요.</p></li>
      </ol>
      <div className={styles.actions}>
        {paperCount === 0
          ? <button type="button" disabled={busy} className={styles.primary} onClick={onChoosePdf}>첫 논문 PDF 선택</button>
          : <a className={styles.primary} href="#paper-library-heading">보관된 논문 보기 · {paperCount}편</a>}
        <a className={styles.secondary} href="#paper-discovery-heading">공개 논문 둘러보기</a>
        {readyCount > 0 && <span className={styles.status}>{readyCount}편 분석 완료</span>}
      </div>
      <p className={styles.caution}>공개된 비기밀 논문만 사용하세요. 개인정보나 사내 미공개 자료는 올리지 마세요. AI 분석은 학습용이며 투자 자문을 대신하지 않습니다. {!offline && "분석이 멈춘 것 같을 때는 먼저 작업 상태를 확인하세요."}</p>
    </div>
  </section>;
}
