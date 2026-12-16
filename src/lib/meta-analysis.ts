import type { Study } from "./pubmed";
import jstat from "jstat";
import { z } from "zod";

export type EffectMeasure = "RR" | "OR" | "MD" | "SMD";
export type PoolModel = "fixed" | "random";
export type DataMode = "binary" | "continuous" | "estimate";
export const numericFields = ["nTreatment", "nControl", "eventsTreatment", "eventsControl", "meanTreatment", "meanControl", "sdTreatment", "sdControl", "estimate", "se", "lower", "upper"] as const;
export type NumericField = typeof numericFields[number];
export type VerifiedRow = {
  pmid: string; outcome: string; definition: string; units: string; population: string; intervention: string; comparator: string; followUp: string; design: string;
  sourceUrl: string; sourceLocation: string; sourceQuote: string; publicationIdentity?: string; verified: boolean; independent: boolean; compatible: boolean; provenance: "user-entered" | "imported";
} & Record<NumericField, string>;
export const rowSchema = z.object({
  pmid: z.string().trim().min(1).max(200), outcome: z.string(), definition: z.string(), units: z.string(), population: z.string(), intervention: z.string(), comparator: z.string(), followUp: z.string(), design: z.string(),
  sourceUrl: z.string(), sourceLocation: z.string(), sourceQuote: z.string(), publicationIdentity: z.string().max(4000).optional(), verified: z.boolean(), independent: z.boolean(), compatible: z.boolean(), provenance: z.enum(["user-entered", "imported"]),
  nTreatment: z.string(), nControl: z.string(), eventsTreatment: z.string(), eventsControl: z.string(), meanTreatment: z.string(), meanControl: z.string(), sdTreatment: z.string(), sdControl: z.string(), estimate: z.string(), se: z.string(), lower: z.string(), upper: z.string(),
}).strict();
export const analysisSettingsSchema = z.object({ mode: z.enum(["binary", "continuous", "estimate"]), measure: z.enum(["RR", "OR", "MD", "SMD"]), model: z.enum(["fixed", "random"]), justification: z.string() }).strict().superRefine((settings, ctx) => {
  const compatibleMeasures: Record<DataMode, EffectMeasure[]> = {
    binary: ["RR", "OR"],
    continuous: ["MD", "SMD"],
    estimate: ["RR", "OR", "MD", "SMD"],
  };
  if (!compatibleMeasures[settings.mode].includes(settings.measure)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["measure"],
      message: `Effect measure ${settings.measure} is not compatible with ${settings.mode} input data.`,
    });
  }
});
export const MAX_DRAFT_ROWS = 1000;
export const MAX_IMPORT_FILE_BYTES = 2_000_000;
function canonicalStudyIdentifier(value: string): string {
  const identifier = value.trim();
  const doi = identifier.replace(/^(?:doi:\s*|https?:\/\/(?:dx\.)?doi\.org\/)/i, "").trim();
  // Bare DOI values are common in exported reference managers. Normalize them
  // to the same key as DOI: labels and doi.org resolver URLs.
  if (doi !== identifier || /^doi:/i.test(identifier) || /^10\.\d{4,9}\/\S+$/i.test(doi)) {
    return "doi:" + doi.toLowerCase();
  }
  if (/^PMCID:\s*/i.test(identifier)) return "pmcid:" + identifier.replace(/^PMCID:\s*/i, "").toUpperCase();
  // PubMed Central identifiers are also commonly exported without the PMCID label.
  if (/^PMC\d+$/i.test(identifier)) return "pmcid:" + identifier.toUpperCase();
  return identifier;
}
function addUniquePmidValidation<T extends { rows: { pmid: string }[] }>(schema: z.ZodType<T>) {
  return schema.superRefine((payload, ctx) => {
    const seen = new Set<string>();
    payload.rows.forEach((row, index) => {
      const identifier = canonicalStudyIdentifier(row.pmid);
      if (seen.has(identifier)) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["rows", index, "pmid"], message: "Each study identifier must be unique within the file." });
      seen.add(identifier);
    });
  });
}
export const importSchema = addUniquePmidValidation(z.object({ version: z.literal(1), rows: z.array(rowSchema).min(1).max(MAX_DRAFT_ROWS), analysis: analysisSettingsSchema.optional() }).strict());
export function isDraftRowCountSupported(count: number): boolean {
  return Number.isInteger(count) && count >= 0 && count <= MAX_DRAFT_ROWS;
}
export const draftSchema = addUniquePmidValidation(z.object({ version: z.literal(1), rows: z.array(rowSchema).max(MAX_DRAFT_ROWS), analysis: analysisSettingsSchema.optional() }).strict());
export function draftSnapshotMatches(currentValue: string | null, savedSnapshot: string | null): boolean {
  return currentValue === savedSnapshot;
}
export function isRelevantDraftStorageEvent(activeKey: string | null, eventKey: string | null): boolean {
  return activeKey !== null && (eventKey === null || eventKey === activeKey);
}
export function findImportConflicts(existing: Record<string, VerifiedRow>, incoming: VerifiedRow[]): string[] {
  const dataFields: (keyof VerifiedRow)[] = ["outcome", "definition", "units", "population", "intervention", "comparator", "followUp", "design", "sourceUrl", "sourceLocation", "sourceQuote", "publicationIdentity", ...numericFields];
  return incoming.filter((row) => {
    const identifier = canonicalStudyIdentifier(row.pmid);
    const matchingRecords = Object.values(existing).filter((candidate) =>
      canonicalStudyIdentifier(candidate.pmid) === identifier
    );
    return matchingRecords.some((current) =>
      dataFields.some((field) => String(current[field]).trim() !== "")
    );
  }).map((row) => row.pmid);
}
export function prepareImportedRecords(existing: Record<string, VerifiedRow>, incoming: VerifiedRow[]): { ok: true; records: Record<string, VerifiedRow> } | { ok: false; conflicts: string[] } {
  const conflicts = findImportConflicts(existing, incoming);
  if (conflicts.length) return { ok: false, conflicts };
  const nextRecords = { ...existing };
  for (const row of incoming) {
    const safe = sanitizeImportedRow(row);
    const matchingEntries = Object.entries(existing).filter(([, candidate]) =>
      canonicalStudyIdentifier(candidate.pmid) === canonicalStudyIdentifier(row.pmid)
    );
    // Keep one existing identifier/key when filling empty placeholders, and
    // collapse empty legacy aliases so one publication cannot remain selectable twice.
    const existingEntry = matchingEntries[0];
    for (const [aliasKey] of matchingEntries.slice(1)) delete nextRecords[aliasKey];
    const key = existingEntry?.[0] ?? safe.pmid;
    const preservedIdentifier = existingEntry?.[1].pmid ?? safe.pmid;
    nextRecords[key] = { ...safe, pmid: preservedIdentifier };
  }
  return { ok: true, records: nextRecords };
}

export function recordsFromDraftRows(rows: VerifiedRow[]): Record<string, VerifiedRow> {
  return Object.fromEntries(rows.map((row) => [row.pmid, row]));
}

export function mergeDraftRows(records: Record<string, VerifiedRow>, visibleRows: VerifiedRow[]): VerifiedRow[] {
  return Object.values({ ...records, ...Object.fromEntries(visibleRows.map((row) => [row.pmid, row])) });
}

// During import, the freshly prepared record snapshot is authoritative. A visible
// row can still reflect pre-import React state until the next render; it must not
// overwrite the imported record in an account-change recovery snapshot.
export function mergeImportedDraftRows(records: Record<string, VerifiedRow>, visibleRows: VerifiedRow[]): VerifiedRow[] {
  return Object.values({ ...Object.fromEntries(visibleRows.map((row) => [row.pmid, row])), ...records });
}

export function studyExtractionIdentity(study: Pick<Study, "pmid" | "title" | "doi" | "identityStatus" | "metadataConflicts" | "sourceReferences">): string {
  const normalize = (value: string | undefined) => (value ?? "").replace(/\\s+/g, " ").trim().toLocaleLowerCase();
  const sourceReferences = (study.sourceReferences ?? []).map(({ provider, identifierType, identifier }) => ({
    provider, identifierType, identifier: normalize(identifier),
  })).sort((a, b) => [a.provider, a.identifierType, a.identifier].join(":").localeCompare([b.provider, b.identifierType, b.identifier].join(":")));
  return JSON.stringify({
    pmid: study.pmid,
    title: normalize(study.title),
    doi: normalize(study.doi),
    identityStatus: study.identityStatus ?? null,
    metadataConflicts: [...(study.metadataConflicts ?? [])].sort(),
    sourceReferences,
  });
}

export function emptyVerifiedRow(pmid: string, publicationIdentity = ""): VerifiedRow {
  return { pmid, publicationIdentity, outcome: "", definition: "", units: "", population: "", intervention: "", comparator: "", followUp: "", design: "", sourceUrl: "", sourceLocation: "", sourceQuote: "", verified: false, independent: false, compatible: false, provenance: "user-entered", nTreatment: "", nControl: "", eventsTreatment: "", eventsControl: "", meanTreatment: "", meanControl: "", sdTreatment: "", sdControl: "", estimate: "", se: "", lower: "", upper: "" };
}

export function sanitizeImportedRow(row: VerifiedRow): VerifiedRow {
  return {
    ...row,
    provenance: "imported",
    publicationIdentity: "",
    verified: false,
    independent: false,
    compatible: false,
  };
}

export function updateVerifiedRow(row: VerifiedRow, key: Exclude<keyof VerifiedRow, "provenance">, value: string | boolean): VerifiedRow {
  const isAttestation = key === "verified" || key === "independent" || key === "compatible";
  return {
    ...row,
    [key]: value,
    ...(isAttestation ? {} : { verified: false, independent: false, compatible: false, provenance: "user-entered" as const }),
  };
}
export function safeSourceUrl(value: string): string | null {
  try { const url = new URL(value); return url.protocol === "https:" && !url.username && !url.password ? url.href : null; } catch { return null; }
}
const z95 = jstat.jStat.normal.inv(0.975, 0, 1);
// Two-sided 97.5th percentiles for df=1..3; the workbench currently caps
// pooling at four studies, so these are the only modified-HK degrees of freedom.
const smallSampleTCritical = [Number.NaN, 12.7062047364, 4.3026527297, 3.1824463053] as const;
const number = (value: string, name: string): number => {
  const normalized = value.trim();
  if (!normalized) throw new Error(`${name} is missing.`);
  // Accept ordinary decimal and scientific notation only. Number() also accepts
  // hexadecimal, binary and octal strings, which are not valid research values.
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(normalized)) {
    throw new Error(`${name} must use standard decimal notation.`);
  }
  const n = Number(normalized);
  if (!Number.isFinite(n)) throw new Error(`${name} must be a finite number.`);
  return n;
};
const nCount = (value: string, name: string, minimum = 1) => { const n = number(value, name); if (!Number.isSafeInteger(n) || n < minimum) throw new Error(`${name} must be a safe integer of at least ${minimum}.`); return n; };
const checkedEffect = (y: number, variance: number): { y: number; variance: number } => {
  if (!Number.isFinite(y)) throw new Error("Calculated effect must be finite; check the input scale.");
  if (!Number.isFinite(variance) || variance <= 0) throw new Error("Calculated within-study variance must be finite and positive; check the input scale.");
  return { y, variance };
};
export function studyEffect(row: VerifiedRow, mode: DataMode, measure: EffectMeasure): { y: number; variance: number } {
  if (mode === "binary") {
    if (!["RR", "OR"].includes(measure)) throw new Error("Binary arms require RR or OR.");
    const nt = nCount(row.nTreatment, "Treatment sample size"), nc = nCount(row.nControl, "Control sample size");
    const a = nCount(row.eventsTreatment, "Treatment events", 0), c = nCount(row.eventsControl, "Control events", 0);
    if (a > nt || c > nc) throw new Error("Events cannot exceed the arm sample size.");
    const b = nt - a, d = nc - c;
    if ([a, b, c, d].some((x) => x === 0)) throw new Error("Zero cells are not supported by this inverse-variance method. No continuity correction is applied.");
    return measure === "RR" ? checkedEffect(Math.log((a / nt) / (c / nc)), 1 / a - 1 / nt + 1 / c - 1 / nc) : checkedEffect(Math.log((a * d) / (b * c)), 1 / a + 1 / b + 1 / c + 1 / d);
  }
  if (mode === "continuous") {
    if (!["MD", "SMD"].includes(measure)) throw new Error("Continuous arms require MD or SMD.");
    const nt = nCount(row.nTreatment, "Treatment sample size", 2), nc = nCount(row.nControl, "Control sample size", 2);
    const mt = number(row.meanTreatment, "Treatment mean"), mc = number(row.meanControl, "Control mean");
    const st = number(row.sdTreatment, "Treatment SD"), sc = number(row.sdControl, "Control SD");
    if (st <= 0 || sc <= 0) throw new Error("Arm SDs must be positive, not standard errors.");
    if (measure === "MD") return checkedEffect(mt - mc, st * st / nt + sc * sc / nc);
    const df = nt + nc - 2, pooledSd = Math.sqrt(((nt - 1) * st * st + (nc - 1) * sc * sc) / df);
    const d = (mt - mc) / pooledSd, J = 1 - 3 / (4 * df - 1);
    const g = J * d;
    return checkedEffect(g, (nt + nc) / (nt * nc) + g * g / (2 * df));
  }
  const estimate = number(row.estimate, "Effect estimate"), ratio = measure === "RR" || measure === "OR";
  if (ratio && estimate <= 0) throw new Error("Ratio estimates must be positive.");
  const y = ratio ? Math.log(estimate) : estimate;
  let se: number;
  if (row.se.trim()) {
    if (row.lower.trim() || row.upper.trim()) {
      throw new Error("Enter either the effect SE or both 95% CI bounds, not both.");
    }
    se = number(row.se, ratio ? "SE of log effect" : "Effect SE");
  } else {
    const lo = number(row.lower, "95% CI lower bound"), hi = number(row.upper, "95% CI upper bound");
    if (!(lo < estimate && estimate < hi) || (ratio && lo <= 0)) throw new Error("The 95% CI must surround the estimate and ratio bounds must be positive.");
    const lower = ratio ? Math.log(lo) : lo, upper = ratio ? Math.log(hi) : hi;
    if (Math.abs((y - lower) - (upper - y)) > 0.1 * (upper - lower)) throw new Error("CI is not symmetric on the analysis scale; enter the publication's appropriate SE instead.");
    se = (upper - lower) / (2 * z95);
  }
  if (se <= 0) throw new Error("Effect SE must be positive.");
  return checkedEffect(y, se * se);
}
const normalized = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");
const unsupportedDesign = /(?:\bcluster(?:[- ]randomi[sz]ed)?\b|\bcross[- ]?over\b|\bpaired\b|\bsplit[- ]mouth\b|\bwithin[- ]subject\b|\brepeated[- ]measures?\b|\bmulti[- ]arm\b|\bmultiple arms\b|\b(?:three|four|[3-9])[- ]arm\b|\btime[- ]to[- ]event\b|\bsurvival\b|\boverlapping[- ]cohorts?\b|\bshared[- ]participants?\b)/i;
/**
 * A numeric identifier alone is not sufficient to attach current PubMed
 * editorial metadata to a selected record. Require a matching PMID provenance
 * reference and reject identities explicitly marked unresolved.
 */
export function canRefreshEditorialStatusFromPubMed(
  study: Pick<Study, "pmid" | "identityStatus" | "sourceReferences">,
): boolean {
  if (study.identityStatus === "unresolved" || !/^[1-9]\d*$/.test(study.pmid)) return false;
  return (study.sourceReferences ?? []).some(
    (reference) => reference.provider === "PubMed"
      && reference.identifierType === "pmid"
      && reference.identifier.trim() === study.pmid,
  );
}

export function editorialStatusPoolingIssues(studies: readonly Pick<Study, "pmid" | "editorialStatusChecked" | "editorialFlags" | "editorialRelations">[]): string[] {
  const reviewRequiredRelations = new Set([
    "RetractionIn", "RetractionOf",
    "ErratumIn", "ErratumFor",
    "ExpressionOfConcernIn", "ExpressionOfConcernFor",
    "CorrectedandRepublishedIn", "CorrectedandRepublishedFrom",
    "RetractedandRepublishedIn", "RetractedandRepublishedFrom",
  ]);
  return studies.flatMap((study) => {
    if (study.editorialStatusChecked !== true) {
      return [`Study ${study.pmid}: editorial status has not been verified against a current PubMed record; do not include it in numerical pooling.`];
    }
    // Treat the directional source relations as an independent safety signal.
    // This also protects legacy or partially normalized records whose relation
    // list survived but whose derived editorialFlags are absent.
    if (study.editorialFlags?.length || study.editorialRelations?.some((relation) => reviewRequiredRelations.has(relation.type))) {
      return [`Study ${study.pmid}: a PubMed editorial notice or linked correction/retraction concern requires review before numerical pooling.`];
    }
    return [];
  });
}

export function poolingIssues(rows: VerifiedRow[], mode: DataMode, measure: EffectMeasure, justified: boolean): string[] {
  const issues: string[] = [];
  if (rows.length < 2 || rows.length > 4 || new Set(rows.map((r) => canonicalStudyIdentifier(r.pmid))).size !== rows.length) issues.push("Include 2–4 distinct selected studies.");
  if (!justified) issues.push("Record a scientific justification for the chosen pooling model.");
  for (const row of rows) {
    const prefix = `Study ${row.pmid}: `;
    for (const key of ["outcome", "definition", "units", "population", "intervention", "comparator", "followUp", "design", "sourceLocation", "sourceQuote"] as const) if (!row[key].trim()) issues.push(prefix + `${key} is missing.`);
    if (!safeSourceUrl(row.sourceUrl)) issues.push(prefix + "provide an HTTPS publication/data source link.");
    if (!row.verified) issues.push(prefix + "verify numerical inputs against a full-text table, supplement, or original dataset; an abstract alone is insufficient.");
    if (!row.independent) issues.push(prefix + "confirm independent, non-overlapping groups and participants.");
    if (!row.compatible) issues.push(prefix + "confirm compatible outcomes, populations, contrasts, design and follow-up.");
    if (unsupportedDesign.test(row.design)) issues.push(prefix + "this design (cluster, crossover, paired, split-mouth, repeated-measures or multi-arm) is not supported by the current independent two-arm pooling method; use narrative comparison.");
    try { studyEffect(row, mode, measure); } catch (e) { issues.push(prefix + (e instanceof Error ? e.message : "Invalid numerical inputs.")); }
  }
  if (rows.length > 1) {
    for (const key of ["outcome", "definition", "population", "intervention", "comparator", "followUp", "design"] as const) if (new Set(rows.map((r) => normalized(r[key]))).size > 1) issues.push(`Harmonize ${key} across studies or use narrative comparison.`);
    if (measure === "MD" && new Set(rows.map((r) => normalized(r.units))).size > 1) issues.push("MD requires the same measurement units.");
  }
  return issues;
}
export type MetaResult = ReturnType<typeof poolStudies>;
export function poolStudies(rows: VerifiedRow[], mode: DataMode, measure: EffectMeasure, model: PoolModel, justification: string) {
  const issues = poolingIssues(rows, mode, measure, justification.trim().length >= 10);
  if (issues.length) throw new Error(issues.join("\n"));
  const effects = rows.map((r) => ({ ...studyEffect(r, mode, measure), pmid: r.pmid }));
  const fixedEffects = effects.map((e) => ({ ...e, weight: 1 / e.variance }));
  const fw = fixedEffects.map((e) => e.weight), sw = fw.reduce((a, b) => a + b, 0);
  if (fw.some((w) => !Number.isFinite(w) || w <= 0) || !Number.isFinite(sw) || sw <= 0) throw new Error("Fixed-effect weights are outside the supported numeric range.");
  const fixed = fixedEffects.reduce((a, e) => a + e.y * e.weight, 0) / sw;
  const Q = fixedEffects.reduce((a, e) => a + e.weight * (e.y - fixed) ** 2, 0), df = effects.length - 1;
  const C = sw - fw.reduce((a, w) => a + w * w, 0) / sw;
  if (!Number.isFinite(fixed) || !Number.isFinite(Q) || !Number.isFinite(C) || C <= 0) throw new Error("Heterogeneity calculations are outside the supported numeric range.");
  const tau2 = Math.max(0, (Q - df) / C), I2 = Q > 0 ? Math.max(0, (Q - df) / Q) * 100 : 0;
  if (!Number.isFinite(tau2) || !Number.isFinite(I2)) throw new Error("Heterogeneity statistics are outside the supported numeric range.");
  const weightedEffects = effects.map((e) => ({ ...e, weight: 1 / (e.variance + (model === "random" ? tau2 : 0)) }));
  const total = weightedEffects.reduce((a, e) => a + e.weight, 0);
  if (weightedEffects.some((e) => !Number.isFinite(e.weight) || e.weight <= 0) || !Number.isFinite(total) || total <= 0) throw new Error("Pooled weights are outside the supported numeric range.");
  const pooled = weightedEffects.reduce((a, e) => a + e.weight * e.y, 0) / total, se = Math.sqrt(1 / total);
  if (!Number.isFinite(pooled) || !Number.isFinite(se) || se <= 0) throw new Error("Pooled estimate or standard error is outside the supported numeric range.");
  // For random-effects analyses with at least three studies, use the modified
  // Hartung–Knapp variance adjustment with the existing DL tau² estimator.
  // The two-study case remains Wald because small-k inference is unresolved.
  let ciMethod: "normal-wald" | "modified-hartung-knapp-dl" = "normal-wald";
  let ciSe = se;
  let ciCritical = z95;
  let hkQ: number | null = null;
  if (model === "random" && effects.length >= 3) {
    hkQ = weightedEffects.reduce((sum, e) => sum + e.weight * (e.y - pooled) ** 2, 0) / df;
    const adjustedQ = Math.max(1, hkQ);
    ciSe = Math.sqrt(adjustedQ / total);
    ciCritical = smallSampleTCritical[df] ?? Number.NaN;
    if (!Number.isFinite(hkQ) || !Number.isFinite(ciSe) || ciSe <= 0 || !Number.isFinite(ciCritical) || ciCritical <= 0) {
      throw new Error("Modified Hartung–Knapp confidence interval is outside the supported numeric range.");
    }
    ciMethod = "modified-hartung-knapp-dl";
  }
  const transform = (v: number) => measure === "RR" || measure === "OR" ? Math.exp(v) : v;
  const included = weightedEffects.map((e) => ({ ...e, estimate: transform(e.y), lower: transform(e.y - z95 * Math.sqrt(e.variance)), upper: transform(e.y + z95 * Math.sqrt(e.variance)), weight: e.weight / total * 100 }));
  const pooledEstimate = transform(pooled), pooledLower = transform(pooled - ciCritical * ciSe), pooledUpper = transform(pooled + ciCritical * ciSe);
  const values = [pooledEstimate, pooledLower, pooledUpper, pooled, se, Q, tau2, I2, ...included.flatMap((e) => [e.estimate, e.lower, e.upper, e.weight])];
  if (values.some((v) => !Number.isFinite(v)) || ((measure === "RR" || measure === "OR") && [pooledEstimate, pooledLower, pooledUpper, ...included.flatMap((e) => [e.estimate, e.lower, e.upper])].some((v) => v <= 0))) throw new Error("Numerical overflow or underflow. Check the input scales and values.");
  const qP = Math.max(0, 1 - jstat.jStat.chisquare.cdf(Q, df));
  if (!Number.isFinite(qP)) throw new Error("The heterogeneity p-value is outside the supported numeric range.");
  return { estimate: pooledEstimate, lower: pooledLower, upper: pooledUpper, pooled, se, ciSe, ciCritical, ciMethod, hkQ, Q, df, qP, I2, tau2, included, measure, model, mode, justification };
}
