"use client";

import { useMemo, useState } from "react";
import { composeJuniorBrief, explainPaperMethods, juniorBriefFilename, juniorRoleGuide, roleOptions } from "../lib/junior-workflow";
import type { JuniorBriefSource, JuniorRole } from "../lib/junior-workflow";
import { JuniorLearningPath } from "./JuniorLearningPath";
import styles from "./JuniorWorkplaceGuide.module.css";

type Props = {
  result: JuniorBriefSource;
  paperTitle: string;
  userId: string;
  paperId: string;
  sourcePdfReady: boolean;
  onOpenSourcePage?: (page: number) => void;
};

export function JuniorWorkplaceGuide({ result, paperTitle, userId, paperId, sourcePdfReady, onOpenSourcePage }: Props) {
  const [role, setRole] = useState<JuniorRole>("wealth");
  const [copyStatus, setCopyStatus] = useState("");
  const methods = useMemo(() => explainPaperMethods(result), [result]);
  const guide = juniorRoleGuide(role);
  const brief = useMemo(() => composeJuniorBrief(result, paperTitle, role), [result, paperTitle, role]);

  async function copyBriefing() {
    try {
      if (!navigator.clipboard?.writeText) throw new Error("Clipboard unavailable");
      await navigator.clipboard.writeText(brief);
      setCopyStatus("브리핑 초안을 복사했습니다. 원문 근거를 확인한 뒤 공유해 주세요.");
    } catch {
      setCopyStatus("자동 복사를 사용할 수 없습니다. 아래 텍스트에서 직접 선택해 복사하세요.");
    }
  }

  function saveBriefing() {
    const blob = new Blob([brief], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = juniorBriefFilename(paperTitle);
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setCopyStatus("브리핑 초안을 텍스트 파일로 저장했습니다. 공유 전 원문을 다시 확인해 주세요.");
  }

  return <section className={styles.panel} aria-label="주니어를 위한 금융모형과 업무 활용 학습">
    <div className={styles.heading}>
      <h3>이 논문을 금융 실무에 연결해 보기</h3>
      <p>관심 직무를 선택해 검토 질문을 바꾸고, 학습을 마친 뒤 브리핑 초안을 저장하세요.</p>
    </div>

    <div className={styles.methodSection}>
      <h4>이 금융모형은 왜 사용하나요?</h4>
      {methods.length > 0 && <p className={styles.label}>방법론에서 찾은 용어를 바탕으로 모형의 일반적인 쓰임을 설명합니다.</p>}
      {methods.length ? <div className={styles.methodList}>
        {methods.map((method) => <details className={styles.methodCard} key={method.id}>
          <summary>{method.title}<span aria-hidden="true">＋</span></summary>
          <dl>
            <dt>사용 목적</dt><dd>{method.why}</dd>
            <dt>확인할 가정</dt><dd>{method.assumption}</dd>
            <dt>해석 시 주의</dt><dd>{method.caution}</dd>
          </dl>
        </details>)}
      </div> : <p className={styles.missing}>추출된 방법론에서 해설 가능한 모형명을 찾지 못했습니다. 논문이 모형을 사용하지 않았다는 뜻은 아닙니다.</p>}
    </div>

    <div className={styles.roleSection}>
      <div className={styles.roleHeading}>
        <div>
          <h4>내 직무에서는 무엇을 확인할까요?</h4>
          <p className={styles.label}>직무별 질문은 학습용 예시이며 논문의 실증 결론이 아닙니다.</p>
        </div>
        <label className={styles.roleSelector}>
          <span>관심 직무</span>
          <select value={role} onChange={(event) => {
            setRole(event.target.value as JuniorRole);
            setCopyStatus("");
          }}>
            {roleOptions.map((item) => <option key={item.key} value={item.key}>{item.label}</option>)}
          </select>
        </label>
      </div>
      <p>{guide.focus}</p>
      <ol className={styles.questions}>{guide.questions.map((question) => <li key={question}>{question}</li>)}</ol>
      <p className={styles.deliverable}><b>연습 산출물</b> {guide.deliverable}</p>
    </div>

    <JuniorLearningPath key={userId + ":" + paperId + ":" + role}
      userId={userId} paperId={paperId} role={role} result={result}
      sourcePdfReady={sourcePdfReady} onOpenSourcePage={onOpenSourcePage}
    />

    <div className={styles.briefSection}>
      <h4>논문 1쪽 공유 브리핑 초안</h4>
      <p className={styles.label}>연구 질문과 방법, 원문 인용이 있는 핵심 결과 최대 2건, 직무별 검토 질문을 정리했습니다. 분량은 논문에 따라 달라집니다.</p>
      <details className={styles.briefDetails}>
        <summary>브리핑 내용 미리보기</summary>
        <textarea readOnly value={brief} rows={13} aria-label="논문 업무 공유 브리핑 초안" />
      </details>
      <div className={styles.briefActions}>
        <button type="button" className={styles.copyButton} onClick={() => void copyBriefing()}>
          브리핑 초안 복사
        </button>
        <button type="button" className={styles.saveButton} onClick={saveBriefing}>
          텍스트 파일 저장
        </button>
      </div>
      {copyStatus && <p role="status" className={styles.copyStatus}>{copyStatus}</p>}
      <p className={styles.label}>공유 전에 원문 인용과 페이지를 확인하세요. 초안은 학습용이며 특정 투자를 권유하지 않습니다.</p>
    </div>


  </section>;
}
