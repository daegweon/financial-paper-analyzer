"use client";

import { createContext, useContext, useCallback, useId, useLayoutEffect, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent, ReactNode } from "react";
import { X } from "lucide-react";
import styles from "./EvidencePopover.module.css";

export const EvidencePageCount = createContext<number | undefined>(undefined);

export type EvidenceCitation = { page: number; quote: string; contexts?: string[] };

type Props = {
  items?: EvidenceCitation[];
  sourcePdfUrl?: string;
  onOpenSourcePage?: (page: number) => void;
  label?: string;
  children?: ReactNode;
};

function hasPage(item: EvidenceCitation) {
  return Number.isSafeInteger(item.page) && item.page > 0;
}

export function EvidencePopover({
  items: rawItems,
  sourcePdfUrl,
  onOpenSourcePage,
  label = "원문 근거",
  children,
}: Props) {
  const limit = useContext(EvidencePageCount);
  const items = limit == null ? rawItems : rawItems?.filter(item =>
    item && hasPage(item) && item.page <= limit && typeof item.quote === "string" && item.quote.trim());
  const rootRef = useRef<HTMLSpanElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLSpanElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const pointer = useRef<{ x: number; y: number } | null>(null);
  const leaveTimer = useRef<number | undefined>(undefined);
  const tooltipId = useId();
  const [mode, setMode] = useState<"preview" | "detail" | null>(null);
  const open = mode !== null && !!items?.length;
  const pinned = mode === "detail";

  const dismiss = useCallback((restoreFocus = false) => {
    window.clearTimeout(leaveTimer.current);
    if (restoreFocus) buttonRef.current?.focus({ preventScroll: true });
    setMode(null);
    pointer.current = null;
  }, []);

  // Measure the displayed quote, including the reader's current font scale.
  // visualViewport also covers mobile zoom and the on-screen keyboard.
  const place = useCallback(() => {
    const popover = popoverRef.current;
    const button = buttonRef.current;
    if (!popover || !button) return;
    const view = window.visualViewport;
    const width = view?.width ?? window.innerWidth;
    const height = view?.height ?? window.innerHeight;
    const left = (view?.offsetLeft ?? 0) + 12;
    const top = (view?.offsetTop ?? 0) + 12;
    const right = left + width - 24;
    const bottom = top + height - 24;
    popover.style.maxWidth = Math.max(0, width - 24) + "px";
    const rect = button.getBoundingClientRect();
    const anchor = pinned ? null : pointer.current;
    const x = anchor ? anchor.x + 14 : rect.left;
    const below = anchor ? anchor.y + 14 : rect.bottom + 8;
    const aboveEdge = anchor ? anchor.y - 14 : rect.top - 8;
    // The preview must leave the i button clickable even in a short landscape viewport.
    const available = pinned ? 416 : Math.min(214, Math.max(bottom - below, aboveEdge - top));
    popover.style.maxHeight = Math.max(0, Math.min(height - 24, available)) + "px";
    const above = aboveEdge - popover.offsetHeight;
    const y = below + popover.offsetHeight > bottom && above >= top ? above : below;
    popover.style.left = Math.max(left, Math.min(x, right - popover.offsetWidth)) + "px";
    popover.style.top = Math.max(top, Math.min(y, bottom - popover.offsetHeight)) + "px";
  }, [pinned]);

  useLayoutEffect(() => {
    if (!open) return;
    place();
    if (pinned) closeRef.current?.focus({ preventScroll: true });
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) dismiss();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      // Consume Escape before the containing paper dialog.
      event.preventDefault();
      event.stopImmediatePropagation();
      dismiss(pinned);
    };
    const onScroll = (event: Event) => {
      if (popoverRef.current?.contains(event.target as Node)) return;
      if (!pinned && pointer.current) dismiss();
      else place();
    };
    const observer = new ResizeObserver(place);
    if (popoverRef.current) observer.observe(popoverRef.current);
    window.addEventListener("resize", place);
    window.visualViewport?.addEventListener("resize", place);
    window.visualViewport?.addEventListener("scroll", place);
    document.addEventListener("scroll", onScroll, true);
    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.clearTimeout(leaveTimer.current);
      observer.disconnect();
      window.removeEventListener("resize", place);
      window.visualViewport?.removeEventListener("resize", place);
      window.visualViewport?.removeEventListener("scroll", place);
      document.removeEventListener("scroll", onScroll, true);
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [open, pinned, place, dismiss]);

  if (!items?.length) return children ?? null;
  const preview = items[0];
  const pages = Array.from(new Set(items.filter(hasPage).map(item => item.page)));
  const previewAt = (event: ReactPointerEvent<HTMLSpanElement>) => {
    if (event.pointerType !== "mouse" || pinned) return;
    window.clearTimeout(leaveTimer.current);
    if (popoverRef.current?.contains(event.target as Node)) return;
    if (!open && document.querySelector(".evidence-popover.is-pinned")) return;
    pointer.current = { x: event.clientX, y: event.clientY };
    if (open) place();
    else setMode("preview");
  };

  // Phrasing elements allow use inside a heading, paragraph or list item.
  return <span
    ref={rootRef}
    className={"evidence-popover-anchor " + styles.anchor}
    onPointerEnter={previewAt}
    onPointerMove={previewAt}
    onPointerLeave={event => {
      // Bridge the small gap between the pointer and the hoverable quote.
      if (event.pointerType === "mouse" && !pinned) {
        window.clearTimeout(leaveTimer.current);
        leaveTimer.current = window.setTimeout(() => dismiss(), 180);
      }
    }}
    onFocus={event => {
      window.clearTimeout(leaveTimer.current);
      if (!pinned && !rootRef.current?.contains(event.relatedTarget as Node | null)) {
        pointer.current = null;
        setMode("preview");
      }
    }}
    onBlur={event => {
      if (event.relatedTarget && !rootRef.current?.contains(event.relatedTarget as Node)) dismiss();
    }}
  >
    {children != null && <>
      <span className="evidence-inline-copy">{children}</span>
      <span className="evidence-inline-gap" aria-hidden="true" />
    </>}
    <button
      ref={buttonRef}
      type="button"
      className={"evidence-info-button " + styles.trigger}
      aria-label={label + " 확인" + (pages.length ? ", PDF " + pages.join(", ") + "페이지" : "")}
      aria-expanded={open}
      aria-controls={tooltipId}
      aria-haspopup="dialog"
      aria-describedby={open && !pinned ? tooltipId : undefined}
      onClick={() => pinned ? dismiss(true) : setMode("detail")}
    >i</button>
    <span
      ref={popoverRef}
      id={tooltipId}
      className={"evidence-popover " + styles.popup + (open ? " is-open" : "") + (pinned ? " is-pinned" : "")}
      role={pinned ? "dialog" : "tooltip"}
      aria-modal={pinned ? "false" : undefined}
      aria-label={pinned ? label : undefined}
      aria-hidden={!open}
    >
      <span className={"evidence-popover-preview " + styles.preview}>
        <span className="evidence-preview-meta">
          <span>{hasPage(preview) ? "원문 p." + preview.page : "페이지 미확인"}</span>
          {items.length > 1 && <span>외 {items.length - 1}개 근거</span>}
        </span>
        <span className="evidence-preview-quote">{preview.quote.length > 180 ? preview.quote.slice(0, 180).trimEnd() + "…" : preview.quote}</span>
        <span className="evidence-preview-hint">ⓘ를 누르면 인용문 전체를 볼 수 있습니다.</span>
      </span>
      <span className="evidence-popover-detail">
        <span className="evidence-popover-heading">
          <strong>{label}</strong>
          <span>{items.length}개 근거</span>
          <button type="button" className={styles.close} ref={closeRef} aria-label="근거 닫기" onClick={() => dismiss(true)}>
            <X size={18} aria-hidden="true" />
          </button>
        </span>
        <span className="evidence-popover-items" tabIndex={pinned ? 0 : -1} role="group" aria-label="인용문 목록">
          {items.map((item, index) => <span className="evidence-popover-item" key={item.page + "-" + index}>
            <span className="evidence-popover-page">{hasPage(item) ? "원문 p." + item.page : "페이지 미확인"}</span>
            {item.contexts?.length ? <span className="evidence-popover-context">관련 변수: {item.contexts.join(" · ")}</span> : null}
            <span className={styles.quote}>{item.quote}</span>
            {sourcePdfUrl && hasPage(item) &&
              (onOpenSourcePage
                ? <button type="button" className="evidence-popover-link" onClick={() => { dismiss(true); onOpenSourcePage(item.page); }}>
                    원문 페이지 함께 보기 ↗
                  </button>
                : <a className="evidence-popover-link" href={sourcePdfUrl + "#page=" + item.page} target="_blank" rel="noreferrer">
                    원문 페이지 확인 ↗
                  </a>)}
          </span>)}
        </span>
      </span>
    </span>
  </span>;
}
