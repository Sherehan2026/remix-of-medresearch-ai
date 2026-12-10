import { z } from "zod";
import type { Study } from "./pubmed";

const studySchema = z.object({
  pmid: z.string().min(1).max(200),
  doi: z.string().max(500),
  title: z.string().trim().min(1).max(3000),
  journal: z.string().max(1000),
  year: z.string().max(20),
  pubTypes: z.array(z.string().max(200)).max(30),
  abstract: z.array(z.object({ label: z.string().max(200), text: z.string().max(30000) }).strict()).max(40),
  sourceReferences: z.array(z.object({
    provider: z.enum(["PubMed", "Europe PMC", "OpenAlex", "Crossref"]),
    identifierType: z.enum(["pmid", "pmcid", "doi", "openalex", "europepmc"]),
    identifier: z.string().min(1).max(500),
    recordUrl: z.string().url().max(2000).optional(),
  }).strict()).max(20),
  abstractSource: z.object({
    provider: z.enum(["PubMed", "Europe PMC", "OpenAlex", "Crossref"]),
    identifierType: z.enum(["pmid", "pmcid", "doi", "openalex", "europepmc"]),
    identifier: z.string().min(1).max(500),
    recordUrl: z.string().url().max(2000).optional(),
  }).strict().optional(),
  identityStatus: z.literal("unresolved").optional(),
}).strict();

export const evidenceInputSchema = z.object({
  studies: z.array(studySchema).min(2, "Select at least 2 saved studies.").max(4, "Select no more than 4 studies."),
}).strict().superRefine(({ studies }, ctx) => {
  if (studies.some((study) => study.identityStatus === "unresolved")) ctx.addIssue({ code: "custom", message: "Records with unresolved publication identity cannot be used as verified evidence." });
  for (const study of studies) {
    // A numeric PMID is only a lookup key here, not proof. The server independently
    // fetches that exact record from PubMed and verifies its title and abstract.
    if (!/^\d+$/.test(study.pmid)) {
      ctx.addIssue({ code: "custom", message: "Evidence analysis currently requires a numeric PubMed identifier that can be independently retrieved." });
    }
  }
  if (new Set(studies.map((study) => study.pmid)).size !== studies.length) {
    ctx.addIssue({ code: "custom", message: "Select distinct PubMed records." });
  }
  if (JSON.stringify(studies).length > 80000) ctx.addIssue({ code: "custom", message: "These abstracts are too long for one analysis. Select shorter records." });
});

export type EvidenceStudy = z.infer<typeof studySchema>;
export function toEvidenceStudy(s: Study): EvidenceStudy {
  return {
    pmid: s.pmid, doi: s.doi, title: s.title, journal: s.journalFull || s.journal, year: s.year,
    pubTypes: s.pubTypes, abstract: s.abstract,
    sourceReferences: s.sourceReferences ?? [],
    ...(s.abstractSource ? { abstractSource: s.abstractSource } : {}),
    ...(s.identityStatus === "unresolved" ? { identityStatus: "unresolved" as const } : {}),
  };
}

/** Compare client-selected display data with a freshly fetched PubMed record.
 * Client provenance fields are intentionally ignored: only source response data proves identity.
 */
/** Evidence analysis requires retrieved source text, not bibliographic metadata alone. */
export function hasVerifiableAbstract(study: Pick<Study, "abstract">): boolean {
  return study.abstract.some((part) => Boolean(part.text.trim()));
}

/** Require a one-to-one match between requested PMIDs and freshly retrieved PubMed records. */
export function hasExactPubMedRecordSet(requestedIds: string[], retrieved: Pick<Study, "pmid">[]): boolean {
  const requested = new Set(requestedIds);
  const returned = new Set(retrieved.map((study) => study.pmid));
  return requested.size === requestedIds.length
    && retrieved.length === requestedIds.length
    && returned.size === retrieved.length
    && requestedIds.every((id) => returned.has(id));
}

export function matchesAuthoritativePubMedStudy(candidate: EvidenceStudy, source: Study): boolean {
  const normalize = (value: string) => value.replace(/\s+/g, " ").trim();
  if (candidate.pmid !== source.pmid) return false;
  if (normalize(candidate.title).toLocaleLowerCase() !== normalize(source.title).toLocaleLowerCase()) return false;
  if (candidate.doi && source.doi && normalize(candidate.doi).toLowerCase() !== normalize(source.doi).toLowerCase()) return false;
  if (candidate.abstract.length === 0) return true;
  const candidateText = normalize(candidate.abstract.map((part) => part.text).join(" "));
  const sourceText = normalize(source.abstract.map((part) => part.text).join(" "));
  return Boolean(sourceText) && candidateText === sourceText;
}

export function toggleComparisonSelection(current: string[], pmid: string): string[] {
  if (current.includes(pmid)) return current.filter((id) => id !== pmid);
  return current.length < 4 ? [...current, pmid] : current;
}

export function retainAvailableComparisonSelections(current: string[], availableIds: Iterable<string>): string[] {
  const available = new Set(availableIds);
  return current.filter((id) => available.has(id));
}

const sourceSchema = z.object({ pmid: z.string().regex(/^\d+$/).max(20), quote: z.string().min(12).max(4000) }).strict();
const interpretationSchema = z.object({ text: z.string().trim().min(1).max(2000), sources: z.array(sourceSchema).min(1).max(8) }).strict();
export const evidenceAnalysisSchema = z.object({
  studies: z.array(z.object({
    pmid: z.string().regex(/^\d+$/).max(20),
    objective: z.string().nullable(),
    design: z.string().nullable(),
    methods: z.string().nullable(),
    population: z.string().nullable(),
    sampleSize: z.string().nullable(),
    inclusionCriteria: z.string().nullable(),
    followUp: z.string().nullable(),
    intervention: z.string().nullable(),
    comparator: z.string().nullable(),
    outcomes: z.string().nullable(),
    numericalResults: z.string().nullable(),
    effectEstimates: z.string().nullable(),
    confidenceIntervals: z.string().nullable(),
    pValues: z.string().nullable(),
    findings: z.string().nullable(),
    reportedLimitations: z.string().nullable(),
    evidenceType: z.enum(["in-vitro", "animal", "clinical", "mixed", "review", "unclear"]),
    evidenceQuote: z.string().nullable(),
  }).strict()).max(4),
  agreements: z.array(interpretationSchema).max(4),
  disagreements: z.array(interpretationSchema).max(4),
  limitations: z.array(interpretationSchema).max(4),
  clinicalImplications: z.array(interpretationSchema).max(3),
}).strict();

export type EvidenceSource = z.infer<typeof sourceSchema> & { evidenceScope: "pubmed-abstract"; quoteVerification: "normalized-text-match" };
export type EvidenceInterpretation = Omit<z.infer<typeof interpretationSchema>, "sources"> & {
  sources: EvidenceSource[];
  semanticSupport: "unverified";
  crossStudyComparability: "unverified" | "not-applicable";
};
type ParsedEvidenceAnalysis = z.infer<typeof evidenceAnalysisSchema>;
export type EvidenceAnalysis = Omit<ParsedEvidenceAnalysis, "agreements" | "disagreements" | "limitations" | "clinicalImplications"> & {
  agreements: EvidenceInterpretation[];
  disagreements: EvidenceInterpretation[];
  limitations: EvidenceInterpretation[];
  clinicalImplications: EvidenceInterpretation[];
  kind: "ai-interpretation";
  publishedEvidence: false;
};
export const evidenceLabels = { "in-vitro": "In vitro · non-clinical", animal: "Animal · non-clinical", clinical: "Clinical · human participants", mixed: "Mixed evidence", review: "Review · not a primary trial", unclear: "Evidence setting unavailable" };
export const studyFields = { objective: "Research objective", design: "Study design", population: "Population", sampleSize: "Sample size", inclusionCriteria: "Inclusion criteria", followUp: "Follow-up duration", intervention: "Intervention / exposure", comparator: "Comparator", outcomes: "Outcomes measured", methods: "Methods", numericalResults: "Numerical results", effectEstimates: "Effect estimates", confidenceIntervals: "Confidence intervals", pValues: "P-values", findings: "Key findings", reportedLimitations: "Reported limitations" } as const;

const clinicalRecommendationPattern = /\b(?:patients?|people|individuals?|clinicians?|healthcare professionals?|providers?)\b[^.!?]{0,120}\b(?:should|must|need to|ought to|are advised to|are encouraged to|are urged to|could|may|might|can)\b[^.!?]{0,120}\b(?:take|use|start|stop|receive|undergo|be treated|be prescribed|be administered|prescribe|administer|recommend|consider|avoid|discontinue|switch to|benefit from)\b|\b(?:patients?|people|individuals?)\b[^.!?]{0,100}\b(?:may|might|could|would)\s+benefit from\b|\b(?:recommend|advise|prescribe|administer)\b[^.!?]{0,100}\b(?:patients?|people|individuals?)\b|\b(?:treatment|therapy|medication|drug|intervention|procedure)\b[^.!?]{0,80}\b(?:is|are)\s+(?:recommended|indicated|required)\b|\b(?:treatment|therapy|medication|drug|intervention|procedure)\b[^.!?]{0,100}\b(?:should|must|ought to|needs to|is advised to|could|may|might)\b[^.!?]{0,80}\b(?:be\s+)?(?:offered|given|provided|administered|prescribed|used|started|stopped|avoided|considered)\b|\b(?:treatment|therapy|medication|drug|intervention|procedure)\b[^.!?]{0,80}\b(?:is|are|may be|might be|could be)\s+(?:appropriate|indicated|recommended|required|necessary)\b[^.!?]{0,80}\b(?:patients?|people|individuals?)\b|\b(?:we|authors?|this study|these findings|the findings|the evidence|results?)\b[^.!?]{0,120}\b(?:recommend(?:s)?|advise(?:s)?|support(?:s)?|favor(?:s)?|favour(?:s)?|warrant(?:s)?|urge(?:s)?)\b[^.!?]{0,120}\b(?:patients?|people|individuals?|clinicians?|healthcare professionals?|providers?|treatment|therapy|medication|drug|intervention|procedure|prescrib(?:e|ing)|use|adopt|implement)\b/i

const normalize = (text: string) => text.replace(/\s+/g, " ").trim();
function corpus(study: EvidenceStudy) {
  return [study.title, ...study.pubTypes, ...study.abstract.flatMap((p) => [p.label, p.text])].map(normalize).filter(Boolean).join("\n");
}

// Publish only extractive study details and interpretations with verifiable source excerpts.
export function validateEvidenceAnalysis(input: unknown, studies: EvidenceStudy[]): EvidenceAnalysis {
  const parsed = evidenceAnalysisSchema.parse(input);
  const sources = new Map(studies.map((s) => [s.pmid, corpus(s)]));
  const abstractParagraphs = new Map(studies.map((s) => [s.pmid, s.abstract.map((p) => normalize(p.text)).filter(Boolean)]));
  const fail = () => { throw new Error("The AI analysis could not be verified against the selected study data. No analysis has been displayed."); };
  const isVerbatimExcerpt = (text: string, quote: string) => {
    const normalized = normalize(quote);
    if (!/[\\p{L}\\p{N}]/u.test(normalized)) return false;
    let offset = text.indexOf(normalized);
    while (offset !== -1) {
      const before = offset > 0 ? text.charAt(offset - 1) : "";
      const afterIndex = offset + normalized.length;
      const after = afterIndex < text.length ? text.charAt(afterIndex) : "";
      const startsInsideWord = before !== "" && /[\\p{L}\\p{N}]/u.test(before);
      const endsInsideWord = after !== "" && /[\\p{L}\\p{N}]/u.test(after);
      if (!startsInsideWord && !endsInsideWord) return true;
      offset = text.indexOf(normalized, offset + 1);
    }
    return false;
  };
  const isQuote = (pmid: string, quote: string) => {
    const sourceText = sources.get(pmid);
    return Boolean(sourceText && isVerbatimExcerpt(sourceText, quote));
  };
  const isAbstractQuote = (pmid: string, quote: string) =>
    Boolean(abstractParagraphs.get(pmid)?.some((paragraph) => isVerbatimExcerpt(paragraph, quote)));
  if (parsed.studies.length !== studies.length || new Set(parsed.studies.map((s) => s.pmid)).size !== studies.length) fail();
  for (const study of parsed.studies) {
    if (!sources.has(study.pmid)) fail();
    for (const key of Object.keys(studyFields) as (keyof typeof studyFields)[]) {
      const quote = study[key];
      if (quote !== null && !isQuote(study.pmid, quote)) fail();
      if (quote !== null && !["objective", "design"].includes(key) && !isAbstractQuote(study.pmid, quote)) fail();
    }
    // Evidence-setting labels must be grounded in abstract text, never inferred from a title alone.
    if (study.evidenceQuote !== null && !isAbstractQuote(study.pmid, study.evidenceQuote)) fail();
    if (study.evidenceType !== "unclear" && study.evidenceQuote === null) fail();
  }
  const groups = [
    { items: parsed.agreements, max: 4, needsMultipleStudies: true },
    { items: parsed.disagreements, max: 4, needsMultipleStudies: true },
    { items: parsed.limitations, max: 4, needsMultipleStudies: false },
    { items: parsed.clinicalImplications, max: 3, needsMultipleStudies: false },
  ];
  for (const group of groups) {
    if (group.items.length > group.max) fail();
    for (const item of group.items) {
      if (!item.text.trim() || item.sources.length === 0) fail();
      const citedStudies = new Set(item.sources.map((s) => s.pmid));
      if (item.sources.some((s) => !isAbstractQuote(s.pmid, s.quote) || normalize(s.quote).length < 12)) fail();
      if (group.needsMultipleStudies && citedStudies.size < 2) fail();
      // Statistics and sample-size numbers in an interpretation must occur in its cited excerpts.
      const quotedNumbers = new Set(item.sources.flatMap((s) => s.quote.match(/\d+(?:[.,]\d+)*%?/g) ?? []));
      if ((item.text.match(/\d+(?:[.,]\d+)*%?/g) ?? []).some((n) => !quotedNumbers.has(n))) fail();
      // Enforce the same conservative safety rule in every interpretation section.
      if (clinicalRecommendationPattern.test(item.text)) fail();
    }
  }
  const annotate = (items: ParsedEvidenceAnalysis["agreements"], assessComparability: boolean): EvidenceInterpretation[] => items.map((item) => ({
    ...item,
    semanticSupport: "unverified",
    crossStudyComparability: assessComparability ? "unverified" : "not-applicable",
    sources: item.sources.map((source) => ({
      ...source,
      evidenceScope: "pubmed-abstract",
      quoteVerification: "normalized-text-match",
    })),
  }));
  return {
    ...parsed,
    agreements: annotate(parsed.agreements, true),
    disagreements: annotate(parsed.disagreements, true),
    limitations: annotate(parsed.limitations, false),
    clinicalImplications: annotate(parsed.clinicalImplications, false),
    kind: "ai-interpretation",
    publishedEvidence: false,
  };
}