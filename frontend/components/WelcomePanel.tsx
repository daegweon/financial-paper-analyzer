import styles from "./WelcomePanel.module.css";

export function PaperSignalBrand() {
  return (
    <div className={styles.brand}>
      <svg width="34" height="36" viewBox="0 0 34 36" fill="none" aria-hidden="true">
        <path d="M4 4h16l8 8v18a3 3 0 0 1-3 3H4a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3Z" fill="#A7C4FF"/>
        <path d="M9 1h15l9 9v17a3 3 0 0 1-3 3H9a3 3 0 0 1-3-3V4a3 3 0 0 1 3-3Z" fill="currentColor"/>
        <path d="M24 1v7a2 2 0 0 0 2 2h7" fill="#87ADFE"/>
        <path d="m11 22 5-6 4 3 8-7" stroke="white" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"/>
      </svg>
      <span>Paper<span>Signal</span></span>
    </div>
  );
}

export function WelcomePanel() {
  return (
    <section className={styles.intro} aria-labelledby="welcome-title">
      <PaperSignalBrand />
      <div className={styles.copy}>
        <h1 id="welcome-title">금융 논문의 핵심을<br/><em>원문과 함께</em> 읽으세요</h1>
        <p>PDF를 올리거나 공개 논문을 찾아보세요. <br/>주요 결과를 요약하고 원문 근거를 연결해요.</p>
      </div>
      <figure className={styles.preview} aria-label="가상 논문으로 보는 분석 예시">
        <div className={styles.paper}>
          <div className={styles.paperMeta}>
            <span>가상 논문 예시</span>
            <span lang="en">p. 12</span>
          </div>
          <strong lang="en">Trading Volume and ETF Spreads</strong>
          <p lang="en">Table 3. Average bid–ask spread by trading volume</p>
          <div className={styles.chart}>
            <div>
              <span>거래량 하위 그룹</span>
              <div className={styles.track}><div className={styles.low}/></div>
              <b>12 bp</b>
            </div>
            <div>
              <span>거래량 상위 그룹</span>
              <div className={styles.track}><div className={styles.high}/></div>
              <b>8 bp</b>
            </div>
          </div>
        </div>
        <figcaption>
          <div className={styles.annotation}>
            <svg width="17" height="17" viewBox="0 0 18 18" fill="none" aria-hidden="true">
              <path d="M3 2h12v14L9 12.5 3 16V2Z" fill="currentColor" />
            </svg>
            핵심 결과
            <span>원문 12쪽 · 표 3</span>
          </div>
          <p>거래량이 많은 ETF 그룹에서 매수·매도 호가 차이가 평균 <b>4bp(0.04%p)</b> 작았어요.</p>
        </figcaption>
      </figure>
    </section>
  );
}
