"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { FileSearch } from "lucide-react";
import type { PDFDocumentLoadingTask } from "pdfjs-dist";
import { pageExcerpts, pageText, sectionSearches, type IndexedPage } from "../lib/page-index";
import { MAX_PDF_BYTES } from "../lib/beta-ux";
import styles from "./PdfTextSearch.module.css";

type Props = { url: string; onPageCount: (count: number) => void; onOpen: (page: number) => void };
type Index = { pages: IndexedPage[]; total: number; missing: number; limited: boolean };
const MAX_PAGES = 150;

export function PdfTextSearch({ url, onOpen, onPageCount }: Props) {
  const [index, setIndex] = useState<Index | null>(null);
  const [progress, setProgress] = useState("");
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [section, setSection] = useState<number | null>(null);
  const [limit, setLimit] = useState(5);
  const active = useRef<AbortController | null>(null);
  const results = useMemo(() => pageExcerpts(index?.pages ?? [], query, section), [index, query, section]);
  useEffect(() => () => active.current?.abort(), []);

  async function prepare() {
    if (active.current) return;
    const controller = new AbortController();
    const signal = controller.signal;
    active.current = controller;
    let task: PDFDocumentLoadingTask | undefined;
    let timedOut = false;
    const dispose = () => {
      const current = task;
      task = undefined;
      if (current) void current.destroy().catch(() => {});
    };
    signal.addEventListener("abort", dispose, { once: true });
    const timer = window.setTimeout(() => { timedOut = true; controller.abort(); }, 90000);
    setProgress("PDF에서 검색할 텍스트를 준비하는 중…");
    setError("");
    try {
      // Only the authenticated user's signed original is downloaded. Never forward
      // the link or extracted text to an external parser, analytics or storage.
      const [pdfjs, response] = await Promise.all([
        import("pdfjs-dist"),
        fetch(url, { signal, cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer" }),
      ]);
      if (!response.ok || Number(response.headers.get("content-length")) > MAX_PDF_BYTES) throw new Error();
      const blob = await response.blob();
      if (blob.size > MAX_PDF_BYTES) throw new Error();
      const data = await blob.arrayBuffer();
      if (signal.aborted) return;
      pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();
      task = pdfjs.getDocument({ data, isEvalSupported: false, useWorkerFetch: false, stopAtErrors: false });
      const doc = await task.promise;
      if (signal.aborted) return;
      onPageCount(doc.numPages);
      const pages: IndexedPage[] = [];
      const count = Math.min(MAX_PAGES, doc.numPages);
      let limited = count !== doc.numPages;
      let missing = 0;
      for (let page = 1; page <= count; page++) {
        if (signal.aborted) return;
        setProgress("원문을 읽는 중 · " + page + " / " + count + "쪽");
        try {
          const sheet = await doc.getPage(page);
          const content = await sheet.getTextContent();
          const text = pageText(content.items.filter(item => "str" in item));
          sheet.cleanup();
          if (text.length === 60_000) limited = true;
          if (text) pages.push({ page, text });
          else missing++;
        } catch {
          missing++;
        }
      }
      if (!signal.aborted) {
        if (!pages.length) setError("읽을 수 있는 글자가 없습니다. 스캔한 자료는 원문 PDF에서 확인해 주세요.");
        else setIndex({ pages, total: doc.numPages, missing, limited });
      }
    } catch {
      if (!signal.aborted) setError("텍스트를 열 수 없습니다. 링크를 갱신하거나 원문 PDF를 직접 확인해 주세요.");
    } finally {
      clearTimeout(timer);
      dispose();
      if (active.current === controller) {
        active.current = null;
        setProgress("");
        if (timedOut) setError("문서를 읽는 시간이 길어 중지했습니다. 다시 시도하거나 원문을 열어 주세요.");
      }
    }
  }

  return <section className={styles.panel + " no-print"} aria-label="PDF 본문 탐색">
    <div className={styles.head}>
      <h3><FileSearch size={19} aria-hidden="true"/> PDF 본문 탐색</h3>
      {!index && !progress && <button type="button" onClick={prepare}>본문 검색 준비</button>}
      {progress && <button type="button" onClick={() => active.current?.abort()}>중지</button>}
      {index && <button type="button" onClick={() => { setIndex(null); setQuery(""); setSection(null); setLimit(5); }}>탐색 종료</button>}
    </div>
    {(progress || index) && <p>이 기기에서만 검색하며 탐색을 닫으면 추출한 텍스트가 사라집니다.</p>}
    {progress && <p role="status">{progress}</p>}
    {error && <p role="alert">{error}</p>}
    {index && <>
      <input type="search" aria-label="PDF에서 찾을 단어" placeholder="예: volatility, 거래량, Table 2" value={query}
        maxLength={100} onChange={e => { setQuery(e.target.value); setLimit(5); }}/>
      <div className={styles.filters} role="group" aria-label="관련 표현이 있는 쪽으로 좁히기">
        {sectionSearches.map((filter, i) => <button key={filter.label} type="button" aria-pressed={section === i}
          onClick={() => { setSection(section === i ? null : i); setLimit(5); }}>{filter.label}</button>)}
      </div>
      <p role="status">전체 {index.total}쪽 중 {index.pages.length}쪽에서 글자 추출 · 조건에 맞는 쪽 {results.length}개</p>
      {(index.missing > 0 || index.limited) && <p>앞 150쪽까지 각 6만 자 이내에서 찾습니다. 글자를 읽지 못한 쪽은 제외합니다.</p>}
      {results.length ? <ol>{results.slice(0, limit).map(item => <li key={item.page}>
        <button type="button" onClick={() => onOpen(item.page)}>{item.page}쪽 열기</button>
        <span>{item.before}<mark>{item.hit}</mark>{item.after}</span>
      </li>)}</ol> : <button type="button" onClick={() => { setQuery(""); setSection(null); }}>검색 조건 지우기</button>}
      {results.length > limit && <button type="button" onClick={() => setLimit(limit + 5)}>다음 {Math.min(5, results.length - limit)}쪽 더 보기</button>}
      <p>주제 버튼은 한글과 영어 표현을 찾습니다. 수치와 표 배열은 해당 쪽을 열어 대조하세요.</p>
    </>}
  </section>;
}
