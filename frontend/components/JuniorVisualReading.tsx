"use client";

import { useMemo, useState } from "react";
import { ChevronDown } from "lucide-react";
import { buildVisualReadingCards, readingExercises } from "../lib/junior-visuals";
import type { VisualFinding } from "../lib/junior-visuals";
import { Badge, Button } from "./ui";
import styles from "./JuniorVisualReading.module.css";

type Props = {
  result: { findings?: VisualFinding[]; page_count?: number };
  sourcePdfReady: boolean;
  onOpenSourcePage?: (page: number) => void;
};

function ReadingPractice() {
  const [current, setCurrent] = useState(0);
  const [answers, setAnswers] = useState<Record<number, number>>({});
  const exercise = readingExercises[current];
  const answer = answers[current];
  const correct = answer === exercise.correctIndex;
  return <details id="reading-practice" className={styles.practice}>
    <summary>숫자 해석 연습 · 가상 예시 {readingExercises.length}개 <ChevronDown size={17} aria-hidden="true" /></summary>
    <div className={styles.body}>
      <div className={styles.topics} role="group" aria-label="연습 주제">
        {readingExercises.map((item, index) => <Button key={item.topic} variant={current === index ? "default" : "outline"}
          aria-pressed={current === index} onClick={() => setCurrent(index)}>{item.topic}</Button>)}
      </div>
      <p className={styles.exerciseTitle} id="reading-example" aria-live="polite">{exercise.question}</p>
      <div className={styles.choices} role="group" aria-labelledby="reading-example">
        {exercise.options.map((option, index) => <Button variant={index === answer ? "default" : "outline"} key={option}
          aria-pressed={index === answer}
          onClick={() => setAnswers(prev => ({ ...prev, [current]: index }))}>{option}</Button>)}
      </div>
      <div role="status">{answer !== undefined && <p className={correct ? styles.solution : styles.warning}>
        <b>{correct ? "정답입니다" : "다시 살펴보세요"}</b> {exercise.explanation}
      </p>}</div>
    </div>
  </details>;
}

export function JuniorVisualReading({ result, sourcePdfReady, onOpenSourcePage }: Props) {
  const cards = useMemo(() => buildVisualReadingCards(result, 10), [result]);
  const reviewCount = cards.filter(card => card.screening === "review_required").length;

  function sourceButton(page: number, label: string) {
    const ready = sourcePdfReady && Boolean(onOpenSourcePage);
    return <Button variant="outline" className={styles.sourceButton}
      disabled={!ready} onClick={() => onOpenSourcePage?.(page)}>
      {label} {page}쪽 {ready ? "열기" : "· PDF 연결 대기"}
    </Button>;
  }

  return <section className={styles.section} aria-labelledby="junior-visual-heading">
    <header className={styles.header}>
      <h3 id="junior-visual-heading">표·그래프, 원문 보면서 읽기</h3>
      <p>표는 모형별 열과 주석을, 그래프는 축의 범위와 단위를 먼저 확인하세요.</p>
    </header>
    {cards.length === 0 ? <p className={styles.empty} role="status">
      분석 결과에 표·그림 번호가 없습니다. 원본 PDF에서 위치를 확인하세요.
    </p> : <>
      <p className={styles.count}>분석에 연결된 항목 {cards.length}개 · 추가 확인 {reviewCount}개</p>
      <div className={styles.cards}>
        {cards.map((card, index) => <details className={styles.card} key={card.reference + "|" + card.column + "|" + index}>
          <summary className={styles.summary}>
            <span className={styles.summaryTitle}><Badge variant="outline">{card.kind === "chart" ? "그래프" : "표"}</Badge><b>{card.reference}</b>{card.column && <small>{card.column}</small>}</span>
            <Badge className={styles.screening} variant={card.screening === "screen_passed" ? "secondary" : "warning"}>
              {card.screening === "screen_passed" ? "자동 1차 대조 통과" : "추가 원문 확인 필요"}
            </Badge>
            <ChevronDown aria-hidden="true" size={17}/>
          </summary>
          <div className={styles.body}>
            {card.reviewReasons.length > 0 && <p className={styles.warning}>{card.reviewReasons.join(" ")}</p>}
            {card.claim && <p className={styles.claim}>{card.claim}</p>}
            {(card.estimate || card.direction || card.significance) && <dl className={styles.fields}>
              {card.estimate && <><dt>보고된 추정치</dt><dd>{card.estimate}</dd></>}
              {card.direction && <><dt>보고된 방향</dt><dd>{card.direction}</dd></>}
              {card.significance && <><dt>보고된 유의성</dt><dd>{card.significance}</dd></>}
            </dl>}
            {card.sourcePage !== null && <blockquote className={styles.quote}>
              <b>원문 인용 발췌</b><p>{card.sourceQuote}</p>
              {sourceButton(card.sourcePage, "원본 PDF")}
            </blockquote>}
            {card.legendPage !== null && <blockquote className={styles.quote}>
              <b>유의성 주석 발췌</b><p>{card.legendQuote}</p>
              {sourceButton(card.legendPage, "표 주석")}
            </blockquote>}
            <p className={styles.checks}><b>직접 확인할 점</b> {card.kind === "chart"
              ? "축의 단위·기간과 범례를 확인하세요. 오차막대가 있다면 주석에서 의미를 찾으세요."
              : "해당 열의 관측치 수와 기준집단, 계수의 단위를 찾으세요. 별표와 괄호의 뜻은 표 주석마다 다를 수 있습니다."}
            </p>
          </div>
        </details>)}
      </div>
      <p className={styles.disclaimer}>자동 대조를 통과한 항목도 원문 확인이 필요합니다. 통계적 유의성만으로 효과의 크기나 인과관계를 판단할 수 없습니다.</p>
    </>}
    <ReadingPractice />
  </section>;
}
