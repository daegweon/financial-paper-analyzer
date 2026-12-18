"use client";

import { ArrowUpRight, Search, Upload } from "lucide-react";
import { useRef, useState } from "react";
import { findReadings, readingShelf, readingTopics, type ReadingTopic } from "../lib/reading-shelf";
import styles from "./ReadingShelf.module.css";

const initialLimit = 4;

export function ReadingShelf({ onChoosePdf }: { onChoosePdf: () => void }) {
  const [query, setQuery] = useState("");
  const [topic, setTopic] = useState<ReadingTopic>("전체");
  const [expanded, setExpanded] = useState(false);
  const search = useRef<HTMLInputElement>(null);
  const matches = findReadings(query, topic);
  const filtered = !!query.trim() || topic !== "전체";
  const visible = expanded || filtered ? matches : matches.slice(0, initialLimit);

  function reset() {
    setTopic("전체");
    setQuery("");
    setExpanded(false);
    search.current?.focus();
  }

  return (
    <section className={styles.shelf} aria-labelledby="reading-shelf-heading">
      <div className={styles.top}>
        <div>
          <h3 id="reading-shelf-heading">주제별 추천 논문</h3>
          <p>공개 논문 {readingShelf.length}편을 바로 검색할 수 있어요. 출판사에서 PDF를 내려받아 내 라이브러리에 추가하세요.</p>
        </div>
        <button className={styles.upload} type="button" onClick={onChoosePdf}>
          <Upload size={16} aria-hidden="true" />PDF 직접 추가
        </button>
      </div>
      <div className={styles.tools}>
        <label className={styles.search}>
          <Search size={17} aria-hidden="true" />
          <input ref={search} type="search" aria-label="추천 논문 검색" placeholder="제목, 저자, 키워드 검색"
            maxLength={200} value={query} onChange={event => { setQuery(event.target.value); setExpanded(false); }} />
        </label>
        <div className={styles.filters} role="group" aria-label="추천 논문 주제">
          {readingTopics.map(value => (
            <button type="button" key={value} aria-pressed={value === topic}
              onClick={() => { setTopic(value); setExpanded(false); }}>{value}</button>
          ))}
        </div>
      </div>
      <div className={styles.summary}>
        <span role="status" aria-live="polite">
          {filtered ? "검색 결과 " + matches.length + "편" : matches.length + "편 중 " + visible.length + "편 표시"}
        </span>
        {filtered ? <button type="button" onClick={reset}>추천 검색 초기화</button> : matches.length > initialLimit && (
          <button type="button" aria-expanded={expanded} aria-controls="reading-shelf-list"
            onClick={() => setExpanded(!expanded)}>
            {expanded ? "처음 " + initialLimit + "편만 보기" : "나머지 " + (matches.length - initialLimit) + "편 더 보기"}
          </button>
        )}
      </div>
      {visible.length === 0 && <p className={styles.empty}>조건에 맞는 논문이 없어요. 다른 주제를 고르거나 검색어를 줄여 보세요.</p>}
      <ul id="reading-shelf-list" className={styles.grid}>
        {visible.map(paper => (
          <li key={paper.doi}>
            <span className={styles.topic}>{paper.topic} · {paper.year}</span>
            <h4>{paper.question}</h4>
            <p lang="en" className={styles.title}>{paper.title}</p>
            <p lang="en" className={styles.byline}>{paper.authors.join(", ")}</p>
            <p lang="en" className={styles.byline}>{paper.publisher}</p>
            <a href={paper.url} target="_blank" rel="noopener noreferrer"
              aria-label={paper.question + " 원문 열기 (새 창)"}>
              원문 열기<ArrowUpRight size={16} aria-hidden="true" />
            </a>
          </li>
        ))}
      </ul>
      <div className={styles.foot}>
        <a href="https://openalex.org/works" target="_blank" rel="noopener noreferrer" aria-label="OpenAlex에서 더 찾기 (새 창)">
          OpenAlex에서 더 찾기<ArrowUpRight size={16} aria-hidden="true" />
        </a>
      </div>
    </section>
  );
}
