"use client";

import { useEffect, useState } from "react";
import { db } from "./supabase";

type Papers = readonly { id: string }[];
type LoadedIndex = { userId: string; papers: Papers; index: Record<string, string> };

// Project only searchable metadata. Full reports and PDF text stay out of the index.
const fields = `
  paper_id,
  authors:result->bibliographic->authors,
  year:result->bibliographic->>year,
  design:result->methodology->>design,
  empirical:result->methodology->>empirical_strategy,
  identification:result->methodology->>identification_strategy
`;

async function loadIndex(userId: string, papers: Papers, signal: AbortSignal) {
  const remaining = new Set(papers.map(paper => paper.id));
  const index: Record<string, string> = Object.create(null);
  const pageSize = 250;
  for (let offset = 0; remaining.size && !signal.aborted; offset += pageSize) {
    const { data, error } = await db().from("analyses").select(fields)
      .eq("user_id", userId).eq("status", "completed")
      .order("created_at", { ascending: false }).order("id", { ascending: false })
      .range(offset, offset + pageSize - 1).abortSignal(signal);
    if (error) throw error;
    if (!data?.length) break;
    for (const row of data) {
      // A paper may have many runs. Only its newest completed result is relevant.
      if (!remaining.delete(row.paper_id)) continue;
      const authors = Array.isArray(row.authors) ? row.authors : [row.authors];
      const text = [...authors, row.year, row.design, row.empirical, row.identification]
        .filter(value => typeof value === "string" || typeof value === "number")
        .join(" ").trim();
      if (text) index[row.paper_id] = text;
    }
    if (data.length < pageSize) break;
  }
  return index;
}

export function useLibrarySearch(userId: string | undefined, papers: Papers) {
  const [requestedBy, setRequestedBy] = useState<string>();
  const [loaded, setLoaded] = useState<LoadedIndex>();

  useEffect(() => {
    if (!userId || requestedBy !== userId || !papers.length) {
      setLoaded(undefined);
      if (requestedBy !== userId) setRequestedBy(undefined);
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    loadIndex(userId, papers, signal).then(index => {
      if (!signal.aborted) setLoaded({ userId, papers, index });
    }).catch(() => {
      // Title search remains usable. Refocusing can retry a temporary outage.
      if (!signal.aborted) setRequestedBy(undefined);
    });
    return () => controller.abort();
  }, [userId, requestedBy, papers]);

  return {
    searchIndex: loaded && loaded.userId === userId && loaded.papers === papers ? loaded.index : undefined,
    onSearchIntent: () => setRequestedBy(userId),
  };
}
