"use client";

import { useMemo, useRef, useState } from "react";
import { BRIEF_NOTE_FIELDS, BRIEF_NOTE_LIMIT, juniorBriefContent, explainPaperMethods, juniorBriefFilename, juniorRoleGuide, roleOptions } from "../lib/junior-workflow";
import type { BriefNotes, JuniorBriefSource, JuniorRole } from "../lib/junior-workflow";
import { screenPassedFindingCandidates } from "../lib/junior-guide";
import { JuniorLearningPath } from "./JuniorLearningPath";
import { ArrowDown, Clipboard, Download, FileText, StickyNote } from "lucide-react";
import { Badge, Button } from "./ui";
import styles from "./JuniorWorkplaceGuide.module.css";

type Props = {
  result: JuniorBriefSource;
  paperTitle: string;
  userId: string;
  paperId: string;
  analysisCreatedAt?: string;
  sourcePdfReady: boolean;
  onOpenSourcePage?: (page: number) => void;
};

export function JuniorWorkplaceGuide({ result, paperTitle, userId, paperId, analysisCreatedAt, sourcePdfReady, onOpenSourcePage }: Props) {
  const [role, setRole] = useState<JuniorRole>("wealth");
  const hasSource = useMemo(() => screenPassedFindingCandidates(result).length > 0, [result]);
  const paperKey = [userId, paperId].join(":");
  const methods = useMemo(() => explainPaperMethods(result), [result]);
  const guide = juniorRoleGuide(role);

  return <section className={styles.panel} aria-label="주니어를 위한 금융모형과 업무 활용 학습">
    <div className={styles.heading}>
      <h3>이 논문을 금융 실무에 연결해 보기</h3>
      <p>직무를 고르면 검토 질문과 브리핑이 바뀝니다. 원하는 단계부터 시작하세요.</p>
    </div>

    <nav className={styles.shortcuts} aria-label="직무 학습 바로가기">
      <a href="#junior-role">직무 선택 <ArrowDown size={15} aria-hidden="true" /></a>
      <a href="#study-quiz">이해도 점검 <ArrowDown size={15} aria-hidden="true" /></a>
      <a href="#junior-brief">브리핑 작성 <ArrowDown size={15} aria-hidden="true" /></a>
    </nav>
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

    <div id="junior-role" className={styles.roleSection} tabIndex={-1}>
      <div className={styles.roleHeading}>
        <div>
          <h4>내 직무에서는 무엇을 확인할까요?</h4>
          <p className={styles.label}>직무별 질문은 학습용 예시이며 논문의 실증 결론이 아닙니다.</p>
        </div>
        <label className={styles.roleSelector}>
          <span>관심 직무</span>
          <select value={role} onChange={(event) => setRole(event.target.value as JuniorRole)}>
            {roleOptions.map((item) => <option key={item.key} value={item.key}>{item.label}</option>)}
          </select>
        </label>
      </div>
      <p>{guide.focus}</p>
      <ol className={styles.questions}>{guide.questions.map((question) => <li key={question}>{question}</li>)}</ol>
      <p className={styles.deliverable}><b>연습 산출물</b> {guide.deliverable}</p>
      <a className={styles.skip} href="#junior-brief">이 직무의 브리핑 보기 <ArrowDown size={15} aria-hidden="true" /></a>
    </div>

    <JuniorLearningPath key={[paperKey, analysisCreatedAt, role, hasSource].join(":")} hasSource={hasSource}
      userId={userId} paperId={paperId} analysisCreatedAt={analysisCreatedAt} role={role} result={result}
      sourcePdfReady={sourcePdfReady} onOpenSourcePage={onOpenSourcePage}
    />
    <Briefing key={paperKey} analysisCreatedAt={analysisCreatedAt} role={role} result={result} paperTitle={paperTitle}
      sourcePdfReady={sourcePdfReady} onOpenSourcePage={onOpenSourcePage} />
  </section>;
}

type BriefingProps = Pick<Props, "analysisCreatedAt" | "paperTitle" | "result" | "sourcePdfReady" | "onOpenSourcePage"> & { role: JuniorRole };
type RoleNote = { fields: BriefNotes; include: boolean; analysisCreatedAt?: string };

function hasNotes(fields: BriefNotes) {
  return Object.values(fields).some(text => text.trim().length > 0);
}

function Briefing({ role, result, paperTitle, analysisCreatedAt, sourcePdfReady, onOpenSourcePage }: BriefingProps) {
  const [notes, setNotes] = useState<Partial<Record<JuniorRole, RoleNote>>>({});
  const [status, setStatus] = useState<{ brief: string; message: string } | null>(null);
  const preview = useRef<HTMLDetailsElement>(null);
  const previewText = useRef<HTMLTextAreaElement>(null);
  const current = notes[role];
  const fields = current?.fields ?? {};
  const outdated = hasNotes(fields) && current?.analysisCreatedAt !== analysisCreatedAt;
  const include = !outdated && Boolean(current?.include);
  const includedNote = include ? fields : undefined;
  const { selected, omitted, reason, text: brief } = useMemo(
    () => juniorBriefContent(result, paperTitle, role, includedNote),
    [result, paperTitle, role, includedNote]
  );
  const roleName = roleOptions.find(item => item.key === role)?.label;
  const canOpen = sourcePdfReady && Boolean(onOpenSourcePage);

  function updateNote(fields: BriefNotes, include: boolean) {
    setNotes(current => ({ ...current, [role]: { fields, include: include && hasNotes(fields), analysisCreatedAt } }));
    setStatus(null);
  }

  async function copyBriefing() {
    try {
      if (!navigator.clipboard?.writeText) throw new Error("Clipboard unavailable");
      await navigator.clipboard.writeText(brief);
      setStatus({ brief, message: "브리핑 초안을 복사했습니다." });
    } catch {
      if (preview.current) preview.current.open = true;
      previewText.current?.focus();
      previewText.current?.select();
      setStatus({ brief, message: "자동 복사가 차단되었습니다. 선택된 초안을 직접 복사하세요." });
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
    setStatus({ brief, message: "브리핑 초안의 텍스트 파일 다운로드를 요청했습니다." });
  }

  return <section id="junior-brief" className={styles.briefSection} aria-labelledby="junior-brief-heading" tabIndex={-1}>
    <header className={styles.briefHeading}>
      <h4 id="junior-brief-heading">논문 1쪽 공유 브리핑 초안</h4>
      <Badge variant="secondary">{roleName}</Badge>
    </header>
    <p className={styles.label}>연구 질문, 방법, 핵심 결과 최대 2건과 직무별 검토 질문을 담았습니다. 공유 전에 원문을 대조하세요.</p>
    {selected.length > 0 && <ol className={styles.sources} aria-label="브리핑에 포함된 핵심 결과">
      {selected.map(({ claim, reference, column, page, legend }, index) => (
        <li className={styles.sourceItem} key={index}>
          <div>
            <strong>{[reference, column].filter(Boolean).join(" · ") || "핵심 결과 " + (index + 1)}</strong>
            <p>{claim}</p>
          </div>
          <div className={styles.sourceActions}>
            <Button variant="outline" size="sm" type="button" disabled={!canOpen} onClick={() => onOpenSourcePage?.(page)}>
              <FileText size={16} aria-hidden="true" />원문 {page}쪽
            </Button>
            {legend && <Button variant="outline" size="sm" type="button" disabled={!canOpen} onClick={() => onOpenSourcePage?.(legend.page)}>
              <StickyNote size={16} aria-hidden="true" />표 주석 {legend.page}쪽
            </Button>}
          </div>
        </li>
      ))}
    </ol>}
    {selected.length > 0 && !canOpen && <p className={styles.label}>원본 PDF를 연결하면 해당 쪽을 열 수 있습니다.</p>}
    {(!selected.length || omitted > 0) && <aside className={styles.omission} role="status">
      <Badge variant="warning">{omitted > 0 ? "추가 확인 " + omitted + "건" : "핵심 결과 없음"}</Badge>
      <span>{!selected.length ? "자동 대조를 통과한 결과가 없어 초안에 실증 결과를 넣지 않았습니다." : "추가 확인이 필요한 결과는 초안에서 제외했습니다."} {reason}</span>
    </aside>}
    <details className={styles.briefDetails + " no-print"}>
      <summary>내 업무 메모 {outdated ? "· 이전 분석 기준" : include ? "· 초안에 포함" : "· 선택 사항"}</summary>
      {outdated && <aside className={styles.omission}>
        <span>이전 분석 기준으로 쓴 메모는 초안에서 제외했습니다. 현재 원문과 대조한 뒤 다시 사용하세요.</span>
        <Button variant="outline" onClick={() => updateNote(fields, false)}>이번 분석으로 가져오기</Button>
      </aside>}
      <div className={styles.notes} key={role}>
        {BRIEF_NOTE_FIELDS.map((field, index) => (
          <label key={field}>
            <span>{field}</span>
            <textarea readOnly={outdated} value={fields[field] ?? ""} rows={3} maxLength={BRIEF_NOTE_LIMIT}
              aria-label={field} placeholder={juniorRoleGuide(role).questions[index]}
              onChange={event => updateNote({ ...fields, [field]: event.target.value }, include)} />
          </label>
        ))}
      </div>
      <label className={styles.noteRow}><input type="checkbox" disabled={outdated || !hasNotes(fields)} checked={include}
        onChange={event => updateNote(fields, event.target.checked)} />메모를 브리핑에 포함</label>
      <p className={styles.noteHint}>직무별 메모는 이 화면에만 남고 논문을 닫거나 새로고침하면 사라집니다.</p>
    </details>
    <details className={styles.briefDetails} ref={preview}>
      <summary>브리핑 내용 미리보기</summary>
      <textarea ref={previewText} readOnly value={brief} rows={13} aria-label="논문 업무 공유 브리핑 초안" />
    </details>
    <div className={styles.briefActions}>
      <Button type="button" onClick={() => void copyBriefing()}>
        <Clipboard size={17} aria-hidden="true" />브리핑 초안 복사
      </Button>
      <Button type="button" variant="outline" onClick={saveBriefing}>
        <Download size={17} aria-hidden="true" />텍스트 파일 저장
      </Button>
    </div>
    <div role="status" className={styles.copyStatus}>{status?.brief === brief && status.message}</div>
    <p className={styles.label}>초안은 학습용이며 특정 투자를 권유하지 않습니다.</p>
  </section>;
}
