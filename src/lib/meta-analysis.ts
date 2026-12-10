import jstat from "jstat";
import { z } from "zod";

export type EffectMeasure = "RR" | "OR" | "MD" | "SMD";
export type PoolModel = "fixed" | "random";
export type DataMode = "binary" | "continuous" | "estimate";
export const numericFields = ["nTreatment", "nControl", "eventsTreatment", "eventsControl", "meanTreatment", "meanControl", "sdTreatment", "sdControl", "estimate", "se", "lower", "upper"] as const;
export type NumericField = typeof numericFields[number];
export type VerifiedRow = {
  pmid: string; outcome: string; definition: string; units: string; population: string; participantPopulation: string; sampleSource: string; unitOfAnalysis: string; intervention: string; comparator: string; followUp: string; design: string;
  sourceUrl: string; sourceLocation: string; sourceQuote: string; verified: boolean; independent: boolean; compatible: boolean; provenance: "user-entered" | "imported";
} & Record<NumericField, string>;
export const rowSchema = z.object({
  pmid: z.string().trim().min(1).max(200), outcome: z.string(), definition: z.string(), units: z.string(), population: z.string(), participantPopulation: z.string().optional(), sampleSource: z.string().optional(), unitOfAnalysis: z.string().optional(), intervention: z.string(), comparator: z.string(), followUp: z.string(), design: z.string(),
  sourceUrl: z.string(), sourceLocation: z.string(), sourceQuote: z.string(), verified: z.boolean(), independent: z.boolean(), compatible: z.boolean(), provenance: z.enum(["user-entered", "imported"]),
  nTreatment: z.string(), nControl: z.string(), eventsTreatment: z.string(), eventsControl: z.string(), meanTreatment: z.string(), meanControl: z.string(), sdTreatment: z.string(), sdControl: z.string(), estimate: z.string(), se: z.string(), lower: z.string(), upper: z.string(),
}).strict();
const legacyRowSchema = rowSchema.omit({ participantPopulation: true, sampleSource: true, unitOfAnalysis: true });
export const importSchema = z.union([
  z.object({ version: z.literal(1), rows: z.array(legacyRowSchema).min(1).max(4) }).strict(),
  z.object({ version: z.literal(2), rows: z.array(rowSchema).min(1).max(4) }).strict(),
]);
/** Imported attestations are never trusted; every imported row must be re-reviewed in the UI. */
type LegacyImportableRow = z.infer<typeof legacyRowSchema>;
type CurrentImportableRow = z.infer<typeof rowSchema>;
export type ImportableRow = LegacyImportableRow | CurrentImportableRow;
/** Normalize either import version without inferring fields absent from legacy records. */
export function normalizeImportedRow(row: ImportableRow): VerifiedRow {
  const participantPopulation = "participantPopulation" in row ? row.participantPopulation ?? "" : "";
  const sampleSource = "sampleSource" in row ? row.sampleSource ?? "" : "";
  const unitOfAnalysis = "unitOfAnalysis" in row ? row.unitOfAnalysis ?? "" : "";
  return { ...row, participantPopulation, sampleSource, unitOfAnalysis, provenance: "imported", verified: false, independent: false, compatible: false };
}
export function emptyVerifiedRow(pmid: string): VerifiedRow {
  return { pmid, outcome: "", definition: "", units: "", population: "", participantPopulation: "", sampleSource: "", unitOfAnalysis: "", intervention: "", comparator: "", followUp: "", design: "", sourceUrl: "", sourceLocation: "", sourceQuote: "", verified: false, independent: false, compatible: false, provenance: "user-entered", nTreatment: "", nControl: "", eventsTreatment: "", eventsControl: "", meanTreatment: "", meanControl: "", sdTreatment: "", sdControl: "", estimate: "", se: "", lower: "", upper: "" };
}
export function safeSourceUrl(value: string): string | null {
  try { const url = new URL(value); return url.protocol === "https:" && !url.username && !url.password ? url.href : null; } catch { return null; }
}
const z95 = jstat.jStat.normal.inv(0.975, 0, 1);
// Two-sided 97.5th percentiles for df=1..3; the workbench currently caps
// pooling at four studies, so these are the only modified-HK degrees of freedom.
const smallSampleTCritical = [Number.NaN, 12.7062047364, 4.3026527297, 3.1824463053] as const;
const number = (value: string, name: string): number => {
  if (!value.trim()) throw new Error(`${name} is missing.`);
  const n = Number(value);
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
    if (measure === "MD") {
      // Divide SDs by sqrt(n) before squaring to avoid avoidable intermediate overflow.
      const seTreatment = st / Math.sqrt(nt), seControl = sc / Math.sqrt(nc);
      return checkedEffect(mt - mc, seTreatment * seTreatment + seControl * seControl);
    }
    const combinedN = nt + nc;
    if (!Number.isSafeInteger(combinedN)) throw new Error("Combined sample size exceeds safe integer precision.");
    const df = combinedN - 2;
    if (df <= 0) throw new Error("Combined sample size must provide positive degrees of freedom.");
    // Weighted hypot avoids squaring very large finite SDs before taking the square root.
    const pooledSd = Math.hypot(Math.sqrt((nt - 1) / df) * st, Math.sqrt((nc - 1) / df) * sc);
    if (!Number.isFinite(pooledSd) || pooledSd <= 0) throw new Error("Pooled standard deviation calculation is outside the supported numeric range.");
    const d = (mt - mc) / pooledSd, J = 1 - 3 / (4 * df - 1);
    const g = J * d;
    return checkedEffect(g, 1 / nt + 1 / nc + g * g / (2 * df));
  }
  const estimate = number(row.estimate, "Effect estimate"), ratio = measure === "RR" || measure === "OR";
  if (ratio && estimate <= 0) throw new Error("Ratio estimates must be positive.");
  const y = ratio ? Math.log(estimate) : estimate;
  let se: number;
  if (row.se.trim()) se = number(row.se, ratio ? "SE of log effect" : "Effect SE");
  else {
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
// The current estimator assumes independent, parallel two-arm contrasts.
// Conservatively reject common dependent/pre-post/matched designs until
// design-specific variance handling is implemented.
const preclinicalContext = /\b(?:in[ -]?vitro|ex[ -]?vivo|organoid\w*|cell(?:ular)? culture\w*|cell lines?\b|primary cells?\b|isolated (?:human )?(?:tissue|cells?)\b|tissue explants?\b|isolated human tissues?\b|animal models?\b|preclinical\b|non[ -]?human\b|murine\b|rodents?\b|mice\b|mouse\b|rats?\b|rabbits?\b|porcine\b|canine\b|feline\b|zebrafish\b|drosophila\b|c\. ?elegans\b|hamsters?\b|guinea pigs?\b)/i;
const humanParticipantPopulation = /\b(?:human subjects?|human participants?|patients?(?!-derived\b)(?!['’]?s?\s+(?:derived|specimens?|samples?|tissues?|serum|plasma|blood|cells?|biops(?:y|ies))\b)|participants?|people|persons?|adults?|children|adolescents?|women|men|individuals|clinical population|healthy volunteers?|volunteers?|enrolled subjects?)\b/i;
const unsupportedDesign = /(?:\bcluster(?:[- ]randomi[sz]ed)?\b|\bcross[- ]?over\b|\bpaired\b|\bsplit[- ]mouth\b|\bwithin[- ]subjects?\b|\bwithin[- ]group\b|\b(?:single|one)[- ](?:arm|group)\b|\bsingle[- ]arm\b|\brepeated[- ]measures?\b|\bmulti[- ]arm\b|\bmultiple arms\b|\bmultiple treatment arms\b|\b(?:three|four|[3-9])[- ]arms?\b|\btime[- ]to[- ]event\b|\bsurvival\b|\boverlapping[- ]cohorts?\b|\bshared[- ]participants?\b|\bbefore(?:\s+and\s+|[- /]+)after\b|\bpre(?:\s+and\s+|[- /]+)post\b|\bpretest[- /]+posttest\b|\bpre[- ]test[- /]+post[- ]test\b|\bpre[- ](?:intervention|treatment|test)[- /]+post[- ](?:intervention|treatment|test)\b|\bmatched[- ](?:pairs?|case[- ]control|cohort)\b|\b(?:systematic|scoping|umbrella|narrative|literature|rapid|integrative) review\b|\bmeta[- ]analysis\b|\bclinical practice guideline\b|\bconsensus statement\b|\b(?:editorial|commentary|study protocol|research protocol)\b|\bcase reports?\b|\bcase series\b)/i
export function poolingIssues(rows: VerifiedRow[], mode: DataMode, measure: EffectMeasure, justified: boolean): string[] {
  const issues: string[] = [];
  if (rows.length < 2 || rows.length > 4 || new Set(rows.map((r) => r.pmid)).size !== rows.length) issues.push("Include 2–4 distinct selected studies.");
  if (!justified) issues.push("Record a scientific justification for the chosen pooling model.");
  for (const row of rows) {
    const prefix = `Study ${row.pmid}: `;
    for (const key of ["outcome", "definition", "units", "participantPopulation", "sampleSource", "unitOfAnalysis", "intervention", "comparator", "followUp", "design", "sourceLocation", "sourceQuote"] as const) if (!row[key].trim()) issues.push(prefix + `${key} is missing.`);
    if (!safeSourceUrl(row.sourceUrl)) issues.push(prefix + "provide an HTTPS publication/data source link.");
    if (!row.verified) issues.push(prefix + "verify numerical inputs against a full-text table, supplement, or original dataset; an abstract alone is insufficient.");
    if (!row.independent) issues.push(prefix + "confirm independent, non-overlapping groups and participants.");
    if (!row.compatible) issues.push(prefix + "confirm compatible outcomes, populations, contrasts, design and follow-up.");
    if (unsupportedDesign.test(row.design)) issues.push(prefix + "this design is not supported by the current independent parallel two-arm pooling method; use narrative comparison.");
    if (preclinicalContext.test(`${row.participantPopulation} ${row.sampleSource} ${row.design}`)) issues.push(prefix + "animal, in-vitro, ex-vivo, cell-line, organoid or other preclinical contexts cannot enter this clinical two-arm pooling workflow; analyze preclinical evidence separately.");
    if (!humanParticipantPopulation.test(row.participantPopulation)) issues.push(prefix + "identify an explicit human participant population before using the clinical two-arm pooling workflow; cell, tissue or laboratory material is not a patient population.");
    try { studyEffect(row, mode, measure); } catch (e) { issues.push(prefix + (e instanceof Error ? e.message : "Invalid numerical inputs.")); }
  }
  if (rows.length > 1) {
    for (const key of ["outcome", "definition", "intervention", "comparator", "design"] as const) if (new Set(rows.map((r) => normalized(r[key]))).size > 1) issues.push(`Harmonize ${key} across studies or use narrative comparison.`);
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