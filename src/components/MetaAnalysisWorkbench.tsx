import { useEffect, useRef, useState } from "react";
import { useBlocker } from "@tanstack/react-router";
import { Calculator, Download, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { ForestPlot } from "./ForestPlot";
import { withDraftStorageLock } from "@/lib/draft-storage-lock";
import { fetchPubMedStudies, getStudyBibliographicValue, studyIdentifierLabel, type Study } from "@/lib/pubmed";
import { emptyVerifiedRow, draftSchema, importSchema, mergeDraftRows, numericFields, poolStudies, poolingIssues, editorialStatusPoolingIssues, canRefreshEditorialStatusFromPubMed, safeSourceUrl, sanitizeImportedRow, draftSnapshotMatches, isRelevantDraftStorageEvent, isDraftRowCountSupported, MAX_IMPORT_FILE_BYTES, findImportConflicts, prepareImportedRecords, mergeImportedDraftRows, recordsFromDraftRows, studyExtractionIdentity, updateVerifiedRow, type DataMode, type EffectMeasure, type MetaResult, type NumericField, type PoolModel, type VerifiedRow } from "@/lib/meta-analysis";

const numericLabels: Record<NumericField, string> = { nTreatment: "Intervention N", nControl: "Comparator N", eventsTreatment: "Intervention events", eventsControl: "Comparator events", meanTreatment: "Intervention mean", meanControl: "Comparator mean", sdTreatment: "Intervention SD", sdControl: "Comparator SD", estimate: "Effect estimate", se: "Effect SE", lower: "95% CI lower", upper: "95% CI upper" };
const contextFields = { outcome: "Outcome name", definition: "Outcome definition / measurement", units: "Measurement units", population: "Population", intervention: "Intervention / exposure", comparator: "Comparator", followUp: "Follow-up / outcome time point", design: "Study design" } as const;
const numericLabel = (key: NumericField, measure: EffectMeasure) =>
  key === "se" && (measure === "RR" || measure === "OR") ? "Effect SE (log ratio scale)" : numericLabels[key];
type Step = "data" | "eligibility" | "results";
type EditorialVerification = { selectionKey: string; status: "loading" | "complete" | "error"; studies: Study[] };
type PendingRecoveryExport = { recoveryId: string; rows: VerifiedRow[]; analysis: { mode: DataMode; measure: EffectMeasure; model: PoolModel; justification: string }; storageKey?: string };
const storageKey = "medresearch.extraction.v1";

export function MetaAnalysisWorkbench({ studies, step, onStep, active = false }: { studies: Study[]; step: Step; onStep: (step: Step) => void; active?: boolean }) {
  const [records, setRecords] = useState<Record<string, VerifiedRow>>({});
  const recordsRef = useRef<Record<string, VerifiedRow>>({});
  const [hydrated, setHydrated] = useState(false);
  const [scopedStorageKey, setScopedStorageKey] = useState<string | null>(null);
  const storageGeneration = useRef(0);
  const activeStorageKey = useRef<string | null>(null);
  const savedDraftSnapshot = useRef<string | null>(null);
  const [draftConflict, setDraftConflict] = useState(false);
  const [draftDirty, setDraftDirty] = useState(false);
  const [mode, setMode] = useState<DataMode>("binary");
  const [measure, setMeasure] = useState<EffectMeasure>("RR");
  const [model, setModel] = useState<PoolModel>("fixed");
  const [justification, setJustification] = useState("");
  const [result, setResult] = useState<MetaResult | null>(null);
  const [resultSignature, setResultSignature] = useState("");
  const [error, setError] = useState("");
  // Keep failed cross-account recovery snapshots isolated from the newly active account.
  const [pendingRecoveryExports, setPendingRecoveryExports] = useState<PendingRecoveryExport[]>([]);
  const [editorialVerification, setEditorialVerification] = useState<EditorialVerification | null>(null);
  const studiesRef = useRef(studies);
  studiesRef.current = studies;
  // The verification request is tied to publication identity, not PMID alone.
  // A saved record can change title/DOI while retaining the same PMID key.
  const selectionKey = JSON.stringify(studies.map((study) => ({
    pmid: study.pmid,
    title: study.title,
    doi: study.doi,
    identityStatus: study.identityStatus ?? null,
    metadataConflicts: [...(study.metadataConflicts ?? [])].sort(),
    sourceReferences: (study.sourceReferences ?? []).map(({ provider, identifierType, identifier }) => ({
      provider, identifierType, identifier,
    })).sort((a, b) => [a.provider, a.identifierType, a.identifier].join(":").localeCompare([b.provider, b.identifierType, b.identifier].join(":"))),
  })).sort((a, b) => a.pmid.localeCompare(b.pmid)));
  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    const selectedStudies = studiesRef.current;
    const requestedIds = selectedStudies.map((study) => study.pmid).filter((id) => /^[1-9]\d*$/.test(id));
    setEditorialVerification({
      selectionKey,
      status: "loading",
      studies: selectedStudies.map((study) => ({ ...study, editorialStatusChecked: false })),
    });
    if (!requestedIds.length) {
      setEditorialVerification({
        selectionKey,
        status: "complete",
        studies: selectedStudies.map((study) => ({ ...study, editorialStatusChecked: false })),
      });
      return () => controller.abort();
    }
    fetchPubMedStudies(requestedIds, controller.signal).then((currentRecords) => {
      if (controller.signal.aborted) return;
      const byPmid = new Map(currentRecords.map((study) => [study.pmid, study]));
      const refreshedStudies = selectedStudies.map((study) => {
        const current = byPmid.get(study.pmid);
        const normalizeIdentityValue = (value: string) => value.replace(/\s+/g, " ").trim().toLocaleLowerCase();
        const titleMatches = Boolean(current && normalizeIdentityValue(study.title) === normalizeIdentityValue(current.title));
        const doiMatches = Boolean(current && (!study.doi || !current.doi || normalizeIdentityValue(study.doi) === normalizeIdentityValue(current.doi)));
        if (
          !canRefreshEditorialStatusFromPubMed(study)
          || study.metadataConflicts?.includes("title")
          || !current
          || current.editorialStatusChecked !== true
          || !titleMatches
          || !doiMatches
        ) {
          return { ...study, editorialStatusChecked: false };
        }
        // Only a fresh PubMed record with a matching publication identity can
        // establish editorial status for the selected study.
        return {
          ...study,
          editorialStatusChecked: true,
          editorialFlags: current.editorialFlags ?? [],
          editorialRelations: current.editorialRelations ?? [],
        };
      });
      setEditorialVerification({ selectionKey, status: "complete", studies: refreshedStudies });
    }).catch(() => {
      if (controller.signal.aborted) return;
      setEditorialVerification({
        selectionKey,
        status: "error",
        studies: selectedStudies.map((study) => ({ ...study, editorialStatusChecked: false })),
      });
    });
    return () => controller.abort();
  }, [active, selectionKey]);
  const editorialStudies = active && editorialVerification?.selectionKey === selectionKey
    ? editorialVerification.studies
    : studies.map((study) => ({ ...study, editorialStatusChecked: false }));
  const fileInput = useRef<HTMLInputElement | null>(null);
  const rows = studies.map((s) => records[s.pmid] ?? emptyVerifiedRow(s.pmid, studyExtractionIdentity(s)));
  const identityMismatches = rows.filter((row) => {
    const study = studies.find((candidate) => candidate.pmid === row.pmid);
    return !study || row.publicationIdentity !== studyExtractionIdentity(study);
  });
  const allDraftRows = mergeDraftRows(records, rows);
  const signature = JSON.stringify(rows);
  const calculationSignature = JSON.stringify([signature, selectionKey, mode, measure, model, justification]);
  const currentDraftRef = useRef({ dirty: false, rows: allDraftRows, analysis: { mode, measure, model, justification } });
  currentDraftRef.current = { dirty: draftDirty, rows: allDraftRows, analysis: { mode, measure, model, justification } };
  function markDraftDirty(next: Partial<typeof currentDraftRef.current> = {}) {
    currentDraftRef.current = { ...currentDraftRef.current, ...next, dirty: true };
    setDraftDirty(true);
  }
  useEffect(() => {
    let alive = true;
    let authEventVersion = 0;
    const applyAccount = async (userId: string | null) => {
      const previousKey = activeStorageKey.current;
      let currentDraft = currentDraftRef.current;
      if (previousKey && currentDraft.dirty) {
        const queueProtectedRecovery = () => {
          // Keep oversized or unpersistable drafts isolated and exportable in memory.
          // The 1000-row browser-storage limit must never become a data-loss limit.
          const recoveryId = typeof crypto.randomUUID === "function"
            ? crypto.randomUUID()
            : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
          setPendingRecoveryExports((pending) => [...pending, {
            recoveryId,
            rows: currentDraft.rows.map((row) => ({ ...row })),
            analysis: { ...currentDraft.analysis },
          }]);
        };
        if (!isDraftRowCountSupported(currentDraft.rows.length)) {
          queueProtectedRecovery();
        } else {
          try {
            await withDraftStorageLock(previousKey, () => {
              // The user may have edited or switched accounts while this auth
              // transition waited for another tab's storage operation.
              if (activeStorageKey.current !== previousKey) throw new Error("The outgoing account is no longer active.");
              currentDraft = currentDraftRef.current;
              if (!currentDraft.dirty) return;
              if (!isDraftRowCountSupported(currentDraft.rows.length)) throw new Error("The outgoing draft exceeds the safe browser recovery row limit.");
              const recoveryKey = previousKey + ".recovery";
              // Preserve the first unreviewed recovery copy; never replace it with a
              // later draft that could silently erase the only recoverable version.
              if (localStorage.getItem(recoveryKey) === null) {
                const currentValue = localStorage.getItem(previousKey);
                const recovery = JSON.stringify({
                  version: 1,
                  baseSnapshot: currentValue,
                  draft: { version: 1, analysis: currentDraft.analysis, rows: currentDraft.rows },
                });
                localStorage.setItem(recoveryKey, recovery);
              } else {
                // Keep the first recovery snapshot intact, but never discard newer
                // unsaved work when an earlier recovery copy is still awaiting review.
                throw new Error("An earlier recovery snapshot already exists.");
              }
            });
          } catch {
            // Browser storage can be unavailable, locked, or full. Preserve the
            // outgoing draft in memory so it remains exportable and isolated.
            currentDraft = currentDraftRef.current;
            queueProtectedRecovery();
          }
        }
      }
      // Keep the authoritative ref aligned with the account reset immediately;
      // a second auth event must not mistake the outgoing draft for the new one.
      currentDraftRef.current = { dirty: false, rows: [], analysis: { mode: "binary", measure: "RR", model: "fixed", justification: "" } };
      const generation = ++storageGeneration.current;
      setHydrated(false);
      setScopedStorageKey(null);
      activeStorageKey.current = null;
      savedDraftSnapshot.current = null;
      setDraftConflict(false);
      setDraftDirty(false);
      recordsRef.current = {};
      setRecords({});
      setMode("binary");
      setMeasure("RR");
      setModel("fixed");
      setJustification("");
      setResult(null);
      setResultSignature("");
      setError("");
      const key = storageKey + "." + (userId ?? "anonymous");
      try {
        await withDraftStorageLock(key, () => {
          // Read the saved draft and both recovery formats as one account-scoped
          // snapshot. A concurrent tab must not interleave a save/removal here.
          if (generation !== storageGeneration.current || !alive) return;
          const value = localStorage.getItem(key);
          savedDraftSnapshot.current = value;
          let draftValue = value;
          const identityRecoveryKey = key + ".identity-recovery";
          try {
            const identityRecoveryRaw = localStorage.getItem(identityRecoveryKey);
            if (identityRecoveryRaw) {
              const stored = JSON.parse(identityRecoveryRaw) as { version?: unknown; exports?: unknown };
              if (stored.version !== 2 || !Array.isArray(stored.exports)) throw new Error("Invalid protected recovery format");
              const seenRecoveryIds = new Set<string>();
              const restoredExports = stored.exports.map((item) => {
                if (!item || typeof item !== "object" || !("id" in item) || !("draft" in item)) throw new Error("Invalid protected recovery entry");
                const entry = item as { id: unknown; draft: unknown };
                if (typeof entry.id !== "string" || !entry.id || seenRecoveryIds.has(entry.id)) throw new Error("Invalid or duplicate protected recovery identifier");
                seenRecoveryIds.add(entry.id);
                const parsed = draftSchema.parse(entry.draft);
                if (!parsed.analysis) throw new Error("Protected recovery analysis settings are missing");
                return { recoveryId: entry.id, rows: parsed.rows as VerifiedRow[], analysis: parsed.analysis, storageKey: identityRecoveryKey };
              });
              setPendingRecoveryExports((pending) => [
                ...pending.filter((item) => item.storageKey !== identityRecoveryKey),
                ...restoredExports,
              ]);
            }
          } catch {
            setError("A protected publication-identity recovery file could not be validated. It remains in browser storage; do not clear site data before exporting or reviewing it.");
          }
          const recoveryRaw = localStorage.getItem(key + ".recovery");
          if (recoveryRaw) {
            try {
              const recovery = JSON.parse(recoveryRaw) as { version?: unknown; baseSnapshot?: unknown; draft?: unknown };
              if (recovery.version === 1 && recovery.baseSnapshot === value) {
                draftSchema.parse(recovery.draft);
                draftValue = JSON.stringify(recovery.draft);
                setDraftDirty(true);
                setError("An unsaved extraction draft was recovered after an account change. Review it and save or export it.");
              } else {
                setError("A recovery copy from an earlier extraction session is preserved, but the saved draft has since changed. Export and review both versions before replacing anything.");
              }
            } catch {
              setError("A recovery copy exists but could not be validated. It has been preserved; export your current data before making changes.");
            }
          }
          if (draftValue) {
            const parsed = draftSchema.parse(JSON.parse(draftValue));
            if (generation !== storageGeneration.current || !alive) return;
            const restored = recordsFromDraftRows(parsed.rows as VerifiedRow[]);
             recordsRef.current = restored;
             setRecords(restored);
            if (parsed.analysis) { setMode(parsed.analysis.mode); setMeasure(parsed.analysis.measure); setModel(parsed.analysis.model); setJustification(parsed.analysis.justification); }
          }
  
        });
      } catch (cause) {
        if (generation === storageGeneration.current && alive) {
          setError(cause instanceof Error
            ? cause.message
            : "Stored extraction data could not be read safely. Your saved research references are unchanged.");
        }
      }
      if (generation === storageGeneration.current && alive) {
        activeStorageKey.current = key;
        setScopedStorageKey(key);
        setHydrated(true);
      }
    };
    const handleStorage = (event: StorageEvent) => {
      if (event.storageArea === localStorage && isRelevantDraftStorageEvent(activeStorageKey.current, event.key) && (event.key === null || event.newValue !== savedDraftSnapshot.current)) {
        setDraftConflict(true);
        setError("This extraction draft was changed in another tab. Export your current work if needed, then reload this page before saving to avoid overwriting newer data.");
      }
    };
    window.addEventListener("storage", handleStorage);
    const initialAuthEventVersion = authEventVersion;
    const { data } = supabase.auth.onAuthStateChange((_event, session) => {
      const nextStorageKey = storageKey + "." + (session?.user.id ?? "anonymous");
      // Token refreshes and other same-account auth events must not reset an
      // in-progress extraction draft or its unsaved-change state.
      if (activeStorageKey.current === nextStorageKey) return;
      authEventVersion += 1;
      if (alive) void applyAccount(session?.user.id ?? null);
    });
    void supabase.auth.getUser().then(({ data: authData, error: authError }) => {
      if (authError) throw authError;
      if (alive && authEventVersion === initialAuthEventVersion) void applyAccount(authData.user?.id ?? null);
    }).catch(() => {
      if (alive && authEventVersion === initialAuthEventVersion) {
        activeStorageKey.current = null;
        setScopedStorageKey(null);
        setError("Could not identify the active account. Extraction drafts remain read-only.");
        setHydrated(false);
      }
    });
    return () => { alive = false; storageGeneration.current += 1; activeStorageKey.current = null; window.removeEventListener("storage", handleStorage); data.subscription.unsubscribe(); };
  }, []);
  useEffect(() => { setResult(null); setResultSignature(""); }, [signature, selectionKey, mode, measure, model, justification]);
  useBlocker({
    shouldBlockFn: () => {
      const hasPendingRecovery = pendingRecoveryExports.length > 0;
      if (!draftDirty && !draftConflict && !hasPendingRecovery) return false;
      const message = hasPendingRecovery
        ? "A protected outgoing account draft has not been exported. Leave this page and discard the in-memory recovery copy?"
        : "You have unsaved extraction changes. Leave this page and discard them?";
      return !window.confirm(message);
    },
  });
  useEffect(() => {
    if (!draftDirty && !draftConflict && pendingRecoveryExports.length === 0) return;
    const warnBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warnBeforeUnload);
    return () => window.removeEventListener("beforeunload", warnBeforeUnload);
  }, [draftDirty, draftConflict, pendingRecoveryExports.length]);
  // Persist extraction separately; never overwrite the saved PubMed library.
  function update(row: VerifiedRow, key: keyof VerifiedRow, value: string | boolean) {
    if (!hydrated || !scopedStorageKey || activeStorageKey.current !== scopedStorageKey) {
      setError("Wait for the active account extraction draft to load before editing.");
      return;
    }
    setError(""); setResult(null);
    const currentStudy = studies.find((study) => study.pmid === row.pmid);
    const currentIdentity = currentStudy ? studyExtractionIdentity(currentStudy) : "";
    const identityIsStale = row.publicationIdentity !== currentIdentity;
    if (identityIsStale) {
      setError("This extraction belongs to an earlier or unverified publication identity. Use the explicit preservation action below before starting a fresh extraction.");
      return;
    }
    const next = updateVerifiedRow(row, key as Exclude<keyof VerifiedRow, "provenance">, value);
    const updated = { ...recordsRef.current, [row.pmid]: next };
    recordsRef.current = updated;
    markDraftDirty({ rows: mergeDraftRows(updated, rows) });
    setRecords(updated);
  }
  async function startFreshExtraction(row: VerifiedRow) {
    const lockKey = scopedStorageKey;
    if (!hydrated || !lockKey || activeStorageKey.current !== lockKey) {
      setError("Wait for the active account extraction draft to load before starting a new extraction.");
      return;
    }
    const currentStudy = studiesRef.current.find((study) => study.pmid === row.pmid);
    if (!currentStudy) {
      setError("The current publication record is no longer selected. The previous extraction has not been changed.");
      return;
    }
    const currentIdentity = studyExtractionIdentity(currentStudy);
    if (row.publicationIdentity === currentIdentity) {
      setError("This extraction already matches the selected publication identity; no reset is needed.");
      return;
    }
    const recoveryStorageKey = lockKey + ".identity-recovery";
    const recoveryId = typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const analysis = { mode, measure, model, justification };
    const recoveryEntry = {
      id: recoveryId,
      draft: { version: 1 as const, rows: [{ ...row }], analysis },
    };
    try {
      await withDraftStorageLock(lockKey, () => {
        // Re-check after waiting: auth or selection may have changed while queued.
        if (activeStorageKey.current !== lockKey || !hydrated) throw new Error("The active account changed while waiting for the recovery lock. The previous extraction remains unchanged.");
        const latestStudy = studiesRef.current.find((study) => study.pmid === row.pmid);
        if (!latestStudy || studyExtractionIdentity(latestStudy) !== currentIdentity) {
          throw new Error("The publication identity changed while waiting for the recovery lock. The previous extraction remains unchanged.");
        }
        const existingRaw = localStorage.getItem(recoveryStorageKey);
        let existingExports: Array<{ id: string; draft: { version: 1; rows: VerifiedRow[]; analysis: typeof analysis } }> = [];
        if (existingRaw !== null) {
          const stored = JSON.parse(existingRaw) as { version?: unknown; exports?: unknown };
          if (stored.version !== 2 || !Array.isArray(stored.exports)) throw new Error("Invalid protected recovery format");
          const seenRecoveryIds = new Set<string>();
          existingExports = stored.exports.map((item) => {
            if (!item || typeof item !== "object" || !("id" in item) || !("draft" in item)) throw new Error("Invalid protected recovery entry");
            const entry = item as { id: unknown; draft: unknown };
            if (typeof entry.id !== "string" || !entry.id || seenRecoveryIds.has(entry.id)) throw new Error("Invalid or duplicate protected recovery identifier");
            seenRecoveryIds.add(entry.id);
            const parsed = draftSchema.parse(entry.draft);
            if (!parsed.analysis) throw new Error("Protected recovery analysis settings are missing");
            return { id: entry.id, draft: { version: 1, rows: parsed.rows as VerifiedRow[], analysis: parsed.analysis } };
          });
        }
        if (existingExports.some((entry) => entry.id === recoveryId)) throw new Error("Recovery identifier collision");
        localStorage.setItem(recoveryStorageKey, JSON.stringify({ version: 2, exports: [...existingExports, recoveryEntry] }));
      });
      if (activeStorageKey.current !== lockKey) {
        setError("The protected extraction was preserved, but the account changed before the fresh extraction could begin. Reload the active account before continuing.");
        return;
      }
      setPendingRecoveryExports((pending) => [...pending, {
        recoveryId,
        rows: [{ ...row }],
        analysis,
        storageKey: recoveryStorageKey,
      }]);
    } catch (cause) {
      setError(cause instanceof Error
        ? cause.message
        : "Could not safely preserve this older extraction. The original extraction remains unchanged; export your data before trying again.");
      return;
    }
    const latestStudy = studiesRef.current.find((study) => study.pmid === row.pmid);
    if (!latestStudy || studyExtractionIdentity(latestStudy) !== currentIdentity || activeStorageKey.current !== lockKey) {
      setError("The previous extraction is preserved in the recovery queue. The active extraction was not reset because the account or publication changed.");
      return;
    }
    const freshRow = emptyVerifiedRow(row.pmid, currentIdentity);
    const updated = { ...recordsRef.current, [row.pmid]: freshRow };
    const visibleRows = rows.map((visible) => visible.pmid === row.pmid ? freshRow : visible);
    recordsRef.current = updated;
    setResult(null);
    markDraftDirty({ rows: mergeDraftRows(updated, visibleRows) });
    setRecords(updated);
    setError("The previous extraction is preserved in the protected recovery export queue. Download that recovery file before leaving this page.");
  }
  function exportRows() {
    if (!hydrated || !scopedStorageKey || activeStorageKey.current !== scopedStorageKey) return;
    let url: string | null = null;
    let downloadTriggered = false;
    try {
      const blob = new Blob([JSON.stringify({ version: 1, analysis: { mode, measure, model, justification }, rows: allDraftRows }, null, 2)], { type: "application/json" });
      url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "medresearch-evidence-data.json";
      a.click();
      downloadTriggered = true;
      // Keep the object URL alive briefly so browsers can start the download before revocation.
      window.setTimeout(() => URL.revokeObjectURL(url!), 1000);
      setError("");
    } catch {
      // Do not report success or silently lose the user's only export attempt.
      if (url && !downloadTriggered) {
        try { URL.revokeObjectURL(url); } catch { /* Preserve the original export error. */ }
      }
      setError("Could not start the evidence data export. Your extraction draft remains unchanged; try again.");
    }
  }
  function exportPendingRecovery(index: number) {
    const pending = pendingRecoveryExports[index];
    if (!pending) return;
    let url: string | null = null;
    let downloadTriggered = false;
    try {
      const blob = new Blob([JSON.stringify({ version: 1, analysis: pending.analysis, rows: pending.rows }, null, 2)], { type: "application/json" });
      url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `medresearch-protected-recovery-${index + 1}.json`;
      a.click();
      downloadTriggered = true;
      // Do not revoke the URL synchronously; the browser may not have consumed it yet.
      window.setTimeout(() => URL.revokeObjectURL(url!), 1000);
      setError("");
    } catch {
      // A failed download must never clear the only in-memory recovery copy.
      // Revoke only when the click itself did not complete; after that, let the
      // browser consume the URL even if scheduling its cleanup fails.
      if (url && !downloadTriggered) {
        try { URL.revokeObjectURL(url); } catch { /* Preserve the original export error. */ }
      }
      setError("Could not complete the protected recovery download. The recovery copy is still preserved; try again.");
    }
  }
  async function confirmPendingRecoverySaved(index: number) {
    const selected = pendingRecoveryExports[index];
    if (!selected) return;
    if (!window.confirm("Only confirm after you have located and safely saved the protected recovery file. Remove this recovery copy from browser storage?")) return;
    if (selected.storageKey) {
      const lockKey = selected.storageKey.endsWith(".identity-recovery")
        ? selected.storageKey.slice(0, -".identity-recovery".length)
        : selected.storageKey.endsWith(".recovery")
          ? selected.storageKey.slice(0, -".recovery".length)
          : selected.storageKey;
      try {
        await withDraftStorageLock(lockKey, () => {
          const raw = localStorage.getItem(selected.storageKey!);
          if (raw === null) throw new Error("The protected recovery copy is no longer present in browser storage. Keep the downloaded file and review the recovery list before continuing.");
          const stored = JSON.parse(raw) as { version?: unknown; exports?: unknown };
          if (stored.version !== 2 || !Array.isArray(stored.exports)) throw new Error("Invalid protected recovery format");
          const remaining = stored.exports.filter((item) => {
            if (!item || typeof item !== "object" || !("id" in item)) throw new Error("Invalid protected recovery entry");
            return (item as { id: unknown }).id !== selected.recoveryId;
          });
          if (remaining.length === stored.exports.length) throw new Error("The selected protected recovery copy could not be found");
          if (remaining.length) localStorage.setItem(selected.storageKey!, JSON.stringify({ version: 2, exports: remaining }));
          else localStorage.removeItem(selected.storageKey!);
        });
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : "Could not remove the confirmed recovery copy. It remains preserved; try again after checking the downloaded file.");
        return;
      }
    }
    setPendingRecoveryExports((items) => items.filter((item) => item.recoveryId !== selected.recoveryId));
  }
  async function saveDraft() {
    const lockKey = scopedStorageKey;
    if (!lockKey || !hydrated || activeStorageKey.current !== lockKey) {
      setError("Wait for the active account's extraction draft to load before saving.");
      return;
    }
    const rowsToSave = allDraftRows.map((row) => ({ ...row }));
    const analysisToSave = { mode, measure, model, justification };
    const baselineSnapshot = savedDraftSnapshot.current;
    if (!isDraftRowCountSupported(rowsToSave.length)) {
      setError(`This browser draft supports up to 1000 study rows. Your ${rowsToSave.length} rows were not saved; export your data to preserve it before reducing the draft size.`);
      return;
    }
    try {
      await withDraftStorageLock(lockKey, () => {
        // Never persist a stale React render that waited behind another tab.
        if (activeStorageKey.current !== lockKey || !hydrated || scopedStorageKey !== lockKey) {
          throw new Error("The active account changed while waiting for the save lock. The draft was not saved.");
        }
        const currentDraft = currentDraftRef.current;
        if (JSON.stringify(currentDraft.rows) !== JSON.stringify(rowsToSave)
          || JSON.stringify(currentDraft.analysis) !== JSON.stringify(analysisToSave)) {
          throw new Error("The extraction changed while waiting for the save lock. Save again to include the latest edits.");
        }
        const currentValue = localStorage.getItem(lockKey);
        if (!draftSnapshotMatches(currentValue, baselineSnapshot) || savedDraftSnapshot.current !== baselineSnapshot) {
          setDraftConflict(true);
          throw new Error("This extraction draft has changed since it was loaded. Export your current work if needed, then reload before saving so newer data are not overwritten.");
        }
        const nextValue = JSON.stringify({ version: 1, analysis: analysisToSave, rows: rowsToSave });
        localStorage.setItem(lockKey, nextValue);
        const recoveryKey = lockKey + ".recovery";
        const recoveryRaw = localStorage.getItem(recoveryKey);
        let recoveryPreserved = false;
        if (recoveryRaw) {
          try {
            const recovery = JSON.parse(recoveryRaw) as { version?: unknown; baseSnapshot?: unknown; draft?: unknown };
            if (recovery.version === 1
              && recovery.baseSnapshot === baselineSnapshot
              && draftSchema.safeParse(recovery.draft).success) {
              localStorage.removeItem(recoveryKey);
            } else {
              recoveryPreserved = true;
            }
          } catch {
            recoveryPreserved = true;
          }
        }
        savedDraftSnapshot.current = nextValue;
        currentDraftRef.current = { dirty: false, rows: rowsToSave, analysis: analysisToSave };
        setDraftConflict(false);
        setDraftDirty(false);
        setError(recoveryPreserved
          ? "The current draft was saved. An older or unverified recovery copy remains preserved; export and review it before clearing browser data."
          : "");
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save extraction data safely in this browser. Export the data instead.");
    }
  }
  async function importRows(file: File | undefined) {
    if (!file) return;
    const importStorageKey = activeStorageKey.current;
    if (!hydrated || !importStorageKey) {
      setError("Wait for the active account draft to load before importing.");
      return;
    }
    try {
      if (file.size > MAX_IMPORT_FILE_BYTES) throw new Error("Import file is too large; keep it under 2 MB.");
      const parsed = importSchema.parse(JSON.parse(await file.text()));
      if (activeStorageKey.current !== importStorageKey) throw new Error("The active account changed while the file was being read. Please import it again.");
      if (new Set(parsed.rows.map((r) => r.pmid)).size !== parsed.rows.length) throw new Error("Imported rows must have unique source identifiers.");
      const prepared = prepareImportedRecords(recordsRef.current, parsed.rows as VerifiedRow[]);
      if (!prepared.ok) throw new Error(`Import stopped to protect existing extraction data. These study IDs already contain saved values: ${prepared.conflicts.join(", ")}. Export your current work before replacing or clearing those records.`);
      // Imported identity claims are untrusted. Keep rows unbound until the user
      // reviews the current source and edits the extraction for that publication.
      recordsRef.current = prepared.records;
      const importedRows = mergeImportedDraftRows(prepared.records, rows);
      const importedAnalysis = parsed.analysis ?? { mode, measure, model, justification };
      markDraftDirty({ rows: importedRows, analysis: importedAnalysis });
      setRecords(prepared.records);
      if (parsed.analysis) { setMode(parsed.analysis.mode); setMeasure(parsed.analysis.measure); setModel(parsed.analysis.model); setJustification(parsed.analysis.justification); }
      setResult(null); setError(""); onStep("data");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not import the evidence data."); }
    if (fileInput.current) fileInput.current.value = "";
  }
  const visibleNumbers: NumericField[] = mode === "binary" ? ["nTreatment", "eventsTreatment", "nControl", "eventsControl"] : mode === "continuous" ? ["nTreatment", "meanTreatment", "sdTreatment", "nControl", "meanControl", "sdControl"] : ["nTreatment", "nControl", "estimate", "se", "lower", "upper"];
  const issues = [
    ...poolingIssues(rows, mode, measure, justification.trim().length >= 10),
    ...identityMismatches.map((row) => `Study ${row.pmid}: saved extraction data are not bound to the current publication identity. Review the current source, then use the explicit preservation action in the data editor to start a fresh extraction; previous data remain protected until exported.`),
    ...editorialStatusPoolingIssues(editorialStudies),
    ...(active && editorialVerification?.selectionKey === selectionKey && editorialVerification.status === "loading"
      ? ["Checking current PubMed editorial status; numerical pooling remains blocked until verification finishes."]
      : []),
    ...(active && editorialVerification?.selectionKey === selectionKey && editorialVerification.status === "error"
      ? ["Could not verify current PubMed editorial status. Retry by leaving and reopening the evidence-data step; numerical pooling remains blocked."]
      : []),
  ];
  const setDataMode = (next: DataMode) => {
    const nextMeasure = next === "continuous" ? "MD" : "RR";
    markDraftDirty({ analysis: { mode: next, measure: nextMeasure, model, justification } });
    setMode(next); setMeasure(nextMeasure); setResult(null);
  };
  function calculate() {
    try {
      // The disabled button is a UI aid, not the safety boundary. Re-check all
      // current eligibility and editorial-status issues at the calculation entry point.
      if (issues.length) throw new Error(issues.join("\n"));
      const nextResult = poolStudies(rows, mode, measure, model, justification);
      setResultSignature(calculationSignature);
      setResult(nextResult);
      setError("");
      onStep("results");
    } catch (cause) {
      setResult(null);
      setError(cause instanceof Error ? cause.message : "Analysis could not be calculated.");
    }
  }
  return <section className="mt-5" aria-label="Verified numerical evidence workflow">
    <h2 className="text-xl font-semibold">{step === "data" ? "Review extracted data" : step === "eligibility" ? "Check eligibility for pooling" : "Statistical results"}</h2>
    <p className="mt-2 text-sm text-muted-foreground">Abstract excerpts are not pooling inputs. Enter or import numerical values from a full-text table, supplement or original dataset. AI extraction requires publication verification; statistical pooling does not replace critical appraisal.</p>
    <p className="mt-2 rounded-md border border-amber-500/30 p-3 text-sm" role="note">Important: source links, locations, excerpts and numerical values are user-entered or imported. MedResearch AI does not independently retrieve the full text or verify these numbers against the cited table. The eligibility check records your attestations and checks input completeness and calculations only; it is not source verification or risk-of-bias appraisal.</p>
    <div className="mt-4 flex flex-wrap gap-2"><Button variant="outline" onClick={exportRows} disabled={!hydrated || !studies.length}><Download />Export data / template</Button><Button variant="outline" onClick={() => fileInput.current?.click()} disabled={!hydrated || !studies.length}><Upload />Import JSON</Button><Button variant="secondary" onClick={saveDraft} disabled={!hydrated || !studies.length || draftConflict}>Save extraction draft</Button><input ref={fileInput} type="file" accept="application/json,.json" className="hidden" aria-label="Import verified evidence JSON" onChange={(e) => importRows(e.target.files?.[0])} /></div>
    {hydrated && (draftDirty || draftConflict) && <p role="status" className="mt-3 rounded-md border border-amber-500/30 p-3 text-sm">{draftConflict ? "Draft conflict detected — do not save over the newer version. Export your current work before reloading." : "You have unsaved extraction changes. Save the draft or export your data before leaving this page."}</p>}
    {pendingRecoveryExports.length > 0 && <div role="alert" className="mt-3 rounded-md border border-amber-500/40 p-3 text-sm"><p className="font-medium">A protected extraction snapshot could not be stored in browser recovery or needs export. It is isolated from the active draft and must be downloaded before leaving this page.</p><div className="mt-2 flex flex-wrap gap-2">{pendingRecoveryExports.map((pending, index) => <div key={index} className="flex flex-wrap gap-2"><Button type="button" variant="outline" size="sm" onClick={() => exportPendingRecovery(index)}><Download />Download protected recovery {index + 1}</Button><Button type="button" variant="secondary" size="sm" onClick={() => confirmPendingRecoverySaved(index)}>Confirm recovery file saved {index + 1}</Button></div>)}</div></div>}
    {error && <p role="alert" className="mt-3 whitespace-pre-line rounded-md border border-destructive/30 p-3 text-sm text-destructive">{error}</p>}
    <div className="mt-5 grid gap-4 sm:grid-cols-3">
      <label className="text-sm font-medium">Data input type<select aria-label="Data input type" disabled={!hydrated} value={mode} onChange={(e) => setDataMode(e.target.value as DataMode)} className="mt-1 h-10 w-full rounded-md border bg-background px-2"><option value="binary">Binary: events / participants</option><option value="continuous">Continuous: N / mean / SD</option><option value="estimate">Reported effect + SE / 95% CI</option></select></label>
      <label className="text-sm font-medium">Effect measure<select aria-label="Effect measure" disabled={!hydrated} value={measure} onChange={(e) => { const next = e.target.value as EffectMeasure; markDraftDirty({ analysis: { mode, measure: next, model, justification } }); setMeasure(next); }} className="mt-1 h-10 w-full rounded-md border bg-background px-2">{(mode === "continuous" ? ["MD", "SMD"] : mode === "binary" ? ["RR", "OR"] : ["RR", "OR", "MD", "SMD"]).map((m) => <option key={m}>{m}</option>)}</select></label>
      <p className="text-xs text-muted-foreground">For RR and OR, enter the standard error of the log ratio (not the raw ratio); for MD and SMD, enter the standard error on the effect scale. Enter 95% CI bounds on the reported effect scale.</p>
      <label className="text-sm font-medium">Pooling model<select aria-label="Pooling model" disabled={!hydrated} value={model} onChange={(e) => { const next = e.target.value as PoolModel; markDraftDirty({ analysis: { mode, measure, model: next, justification } }); setModel(next); }} className="mt-1 h-10 w-full rounded-md border bg-background px-2"><option value="fixed">Fixed-effect inverse variance</option><option value="random">Random-effects (DerSimonian–Laird)</option></select></label>
    </div>
    {mode === "estimate" && <p className="mt-2 text-xs text-muted-foreground">RR / OR: enter the ratio estimate and the SE of its natural logarithm. MD: enter the mean difference and SE on the original measurement scale. SMD: enter Hedges’ g and its SE on the standardized scale. Alternatively enter a symmetric, normal-based 95% CI on the relevant analysis scale. Do not derive SE from a p-value.</p>}
    {step === "data" && <>
      {!studies.length && <p className="mt-6 text-sm text-muted-foreground">No studies selected. Select up to four saved records first.</p>}
      {rows.map((row) => <fieldset key={row.pmid} disabled={!hydrated} className="mt-6 min-w-0 border-b pb-6" aria-label={`Data for ${studyIdentifierLabel(studies.find((s) => s.pmid === row.pmid) ?? ({ pmid: row.pmid } as Study))}`}><legend className="text-lg font-semibold">{studyIdentifierLabel(studies.find((s) => s.pmid === row.pmid) ?? ({ pmid: row.pmid } as Study))}</legend><p className="mt-1 text-sm">{getStudyBibliographicValue(studies.find((s) => s.pmid === row.pmid) ?? ({ pmid: row.pmid } as Study), "title") || "Title unavailable or withheld due to source disagreement"}</p><p className="mt-1 text-xs text-accent">{row.provenance === "imported" ? "Imported data · requires verification" : "User-entered data · not automatically verified"}</p>
        {row.publicationIdentity !== studyExtractionIdentity(studies.find((s) => s.pmid === row.pmid) ?? ({ pmid: row.pmid } as Study)) && <div role="alert" className="mt-2 rounded-md border border-amber-500/40 p-3 text-sm"><p>These saved extraction values are from an earlier or unverified publication identity. They cannot be pooled or edited. Preserve the old values in a protected recovery export before starting a fresh extraction for the current publication.</p><Button type="button" variant="outline" size="sm" className="mt-2" onClick={() => startFreshExtraction(row)}>Preserve old extraction and start fresh</Button></div>}
        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">{(Object.entries(contextFields) as [keyof typeof contextFields, string][]).map(([key, label]) => <label key={key} className="min-w-0 text-xs font-medium">{label}<input aria-label={`${label} — ${row.pmid}`} value={row[key]} onChange={(e) => update(row, key, e.target.value)} className="mt-1 h-9 w-full rounded-md border bg-background px-2 text-sm" /></label>)}</div>
        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">{visibleNumbers.map((key) => <label key={key} className="text-xs font-medium">{numericLabel(key, measure)}<input aria-label={`${numericLabel(key, measure)} — ${row.pmid}`} type="number" step="any" value={row[key]} onChange={(e) => update(row, key, e.target.value)} className="mt-1 h-9 w-full rounded-md border bg-background px-2 text-sm" /></label>)}</div>
        <div className="mt-4 grid gap-3 sm:grid-cols-2"><label className="text-xs font-medium">Publication / data source URL<input aria-label={`Source URL — ${row.pmid}`} type="url" value={row.sourceUrl} onChange={(e) => update(row, "sourceUrl", e.target.value)} placeholder="https://…" className="mt-1 h-9 w-full rounded-md border bg-background px-2 text-sm" /></label><label className="text-xs font-medium">Source location (table, page, row)<input aria-label={`Source location — ${row.pmid}`} value={row.sourceLocation} onChange={(e) => update(row, "sourceLocation", e.target.value)} className="mt-1 h-9 w-full rounded-md border bg-background px-2 text-sm" /></label></div>
        <label className="mt-3 block text-xs font-medium">Source excerpt / verification note<textarea aria-label={`Source excerpt — ${row.pmid}`} rows={2} value={row.sourceQuote} onChange={(e) => update(row, "sourceQuote", e.target.value)} className="mt-1 w-full rounded-md border bg-background p-2 text-sm" /></label>
      </fieldset>)}
      {rows.length > 0 && <div className="mt-5 overflow-x-auto" tabIndex={0} role="region" aria-label="Evidence extraction table"><table className="w-full min-w-[1000px] border-collapse text-xs"><caption className="mb-2 text-left text-sm font-semibold">Structured evidence extraction · User-entered / imported values</caption><thead><tr className="border-b bg-muted">{["Source ID", "Outcome / definition", "Units", "Population", "Contrast", "Design / follow-up", ...visibleNumbers.map((key) => numericLabel(key, measure)), "Source"].map((h) => <th key={h} className="p-2 text-left">{h}</th>)}</tr></thead><tbody>{rows.map((r) => <tr key={r.pmid} className="border-b align-top"><td className="p-2">{r.pmid}</td><td className="p-2">{r.outcome || "Unavailable"}<br />{r.definition}</td><td className="p-2">{r.units || "Unavailable"}</td><td className="p-2">{r.population || "Unavailable"}</td><td className="p-2">{r.intervention || "Unavailable"} / {r.comparator || "Unavailable"}</td><td className="p-2">{r.design || "Unavailable"}<br />{r.followUp}</td>{visibleNumbers.map((key) => <td key={key} className="p-2 tabular-nums">{r[key] || "Unavailable"}</td>)}<td className="p-2">{safeSourceUrl(r.sourceUrl) ? <a href={safeSourceUrl(r.sourceUrl) ?? ""} target="_blank" rel="noreferrer" className="text-accent">{r.sourceLocation || "Source"}</a> : "Unavailable"}</td></tr>)}</tbody></table></div>}
      <Button className="mt-5" onClick={() => onStep("eligibility")} disabled={!hydrated}>Check pooling eligibility</Button>
    </>}
    {step === "eligibility" && <>
      <p className="mt-3 text-sm text-muted-foreground">One independent, two-arm comparison per study and one compatible outcome per analysis. Repeated measurements, cluster/crossover designs, overlapping cohorts, time-to-event outcomes and zero-cell data require methods not implemented here. Harmonized labels do not establish scientific comparability.</p>
      {rows.map((r) => <fieldset key={r.pmid} disabled={!hydrated} className="mt-5 border-b pb-4"><legend className="font-semibold">{studyIdentifierLabel(studies.find((s) => s.pmid === r.pmid) ?? ({ pmid: r.pmid } as Study))}</legend><div className="mt-2 space-y-2 text-sm">{([["verified", "I verified the numerical values against the full-text table, supplement or original dataset — not just the abstract."], ["independent", "This comparison uses independent groups and does not duplicate participants in the other included studies."], ["compatible", "Populations, design, outcome construct/definition, contrast, direction, units and follow-up are scientifically compatible."]] as ["verified" | "independent" | "compatible", string][]).map(([key, label]) => <label key={key} className="flex items-start gap-2"><input type="checkbox" checked={r[key]} aria-label={`${key} — ${r.pmid}`} onChange={(e) => update(r, key, e.target.checked)} className="mt-1 shrink-0 accent-accent" /><span>{label}</span></label>)}</div></fieldset>)}
      <label className="mt-5 block text-sm font-medium">Scientific justification for {model === "random" ? "random-effects" : "fixed-effect"} pooling<textarea aria-label="Pooling justification" disabled={!hydrated} rows={3} value={justification} onChange={(e) => { const next = e.target.value; markDraftDirty({ analysis: { mode, measure, model, justification: next } }); setJustification(next); }} className="mt-1 w-full rounded-md border bg-background p-3 text-sm" /></label>
      <div className="mt-4" role="status"><h3 className="font-semibold">{issues.length ? "Insufficient / unverified data — narrative comparison remains available" : "Numerical eligibility checks passed · User verification required"}</h3>{issues.length ? <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-muted-foreground">{issues.map((issue, i) => <li key={i}>{issue}</li>)}</ul> : <p className="mt-2 text-sm text-muted-foreground">The app checks input completeness and mathematical compatibility, not risk of bias or review eligibility.</p>}</div>
      <div className="mt-5 flex flex-wrap gap-2"><Button variant="outline" onClick={() => onStep("data")} disabled={!hydrated}>Review / correct data</Button><Button onClick={calculate} disabled={!hydrated || issues.length > 0}><Calculator />Run meta-analysis</Button></div>
    </>}
    {step === "results" && (result && resultSignature === calculationSignature ? <div aria-label="Calculated meta-analysis results">
      <div className="mt-5 border-l-2 border-accent pl-4"><p className="text-xs font-medium uppercase text-accent">Calculated statistics · Not AI-generated</p><h3 className="mt-1 text-2xl font-semibold">{result.measure} {result.estimate.toFixed(3)} <span className="text-base font-normal">[95% CI {result.lower.toFixed(3)}–{result.upper.toFixed(3)}]</span></h3><p className="mt-2 text-sm">{result.model === "random" ? "Random-effects, DerSimonian–Laird τ²" : "Fixed-effect"} · inverse-variance weighting · {result.included.length} studies · {result.ciMethod === "modified-hartung-knapp-dl" ? "modified Hartung–Knapp 95% interval (DL τ²)" : "normal-Wald 95% interval"}</p><p className="mt-2 text-sm text-muted-foreground" role="note">Direction only: MD/SMD are intervention minus comparator; positive values mean a higher measured value in the intervention group. RR/OR compare intervention with comparator; values above 1 mean a higher event risk/odds in the intervention group. Whether that is beneficial or harmful depends on how the outcome is defined and coded; this tool does not label effects as benefit or harm.</p><p className="mt-2 rounded-md border border-amber-500/30 p-3 text-sm" role="note">Caution: this tool pools only 2–4 studies. Between-study variance and heterogeneity estimates can be highly uncertain with so few studies. The modified Hartung–Knapp interval is used only for random-effects analyses with at least three studies; two-study analyses retain the normal-Wald interval and remain especially uncertain. Treat every result as exploratory, not a definitive meta-analysis or clinical conclusion; seek a statistician’s review.</p><p className="mt-1 text-sm">I² {result.I2.toFixed(1)}% · Cochran’s Q {result.Q.toFixed(3)} (df {result.df}, p {result.qP.toPrecision(3)}) · τ² {result.tau2.toFixed(5)}</p></div>
      <ForestPlot result={result} />
      <div className="mt-5 overflow-x-auto" role="region" aria-label="Statistical results table" tabIndex={0}><table className="w-full min-w-[700px] border-collapse text-sm"><thead><tr className="border-b bg-muted">{["PMID", "Analysis-scale effect", "Within-study variance", result.measure, "95% CI", "Weight", "Input source"].map((h) => <th key={h} className="p-3 text-left">{h}</th>)}</tr></thead><tbody>{result.included.map((r) => { const source = rows.find((s) => s.pmid === r.pmid); return <tr key={r.pmid} className="border-b"><td className="p-3">{r.pmid}</td><td className="p-3 tabular-nums">{r.y.toFixed(5)}</td><td className="p-3 tabular-nums">{r.variance.toFixed(5)}</td><td className="p-3">{r.estimate.toFixed(3)}</td><td className="p-3">{r.lower.toFixed(3)}–{r.upper.toFixed(3)}</td><td className="p-3">{r.weight.toFixed(1)}%</td><td className="p-3">{source && safeSourceUrl(source.sourceUrl) ? <a className="text-accent" href={safeSourceUrl(source.sourceUrl) ?? ""} target="_blank" rel="noreferrer">{source.sourceLocation}</a> : "Unavailable"}</td></tr>; })}</tbody></table></div>
      <details className="mt-5 text-sm"><summary className="cursor-pointer font-semibold text-accent">Calculation method, justification and inputs</summary><div className="mt-3 space-y-2 text-muted-foreground"><p>Justification: {result.justification}</p><p>Fixed: w = 1 / variance; pooled = Σ(w × effect) / Σw; SE = √(1 / Σw). Q = Σw(effect − fixed pooled)²; I² = max(0, (Q − df) / Q) × 100. DL τ² = max(0, (Q − df) / (Σw − Σw² / Σw)). Random weights = 1 / (variance + τ²).</p><p>RR and OR are pooled on the natural-log scale and exponentiated. MD = intervention mean − comparator mean. SMD uses Hedges’ g with J = 1 − 3 / (4df − 1) and approximate variance (nT + nC) / (nT × nC) + g² / (2df) for independent groups. SE from a symmetric 95% CI uses width / (2 × 1.959964) on the analysis scale. No p-value conversions or continuity corrections.</p><p>With only 2–4 studies, heterogeneity and random-effects intervals may be unreliable. Random-effects intervals use the modified Hartung–Knapp adjustment with the DerSimonian–Laird τ² estimator only when at least three studies are included; two-study analyses retain normal-Wald intervals. This is not REML, standard unmodified HKSJ, or a substitute for methodological review. No significance claim or clinical recommendation is generated.</p><a className="text-accent" href="https://www.cochrane.org/authors/handbooks-and-manuals/handbook/current/chapter-10" target="_blank" rel="noreferrer">Cochrane Handbook · Analysing data</a><pre className="max-w-full overflow-x-auto rounded-md bg-muted p-3 text-xs">{JSON.stringify({ mode, measure, model, rows }, null, 2)}</pre></div></details><Button className="mt-5" variant="outline" onClick={() => onStep("data")}>Review / correct inputs</Button>
    </div> : <p role="status" className="mt-5 text-sm text-muted-foreground">No current analysis. Review verified data and run eligibility checks. Changing data or the model clears old results.</p>)}
  </section>;
}