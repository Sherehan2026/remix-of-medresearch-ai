export const CLAIM_VERIFICATION_STATUSES = [
  "SUPPORTED",
  "PARTIALLY_SUPPORTED",
  "CONTRADICTED",
  "UNSUPPORTED",
  "INSUFFICIENT_EVIDENCE",
] as const;

export type ClaimVerificationStatus = (typeof CLAIM_VERIFICATION_STATUSES)[number];
export type EvidenceLevel = "abstract" | "full_text";

export interface ClaimEvidenceExcerpt {
  pmid: string;
  text: string;
  evidenceLevel?: EvidenceLevel;
}

export interface AtomicClaimResult {
  claim: string;
  dimensions: AtomicClaimDimensions;
  status: ClaimVerificationStatus;
  supportingSources: string[];
  contradictingSources: string[];
  reason: string;
}

export interface ClaimVerificationResult {
  status: ClaimVerificationStatus;
  atomicClaims: AtomicClaimResult[];
  supportingExcerpts: ClaimEvidenceExcerpt[];
  contradictingExcerpts: ClaimEvidenceExcerpt[];
  limitations: string[];
}

const normalize = (value: string) => value
  .normalize("NFKC")
  .replace(/[“”]/g, '"')
  .replace(/[‘’]/g, "'")
  .replace(/\s+/g, " ")
  .trim()
  .toLocaleLowerCase();

const splitSentences = (value: string) => value
  .split(/(?<=[.!?])\s+|\n+/)
  .map((part) => part.trim())
  .filter(Boolean);

const causalPattern = /\b(cause[sd]?|caus(?:e|es|ed|al)|lead(?:s|ing)? to|result(?:s|ed|ing) in|prevent(?:s|ed|ing)|produc(?:e|es|ed)|induc(?:e|es|ed)|improv(?:e|es|ed)|reduc(?:e|es|ed)|increase[sd]?|decrease[sd]?)\b/i;
const associationPattern = /\b(associated with|correlated with|linked to|relationship between|correlation)\b/i;
const negationPattern = /\b(no|not|never|without|neither|nor|failed to|did not|does not|was not|were not|is not|are not|non-significant|nonsignificant)\b/gi;

function contradictionKey(sentence: string): string {
  return normalize(sentence)
    .replace(/\b(?:no|not|never|without|neither|nor|non-significant|nonsignificant)\b/gi, " ")
    .replace(/[^\p{L}\p{N}%‰.]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Split a compound statement into sentence-level claims. This intentionally does
 * not infer hidden clauses or rewrite paraphrases into source language.
 */
export function decomposeClaim(claim: string): string[] {
  return splitSentences(claim);
}

/** Find narrowly detectable contradictions while retaining every source excerpt.
 * This is a conservative lexical contradiction detector, not a general semantic
 * theorem prover. Ambiguous or non-matching wording is not labelled contradictory.
 */
export function detectEvidenceContradictions(
  excerpts: readonly ClaimEvidenceExcerpt[],
): Array<{ key: string; sources: ClaimEvidenceExcerpt[] }> {
  const byKey = new Map<string, { positive: ClaimEvidenceExcerpt[]; negative: ClaimEvidenceExcerpt[] }>();
  for (const excerpt of excerpts) {
    for (const sentence of splitSentences(excerpt.text)) {
      const key = contradictionKey(sentence);
      if (!key) continue;
      const entry = byKey.get(key) ?? { positive: [], negative: [] };
      const isNegative = negationPattern.test(sentence);
      negationPattern.lastIndex = 0;
      (isNegative ? entry.negative : entry.positive).push(excerpt);
      byKey.set(key, entry);
    }
  }
  return [...byKey.entries()]
    .filter(([, value]) => value.positive.length > 0 && value.negative.length > 0)
    .map(([key, value]) => ({
      key,
      sources: [...new Map([...value.positive, ...value.negative].map((source) => [source.pmid, source])).values()],
    }));
}

export function verifyClaimAgainstEvidence(
  claim: string,
  excerpts: readonly ClaimEvidenceExcerpt[],
  options: { requireAllSources?: boolean; requiredEvidenceLevel?: EvidenceLevel } = {},
): ClaimVerificationResult {
  const atomic = decomposeAtomicClaims(claim);
  const limitations: string[] = [];
  if (atomic.length === 0 || excerpts.length === 0 || excerpts.every((item) => !item.text.trim())) {
    return {
      status: "INSUFFICIENT_EVIDENCE",
      atomicClaims: [],
      supportingExcerpts: [],
      contradictingExcerpts: [],
      limitations: ["No usable source text was supplied."],
    };
  }

  const usable = excerpts.filter((item) => item.text.trim());
  const supportingExcerpts: ClaimEvidenceExcerpt[] = [];
  const contradictingExcerpts: ClaimEvidenceExcerpt[] = [];
  const atomicClaims: AtomicClaimResult[] = atomic.map((dimensions) => {
    const part = dimensions.text;
    const target = normalize(part);
    if (dimensions.atomicity === "compound_or_ambiguous") {
      limitations.push("A sentence contains coordinated or ambiguous clauses that require separate claim boundaries; no combined verification was attempted.");
      return {
        claim: part, dimensions, status: "INSUFFICIENT_EVIDENCE",
        supportingSources: [], contradictingSources: [],
        reason: "The sentence contains multiple coordinated propositions and cannot be certified as one atomic claim.",
      };
    }
    const support = usable.filter((source) =>
      splitSentences(source.text).some((sentence) => normalize(sentence) === target),
    );
    const targetKey = contradictionKey(part);
    const contradictions = usable.filter((source) =>
      splitSentences(source.text).some((sentence) =>
        contradictionKey(sentence) === targetKey
        && normalize(sentence) !== target,
      ),
    );

    if (options.requiredEvidenceLevel === "full_text"
      && usable.some((source) => source.evidenceLevel !== "full_text")) {
      limitations.push("The claim requires full-text evidence, but at least one supplied source is abstract-only.");
      return {
        claim: part, dimensions, status: "INSUFFICIENT_EVIDENCE",
        supportingSources: [], contradictingSources: contradictions.map((source) => source.pmid),
        reason: "Abstract-only material cannot establish a full-text-dependent claim.",
      };
    }

    if (contradictions.length > 0) {
      contradictingExcerpts.push(...contradictions);
      supportingExcerpts.push(...support);
      return {
        claim: part, dimensions, status: "CONTRADICTED",
        supportingSources: [...new Set(support.map((source) => source.pmid))],
        contradictingSources: [...new Set(contradictions.map((source) => source.pmid))],
        reason: "The retrieved evidence contains both supporting and/or opposite-polarity source statements; the conflict is preserved rather than averaged away.",
      };
    }

    if (support.length > 0) {
      supportingExcerpts.push(...support);
      const allRequired = options.requireAllSources
        ? usable.every((source) => support.some((matched) => matched.pmid === source.pmid))
        : true;
      if (allRequired) {
        return {
          claim: part, dimensions, status: "SUPPORTED",
          supportingSources: [...new Set(support.map((source) => source.pmid))],
          contradictingSources: [],
          reason: "The complete atomic sentence occurs verbatim in the cited source text.",
        };
      }
      return {
        claim: part, dimensions, status: "PARTIALLY_SUPPORTED",
        supportingSources: [...new Set(support.map((source) => source.pmid))],
        contradictingSources: [],
        reason: "The claim occurs in only some of the required sources.",
      };
    }

    // Guard against a causal upgrade when the evidence only reports association.
    if (causalPattern.test(part) && usable.some((source) => associationPattern.test(source.text))) {
      return {
        claim: part, dimensions, status: "UNSUPPORTED",
        supportingSources: [], contradictingSources: [],
        reason: "Causal wording is not established by association-only source language.",
      };
    }

    return {
      claim: part, dimensions, status: "UNSUPPORTED",
      supportingSources: [], contradictingSources: [],
      reason: "No complete verbatim source sentence supports this atomic claim.",
    };
  });

  const statuses = atomicClaims.map((item) => item.status);
  const status: ClaimVerificationStatus = statuses.includes("CONTRADICTED")
    ? "CONTRADICTED"
    : statuses.every((item) => item === "SUPPORTED")
      ? "SUPPORTED"
      : statuses.some((item) => item === "INSUFFICIENT_EVIDENCE")
        ? "INSUFFICIENT_EVIDENCE"
        : statuses.some((item) => item === "SUPPORTED" || item === "PARTIALLY_SUPPORTED")
          ? "PARTIALLY_SUPPORTED"
          : "UNSUPPORTED";

  return {
    status,
    atomicClaims,
    supportingExcerpts: [...new Map(supportingExcerpts.map((item) => [item.pmid, item])).values()],
    contradictingExcerpts: [...new Map(contradictingExcerpts.map((item) => [item.pmid, item])).values()],
    limitations: [...new Set(limitations)],
  };
}


/* ATOMIC_FACT_EXTRACTION_V1 */
/**
 * Deterministic, deliberately conservative fact extraction.
 * A null field means "not explicitly extractable from this wording", not absence.
 * These patterns do not establish truth or semantic entailment; they expose
 * candidate dimensions for independent checks and human audit.
 */
export interface AtomicClaimDimensions {
  text: string;
  atomicity: "atomic_candidate" | "compound_or_ambiguous";
  population: string | null;
  interventionOrExposure: string | null;
  comparator: string | null;
  /** Legacy classification label; the clinical outcome name is separate. */
  outcome: string | null;
  outcomeClassification: "primary" | "secondary" | null;
  outcomeName: string | null;
  studyDesign: string | null;
  sampleSize: string | null;
  followUpDuration: string | null;
  effectSize: string | null;
  confidenceInterval: string | null;
  pValue: string | null;
  directionOfEffect: "increase" | "decrease" | "no_difference" | "mixed_or_unclear" | null;
  causalLanguage: string | null;
  clinicalContext: string | null;
}

const firstMatchText = (text: string, patterns: readonly RegExp[]): string | null => {
  for (const pattern of patterns) {
    const match = pattern.exec(text);
    if (match) return match[0].trim();
  }
  return null;
};

const firstCapture = (text: string, patterns: readonly RegExp[]): string | null => {
  for (const pattern of patterns) {
    const match = pattern.exec(text);
    if (match?.[1]) return match[1].trim();
  }
  return null;
};

const explicitPopulation = /\b(?:among|in)\s+((?:(?:adult|older|elderly|pediatric|paediatric|child|children|infant|neonatal|pregnant|female|male|human|patients?|participants?|subjects?|volunteers?|people|individuals?)\b[^,;.!?]{0,90}))/i;
const explicitIntervention = /\b(?:exposed to|receiving|treated with|randomi[sz]ed to|assigned to|administered|underwent|use of|taking)\s+([^,;.!?]{1,100}?)(?=\s+\b(?:compared with|versus|vs\.?|relative to)\b|[,;.!?]|$)/i;
const explicitComparator = /\b(?:compared with|versus|vs\.?|relative to)\s+([^,;.!?]{1,100})/i;
const explicitOutcome = /\b(?:(primary|secondary)\s+)?(?:outcome|endpoint)\s+(?:was|of|:)?\s*([^,;.!?]{1,100})|\b((?:incidence|prevalence|mortality|survival|recurrence|relapse|pain|infection|hospitali[sz]ation|adverse events?|complications?))\b/i;
const studyDesignPatterns = [
  /\b(randomi[sz]ed controlled trial|randomi[sz]ed clinical trial|RCT)\b/i,
  /\b(systematic review|meta-analysis|scoping review)\b/i,
  /\b(prospective cohort|retrospective cohort|cohort study)\b/i,
  /\b(case-control study|cross-sectional study|case series|case report)\b/i,
  /\b(in vitro|ex vivo|animal study|experimental study)\b/i,
] as const;
const sampleSizePatterns = [
  /\b(?:sample size|total\s+n|n)\s*[=:]\s*(\d{1,9})\b/i,
  /\b(\d{1,9})\s+(?:patients?|participants?|subjects?|volunteers?|individuals?)\b/i,
] as const;
const followUpPatterns = [
  /\b(?:median\s+)?follow[- ]up\s+(?:of\s+)?([^,;.!?]{1,60})/i,
  /\bfollowed\s+(?:(?:them|patients?|participants?|subjects?)\s+)?(?:for|up for)\s+([^,;.!?]{1,60})/i,
] as const;
const effectSizePatterns = [
  /\b((?:odds ratio|risk ratio|relative risk|hazard ratio|mean difference|standardized mean difference|OR|RR|HR|MD|SMD)(?:\s+(?:was|is|were|are))?\s*(?:of|=|:)?\s*[-+−]?\d+(?:[.,]\d+)?)/i,
] as const;
const confidenceIntervalPatterns = [
  /\b((?:95\s*%?\s*)?(?:confidence interval|CI)\s*(?:of|=|:)?\s*[-+−]?\d+(?:[.,]\d+)?\s*(?:to|–|—|-)\s*[-+−]?\d+(?:[.,]\d+)?)/i,
  /\b(95\s*%\s*CI\s*[:=]?\s*[-+−]?\d+(?:[.,]\d+)?\s*(?:to|–|—|-)\s*[-+−]?\d+(?:[.,]\d+)?)/i,
] as const;
const pValuePatterns = [
  /\b(p\s*[<=>]\s*0?\.\d+(?:\s*[-–]\s*0?\.\d+)?)/i,
  /\b(p[- ]value\s*(?:of|=|:|<|>)?\s*0?\.\d+)/i,
] as const;

function directionOf(text: string): AtomicClaimDimensions["directionOfEffect"] {
  const value = normalize(text);
  const increase = /\b(increased?|higher|greater|elevated|worsened?)\b/i.test(value);
  const decrease = /\b(decreased?|lower|reduced?|lesser|improved?)\b/i.test(value);
  const noDifference = /\b(no significant difference|no difference|similar|comparable|unchanged|not different)\b/i.test(value);
  if ((increase && decrease) || ((increase || decrease) && noDifference)) return "mixed_or_unclear";
  if (increase) return "increase";
  if (decrease) return "decrease";
  if (noDifference) return "no_difference";
  return null;
}

/** Sentence-level units with explicit dimensions. Coordinated claims are flagged,
 * not silently rewritten into claims whose omitted subject could be misassigned.
 */
export function decomposeAtomicClaims(claim: string): AtomicClaimDimensions[] {
  return splitSentences(claim).map((text) => {
    const coordinated = /\b(?:and|but|whereas|while)\b/i.test(text);
    const population = firstCapture(text, [explicitPopulation]);
    const interventionOrExposure = firstCapture(text, [explicitIntervention]);
    const comparator = firstCapture(text, [explicitComparator]);
    const outcomeMatch = explicitOutcome.exec(text);
    const outcomeClassification = outcomeMatch?.[1]?.toLowerCase() === "primary"
      ? "primary"
      : outcomeMatch?.[1]?.toLowerCase() === "secondary" ? "secondary" : null;
    const extractedOutcomeName = outcomeMatch?.[2]?.trim() || outcomeMatch?.[3]?.trim() || null;
    const outcomeName = extractedOutcomeName?.toLocaleLowerCase() ?? null;
    const outcome = outcomeClassification ? `${outcomeClassification} outcome` : null;
    const studyDesign = firstCapture(text, studyDesignPatterns);
    const sampleSize = firstCapture(text, sampleSizePatterns);
    const followUpDuration = firstCapture(text, followUpPatterns);
    const effectSize = firstMatchText(text, effectSizePatterns);
    const confidenceInterval = firstMatchText(text, confidenceIntervalPatterns);
    const pValue = firstMatchText(text, pValuePatterns);
    const causalLanguage = firstCapture(text, [
      /\b(caused|causes|causing|causal|led to|leads to|resulted in|results in|prevented|prevents)\b/i,
    ]);
    const clinicalContext = firstCapture(text, [
      /\b(in clinical practice|clinical setting|hospitalized patients|outpatient setting|primary care setting|intensive care unit)\b/i,
    ]);
    return {
      text,
      atomicity: coordinated ? "compound_or_ambiguous" : "atomic_candidate",
      population,
      interventionOrExposure,
      comparator,
      outcome,
      outcomeClassification,
      outcomeName,
      studyDesign,
      sampleSize,
      followUpDuration,
      effectSize,
      confidenceInterval,
      pValue,
      directionOfEffect: directionOf(text),
      causalLanguage,
      clinicalContext,
    };
  });
}

export type NumericEffectMeasure = "RR" | "OR" | "HR" | "MD" | "SMD";

export interface NumericClaimToken {
  raw: string;
  canonicalValue: string;
  unit: string;
  context: "sample_size" | "p_value" | "confidence_interval" | "effect_size" | "percentage" | "duration" | "generic";
  effectMeasure: NumericEffectMeasure | null;
}

export interface NumericIntegrityResult {
  valid: boolean;
  claimNumbers: NumericClaimToken[];
  sourceNumbers: NumericClaimToken[];
  unsupportedNumbers: NumericClaimToken[];
  reason: string;
}

const numericPattern = /(?<![\p{L}\p{N}_])[-+−]?\d+(?:[.,]\d+)*(?:[eE][-+]?\d+)?\s*(?:%|‰|mg\/L|g\/L|mmol\/L|µmol\/L|μmol\/L|mg|g|kg|mm|cm|mL|L|days?|weeks?|months?|years?)?/giu;

function canonicalNumericValue(raw: string): string {
  const normalized = raw.replace(/−/g, "-").replace(/\s+/g, "").replace(/,/g, ".");
  const match = normalized.match(/^([-+]?)(\d+(?:\.\d+)?)(.*)$/);
  if (!match) return normalized;
  const sign = match[1] === "-" ? "-" : "";
  const number = Number(match[2]);
  return `${sign}${Number.isFinite(number) ? number.toString() : match[2]}${match[3]}`;
}

type NumericContextKind = Exclude<NumericClaimToken["context"], "generic">;

const numericContextMarkers: Array<[RegExp, NumericContextKind]> = [
  [/\b(?:sample size|participants?|patients?|subjects?|enrolled|randomi[sz]ed)\b|\bn\s*[=:]/gi, "sample_size"],
  [/\b(?:p\s*[- ]?value)\b|\bp\s*[<=>]/gi, "p_value"],
  [/\b(?:confidence interval|CI|lower bound|upper bound)\b/gi, "confidence_interval"],
  [/\b(?:standardized mean difference|SMD|mean difference|MD|hazard ratio|HR|odds ratio|OR|risk ratio|relative risk|RR)\b/gi, "effect_size"],
  [/\b(?:follow[- ]?up|days?|weeks?|months?|years?|hours?)\b/gi, "duration"],
];

function numericClauseBounds(text: string, index: number, raw: string): { start: number; end: number } {
  const tokenEnd = index + raw.length;
  const boundaries = /[;!?]|\n|(?<!\d)\.(?!\d)/g;
  let start = 0;
  let end = text.length;
  for (const match of text.matchAll(boundaries)) {
    const boundary = match.index ?? 0;
    if (boundary < index) start = boundary + match[0].length;
    else if (boundary >= tokenEnd) { end = boundary; break; }
  }
  return { start, end };
}

function markerMatches(
  text: string,
  start: number,
  end: number,
  pattern: RegExp,
): Array<{ start: number; end: number; text: string }> {
  // RegExp instances with the global flag retain lastIndex between calls.
  // Reset before matchAll so repeated token scans always inspect the full clause.
  pattern.lastIndex = 0;
  const local = text.slice(start, end);
  return [...local.matchAll(pattern)].map((match) => {
    const markerStart = start + (match.index ?? 0);
    return { start: markerStart, end: markerStart + match[0].length, text: match[0] };
  });
}

function nearestNumericContext(
  text: string,
  index: number,
  raw: string,
): NumericContextKind | null {
  const { start, end } = numericClauseBounds(text, index, raw);
  const tokenEnd = index + raw.length;
  const candidates: Array<{ context: NumericContextKind; distance: number }> = [];
  for (const [pattern, context] of numericContextMarkers) {
    for (const marker of markerMatches(text, start, end, pattern)) {
      const distance = marker.end <= index ? index - marker.end
        : marker.start >= tokenEnd ? marker.start - tokenEnd : 0;
      candidates.push({ context, distance });
    }
  }
  candidates.sort((left, right) => left.distance - right.distance);
  if (candidates.length === 0) return null;
  const nearest = candidates.filter((item) => item.distance === candidates[0]!.distance);
  const contexts = new Set(nearest.map((item) => item.context));
  return contexts.size === 1 ? nearest[0]!.context : null;
}

function numericEffectMeasure(text: string, index: number, raw: string): NumericEffectMeasure | null {
  if (numericContext(text, index, raw) !== "effect_size") return null;
  const measures: Array<[RegExp, NumericEffectMeasure]> = [
    [/\b(?:standardized mean difference|SMD)\b/gi, "SMD"],
    [/\b(?:mean difference|MD)\b/gi, "MD"],
    [/\b(?:hazard ratio|HR)\b/gi, "HR"],
    [/\b(?:odds ratio|OR)\b/gi, "OR"],
    [/\b(?:risk ratio|relative risk|RR)\b/gi, "RR"],
  ];
  const { start, end } = numericClauseBounds(text, index, raw);
  const tokenEnd = index + raw.length;
  const candidates: Array<{ measure: NumericEffectMeasure; distance: number }> = [];
  for (const [pattern, measure] of measures) {
    for (const marker of markerMatches(text, start, end, pattern)) {
      const distance = marker.end <= index ? index - marker.end
        : marker.start >= tokenEnd ? marker.start - tokenEnd : 0;
      candidates.push({ measure, distance });
    }
  }
  candidates.sort((left, right) => left.distance - right.distance);
  if (candidates.length === 0) return null;
  const nearest = candidates.filter((item) => item.distance === candidates[0]!.distance);
  const found = new Set(nearest.map((item) => item.measure));
  if (found.size === 1) return nearest[0]!.measure;

  // Prefer an explicit preceding label when it ties with a following label,
  // as in "MD was -2.4 and SMD was -0.6". Multiple preceding labels remain ambiguous.
  const precedingMeasures = new Set<NumericEffectMeasure>();
  for (const [pattern, measure] of measures) {
    if (markerMatches(text, start, end, pattern).some((marker) => marker.end <= index
      && nearest.some((item) => item.measure === measure))) {
      precedingMeasures.add(measure);
    }
  }
  return precedingMeasures.size === 1 ? [...precedingMeasures][0]! : null;
}

function numericContext(text: string, index: number, raw: string): NumericClaimToken["context"] {
  if (/%|‰/.test(raw)) return "percentage";
  return nearestNumericContext(text, index, raw) ?? "generic";
}

export function extractNumericClaimTokens(text: string): NumericClaimToken[] {
  const tokens: NumericClaimToken[] = [];
  for (const match of text.matchAll(numericPattern)) {
    const raw = match[0].trim();
    const index = match.index ?? 0;
    const unit = raw.match(/(?:%|‰|mg\/L|g\/L|mmol\/L|µmol\/L|μmol\/L|mg|g|kg|mm|cm|mL|L|days?|weeks?|months?|years?)$/i)?.[0] ?? "";
    tokens.push({
      raw,
      canonicalValue: canonicalNumericValue(raw),
      unit: unit.toLowerCase(),
      context: numericContext(text, index, raw),
      effectMeasure: numericEffectMeasure(text, index, raw),
    });
  }
  return tokens;
}

/** A reported number is not transferable merely because the same digits occur
 * somewhere else in an excerpt: unit and detectable statistical context matter.
 * This is a conservative consistency gate, not a parser for every journal format.
 */
export function verifyClaimNumericalIntegrity(
  claim: string,
  excerpts: readonly ClaimEvidenceExcerpt[],
): NumericIntegrityResult {
  const claimNumbers = extractNumericClaimTokens(claim);
  const sources = excerpts.map((excerpt) => ({
    excerpt,
    numbers: extractNumericClaimTokens(excerpt.text),
  }));
  const sourceNumbers = sources.flatMap((source) => source.numbers);
  const matches = (claimed: NumericClaimToken, reported: NumericClaimToken) =>
    reported.canonicalValue === claimed.canonicalValue
    && reported.unit === claimed.unit
    && (claimed.context === "generic" || reported.context === claimed.context)
    && (claimed.effectMeasure === null || reported.effectMeasure === claimed.effectMeasure);
  const unsupportedNumbers = claimNumbers.filter((claimed) =>
    !sources.some((source) => source.numbers.some((reported) => matches(claimed, reported))),
  );
  // A multi-number statement must be traceable to one source excerpt. Values
  // spread across different studies cannot be assembled into a synthetic result.
  const coLocatedInOneSource = claimNumbers.length === 0
    || sources.some((source) => claimNumbers.every((claimed) =>
      source.numbers.some((reported) => matches(claimed, reported)),
    ));
  return {
    valid: unsupportedNumbers.length === 0 && coLocatedInOneSource,
    claimNumbers,
    sourceNumbers,
    unsupportedNumbers,
    reason: unsupportedNumbers.length > 0
      ? "One or more numeric tokens are absent or context-, unit-, or effect-measure-mismatched in the cited excerpts; the claim must not be promoted."
      : !coLocatedInOneSource
        ? "The numeric values are distributed across different source excerpts; no single study excerpt supports the complete numerical statement."
        : "Every numeric token, unit, and explicit effect measure is traceable within one cited source excerpt.",
  };
}
