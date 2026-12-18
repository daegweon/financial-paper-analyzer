"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { buildStudyQuiz, buildStudySteps, emptyStudyProgress, gradeStudyQuiz, parseStudyProgress, prepareStudyRetry, serializeStudyProgress, studyStorageKey } from "../lib/junior-learning";
import type { StudyProgress, StudySource, StudyStepId } from "../lib/junior-learning";
import type { JuniorRole } from "../lib/junior-workflow";
import { Button } from "./ui";
import styles from "./JuniorLearningPath.module.css";

type Props = {
  role: JuniorRole;
  userId: string;
  paperId: string;
  analysisCreatedAt?: string;
  hasSource: boolean;
  result: StudySource;
  sourcePdfReady: boolean;
  onOpenSourcePage?: (page: number) => void;
};

export function JuniorLearningPath({ role, userId, paperId, analysisCreatedAt, hasSource, result, sourcePdfReady, onOpenSourcePage }: Props) {
  const steps = useMemo(() => buildStudySteps(result, role), [result, role]);
  const quiz = useMemo(() => buildStudyQuiz(result, role), [result, role]);
  const key = studyStorageKey(userId, paperId, role, analysisCreatedAt, hasSource);
  const oldKey = studyStorageKey(userId, paperId, role);
  const [legacy, setLegacy] = useState<StudyProgress | null>(null);
  const [progress, setProgress] = useState<StudyProgress>(() => emptyStudyProgress());
  const [loaded, setLoaded] = useState(false);
  const [storageAvailable, setStorageAvailable] = useState(true);
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [graded, setGraded] = useState(false);
  const [retryIds, setRetryIds] = useState<string[]>([]);
  const [confirmReset, setConfirmReset] = useState(false);
  const [notice, setNotice] = useState("");
  const score = gradeStudyQuiz(quiz, answers);
  const quizTitle = useRef<HTMLHeadingElement>(null);
  const resultBox = useRef<HTMLDivElement>(null);
  const retrying = retryIds.length > 0;
  const visibleQuiz = retrying ? quiz.filter(question => retryIds.includes(question.id)) : quiz;
  const visibleScore = gradeStudyQuiz(visibleQuiz, answers);

  useEffect(() => {
    if (graded) resultBox.current?.focus();
  }, [graded]);

  useEffect(() => {
    try {
      const stored = key ? window.localStorage.getItem(key) : null;
      setProgress(parseStudyProgress(stored));
      if (stored === null && key && oldKey && key !== oldKey) {
        const old = parseStudyProgress(window.localStorage.getItem(oldKey));
        if (old.completed.length || old.bestScore !== null) setLegacy(old);
      }
      setStorageAvailable(Boolean(key));
    } catch {
      setProgress(emptyStudyProgress());
      setStorageAvailable(false);
    }
    setLoaded(true);
  }, [key, oldKey]);

  function save(next: StudyProgress) {
    setProgress(next);
    if (!key) return;
    try {
      window.localStorage.setItem(key, serializeStudyProgress(next));
    } catch {
      setStorageAvailable(false);
    }
  }

  function toggleStep(id: StudyStepId, checked: boolean) {
    const completed = checked
      ? [...progress.completed.filter((value) => value !== id), id]
      : progress.completed.filter((value) => value !== id);
    save({ ...progress, completed });
    setNotice("");
  }

  function submitQuiz() {
    if (!score.complete) return;
    save({ ...progress, bestScore: Math.max(progress.bestScore ?? 0, score.correct) });
    setGraded(true);
    setRetryIds([]);
    setConfirmReset(false);
    setNotice("");
  }

  function focusQuiz() {
    quizTitle.current?.focus({ preventScroll: true });
    quizTitle.current?.scrollIntoView({ block: "start" });
  }

  function retry(missedOnly: boolean) {
    const next = prepareStudyRetry(quiz, answers);
    setRetryIds(missedOnly ? next.retryIds : []);
    setAnswers(missedOnly ? next.retained : {});
    setGraded(false);
    setConfirmReset(false);
    setNotice("");
    focusQuiz();
  }

  function reset() {
    setProgress(emptyStudyProgress());
    setLegacy(null);
    setAnswers({});
    setGraded(false);
    setRetryIds([]);
    setConfirmReset(false);
    if (key) {
      try { window.localStorage.removeItem(key); }
      catch { setStorageAvailable(false); }
    }
    setNotice("이 논문과 직무의 학습 기록을 초기화했습니다.");
  }

  return <section className={styles.panel} aria-labelledby="study-route-heading">
    <header className={styles.header}>
      <div>
        <h4 id="study-route-heading">직무별 4단계 학습 경로</h4>
        <p>원문을 대조한 단계를 체크하세요.</p>
      </div>
      <span className={styles.progressNumber}>{loaded ? progress.completed.length : "–"} / {steps.length} 단계</span>
    </header>
    <progress className={styles.progress} value={progress.completed.length} max={steps.length} aria-label="직무별 학습 경로 진행률" />
    {legacy && <aside className={styles.legacy}>
      <div>
        <b>이전 학습 기록 · 분석 시점 미확인</b>
        <p>완료 {legacy.completed.length}단계{legacy.bestScore !== null && " · 최고 " + legacy.bestScore + "점"}. 이전 점수는 이번 분석에 합산하지 않습니다.</p>
      </div>
      {legacy.completed.length > 0 && <Button variant="outline" onClick={() => {
        save({ ...progress, completed: [...new Set([...progress.completed, ...legacy.completed])] });
        setLegacy(null);
      }}>완료 단계 가져오기</Button>}
    </aside>}
    <div className={styles.steps}>
      {steps.map((step) => <article key={step.id} className={styles.step}>
        <label className={styles.stepHeading}>
          <input type="checkbox" checked={progress.completed.includes(step.id)} disabled={!loaded}
            onChange={(event) => toggleStep(step.id, event.target.checked)}/>
          <span>{step.title}</span>
        </label>
        <p className={styles.task}>{step.task}</p>
        {step.extracted && <div className={styles.extract}>
          <p>{step.extracted}</p>
        </div>}
        {step.sourcePage !== null && <div className={styles.source}>
          <Button variant="outline" disabled={!sourcePdfReady || !onOpenSourcePage}
            onClick={() => { if (step.sourcePage !== null) onOpenSourcePage?.(step.sourcePage); }}>
            원문 {step.sourcePage}쪽 {sourcePdfReady && onOpenSourcePage ? "열기" : "· PDF 연결 대기"}
          </Button>
        </div>}
        {step.evidenceNeeded && step.sourcePage === null && <p className={styles.missing}>
          연결된 인용이 없습니다. PDF를 직접 확인하세요.
        </p>}
      </article>)}
    </div>
    <p className={styles.note} role="status">
      {storageAvailable ? "직무별 완료 단계와 최고 점수는 이 브라우저에만 저장됩니다." : "현재 브라우저에서는 학습 기록을 저장할 수 없습니다."}
    </p>

    <div id="study-quiz" className={styles.quiz} aria-labelledby="study-quiz-heading">
      <header>
        <h4 ref={quizTitle} tabIndex={-1} id="study-quiz-heading">
          {retrying ? "틀린 문제 다시 풀기" : "논문 읽기 이해도 점검"} · {visibleQuiz.length}문항
        </h4>
        <p>{retrying ? "맞힌 답은 유지됩니다. 다시 채점하면 네 문항의 전체 점수를 볼 수 있습니다." : "원문 근거와 통계 해석, 선택한 직무에 관한 문제입니다."}</p>
      </header>
      <div className={styles.questions}>
        {visibleQuiz.map((question) => <fieldset key={question.id} className={styles.question}>
          <legend>{quiz.indexOf(question) + 1}. {question.question}</legend>
          {question.options.map((option, optionIndex) =>
            <label key={optionIndex} className={styles.option}>
              <input type="radio" name={"learning-" + paperId + "-" + role + "-" + question.id}
                disabled={graded} checked={answers[question.id] === optionIndex}
                onChange={() => { setAnswers((current) => ({ ...current, [question.id]: optionIndex })); setNotice(""); }}/>
              <span>{option}</span>
            </label>)}
          {graded && <p className={answers[question.id] === question.correctIndex ? styles.correct : styles.incorrect}>
            <b>{answers[question.id] === question.correctIndex ? "정답" : "정답은 “" + question.options[question.correctIndex] + "”입니다"}</b>
            {" · " + question.explanation}
          </p>}
        </fieldset>)}
      </div>
      {!graded && <div className={styles.actions}>
        <Button disabled={!score.complete || !loaded} onClick={submitQuiz}>채점하고 해설 보기</Button>
        <span aria-live="polite">{visibleScore.answered} / {visibleScore.total}문항 선택</span>
      </div>}
      {graded && <div className={styles.result} ref={resultBox} tabIndex={-1}>
        <div role="status">
          <b>이번 점검 {score.correct} / {score.total}점</b>
          <span>최고 기록 {Math.max(progress.bestScore ?? 0, score.correct)} / {score.total}점</span>
        </div>
        <div className={styles.actions}>
          {score.correct < score.total && <Button onClick={() => retry(true)}>틀린 문제만 다시 풀기</Button>}
          <Button variant="outline" onClick={() => retry(false)}>전체 다시 풀기</Button>
          <Button variant="outline" onClick={focusQuiz}>해설 처음부터 보기</Button>
        </div>
      </div>}
      {!graded && progress.bestScore !== null && <p className={styles.previous}>이전 최고 기록 {progress.bestScore} / {quiz.length}점</p>}
    </div>
    <div className={styles.footer}>
      {confirmReset ? <>
        <span role="status">이 논문과 직무의 완료 단계와 최고 점수를 지울까요?</span>
        <Button variant="ghost" onClick={() => setConfirmReset(false)}>취소</Button>
        <Button variant="ghost" onClick={reset}>기록 지우기</Button>
      </> : <Button variant="ghost" onClick={() => setConfirmReset(true)} disabled={!loaded}>이 직무의 학습 기록 초기화</Button>}
      {notice && <p role="status">{notice}</p>}
    </div>
  </section>;
}
