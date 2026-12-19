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
    .replace(negationPattern, " ")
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
  const atomic = decomposeClaim(claim);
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
  const atomicClaims: AtomicClaimResult[] = atomic.map((part) => {
    const target = normalize(part);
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
        claim: part, status: "INSUFFICIENT_EVIDENCE",
        supportingSources: [], contradictingSources: contradictions.map((source) => source.pmid),
        reason: "Abstract-only material cannot establish a full-text-dependent claim.",
      };
    }

    if (contradictions.length > 0) {
      contradictingExcerpts.push(...contradictions);
      supportingExcerpts.push(...support);
      return {
        claim: part, status: "CONTRADICTED",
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
          claim: part, status: "SUPPORTED",
          supportingSources: [...new Set(support.map((source) => source.pmid))],
          contradictingSources: [],
          reason: "The complete atomic sentence occurs verbatim in the cited source text.",
        };
      }
      return {
        claim: part, status: "PARTIALLY_SUPPORTED",
        supportingSources: [...new Set(support.map((source) => source.pmid))],
        contradictingSources: [],
        reason: "The claim occurs in only some of the required sources.",
      };
    }

    // Guard against a causal upgrade when the evidence only reports association.
    if (causalPattern.test(part) && usable.some((source) => associationPattern.test(source.text))) {
      return {
        claim: part, status: "UNSUPPORTED",
        supportingSources: [], contradictingSources: [],
        reason: "Causal wording is not established by association-only source language.",
      };
    }

    return {
      claim: part, status: "UNSUPPORTED",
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
