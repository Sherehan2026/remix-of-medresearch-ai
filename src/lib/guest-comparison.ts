import { useSyncExternalStore } from "react";
import type { Study } from "@/lib/pubmed";

const MAX_GUEST_COMPARISON_STUDIES = 4;
const EMPTY_GUEST_COMPARISON: Study[] = [];
let selected: Study[] = [];
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => { listeners.add(listener); return () => listeners.delete(listener); };
const emit = () => listeners.forEach((listener) => listener());

export function useGuestComparison(): Study[] {
  return useSyncExternalStore(subscribe, () => selected, () => EMPTY_GUEST_COMPARISON);
}

/** Keep guest selections in memory only; never persist research topics or records in browser storage. */
export function toggleGuestComparison(study: Study): void {
  const existing = selected.some((item) => item.pmid === study.pmid);
  if (existing) {
    selected = selected.filter((item) => item.pmid !== study.pmid);
  } else if (selected.length < MAX_GUEST_COMPARISON_STUDIES) {
    selected = [...selected, study];
  }
  emit();
}

export function clearGuestComparison(): void {
  if (selected.length === 0) return;
  selected = [];
  emit();
}

export const guestComparisonLimit = MAX_GUEST_COMPARISON_STUDIES;
