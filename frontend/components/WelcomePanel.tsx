import { useId } from "react";
import { Bookmark, FileText } from "lucide-react";
import styles from "./WelcomePanel.module.css";

export function PaperSignalBrand() {
  const gradient = useId();
  return (
    <div className={styles.brand}>
      <svg width="34" height="36" viewBox="0 0 34 36" fill="none" aria-hidden="true">
        <defs>
          <linearGradient id={gradient} x1="0" y1="0" x2="1" y2="1">
            <stop stopColor="#12a88f" />
            <stop offset="1" stopColor="#00655f" />
          </linearGradient>
        </defs>
        <path d="M4 4h16l8 8v18a3 3 0 0 1-3 3H4a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3Z" fill="#91dfce"/>
        <path d="M9 1h15l9 9v17a3 3 0 0 1-3 3H9a3 3 0 0 1-3-3V4a3 3 0 0 1 3-3Z" fill={`url(#${gradient})`}/>
        <path d="M24 1v7a2 2 0 0 0 2 2h7" fill="#6ad5c0"/>
        <path d="m11 22 5-6 4 3 8-7" stroke="white" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"/>
      </svg>
      <span>Paper<span>Signal</span></span>
    </div>
  );
}

export function WelcomePanel() {
  return (
    <section className={styles.intro} aria-labelledby="welcome-title">
      <header className={styles.header}>
        <PaperSignalBrand />
        <div className={styles.copy}>
          <h1 id="welcome-title">금융 논문의 핵심을<br/><em>원문과 함께</em> 읽으세요</h1>
          <p>PDF를 올리거나 공개 논문을 찾아보세요.<br/>주요 결과와 그 근거가 담긴 페이지를 함께 보여드려요.</p>
        </div>
      </header>
      <figure className={styles.preview} aria-label="가상 논문으로 보는 분석 예시">
        <div className={styles.paper}>
          <div className={styles.paperMeta}>
            <FileText size={16} aria-hidden="true" />
            가상 논문 예시
            <span lang="en">p. 12</span>
          </div>
          <strong lang="en">Trading Volume and ETF Spreads</strong>
          <p>표 3. 거래량에 따른 평균 매수·매도 호가 차이</p>
          <div className={styles.chart}>
            <div>
              <span>거래량 하위</span>
              <div className={styles.track}><div className={styles.low}/></div>
              <b>12 bp</b>
            </div>
            <div>
              <span>거래량 상위</span>
              <div className={styles.track}><div className={styles.high}/></div>
              <b>8 bp</b>
            </div>
          </div>
        </div>
        <figcaption>
          <div className={styles.annotation}>
            <Bookmark size={16} fill="currentColor" aria-hidden="true" />
            핵심 결과
            <span>원문 12쪽 · 표 3</span>
          </div>
          <p>거래량이 많은 ETF 그룹은 매수·매도 호가 차이가 평균 <b>4bp(0.04%p)</b> 더 작았어요.</p>
        </figcaption>
      </figure>
    </section>
  );
}
