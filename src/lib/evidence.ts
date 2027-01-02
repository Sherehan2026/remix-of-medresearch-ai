import { z } from "zod";
import { verifyClaimAgainstEvidence, verifyClaimNumericalIntegrity } from "./claim-evidence-engine";
import { verifiedStudyAbstractSourceUrl, type Study } from "./pubmed";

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
    if (!/^[1-9]\d*$/.test(study.pmid)) {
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

/**
 * Return only independently retrieved PubMed records that exactly verify the
 * selected candidates. A null result is a hard stop before any AI provider call.
 */
export function verifiedEvidenceStudiesFromPubMed(
  candidates: readonly EvidenceStudy[],
  authoritative: readonly Study[],
): EvidenceStudy[] | null {
  const ids = candidates.map((study) => study.pmid);
  if (ids.some((id) => !/^[1-9]\d*$/.test(id)) || new Set(ids).size !== ids.length) return null;

  const byPmid = new Map(authoritative.map((study) => [study.pmid, study]));
  if (byPmid.size !== candidates.length || authoritative.length !== candidates.length) return null;

  const verified = candidates.every((candidate) => {
    const source = byPmid.get(candidate.pmid);
    // Client flags are untrusted; the independently fetched PubMed record is authoritative.
    return Boolean(source && source.editorialStatusChecked === true && !(source.editorialFlags?.length) && hasVerifiableAbstract(source) && verifiedStudyAbstractSourceUrl(source) && matchesAuthoritativePubMedStudy(candidate, source));
  });
  return verified ? authoritative.map(toEvidenceStudy) : null;
}

/** Compare client-selected display data with a freshly fetched PubMed record.
 * Client provenance fields are intentionally ignored: only source response data proves identity.
 */
/** Evidence analysis requires retrieved source text, not bibliographic metadata alone. */
export function hasVerifiableAbstract(study: Pick<Study, "abstract">): boolean {
  return study.abstract.some((part) => Boolean(part.text.trim()));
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

const sourceSchema = z.object({ pmid: z.string(), quote: z.string() }).strict();
const limitationSourceSchema = z.object({ pmid: z.string(), quote: z.string().optional() }).strict();
const interpretationSchema = z.object({ text: z.string(), sources: z.array(sourceSchema) }).strict();
const limitationSchema = z.object({
  kind: z.enum(["reported", "not_reported_in_abstract", "ai_appraisal"]),
  text: z.string(),
  sources: z.array(limitationSourceSchema),
}).strict();
export const evidenceAnalysisSchema = z.object({
  studies: z.array(z.object({
    pmid: z.string(),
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
  }).strict()),
  agreements: z.array(interpretationSchema),
  disagreements: z.array(interpretationSchema),
  limitations: z.array(limitationSchema),
  clinicalImplications: z.array(interpretationSchema),
}).strict();

export type EvidenceAnalysis = z.infer<typeof evidenceAnalysisSchema> & { kind: "ai-interpretation"; publishedEvidence: false };
export type EvidenceInterpretation = z.infer<typeof interpretationSchema>;
export type EvidenceLimitation = z.infer<typeof limitationSchema>;
export const evidenceLabels = { "in-vitro": "In vitro · non-clinical", animal: "Animal · non-clinical", clinical: "Clinical · human participants", mixed: "Mixed evidence", review: "Review · not a primary trial", unclear: "Evidence setting unavailable" };
export const studyFields = { objective: "Research objective", design: "Study design", population: "Population", sampleSize: "Sample size", inclusionCriteria: "Inclusion criteria", followUp: "Follow-up duration", intervention: "Intervention / exposure", comparator: "Comparator", outcomes: "Outcomes measured", methods: "Methods", numericalResults: "Numerical results", effectEstimates: "Effect estimates", confidenceIntervals: "Confidence intervals", pValues: "P-values", findings: "Key findings", reportedLimitations: "Limitations reported verbatim in abstract" } as const;

const normalize = (text: string) => text.replace(/\s+/g, " ").trim();

function evidenceTypeSupported(study: EvidenceStudy, type: z.infer<typeof evidenceAnalysisSchema>["studies"][number]["evidenceType"], quote: string): boolean {
  const text = normalize(quote).toLowerCase();
  const inVitro = /\b(?:(?:in[ -]?vitro|ex[ -]?vivo)\s+(?:experiments?|stud(?:y|ies))\s+(?:(?:was|were)\s+)?(?:conducted|performed|carried\s+out)|(?:cells?|cell lines?|tissues?)\s+(?:(?:was|were)\s+)?(?:cultured|isolated|exposed|treated|incubated)|cultured\s+(?:human\s+)?cells?\s+(?:were\s+)?(?:exposed|treated|incubated))\b/.test(text);
  const animal = /\b(?:(?:animals?|mice|mouse|rats?|murine|rabbits?|dogs?|pigs?|swine|zebrafish|nonhuman primates?)\s+(?:(?:was|were)\s+)?(?:used|studied|enrolled|assigned|treated|administered|exposed|randomi[sz]ed|randomly\s+assigned|injected|fed|monitored)|(?:animal|mouse|mice|rat|rats|murine|rabbit|rabbits|dog|dogs|pig|pigs|swine|zebrafish|nonhuman primate)\s+(?:models?\s+)?(?:(?:was|were)\s+)?(?:used|studied|treated|administered|exposed|randomi[sz]ed))\b/.test(text);
  const humanClinicalSignal = /\b(?:(?:this|the)\s+clinical trial\s+(?:enrolled|recruited|randomi[sz]ed|included)|we\s+conducted\s+(?:a\s+)?clinical trial|human participants?\s+(?:were\s+)?(?:enrolled|recruited|randomi[sz]ed|randomly\s+assigned|assigned|treated)|human subjects?\s+(?:were\s+)?(?:enrolled|recruited|randomi[sz]ed|randomly\s+assigned|assigned|treated)|(?:patients?|adults?|children|volunteers?)\s+(?:(?:was|were)\s+)?(?:enrolled|recruited|randomi[sz]ed|assigned|allocated|received|underwent|treated)|(?:patients?|adults?|children|volunteers?)\s+(?:(?:was|were)\s+)?randomly\s+assigned|enrolled\s+(?:\d+\s+)?(?:patients|participants|adults|children|volunteers|subjects))\b/.test(text);
  // Randomization alone does not establish a human study; require an explicit human/participant signal.
  const clinical = humanClinicalSignal && !animal && !inVitro;
  const publicationTypeIdentifiesReview = study.pubTypes.some((publicationType) => /\b(?:systematic review|meta[ -]?analysis|review)\b/i.test(publicationType));
  const abstractIdentifiesReview = /\b(?:(?:this|the)\s+(?:systematic|scoping)\s+review\s+(?:aimed|sought|evaluated|examined|assessed|included|identified|synthesized|synthesised)|(?:systematic|scoping)\s+review\s+(?:was\s+)?(?:conducted|performed|undertaken)|we\s+(?:conducted|performed|undertook)\s+(?:a\s+)?(?:systematic|scoping)\s+review|(?:this|the)\s+meta[ -]?analysis\s+(?:aimed|evaluated|examined|assessed|included|identified)|meta[ -]?analysis\s+(?:was\s+)?(?:conducted|performed|undertaken)|we\s+(?:conducted|performed)\s+(?:a\s+)?meta[ -]?analysis)\b/.test(text);
  const review = publicationTypeIdentifiesReview && abstractIdentifiesReview;
  // Conflicting animal and laboratory signals in one excerpt do not establish a single setting.
  // Reject both labels rather than guessing which component defines the study.
  switch (type) {
    case "in-vitro": return inVitro && !animal && !humanClinicalSignal;
    case "animal": return animal && !inVitro && !humanClinicalSignal;
    case "clinical": return clinical && !inVitro && !animal;
    // A single abstract excerpt containing multiple domain terms does not prove a mixed-design study.
    // Keep this classification unavailable until distinct study components can be verified independently.
    case "mixed": return false;
    case "review": return review;
    case "unclear": return true;
  }
}

// Keep each published field as a separate quote boundary. Joining title,
// publication types and abstract paragraphs could validate a synthetic
// quotation assembled across unrelated source fields.
function permittedStudyQuote(study: EvidenceStudy, field: keyof typeof studyFields, quote: string): boolean {
  const normalizedQuote = normalize(quote);
  if (!normalizedQuote) return false;
  // All analytical fields, including objective and design, must be supported
  // by the abstract itself. Titles and publication-type metadata are not methods evidence.
  const permittedTexts = study.abstract.map((paragraph) => paragraph.text);
  return permittedTexts.some((text) => {
    const normalizedText = normalize(text);
    return Boolean(normalizedText && normalizedText.includes(normalizedQuote));
  });
}

// A literal source match is necessary but not sufficient: require a field-specific
// signal so an unrelated sentence cannot be relabeled as a sample size, follow-up,
// effect estimate, confidence interval, or p-value.
function studyFieldHasRelevantSignal(field: keyof typeof studyFields, quote: string): boolean {
  const text = normalize(quote).toLowerCase();
  const signals: Partial<Record<keyof typeof studyFields, RegExp>> = {
    objective: /\b(?:aim(?:ed)?|objective|purpose|sought\s+to|designed\s+to|investigat(?:e|ed|ing)|evaluat(?:e|ed|ing)|examin(?:e|ed|ing)|assess(?:ed|ing)\s+(?:the\s+)?(?:effect|efficacy|safety|impact|association|relationship))\b/i,
    design: /\b(?:randomi[sz]ed\s+(?:controlled\s+)?trial|controlled\s+trial|cohort\s+study|case[ -]?control\s+study|cross[ -]?sectional\s+study|observational\s+study|prospective\s+study|retrospective\s+study|case\s+series|case\s+report|systematic\s+review|meta[ -]?analysis|qualitative\s+study|pilot\s+study|in[ -]?vitro\s+(?:study|experiment))\b/i,
    methods: /\b(?:methods?\b|participants?\s+(?:were|received|underwent|completed)|patients?\s+(?:were|received|underwent)|data\s+(?:were|was)\s+(?:collected|analy[sz]ed)|we\s+(?:conducted|performed|recruited|measured)|samples?\s+(?:were|was)\s+(?:collected|prepared|analy[sz]ed)|randomly\s+assigned|allocated\s+to|measured\s+using|interviews?\s+were\s+conducted)\b/i,
    population: /\b(?:\d+\s+(?:patients?|participants?|adults?|children|subjects?|volunteers?|women|men|mice|rats?)|patients?\s+with\s+[a-z]|participants?\s+with\s+[a-z]|adults?\s+with\s+[a-z]|children\s+with\s+[a-z]|healthy\s+(?:adults?|volunteers?|participants?)|population\s+(?:included|consisted)|participants?\s+(?:included|consisted)|patients?\s+(?:included|consisted)|aged?\s+\d+\s*(?:-|to)\s*\d+)\b/i,
    findings: /\b(?:results?\s+(?:showed|indicated|demonstrated|revealed)|findings?\s+(?:showed|indicated|suggested)|(?:scores?|rates?|risks?|incidence|mortality|outcomes?|responses?|levels?|means?|medians?|proportions?|percentages?)\s+(?:were?\s+)?(?:significantly\s+)?(?:higher|lower|greater|less|increased|decreased|improved|reduced)|(?:was|were|had)\s+(?:a\s+)?(?:significantly\s+)?(?:higher|lower|greater|less)|no\s+significant\s+difference|statistically\s+significant|associated\s+with|there\s+was\s+(?:a\s+)?(?:significant|higher|lower))\b/i,
    sampleSize: /(?:\b(?:sample size|sample|n)\s*[:=]?\s*\d+\b|\b(?:enrolled|included|recruited|randomi[sz]ed|among)\s+(?:a total of\s+)?\d+\b|\b\d+\s+(?:patients?|participants?|adults?|children|subjects?|volunteers?)\b)/i,
    inclusionCriteria: /\b(?:eligible\s+(?:patients?|participants?|subjects?)\s+(?:were|included)|eligibility\s+criteria|inclusion\s+criteria|exclusion\s+criteria|met\s+the\s+(?:inclusion|eligibility)\s+criteria|excluded\s+(?:if|when|for)\b|aged?\s+\d+\s*(?:-|to)\s*\d+\s+years?)\b/i,
    followUp: /\b(?:follow[ -]?up\s+(?:was|of|duration\s+(?:was|:))\s*\d+(?:\.\d+)?\s*(?:months?|weeks?|days?|years?)|(?:median|mean)\s+follow[ -]?up\s+(?:was|of)\s*\d+(?:\.\d+)?\s*(?:months?|weeks?|days?|years?)|followed\s+(?:for|until)\s+\d+(?:\.\d+)?\s*(?:months?|weeks?|days?|years?)|assessed\s+at\s+\d+\s+(?:months?|weeks?|days?|years?))\b/i,
    intervention: /\b(?:intervention\s+(?:group|arm|consisted|included|was|were)|administered\s+(?:\w+\s+){0,3}(?:at|for|to)|treated\s+with|received\s+(?:the\s+)?(?:intervention|treatment|therapy|placebo|\d+(?:\.\d+)?\s*(?:mg|mcg|g|ml|units?))|assigned\s+to\s+(?:the\s+)?(?:intervention|treatment|therapy)|dose\s+of\s+\d+(?:\.\d+)?\s*(?:mg|mcg|g|ml|units?))\b/i,
    comparator: /\b(?:comparator\s+(?:group|arm)|control\s+(?:group|arm)|placebo\s+(?:group|arm)|received\s+placebo|assigned\s+to\s+placebo|usual\s+care|standard\s+care|compared\s+with|compared\s+to|versus|\bvs\.?\b)\b/i,
    outcomes: /\b(?:primary\s+outcome|secondary\s+outcome|primary\s+endpoint|secondary\s+endpoint|outcomes?\s+(?:were|was)\s+(?:measured|assessed|evaluated|defined)|outcomes?\s+included|endpoint\s+(?:was|were|included)|measured\s+(?:the\s+)?(?:primary|secondary)\s+outcome)\b/i,
    numericalResults: /(?:\b(?:mean|median|difference|ratio|risk|rate|odds|hazard|incidence|prevalence|score|percentage|proportion)\b[^.;]{0,45}[-+−]?\d+(?:[.,]\d+)?|[-+−]?\d+(?:[.,]\d+)?[^.;]{0,30}\b(?:points?|percent|%|patients?|participants?|events?|cases?)\b)/i,
    effectEstimates: /\b(?:mean difference|odds ratio|risk ratio|hazard ratio|relative risk|absolute risk|regression coefficient|effect estimate)\b\s*(?:(?:was|is|of)\s*|[:=]\s*)[-+−]?\d+(?:[.,]\d+)?/i,
    confidenceIntervals: /\b(?:confidence interval|\bci\b)\b[^.;]{0,45}[-+−]?\d+(?:[.,]\d+)?\s*(?:to|–|—|-)\s*[-+−]?\d+(?:[.,]\d+)?/i,
    pValues: /\bp(?:[ -]?value)?\s*(?:(?:was|is|of)\s*)?[<=>≤≥]?\s*(?:\d+(?:[.,]\d+)?|[.,]\d+)/i,
    reportedLimitations: /\b(?:limitations?\s+(?:included|include|were|was|are|is|such\s+as)|(?:study|trial|design|analysis|follow[ -]?up|sample\s+size)\s+(?:was|were|is|are)\s+limited\s+by|(?:may|might|could)\s+limit\s+(?:the\s+)?(?:generalizability|generalisability|interpretation|validity)|risk\s+of\s+bias\s+(?:was|were|is|remained|remains))\b/i,
  };
  if (field === "sampleSize" && /\b(?:completed|completers?|withdrew|withdrawn|lost\s+to\s+follow[ -]?up|retained|analysed|analyzed|per[ -]?protocol)\b/i.test(text)) {
    // A sentence mixing enrollment with attrition or analysis counts is ambiguous as a single sample-size value.
    return false;
  }
  if (field === "numericalResults" && /\b(?:mean|median|average)\s+age\b/i.test(text)
    && !/\b(?:age\s+(?:was|were|is|are)\s+(?:the\s+)?(?:primary|secondary)\s+outcome|age\s+as\s+(?:the\s+)?(?:primary|secondary)\s+endpoint)\b/i.test(text)) {
    // Descriptive age statistics characterize the sample; they are not an outcome by default.
    return false;
  }
  if (field === "pValues") {
    const matches = [...text.matchAll(/\bp(?:[ -]?value)?\s*(?:(?:was|is|of)\s*)?[=:]?\s*([<=>≤≥]?)\s*([-+−]?(?:\d+(?:[.,]\d+)?|[.,]\d+)(?:e[-+]?\d+)?)/gi)];
    if (matches.length === 0) return false;
    for (const match of matches) {
      const operator = match[1]!;
      const value = Number(match[2]!.replace(",", ".").replace("−", "-"));
      // Validate every reported p-value, not just the first one in a multi-result sentence.
      // Every p-value threshold must itself remain within [0, 1], including
      // inequalities such as p<1.5 or p≥1.2; checking only the bound direction
      // would otherwise admit mathematically impossible probability thresholds.
      if (!Number.isFinite(value) || value < 0 || value > 1) return false;
      if ((operator === "<" && value <= 0) || (operator === ">" && value >= 1)) return false;
    }
  }
  const signal = signals[field];
  // Unknown or unsupported field semantics must fail closed, never default to true.
  return signal ? signal.test(text) : false;
}

// Publish only extractive study details and interpretations with verifiable source excerpts.
export function validateEvidenceAnalysis(input: unknown, studies: EvidenceStudy[]): EvidenceAnalysis {
  const parsed = evidenceAnalysisSchema.parse(input);
  const studiesById = new Map(studies.map((study) => [study.pmid, study]));
  const abstractParagraphs = new Map(studies.map((s) => [s.pmid, s.abstract.map((p) => normalize(p.text)).filter(Boolean)]));
  const fail = (): never => { throw new Error("The AI analysis could not be verified against the selected study data. No analysis has been displayed."); };
  const isAbstractQuote = (pmid: string, quote: string) => {
    const normalized = normalize(quote);
    return Boolean(normalized && abstractParagraphs.get(pmid)?.some((paragraph) => paragraph.includes(normalized)));
  };
  if (parsed.studies.length !== studies.length || new Set(parsed.studies.map((s) => s.pmid)).size !== studies.length) fail();
  for (const study of parsed.studies) {
    const sourceStudy = studiesById.get(study.pmid);
    if (!sourceStudy) {
      throw new Error("The AI analysis could not be verified against the selected study data. No analysis has been displayed.");
    }
    for (const key of Object.keys(studyFields) as (keyof typeof studyFields)[]) {
      const quote = study[key];
      if (quote !== null && (!permittedStudyQuote(sourceStudy, key, quote) || !studyFieldHasRelevantSignal(key, quote))) fail();
    }
    // Evidence-setting labels must be grounded in abstract text, never inferred from a title alone.
    if (study.evidenceQuote !== null && !isAbstractQuote(study.pmid, study.evidenceQuote)) fail();
    if (study.evidenceType !== "unclear" && (study.evidenceQuote === null || !evidenceTypeSupported(sourceStudy, study.evidenceType, study.evidenceQuote))) fail();
  }
  const groups = [
    { items: parsed.agreements, max: 4, needsMultipleStudies: true },
    { items: parsed.disagreements, max: 4, needsMultipleStudies: true },
    { items: parsed.limitations, max: 6, needsMultipleStudies: false },
    { items: parsed.clinicalImplications, max: 3, needsMultipleStudies: false },
  ];
  for (const group of groups) {
    if (group.items.length > group.max) fail();
    for (const item of group.items) {
      if (!item.text.trim() || item.sources.length === 0) fail();
      const citedStudies = new Set(item.sources.map((s) => s.pmid));
      if (group.items === parsed.limitations) {
        const limitation = item as z.infer<typeof limitationSchema>;
        if (limitation.sources.some((source) => !studiesById.has(source.pmid)) || citedStudies.size !== limitation.sources.length) fail();
        if (limitation.kind === "reported") {
          // A reported limitation is displayed only as the exact author wording.
          // This avoids treating an unrelated valid abstract quote as proof of an AI paraphrase.
          if (limitation.sources.length !== 1) fail();
          const source = limitation.sources[0]!;
          const quote = source.quote;
          if (typeof quote !== "string" || quote.length === 0) {
            throw new Error("The AI analysis could not be verified against the selected study data. No analysis has been displayed.");
          }
          if (!isAbstractQuote(source.pmid, quote) || normalize(quote).length < 12) fail();
          // A genuine abstract sentence is not necessarily a limitation; require explicit limitation wording.
          if (!studyFieldHasRelevantSignal("reportedLimitations", quote)) fail();
          if (normalize(limitation.text) !== normalize(quote)) fail();
        } else if (limitation.kind === "not_reported_in_abstract") {
          // Absence cannot be established reliably by keyword scanning alone:
          // abstracts may express the same information using unrecognized wording.
          // Withhold this category until completeness-aware verification exists.
          fail();
        } else {
          // A quotation can be genuine yet irrelevant to an inferred limitation.
          // No deterministic entailment check currently proves these appraisals,
          // so fail closed rather than presenting them as source-grounded analysis.
          fail();
        }
        continue;
      }
      const interpretation = item as z.infer<typeof interpretationSchema>;
      if (interpretation.sources.some((s) => !isAbstractQuote(s.pmid, s.quote) || normalize(s.quote).length < 12)) fail();
      if (group.needsMultipleStudies && citedStudies.size < 2) fail();
      // Independently verify each interpretation against only its own cited
      // abstract excerpts. This engine is deliberately fail-closed: exact source
      // sentence entailment is accepted; semantic similarity alone is not proof.
      // Multi-study agreements must be supported by every cited study, and any
      // opposite-polarity source statement blocks promotion to a verified claim.
      const citedExcerpts = interpretation.sources.map((source) => source.quote).join("\n");
      const claimSentences = normalize(item.text).split(/(?<=[.!?])\s+/).filter(Boolean);
      const intervalClaim = /\b(?:confidence interval|95%\s*ci|ci)\b[^.!?]{0,100}\b(?:includes?|contains?|crosses?|excludes?|does not include|doesn't include|does not cross|doesn't cross)\s+zero\b|\b(?:includes?|contains?|crosses?|excludes?|does not include|doesn't include|does not cross|doesn't cross)\s+zero\b[^.!?]{0,100}\b(?:confidence interval|95%\s*ci|ci)\b/i.test(item.text);
      const isDerivedIntervalClaim = group.items === parsed.clinicalImplications && intervalClaim && claimSentences.length === 1;
      const claimVerification = isDerivedIntervalClaim ? null : verifyClaimAgainstEvidence(
        item.text,
        interpretation.sources.map((source) => ({
          pmid: source.pmid,
          text: source.quote,
          evidenceLevel: "abstract" as const,
        })),
        { requireAllSources: group.needsMultipleStudies },
      );
      if (group.items === parsed.disagreements) {
        // Surface only a narrow, verbatim polarity conflict: one cited abstract
        // contains the exact claim and another contains its explicit negation.
        // This is lexical contradiction detection, not semantic study synthesis.
        if (claimVerification === null) {
          throw new Error("The AI analysis could not be verified against the selected study data. No analysis has been displayed.");
        }
        const supportingPmids = claimVerification.atomicClaims.flatMap((claim) => claim.supportingSources);
        const contradictingPmids = claimVerification.atomicClaims.flatMap((claim) => claim.contradictingSources);
        if (claimVerification.status !== "CONTRADICTED"
          || supportingPmids.length === 0
          || contradictingPmids.length === 0
          || supportingPmids.some((pmid) => !citedStudies.has(pmid))
          || contradictingPmids.some((pmid) => !citedStudies.has(pmid))
          || supportingPmids.some((pmid) => contradictingPmids.includes(pmid))) fail();
      } else if (claimVerification && claimVerification.status !== "SUPPORTED") {
        fail();
      }
      // Validate numeric values with context, sign, unit and statistical role.
      // A matching digit elsewhere in the abstract is not sufficient evidence.
      const numericVerification = verifyClaimNumericalIntegrity(
        item.text,
        interpretation.sources.map((source) => ({
          pmid: source.pmid,
          text: source.quote,
          evidenceLevel: "abstract" as const,
        })),
      );
      if (!numericVerification.valid) fail();
      // A matching p-value alone does not establish the direction of a significance claim.
      // Compare positive and negative classifications; substring matching would wrongly
      // treat "not statistically significant" as a positive match.
      const significanceStatus = (value: string): "significant" | "not-significant" | null => {
        const negativePattern = /\b(?:no\s+(?:statistically\s+)?significant\s+difference|no\s+statistical\s+significance|not statistically significant|not significant|non[ -]?significant|did not reach statistical significance|failed to reach statistical significance)\b/i;
        const negative = negativePattern.test(value);
        // Remove negative phrases before looking for a positive phrase. Otherwise
        // "not statistically significant" also matches "statistically significant".
        const withoutNegativePhrase = value.replace(new RegExp(negativePattern.source, "gi"), " ");
        const positive = /\bstatistically significant\b/i.test(withoutNegativePhrase);
        if (negative && positive) return null;
        if (negative) return "not-significant";
        if (positive) return "significant";
        return null;
      };
      const claimedSignificance = significanceStatus(item.text);
      if (claimedSignificance !== null && significanceStatus(citedExcerpts) !== claimedSignificance) fail();

      // Claims that a confidence interval includes/excludes zero must agree with
      // an explicitly reported interval in the cited excerpt. If the excerpt has
      // multiple intervals or an unparseable interval, do not guess.
      // Clinical implications must quote a sentence from the cited abstract.
      // The sole derived exception is the narrowly validated confidence-interval
      // relation below; no free-form qualitative paraphrase is treated as verified.
      if (group.items === parsed.clinicalImplications && claimSentences.some((sentence) =>
        !interpretation.sources.some((source) => normalize(source.quote).includes(sentence)) &&
        !(intervalClaim && claimSentences.length === 1 && sentence === normalize(item.text))
      )) fail();
      if (intervalClaim) {
        const intervalPattern = /\b(?:95\s*%\s*)?(?:confidence interval|ci)\b[^.!?]{0,40}?([-+−]?\d+(?:[.,]\d+)?)\s*(?:to|–|—|-)\s*([-+−]?\d+(?:[.,]\d+)?)/gi;
        const intervals = [...citedExcerpts.matchAll(intervalPattern)];
        if (intervals.length !== 1) fail();
        const parseBound = (value: string) => Number(value.replace(",", ".").replace("−", "-"));
        const lower = parseBound(intervals[0]![1]!);
        const upper = parseBound(intervals[0]![2]!);
        if (!Number.isFinite(lower) || !Number.isFinite(upper) || lower > upper) fail();
        // Ratio measures (odds, risk, and hazard ratios) use 1—not 0—as the
        // null value. Until the validator supports scale-aware null-value checks,
        // refuse zero-based significance interpretations for these measures.
        if (/\b(?:odds|risk|hazard)\s+ratio\b/i.test(citedExcerpts) || /\b(?:OR|RR|HR)\b/.test(citedExcerpts)) fail();
        const includesZero = lower <= 0 && upper >= 0;
        const claimsIncludeZero = /\b(?:includes?|contains?|crosses?)\s+zero\b/i.test(item.text);
        const claimsExcludeZero = /\b(?:excludes?|does not include|doesn't include|does not cross|doesn't cross)\s+zero\b/i.test(item.text);
        // A claim must state one unambiguous relation. Negated wording must not
        // collapse to "false" and accidentally match an interval crossing zero.
        if (claimsIncludeZero === claimsExcludeZero || includesZero !== claimsIncludeZero) fail();
      }
      // The evidence assistant may discuss research relevance, but must never issue treatment instructions.
      if (group.items === parsed.clinicalImplications
        && /\b(?:patients?|clinicians?)\s+(?:should|must|need to|are advised to)\s+(?:take|use|start|stop|receive|undergo|be treated|be prescribed|be administered|prescribe|administer)\b|\b(?:do not|don't)\s+(?:take|use|start|stop)\b|\bclinically proven to (?:be )?(?:effective|safe)\b/i.test(item.text)) fail();
    }
  }
  return { ...parsed, kind: "ai-interpretation", publishedEvidence: false };
}