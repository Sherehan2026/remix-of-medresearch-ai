import { useSyncExternalStore } from "react";
import type { Study } from "./pubmed";

// Saved references live in this browser (localStorage) — simple, free, no account needed.
const KEY = "medresearch.saved.v1";
const listeners = new Set<() => void>();
let cache: Study[] | null = null;
const EMPTY: Study[] = [];

function read(): Study[] {
  if (cache) return cache;
  try {
    cache = JSON.parse(localStorage.getItem(KEY) ?? "[]");
  } catch {
    cache = [];
  }
  return cache ?? EMPTY;
}
function write(next: Study[]) {
  cache = next;
  localStorage.setItem(KEY, JSON.stringify(next));
  listeners.forEach((l) => l());
}

export function useSaved() {
  return useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    read,
    () => EMPTY,
  );
}
export const toggleSaved = (s: Study) => {
  const cur = read();
  write(cur.some((x) => x.pmid === s.pmid) ? cur.filter((x) => x.pmid !== s.pmid) : [...cur, s]);
};
export const removeSaved = (pmid: string) => write(read().filter((x) => x.pmid !== pmid));
