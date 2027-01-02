import { describe, expect, it } from "vitest";
import { evidenceInputSchema, hasVerifiableAbstract, matchesAuthoritativePubMedStudy, verifiedEvidenceStudiesFromPubMed, retainAvailableComparisonSelections, studyFields, toggleComparisonSelection, validateEvidenceAnalysis, type EvidenceStudy } from "@/lib/evidence";
import type { Study } from "@/lib/pubmed";

function required<T>(value: T | undefined): T {
  if (value === undefined) throw new Error("Required evidence test fixture is missing.");
  return value;
}
const studies: [EvidenceStudy, EvidenceStudy] = [
  {
    pmid: "123", doi: "10.1000/cell", title: "Cell study", year: "2020", journal: "Journal", pubTypes: [],
    abstract: [{ label: "Methods", text: "Cultured human cells were exposed to compound A. The sample included 20 cultures." }],
    sourceReferences: [{ provider: "PubMed", identifierType: "pmid", identifier: "123" }, { provider: "PubMed", identifierType: "doi", identifier: "10.1000/cell" }],
    abstractSource: { provider: "PubMed", identifierType: "pmid", identifier: "123" },
  },
  {
    pmid: "456", doi: "10.1000/human", title: "Human study", year: "2021", journal: "Journal", pubTypes: ["Randomized Controlled Trial"],
    abstract: [{ label: "Methods", text: "Adults were randomly assigned to treatment or placebo. The sample included 40 adults." }],
    sourceReferences: [{ provider: "PubMed", identifierType: "pmid", identifier: "456" }, { provider: "PubMed", identifierType: "doi", identifier: "10.1000/human" }],
    abstractSource: { provider: "PubMed", identifierType: "pmid", identifier: "456" },
  },
];
function output() {
  return { studies: studies.map((s, i) => ({ pmid: s.pmid, ...Object.fromEntries(Object.keys(studyFields).map((key) => [key, null])), evidenceType: i ? "clinical" : "in-vitro", evidenceQuote: required(s.abstract[0]).text })), agreements: [], disagreements: [], limitations: [], clinicalImplications: [] };
}
describe("source abstract availability", () => {
  it("requires at least one non-empty abstract paragraph from the retrieved source", () => {
    expect(hasVerifiableAbstract({ abstract: [{ label: "Methods", text: "  Retrieved study text.  " }] })).toBe(true);
    expect(hasVerifiableAbstract({ abstract: [{ label: "Methods", text: "   " }] })).toBe(false);
    expect(hasVerifiableAbstract({ abstract: [] })).toBe(false);
  });
});

describe("authoritative PubMed matching", () => {
  const source: Study = {
    pmid: "123", title: "A Clinical Study", authors: [], journal: "J Test", journalFull: "Journal of Testing",
    year: "2024", volume: "", issue: "", pages: "", doi: "10.1000/test",
    abstract: [{ label: "BACKGROUND", text: "Background text." }, { label: "METHODS", text: "Methods text." }],
    pubTypes: ["Clinical Trial"], source: "PubMed", editorialStatusChecked: true,
    sourceReferences: [{ provider: "PubMed", identifierType: "pmid", identifier: "123", recordUrl: "https://pubmed.ncbi.nlm.nih.gov/123/" }],
    abstractSource: { provider: "PubMed", identifierType: "pmid", identifier: "123", recordUrl: "https://pubmed.ncbi.nlm.nih.gov/123/" },
  };
  const candidate: EvidenceStudy = {
    pmid: "123", doi: "10.1000/test", title: "A Clinical Study", journal: "Different display journal",
    year: "2023", pubTypes: ["Different provider type"],
    abstract: [{ label: "", text: "Background text. Methods text." }],
    sourceReferences: [{ provider: "Crossref", identifierType: "doi", identifier: "10.1000/untrusted" }],
    abstractSource: { provider: "Crossref", identifierType: "doi", identifier: "10.1000/untrusted" },
  };
  it("accepts a matching PMID, title and complete abstract despite provider formatting differences", () => {
    expect(matchesAuthoritativePubMedStudy(candidate, source)).toBe(true);
  });
  it("does not trust a client source reference that disagrees with the PubMed record", () => {
    expect(matchesAuthoritativePubMedStudy({ ...candidate, sourceReferences: [] }, source)).toBe(true);
  });
  it("rejects a different PMID or title", () => {
    expect(matchesAuthoritativePubMedStudy({ ...candidate, pmid: "999" }, source)).toBe(false);
    expect(matchesAuthoritativePubMedStudy({ ...candidate, title: "Another study" }, source)).toBe(false);
  });
  it("rejects a conflicting DOI when PubMed supplies a DOI", () => {
    expect(matchesAuthoritativePubMedStudy({ ...candidate, doi: "10.1000/wrong" }, source)).toBe(false);
  });
  it("rejects missing or altered abstract text but allows a candidate without an abstract", () => {
    expect(matchesAuthoritativePubMedStudy({ ...candidate, abstract: [{ label: "", text: "Fabricated text" }] }, source)).toBe(false);
    expect(matchesAuthoritativePubMedStudy({ ...candidate, abstract: [] }, source)).toBe(true);
  });
  it("does not accept a non-empty candidate abstract when the source has no abstract", () => {
    expect(matchesAuthoritativePubMedStudy(candidate, { ...source, abstract: [] })).toBe(false);
  });
  it("normalizes line breaks, tabs and repeated whitespace without changing the abstract words", () => {
    const formattedCandidate = {
      ...candidate,
      abstract: [{ label: "", text: "  Background   text.\n\tMethods    text.  " }],
    };
    expect(matchesAuthoritativePubMedStudy(formattedCandidate, source)).toBe(true);
  });
  it("returns only freshly retrieved PubMed records after every selected study is verified", () => {
    const result = verifiedEvidenceStudiesFromPubMed([candidate], [source]);
    expect(result).toHaveLength(1);
    expect(result?.[0]).toMatchObject({
      pmid: source.pmid,
      title: source.title,
      abstract: source.abstract,
      sourceReferences: expect.arrayContaining([
        expect.objectContaining({ provider: "PubMed", identifierType: "pmid", identifier: source.pmid }),
      ]),
    });
  });

  it("fails closed when a selected PMID is missing from the PubMed response", () => {
    expect(verifiedEvidenceStudiesFromPubMed([candidate], [])).toBeNull();
  });

  it("fails closed when the authoritative PubMed record has no abstract", () => {
    expect(verifiedEvidenceStudiesFromPubMed([candidate], [{ ...source, abstract: [] }])).toBeNull();
  });

  it("fails closed when the abstract source reference is missing", () => {
    expect(verifiedEvidenceStudiesFromPubMed([candidate], [{ ...source, sourceReferences: [] }])).toBeNull();
  });

  it("fails closed when the abstract source URL points to a different PubMed record", () => {
    const mismatched = {
      ...source,
      abstractSource: { ...required(source.abstractSource), recordUrl: "https://pubmed.ncbi.nlm.nih.gov/999/" },
    };
    expect(verifiedEvidenceStudiesFromPubMed([candidate], [mismatched])).toBeNull();
  });

  it("fails closed when the selected title or abstract does not match PubMed", () => {
    expect(verifiedEvidenceStudiesFromPubMed([{ ...candidate, title: "Altered title" }], [source])).toBeNull();
  });

  it("fails closed when PubMed editorial status was not verifiably parsed", () => {
    const { editorialStatusChecked: _checked, ...unchecked } = source;
    expect(verifiedEvidenceStudiesFromPubMed([candidate], [unchecked])).toBeNull();
  });

  it("fails closed when the independently retrieved PubMed record has an editorial alert", () => {
    expect(verifiedEvidenceStudiesFromPubMed([candidate], [{ ...source, editorialFlags: ["retracted"] }])).toBeNull();
    expect(verifiedEvidenceStudiesFromPubMed([candidate], [{ ...source, editorialFlags: ["has_expression_of_concern"] }])).toBeNull();
    expect(verifiedEvidenceStudiesFromPubMed([candidate], [{ ...source, editorialFlags: ["has_correction"] }])).toBeNull();
  });

  it("fails closed when PubMed returns duplicate or unexpected records", () => {
    expect(verifiedEvidenceStudiesFromPubMed([candidate], [source, source])).toBeNull();
    expect(verifiedEvidenceStudiesFromPubMed([candidate], [{ ...source, pmid: "999" }])).toBeNull();
  });

  it("does not normalize away changed words or punctuation inside the abstract", () => {
    const changed = {
      ...candidate,
      abstract: [{ label: "", text: "Background text. Methods text changed." }],
    };
    expect(matchesAuthoritativePubMedStudy(changed, source)).toBe(false);
  });
});

describe("Evidence safeguards", () => {
  it("accepts exactly 2–4 distinct saved studies, not 1 or 5", () => {
    expect(evidenceInputSchema.safeParse({ studies }).success).toBe(true);
    expect(evidenceInputSchema.safeParse({ studies: [studies[0]] }).success).toBe(false);
    expect(evidenceInputSchema.safeParse({ studies: [studies[0], studies[0]] }).success).toBe(false);
    expect(evidenceInputSchema.safeParse({ studies: Array.from({ length: 5 }, (_, i) => ({ ...studies[0], pmid: String(i + 1) })) }).success).toBe(false);
    expect(evidenceInputSchema.safeParse({ studies: Array.from({ length: 4 }, (_, i) => ({
      ...studies[0],
      pmid: String(i + 1),
      sourceReferences: [
        { provider: "PubMed" as const, identifierType: "pmid" as const, identifier: String(i + 1) },
      ],
      abstractSource: { provider: "PubMed" as const, identifierType: "pmid" as const, identifier: String(i + 1) },
    })) }).success).toBe(true);
  });
  it("does not treat client-supplied provenance labels as proof or a prerequisite", () => {
    const withoutClaims = { ...studies[0], sourceReferences: [], abstractSource: undefined };
    expect(evidenceInputSchema.safeParse({ studies: [withoutClaims, studies[1]] }).success).toBe(true);
    const misleadingClaims = {
      ...studies[0],
      sourceReferences: [{ provider: "Crossref" as const, identifierType: "doi" as const, identifier: "10.1000/fake" }],
      abstractSource: { provider: "Crossref" as const, identifierType: "doi" as const, identifier: "10.1000/fake" },
    };
    expect(evidenceInputSchema.safeParse({ studies: [misleadingClaims, studies[1]] }).success).toBe(true);
  });
  it("requires a numeric PMID lookup key and rejects duplicate record IDs", () => {
    const doiStudy = { ...studies[0], pmid: "DOI:10.1000/example" };
    expect(evidenceInputSchema.safeParse({ studies: [doiStudy, studies[1]] }).success).toBe(false);
    expect(evidenceInputSchema.safeParse({ studies: [studies[0], studies[0]] }).success).toBe(false);
  });
  it("rejects zero and negative PMID values before any server lookup", () => {
    for (const pmid of ["0", "-1", " 123", "123x", "1,234"]) {
      const invalid = { ...studies[0], pmid };
      expect(evidenceInputSchema.safeParse({ studies: [invalid, studies[1]] }).success, pmid).toBe(false);
    }
  });
  it("rejects unresolved publication identities from evidence analysis", () => {
    const unresolved = { ...studies[0], identityStatus: "unresolved" as const };
    expect(evidenceInputSchema.safeParse({ studies: [unresolved, studies[1]] }).success).toBe(false);
  });
  it("removes selections for studies no longer in the current saved library", () => {
    expect(retainAvailableComparisonSelections(["101", "202", "303"], ["202", "404"])).toEqual(["202"]);
  });
  it("does not replace existing selections when a fifth study is selected", () => {
    expect(toggleComparisonSelection(["1", "2", "3", "4"], "5")).toEqual(["1", "2", "3", "4"]);
    expect(toggleComparisonSelection(["1", "2", "3", "4"], "2")).toEqual(["1", "3", "4"]);
  });
  it("distinguishes in-vitro and clinical evidence without labeling AI interpretation as published evidence", () => {
    const result = validateEvidenceAnalysis(output(), studies);
    expect(result.studies.map((s) => s.evidenceType)).toEqual(["in-vitro", "clinical"]);
    expect(result.publishedEvidence).toBe(false);
    expect(result.kind).toBe("ai-interpretation");
  });
  it("rejects evidence classifications not supported by explicit source wording", () => {
    const mislabeledClinical = output();
    required(mislabeledClinical.studies[1]).evidenceType = "in-vitro";
    expect(() => validateEvidenceAnalysis(mislabeledClinical, studies)).toThrow();

    const mislabeledCellCulture = output();
    required(mislabeledCellCulture.studies[0]).evidenceType = "clinical";
    expect(() => validateEvidenceAnalysis(mislabeledCellCulture, studies)).toThrow();
  });

  it("rejects mixed evidence classification when one abstract excerpt merely mentions multiple domains", () => {
    const mixedMention = output();
    required(mixedMention.studies[0]).evidenceType = "mixed";
    expect(() => validateEvidenceAnalysis(mixedMention, studies)).toThrow();
  });

  it("does not infer animal or review evidence without explicit source markers", () => {
    const unsupportedAnimal = output();
    required(unsupportedAnimal.studies[1]).evidenceType = "animal";
    expect(() => validateEvidenceAnalysis(unsupportedAnimal, studies)).toThrow();

    const unsupportedReview = output();
    required(unsupportedReview.studies[1]).evidenceType = "review";
    expect(() => validateEvidenceAnalysis(unsupportedReview, studies)).toThrow();
  });

  it("preserves missing sample sizes as unavailable and rejects invented numbers in study data", () => {
    const result = validateEvidenceAnalysis(output(), studies);
    expect(required(result.studies[0]).sampleSize).toBeNull();
    const bad = output(); Object.assign(required(bad.studies[0]), { sampleSize: "1000 participants" });
    expect(() => validateEvidenceAnalysis(bad, studies)).toThrow();
  });
  it("accepts study-characteristic fields only as exact excerpts from the retrieved abstract", () => {
    const detailedStudy: EvidenceStudy = {
      ...studies[1],
      abstract: [
        {
          label: "Methods",
          text: "This study aimed to evaluate intervention A. This randomized controlled trial enrolled 120 adults with condition X. Eligible participants were adults aged 18–65 with confirmed condition X. Participants received intervention A or comparator B. The intervention group received 10 mg daily for 12 weeks. The comparator group received placebo. Participants were followed for 12 months. Data were collected at baseline and follow-up. The intervention group had a significantly lower mean score at follow-up.",
        },
        {
          label: "Outcomes",
          text: "The primary outcome was change in score at 12 months. The mean change was -2.4 points. The adjusted mean difference was -2.4 points. The 95% confidence interval was -3.1 to -1.7. The p-value was 0.03. The intervention group had a lower mean score at follow-up.",
        },
        {
          label: "Limitations",
          text: "The study was limited by short follow-up in one participating center.",
        },
      ],
    };
    const detailedStudies: [EvidenceStudy, EvidenceStudy] = [studies[0], detailedStudy];
    const detailedOutput = output();
    const extracted = required(detailedOutput.studies[1]);
    Object.assign(extracted, {
      evidenceType: "unclear",
      evidenceQuote: null,
      objective: "This study aimed to evaluate intervention A.",
      design: "This randomized controlled trial",
      methods: "Participants received intervention A or comparator B.",
      population: "120 adults with condition X",
      sampleSize: "This randomized controlled trial enrolled 120 adults with condition X.",
      inclusionCriteria: "Eligible participants were adults aged 18–65 with confirmed condition X.",
      followUp: "Participants were followed for 12 months.",
      intervention: "The intervention group received 10 mg daily for 12 weeks.",
      comparator: "The comparator group received placebo.",
      outcomes: "The primary outcome was change in score at 12 months.",
      numericalResults: "The mean change was -2.4 points.",
      effectEstimates: "The adjusted mean difference was -2.4 points.",
      confidenceIntervals: "The 95% confidence interval was -3.1 to -1.7.",
      pValues: "The p-value was 0.03.",
      findings: "The intervention group had a lower mean score at follow-up.",
      reportedLimitations: "The study was limited by short follow-up in one participating center.",
    });
    expect(validateEvidenceAnalysis(detailedOutput, detailedStudies).studies[1]).toMatchObject(extracted);
  });

  it("rejects exact abstract sentences assigned to semantically unrelated fields", () => {
    const detailedStudy: EvidenceStudy = {
      ...studies[1],
      abstract: [{
        label: "Results",
        text: "The study was limited by short follow-up in one participating center. The primary outcome was change in score. The p-value was 0.03.",
      }],
    };
    const detailedStudies: [EvidenceStudy, EvidenceStudy] = [studies[0], detailedStudy];
    const wrongSampleSize = output();
    required(wrongSampleSize.studies[1]).evidenceQuote = required(detailedStudy.abstract[0]).text;
    required(wrongSampleSize.studies[1]).evidenceType = "unclear";
    Object.assign(required(wrongSampleSize.studies[1]), { sampleSize: "The study was limited by short follow-up in one participating center." });
    expect(() => validateEvidenceAnalysis(wrongSampleSize, detailedStudies)).toThrow();

    const wrongPValue = output();
    required(wrongPValue.studies[1]).evidenceQuote = required(detailedStudy.abstract[0]).text;
    required(wrongPValue.studies[1]).evidenceType = "unclear";
    Object.assign(required(wrongPValue.studies[1]), { pValues: "The primary outcome was change in score." });
    expect(() => validateEvidenceAnalysis(wrongPValue, detailedStudies)).toThrow();
  });

  it("does not collapse enrollment and follow-up completion or attrition counts into one sample size", () => {
    const cases = [
      "The trial enrolled 120 adults, of whom 96 completed follow-up.",
      "A total of 120 participants were randomized and 18 were lost to follow-up.",
      "The study recruited 80 patients; 12 withdrew before the final assessment.",
      "The analysis included 74 completers from the original enrolled cohort of 90.",
    ];
    for (const sentence of cases) {
      const detailedStudy: EvidenceStudy = {
        ...studies[1],
        abstract: [{ label: "Methods and results", text: sentence }],
      };
      const detailedStudies: [EvidenceStudy, EvidenceStudy] = [studies[0], detailedStudy];
      const candidate = output();
      const record = required(candidate.studies[1]);
      record.evidenceType = "unclear";
      record.evidenceQuote = sentence;
      Object.assign(record, { sampleSize: sentence });
      expect(() => validateEvidenceAnalysis(candidate, detailedStudies), sentence).toThrow();
    }
  });

  it("requires an explicit follow-up interval rather than any time or attrition mention", () => {
    const valid = "The median follow-up was 18 months.";
    const invalid = [
      "The intervention lasted 12 weeks.",
      "Loss to follow-up was 14%.",
      "Participants were observed during the study period.",
    ];
    const validateFollowUp = (sentence: string) => {
      const detailedStudy: EvidenceStudy = {
        ...studies[1],
        abstract: [{ label: "Methods and results", text: sentence }],
      };
      const detailedStudies: [EvidenceStudy, EvidenceStudy] = [studies[0], detailedStudy];
      const candidate = output();
      const record = required(candidate.studies[1]);
      record.evidenceType = "unclear";
      record.evidenceQuote = sentence;
      Object.assign(record, { followUp: sentence });
      return () => validateEvidenceAnalysis(candidate, detailedStudies);
    };
    expect(validateFollowUp(valid)().studies[1]?.followUp).toBe(valid);
    for (const sentence of invalid) {
      expect(validateFollowUp(sentence), sentence).toThrow();
    }
  });

  it("rejects generic time, receipt, control and enrollment sentences in unrelated fields", () => {
    const abstractText = [
      "The intervention lasted 12 weeks.",
      "Participants received a questionnaire.",
      "The analysis controlled for age.",
      "The trial enrolled 120 adults.",
    ].join(" ");
    const detailedStudy: EvidenceStudy = {
      ...studies[1],
      abstract: [{ label: "Methods and results", text: abstractText }],
    };
    const detailedStudies: [EvidenceStudy, EvidenceStudy] = [studies[0], detailedStudy];
    const cases = [
      ["followUp", "The intervention lasted 12 weeks."],
      ["intervention", "Participants received a questionnaire."],
      ["comparator", "The analysis controlled for age."],
      ["numericalResults", "The trial enrolled 120 adults."],
    ] as const;

    for (const [field, sentence] of cases) {
      const candidate = output();
      const record = required(candidate.studies[1]);
      record.evidenceType = "unclear";
      record.evidenceQuote = abstractText;
      Object.assign(record, { [field]: sentence });
      expect(() => validateEvidenceAnalysis(candidate, detailedStudies), field).toThrow();
    }
  });

  it("rejects paraphrased or cross-paragraph study-characteristic details", () => {
    const detailedStudy: EvidenceStudy = {
      ...studies[1],
      abstract: [
        { label: "Methods", text: "The trial enrolled 120 adults. Participants received intervention A." },
        { label: "Results", text: "The mean difference was -2.4 points." },
      ],
    };
    const detailedStudies: [EvidenceStudy, EvidenceStudy] = [studies[0], detailedStudy];
    const base = output();
    required(base.studies[1]).evidenceType = "unclear";
    required(base.studies[1]).evidenceQuote = required(detailedStudy.abstract[0]).text;

    const paraphrased = structuredClone(base);
    Object.assign(required(paraphrased.studies[1]), { sampleSize: "Approximately 120 adults took part." });
    expect(() => validateEvidenceAnalysis(paraphrased, detailedStudies)).toThrow();

    const participantSentenceIsNotACount = structuredClone(base);
    Object.assign(required(participantSentenceIsNotACount.studies[1]), { sampleSize: "Participants received intervention A." });
    expect(() => validateEvidenceAnalysis(participantSentenceIsNotACount, detailedStudies)).toThrow();

    const crossParagraph = structuredClone(base);
    Object.assign(required(crossParagraph.studies[1]), { numericalResults: "The trial enrolled 120 adults. The mean difference was -2.4 points." });
    expect(() => validateEvidenceAnalysis(crossParagraph, detailedStudies)).toThrow();

    const titleAsMethods = structuredClone(base);
    Object.assign(required(titleAsMethods.studies[1]), { methods: "Human study" });
    expect(() => validateEvidenceAnalysis(titleAsMethods, detailedStudies)).toThrow();
  });

  it("rejects unknown study IDs and fabricated source excerpts", () => {
    const bad = output(); const first = required(bad.studies[0]); first.pmid = "999";
    expect(() => validateEvidenceAnalysis(bad, studies)).toThrow();
    first.pmid = "123"; first.evidenceQuote = "A clinical trial proved benefit.";
    expect(() => validateEvidenceAnalysis(bad, studies)).toThrow();
  });
  it("does not accept title-only claims as reported numerical results", () => {
    const bad = output(); Object.assign(required(bad.studies[0]), { numericalResults: "Cell study" });
    expect(() => validateEvidenceAnalysis(bad, studies)).toThrow();
  });
  it("does not classify a descriptive mean age as a numerical study result", () => {
    const source = {
      ...studies[1],
      abstract: [{ label: "Results", text: "The mean age of participants was 45 years." }],
    };
    const selected: [EvidenceStudy, EvidenceStudy] = [studies[0], source];
    const candidate = output();
    const record = required(candidate.studies[1]);
    record.evidenceType = "unclear";
    record.evidenceQuote = required(source.abstract[0]).text;
    Object.assign(record, { numericalResults: required(source.abstract[0]).text });
    expect(() => validateEvidenceAnalysis(candidate, selected)).toThrow();
  });
  it("rejects a quotation synthetically joined across separate source fields", () => {
    const splitSource: EvidenceStudy = {
      ...studies[0],
      title: "Intervention outcomes",
      pubTypes: ["Clinical Trial"],
      abstract: [{ label: "Methods", text: "Participants received the intervention." }],
    };
    const second = studies[1];
    const badOutput = {
      studies: [
        {
          pmid: splitSource.pmid,
          ...Object.fromEntries(Object.keys(studyFields).map((key) => [key, null])),
          objective: "Intervention outcomes Clinical Trial",
          evidenceType: "unclear" as const,
          evidenceQuote: null,
        },
        {
          pmid: second.pmid,
          ...Object.fromEntries(Object.keys(studyFields).map((key) => [key, null])),
          evidenceType: "unclear" as const,
          evidenceQuote: null,
        },
      ],
      agreements: [], disagreements: [], limitations: [], clinicalImplications: [],
    };
    expect(() => validateEvidenceAnalysis(badOutput, [splitSource, second])).toThrow();
  });
  it("requires two studies to support a claimed agreement", () => {
    const bad = { ...output(), agreements: [{ text: "Similar designs.", sources: [{ pmid: "123", quote: required(studies[0].abstract[0]).text }] }] };
    expect(() => validateEvidenceAnalysis(bad, studies)).toThrow();
  });
  it("rejects impossible p-values outside the probability range", () => {
    for (const sentence of [
      "The p-value was -0.03.",
      "The p-value was 1.2.",
      "The p-value was <1.5.",
      "The p-value was ≥1.2.",
    ]) {
      const pStudy = { ...studies[1], abstract: [{ label: "Results", text: sentence }] };
      const pStudies: [EvidenceStudy, EvidenceStudy] = [studies[0], pStudy];
      const candidate = output();
      const record = required(candidate.studies[1]);
      record.evidenceType = "unclear";
      record.evidenceQuote = sentence;
      Object.assign(record, { pValues: sentence });
      expect(() => validateEvidenceAnalysis(candidate, pStudies), sentence).toThrow();
    }
  });

  it("accepts valid p-values within the probability range", () => {
    for (const sentence of ["The p-value was 0.", "The p-value was 0.03.", "The p-value was 1."]) {
      const pStudy = { ...studies[1], abstract: [{ label: "Results", text: sentence }] };
      const pStudies: [EvidenceStudy, EvidenceStudy] = [studies[0], pStudy];
      const candidate = output();
      const record = required(candidate.studies[1]);
      record.evidenceType = "unclear";
      record.evidenceQuote = sentence;
      Object.assign(record, { pValues: sentence });
      expect(validateEvidenceAnalysis(candidate, pStudies).studies[1]?.pValues).toBe(sentence);
    }
  });

  it("rejects impossible p-values and impossible inequality bounds", () => {
    for (const sentence of [
      "The p-value was -0.03.",
      "The p-value was 1.2.",
      "The p-value was <0.",
      "The p-value was >1.",
    ]) {
      const pStudy = { ...studies[1], abstract: [{ label: "Results", text: sentence }] };
      const pStudies: [EvidenceStudy, EvidenceStudy] = [studies[0], pStudy];
      const candidate = output();
      const record = required(candidate.studies[1]);
      record.evidenceType = "unclear";
      record.evidenceQuote = sentence;
      Object.assign(record, { pValues: sentence });
      expect(() => validateEvidenceAnalysis(candidate, pStudies), sentence).toThrow();
    }
  });

  it("rejects a valid first p-value when a later reported p-value is impossible", () => {
    const sentence = "The p-values were 0.03 and 1.4.";
    const pStudy = { ...studies[1], abstract: [{ label: "Results", text: sentence }] };
    const pStudies: [EvidenceStudy, EvidenceStudy] = [studies[0], pStudy];
    const candidate = output();
    const record = required(candidate.studies[1]);
    record.evidenceType = "unclear";
    record.evidenceQuote = sentence;
    Object.assign(record, { pValues: sentence });
    expect(() => validateEvidenceAnalysis(candidate, pStudies)).toThrow();
  });

  it("rejects multiple p-value comparisons when any bound is impossible", () => {
    const sentence = "The p-values were <0.05 and >1.";
    const pStudy = { ...studies[1], abstract: [{ label: "Results", text: sentence }] };
    const pStudies: [EvidenceStudy, EvidenceStudy] = [studies[0], pStudy];
    const candidate = output();
    const record = required(candidate.studies[1]);
    record.evidenceType = "unclear";
    record.evidenceQuote = sentence;
    Object.assign(record, { pValues: sentence });
    expect(() => validateEvidenceAnalysis(candidate, pStudies)).toThrow();
  });

  it("recognizes leading-decimal p-values in the field relevance check", () => {
    const sentence = "The p-value was .03.";
    const pStudy = { ...studies[1], abstract: [{ label: "Results", text: sentence }] };
    const pStudies: [EvidenceStudy, EvidenceStudy] = [studies[0], pStudy];
    const candidate = output();
    const record = required(candidate.studies[1]);
    record.evidenceType = "unclear";
    record.evidenceQuote = sentence;
    Object.assign(record, { pValues: sentence });
    expect(validateEvidenceAnalysis(candidate, pStudies).studies[1]?.pValues).toBe(sentence);
  });

  it("accepts valid p-values and strict bounds within the probability range", () => {
    for (const sentence of [
      "The p-value was 0.",
      "The p-value was 0.03.",
      "The p-value was .03.",
      "The p-value was 0.003.",
      "The p-value was 1.",
      "The p-value was <0.05.",
      "The p-value was >0.01.",
      "The p-value was ≤0.",
      "The p-value was ≥1.",
      "The p-value was ≤1.",
      "The p-value was ≥0.",
    ]) {
      const pStudy = { ...studies[1], abstract: [{ label: "Results", text: sentence }] };
      const pStudies: [EvidenceStudy, EvidenceStudy] = [studies[0], pStudy];
      const candidate = output();
      const record = required(candidate.studies[1]);
      record.evidenceType = "unclear";
      record.evidenceQuote = sentence;
      Object.assign(record, { pValues: sentence });
      expect(validateEvidenceAnalysis(candidate, pStudies).studies[1]?.pValues).toBe(sentence);
    }
  });

  it("rejects unsupported statistics in interpretations", () => {
    const bad = { ...output(), clinicalImplications: [{ text: "There were 999 participants.", sources: [{ pmid: "456", quote: required(studies[1].abstract[0]).text }] }] };
    expect(() => validateEvidenceAnalysis(bad, studies)).toThrow();
  });

  it("preserves signs, decimals, grouping and statistical suffixes when validating numbers", () => {
    const numericStudy = {
      ...studies[1],
      abstract: [{
        label: "Results",
        text: "The estimated change was -2.4% (95% CI -3.1 to -1.7), with p=0.03, among 1,250.5 measured units.",
      }],
    };
    const numericStudies: [EvidenceStudy, EvidenceStudy] = [studies[0], numericStudy];
    const valid = {
      ...output(),
      clinicalImplications: [{
        text: "The estimated change was -2.4% (95% CI -3.1 to -1.7), with p=0.03, among 1,250.5 measured units.",
        sources: [{ pmid: "456", quote: required(numericStudy.abstract[0]).text }],
      }],
    };
    // Keep the per-study evidence classification quote aligned with the replacement abstract.
    required(valid.studies[1]).evidenceQuote = required(numericStudy.abstract[0]).text;
    required(valid.studies[1]).evidenceType = "unclear";
    expect(validateEvidenceAnalysis(valid, numericStudies).clinicalImplications).toHaveLength(1);

    for (const text of [
      "The estimated change was 2.4%.",
      "The estimated change was -2,4%.",
      "The estimated change was -2.4.",
      "The estimated change was -2.4% and p=0.3.",
      "The estimated change was -2.4% among 1250.5 units.",
    ]) {
      const altered = {
        ...valid,
        clinicalImplications: [{ ...valid.clinicalImplications[0], text }],
      };
      expect(() => validateEvidenceAnalysis(altered, numericStudies)).toThrow();
    }
  });

  it("matches statistical significance wording and polarity to cited excerpts", () => {
    const significanceStudy = {
      ...studies[1],
      abstract: [{
        label: "Results",
        text: "The estimated change was -2.4%, with p=0.08. The result was not statistically significant.",
      }],
    };
    const significanceStudies: [EvidenceStudy, EvidenceStudy] = [studies[0], significanceStudy];
    const base = output();
    required(base.studies[1]).evidenceQuote = required(significanceStudy.abstract[0]).text;
    required(base.studies[1]).evidenceType = "unclear";
    const accepted = {
      ...base,
      clinicalImplications: [{
        text: "The result was not statistically significant.",
        sources: [{ pmid: "456", quote: required(significanceStudy.abstract[0]).text }],
      }],
    };
    expect(validateEvidenceAnalysis(accepted, significanceStudies).clinicalImplications).toHaveLength(1);

    const reversed = {
      ...accepted,
      clinicalImplications: [{
        ...accepted.clinicalImplications[0],
        text: "The result was statistically significant.",
      }],
    };
    expect(() => validateEvidenceAnalysis(reversed, significanceStudies)).toThrow();

    const positiveSource = {
      ...significanceStudy,
      abstract: [{ label: "Results", text: "The result was statistically significant (p=0.01)." }],
    };
    const positiveStudies: [EvidenceStudy, EvidenceStudy] = [studies[0], positiveSource];
    const falselyNegative = {
      ...base,
      clinicalImplications: [{
        text: "The result was not statistically significant.",
        sources: [{ pmid: "456", quote: positiveSource.abstract[0]!.text }],
      }],
    };
    expect(() => validateEvidenceAnalysis(falselyNegative, positiveStudies)).toThrow();
  });

  it("recognizes no statistically significant difference as a negative significance statement", () => {
    const significanceStudy = {
      ...studies[1],
      abstract: [{
        label: "Results",
        text: "There was no statistically significant difference between groups (p=0.42).",
      }],
    };
    const selected: [EvidenceStudy, EvidenceStudy] = [studies[0], significanceStudy];
    const base = output();
    required(base.studies[1]).evidenceQuote = required(significanceStudy.abstract[0]).text;
    required(base.studies[1]).evidenceType = "unclear";
    const accepted = {
      ...base,
      clinicalImplications: [{
        text: "There was no statistically significant difference between groups (p=0.42).",
        sources: [{ pmid: "456", quote: required(significanceStudy.abstract[0]).text }],
      }],
    };
    expect(validateEvidenceAnalysis(accepted, selected).clinicalImplications).toHaveLength(1);
    const reversed = {
      ...accepted,
      clinicalImplications: [{
        ...accepted.clinicalImplications[0],
        text: "There was a statistically significant difference between groups (p=0.42).",
      }],
    };
    expect(() => validateEvidenceAnalysis(reversed, selected)).toThrow();
  });

  it("checks whether a cited confidence interval includes or excludes zero", () => {
    const intervalStudy = {
      ...studies[1],
      abstract: [{
        label: "Results",
        text: "The estimated effect was -2.4 (95% CI -3.1 to -1.7).",
      }],
    };
    const intervalStudies: [EvidenceStudy, EvidenceStudy] = [studies[0], intervalStudy];
    const base = output();
    required(base.studies[1]).evidenceQuote = required(intervalStudy.abstract[0]).text;
    required(base.studies[1]).evidenceType = "unclear";
    const accepted = {
      ...base,
      clinicalImplications: [{
        text: "The 95% CI excludes zero.",
        sources: [{ pmid: "456", quote: required(intervalStudy.abstract[0]).text }],
      }],
    };
    expect(validateEvidenceAnalysis(accepted, intervalStudies).clinicalImplications).toHaveLength(1);

    const incorrect = {
      ...accepted,
      clinicalImplications: [{
        ...accepted.clinicalImplications[0],
        text: "The 95% CI includes zero.",
      }],
    };
    expect(() => validateEvidenceAnalysis(incorrect, intervalStudies)).toThrow();
  });

  it("rejects contradictory confidence-interval relation claims", () => {
    const intervalStudy = {
      ...studies[1],
      abstract: [{
        label: "Results",
        text: "The estimated effect was -0.2 (95% CI -0.8 to 0.4).",
      }],
    };
    const intervalStudies: [EvidenceStudy, EvidenceStudy] = [studies[0], intervalStudy];
    const base = output();
    required(base.studies[1]).evidenceQuote = required(intervalStudy.abstract[0]).text;
    required(base.studies[1]).evidenceType = "unclear";
    const contradictory = {
      ...base,
      clinicalImplications: [{
        text: "The 95% confidence interval includes zero and excludes zero.",
        sources: [{ pmid: "456", quote: required(intervalStudy.abstract[0]).text }],
      }],
    };
    expect(() => validateEvidenceAnalysis(contradictory, intervalStudies)).toThrow();
  });

  it("recognizes fully written confidence interval labels", () => {
    const intervalStudy = {
      ...studies[1],
      abstract: [{
        label: "Results",
        text: "The estimated effect was -2.4 (95% confidence interval -3.1 to -1.7).",
      }],
    };
    const intervalStudies: [EvidenceStudy, EvidenceStudy] = [studies[0], intervalStudy];
    const base = output();
    required(base.studies[1]).evidenceQuote = required(intervalStudy.abstract[0]).text;
    required(base.studies[1]).evidenceType = "unclear";
    const accepted = {
      ...base,
      clinicalImplications: [{
        text: "The 95% confidence interval excludes zero.",
        sources: [{ pmid: "456", quote: required(intervalStudy.abstract[0]).text }],
      }],
    };
    expect(validateEvidenceAnalysis(accepted, intervalStudies).clinicalImplications).toHaveLength(1);
  });

  it("requires numeric values alongside effect-estimate and confidence-interval labels", () => {
    const cases = [
      ["effectEstimates", "The adjusted mean difference was statistically significant."],
      ["confidenceIntervals", "The confidence interval was reported."],
      ["confidenceIntervals", "The 95% CI was not provided in the abstract."],
    ] as const;
    for (const [field, sentence] of cases) {
      const intervalStudy = {
        ...studies[1],
        abstract: [{ label: "Results", text: sentence }],
      };
      const intervalStudies: [EvidenceStudy, EvidenceStudy] = [studies[0], intervalStudy];
      const candidate = output();
      const record = required(candidate.studies[1]);
      record.evidenceType = "unclear";
      record.evidenceQuote = sentence;
      Object.assign(record, { [field]: sentence });
      expect(() => validateEvidenceAnalysis(candidate, intervalStudies)).toThrow();
    }
  });

  it("does not mistake a nearby sample count for an effect estimate", () => {
    const cases = [
      { sentence: "The adjusted mean difference was observed among 120 patients.", accepted: false },
      { sentence: "The adjusted mean difference was -2.4 points.", accepted: true },
      { sentence: "The odds ratio = 1.2.", accepted: true },
    ] as const;
    for (const { sentence, accepted } of cases) {
      const source = { ...studies[1], abstract: [{ label: "Results", text: sentence }] };
      const selected: [EvidenceStudy, EvidenceStudy] = [studies[0], source];
      const candidate = output();
      const record = required(candidate.studies[1]);
      record.evidenceType = "unclear";
      record.evidenceQuote = sentence;
      Object.assign(record, { effectEstimates: sentence });
      if (accepted) {
        expect(validateEvidenceAnalysis(candidate, selected).studies[1]?.effectEstimates).toBe(sentence);
      } else {
        expect(() => validateEvidenceAnalysis(candidate, selected), sentence).toThrow();
      }
    }
  });

  it("rejects zero-based confidence-interval claims for ratio measures", () => {
    const ratioStudy = {
      ...studies[1],
      abstract: [{
        label: "Results",
        text: "The odds ratio was 1.2 (95% CI 1.1 to 1.3).",
      }],
    };
    const ratioStudies: [EvidenceStudy, EvidenceStudy] = [studies[0], ratioStudy];
    const base = output();
    required(base.studies[1]).evidenceQuote = required(ratioStudy.abstract[0]).text;
    const unsupportedNullClaim = {
      ...base,
      clinicalImplications: [{
        text: "The 95% CI excludes zero.",
        sources: [{ pmid: "456", quote: required(ratioStudy.abstract[0]).text }],
      }],
    };
    expect(() => validateEvidenceAnalysis(unsupportedNullClaim, ratioStudies)).toThrow();
  });

  it("fails closed when a cited abstract contains multiple confidence intervals", () => {
    const intervalStudy = {
      ...studies[1],
      abstract: [{
        label: "Results",
        text: "The primary outcome was -2.4 (95% CI -3.1 to -1.7), while the subgroup outcome was 0.2 (95% CI -0.4 to 0.8).",
      }],
    };
    const intervalStudies: [EvidenceStudy, EvidenceStudy] = [studies[0], intervalStudy];
    const base = output();
    required(base.studies[1]).evidenceQuote = required(intervalStudy.abstract[0]).text;
    required(base.studies[1]).evidenceType = "unclear";
    const ambiguous = {
      ...base,
      clinicalImplications: [{
        text: "The 95% CI excludes zero.",
        sources: [{ pmid: "456", quote: required(intervalStudy.abstract[0]).text }],
      }],
    };
    expect(() => validateEvidenceAnalysis(ambiguous, intervalStudies)).toThrow();
  });

  it("fails closed when confidence interval bounds use ambiguous comma-only notation", () => {
    const intervalStudy = {
      ...studies[1],
      abstract: [{
        label: "Results",
        text: "The estimated ratio was 1.1 (95% CI 0.8, 1.4).",
      }],
    };
    const intervalStudies: [EvidenceStudy, EvidenceStudy] = [studies[0], intervalStudy];
    const base = output();
    required(base.studies[1]).evidenceQuote = required(intervalStudy.abstract[0]).text;
    required(base.studies[1]).evidenceType = "unclear";
    const ambiguous = {
      ...base,
      clinicalImplications: [{
        text: "The 95% CI excludes zero.",
        sources: [{ pmid: "456", quote: required(intervalStudy.abstract[0]).text }],
      }],
    };
    expect(() => validateEvidenceAnalysis(ambiguous, intervalStudies)).toThrow();
  });

  it("does not infer the null-value interpretation for OR, RR or HR from a zero-based claim", () => {
    for (const measure of ["odds ratio", "risk ratio", "hazard ratio"]) {
      const ratioStudy = {
        ...studies[1],
        abstract: [{
          label: "Results",
          text: `The ${measure} was 1.2 (95% CI 1.1 to 1.3).`,
        }],
      };
      const ratioStudies: [EvidenceStudy, EvidenceStudy] = [studies[0], ratioStudy];
      const base = output();
      required(base.studies[1]).evidenceQuote = required(ratioStudy.abstract[0]).text;
      required(base.studies[1]).evidenceType = "unclear";
      const unsupportedNullClaim = {
        ...base,
        clinicalImplications: [{
          text: "The 95% CI excludes zero.",
          sources: [{ pmid: "456", quote: required(ratioStudy.abstract[0]).text }],
        }],
      };
      expect(() => validateEvidenceAnalysis(unsupportedNullClaim, ratioStudies), measure).toThrow();
    }
  });

  it("does not infer a zero null value from abbreviated OR, RR or HR labels", () => {
    for (const measure of ["OR", "RR", "HR"]) {
      const ratioStudy = {
        ...studies[1],
        abstract: [{
          label: "Results",
          text: `The ${measure} was 1.2 (95% CI 1.1 to 1.3).`,
        }],
      };
      const ratioStudies: [EvidenceStudy, EvidenceStudy] = [studies[0], ratioStudy];
      const base = output();
      required(base.studies[1]).evidenceQuote = required(ratioStudy.abstract[0]).text;
      required(base.studies[1]).evidenceType = "unclear";
      const unsupportedNullClaim = {
        ...base,
        clinicalImplications: [{
          text: "The 95% CI excludes zero.",
          sources: [{ pmid: "456", quote: required(ratioStudy.abstract[0]).text }],
        }],
      };
      expect(() => validateEvidenceAnalysis(unsupportedNullClaim, ratioStudies), measure).toThrow();
    }
  });

  it("accepts a reported limitation only when the displayed text is the exact author wording", () => {
    const limitationStudy = {
      ...studies[0],
      abstract: [{ label: "Limitations", text: "The study was limited by the small sample size." }],
    };
    const base = output();
    required(base.studies[0]).evidenceQuote = "The study was limited by the small sample size.";
    required(base.studies[0]).evidenceType = "unclear";
    const valid = { ...base, limitations: [{
      kind: "reported" as const,
      text: "The study was limited by the small sample size.",
      sources: [{ pmid: "123", quote: "The study was limited by the small sample size." }],
    }] };
    expect(validateEvidenceAnalysis(valid, [limitationStudy, studies[1]]).limitations[0]?.kind).toBe("reported");
    const paraphrased = { ...valid, limitations: [{ ...valid.limitations[0], text: "The authors reported that the sample was too small." }] };
    expect(() => validateEvidenceAnalysis(paraphrased, [limitationStudy, studies[1]])).toThrow();
    const unrelatedQuote = { ...valid, limitations: [{ ...valid.limitations[0], sources: [{ pmid: "123", quote: "The study was limited by the small sample size." }] }] };
    expect(() => validateEvidenceAnalysis(unrelatedQuote, studies)).toThrow();
  });

  it("does not misclassify attrition or a descriptive small sample as an author-stated limitation", () => {
    const cases = [
      "Twenty participants were lost to follow-up.",
      "The study had a small sample size of 20 participants.",
      "Follow-up lasted only 4 weeks.",
    ];
    for (const sentence of cases) {
      const source = { ...studies[0], abstract: [{ label: "Results", text: sentence }] };
      const candidate = {
        ...output(),
        limitations: [{
          kind: "reported" as const,
          text: sentence,
          sources: [{ pmid: "123", quote: sentence }],
        }],
      };
      expect(() => validateEvidenceAnalysis(candidate, [source, studies[1]]), sentence).toThrow();
    }
  });

  it("rejects an unrelated verbatim abstract sentence mislabeled as an author-reported limitation", () => {
    const unrelated = "Cultured human cells were exposed to compound A.";
    const source = {
      ...studies[0],
      abstract: [{ label: "Methods", text: unrelated }],
    };
    const candidate = {
      ...output(),
      limitations: [{
        kind: "reported" as const,
        text: unrelated,
        sources: [{ pmid: "123", quote: unrelated }],
      }],
    };
    expect(() => validateEvidenceAnalysis(candidate, [source, studies[1]])).toThrow();
  });

  it("fails closed on abstract-absence claims until completeness-aware verification exists", () => {
    const plausibleAbsence = { ...output(), limitations: [{
      kind: "not_reported_in_abstract" as const,
      text: "The abstract does not report the follow-up duration.",
      sources: [{ pmid: "123" }],
    }] };
    expect(() => validateEvidenceAnalysis(plausibleAbsence, studies)).toThrow();

    const compactNotation = {
      ...studies[0],
      abstract: [{ label: "Methods", text: "A randomized study enrolled N=50 participants." }],
    };
    const falseSampleAbsence = { ...output(), limitations: [{
      kind: "not_reported_in_abstract" as const,
      text: "The abstract does not report the sample size.",
      sources: [{ pmid: "123" }],
    }] };
    expect(() => validateEvidenceAnalysis(falseSampleAbsence, [compactNotation, studies[1]])).toThrow();
  });

  it("rejects absence claims contradicted by the abstract and unknown unverifiable topics", () => {
    const abstractWithFollowUp = {
      ...studies[0],
      abstract: [{ label: "Methods", text: "Cultured human cells were exposed to compound A and followed for 12 weeks. The sample included 20 cultures." }],
    };
    const falseAbsence = { ...output(), limitations: [{
      kind: "not_reported_in_abstract" as const,
      text: "The abstract does not report the follow-up duration.",
      sources: [{ pmid: "123" }],
    }] };
    expect(() => validateEvidenceAnalysis(falseAbsence, [abstractWithFollowUp, studies[1]])).toThrow();

    const unknownTopic = { ...falseAbsence, limitations: [{
      ...falseAbsence.limitations[0],
      text: "The abstract does not report the clinical relevance.",
    }] };
    expect(() => validateEvidenceAnalysis(unknownTopic, studies)).toThrow();
  });

  it("checks every cited abstract before claiming a detail is absent", () => {
    const secondStudy = {
      ...studies[1],
      abstract: [{ label: "Methods", text: "Participants were followed for 6 months after randomization." }],
    };
    const unsupportedAbsence = {
      ...output(),
      limitations: [{
        kind: "not_reported_in_abstract" as const,
        text: "The abstract does not report the follow-up duration.",
        sources: [{ pmid: "123" }, { pmid: "456" }],
      }],
    };
    expect(() => validateEvidenceAnalysis(unsupportedAbsence, [studies[0], secondStudy])).toThrow();
  });

  it("fails closed on AI-appraised limitations because quotation presence cannot prove relevance", () => {
    const appraisal = { ...output(), limitations: [{
      kind: "ai_appraisal" as const,
      text: "Possible design constraint: the small laboratory sample may limit generalizability.",
      sources: [{ pmid: "123", quote: required(studies[0].abstract[0]).text }],
    }] };
    expect(() => validateEvidenceAnalysis(appraisal, studies)).toThrow();
  });

  it("does not allow limitation categories to alter ordinary interpretation source validation", () => {
    const bad = { ...output(), agreements: [{
      text: "Similar methods.",
      sources: [{ pmid: "123", quote: "A fabricated quotation from nowhere." }, { pmid: "456", quote: required(studies[1].abstract[0]).text }],
    }] };
    expect(() => validateEvidenceAnalysis(bad, studies)).toThrow();
  });
  it("rejects a qualitative agreement when real quotations do not contain the claimed shared finding", () => {
    const deceptive = {
      ...output(),
      agreements: [{
        text: "Both studies demonstrate improved patient survival.",
        sources: [
          { pmid: "123", quote: required(studies[0].abstract[0]).text },
          { pmid: "456", quote: required(studies[1].abstract[0]).text },
        ],
      }],
    };
    expect(() => validateEvidenceAnalysis(deceptive, studies)).toThrow();
  });

  it("rejects a clinical implication attached to an unrelated but authentic abstract quotation", () => {
    const deceptive = {
      ...output(),
      clinicalImplications: [{
        text: "These findings establish that the intervention is safe and effective in patients.",
        sources: [{ pmid: "123", quote: required(studies[0].abstract[0]).text }],
      }],
    };
    expect(() => validateEvidenceAnalysis(deceptive, studies)).toThrow();
  });

  it("fails closed on disagreements until claim-level comparison can be verified", () => {
    const unsupported = {
      ...output(),
      disagreements: [{
        text: "The studies report conflicting effects.",
        sources: [
          { pmid: "123", quote: required(studies[0].abstract[0]).text },
          { pmid: "456", quote: required(studies[1].abstract[0]).text },
        ],
      }],
    };
    expect(() => validateEvidenceAnalysis(unsupported, studies)).toThrow();
  });

  it("accepts a narrowly verified disagreement when one abstract states and another explicitly negates the same claim", () => {
    const selected: [EvidenceStudy, EvidenceStudy] = [
      { ...studies[0], abstract: [{ label: "Results", text: "Treatment was effective. The outcome was measured at follow-up." }] },
      { ...studies[1], abstract: [{ label: "Results", text: "Treatment was not effective. The outcome was measured at follow-up." }] },
    ];
    const candidate = {
      ...output(),
      studies: selected.map((study) => ({
        pmid: study.pmid,
        ...Object.fromEntries(Object.keys(studyFields).map((key) => [key, null])),
        evidenceType: "unclear" as const,
        evidenceQuote: null,
      })),
      disagreements: [{
        text: "Treatment was effective.",
        sources: [
          { pmid: "123", quote: selected[0].abstract[0]!.text },
          { pmid: "456", quote: selected[1].abstract[0]!.text },
        ],
      }],
    };
    expect(validateEvidenceAnalysis(candidate, selected).disagreements).toHaveLength(1);
  });

  it("does not treat opposite-polarity sentences within one study as a cross-study disagreement", () => {
    const selected: [EvidenceStudy, EvidenceStudy] = [
      { ...studies[0], abstract: [{ label: "Results", text: "Treatment was effective. Treatment was not effective." }] },
      { ...studies[1], abstract: [{ label: "Results", text: "The participants completed the assessment." }] },
    ];
    const candidate = {
      ...output(),
      disagreements: [{
        text: "Treatment was effective.",
        sources: [
          { pmid: "123", quote: selected[0].abstract[0]!.text },
          { pmid: "456", quote: selected[1].abstract[0]!.text },
        ],
      }],
    };
    expect(() => validateEvidenceAnalysis(candidate, selected)).toThrow();
  });

  it("does not label merely different or unrelated excerpts as a verified disagreement", () => {
    const selected: [EvidenceStudy, EvidenceStudy] = [
      { ...studies[0], abstract: [{ label: "Results", text: "Treatment was effective. The outcome was measured at follow-up." }] },
      { ...studies[1], abstract: [{ label: "Results", text: "The participants completed the assessment. The outcome was measured at follow-up." }] },
    ];
    const candidate = {
      ...output(),
      disagreements: [{
        text: "Treatment was effective.",
        sources: [
          { pmid: "123", quote: selected[0].abstract[0]!.text },
          { pmid: "456", quote: selected[1].abstract[0]!.text },
        ],
      }],
    };
    expect(() => validateEvidenceAnalysis(candidate, selected)).toThrow();
  });

  it("rejects an agreement claim that is not present verbatim in every cited abstract", () => {
    const unsupported = {
      ...output(),
      agreements: [{
        text: "The sample included 20 cultures.",
        sources: [
          { pmid: "123", quote: required(studies[0].abstract[0]).text },
          { pmid: "456", quote: required(studies[1].abstract[0]).text },
        ],
      }],
    };
    expect(() => validateEvidenceAnalysis(unsupported, studies)).toThrow();
  });

  it("rejects paraphrased agreements even when each attached quotation is authentic", () => {
    const deceptive = {
      ...output(),
      agreements: [{
        text: "Both studies included participants or samples.",
        sources: [
          { pmid: "123", quote: required(studies[0].abstract[0]).text },
          { pmid: "456", quote: required(studies[1].abstract[0]).text },
        ],
      }],
    };
    expect(() => validateEvidenceAnalysis(deceptive, studies)).toThrow();
  });

  it("rejects paraphrased clinical implications with genuine but unrelated quotations", () => {
    const deceptive = {
      ...output(),
      clinicalImplications: [{
        text: "The intervention may improve clinical outcomes in patients.",
        sources: [{ pmid: "456", quote: required(studies[1].abstract[0]).text }],
      }],
    };
    expect(() => validateEvidenceAnalysis(deceptive, studies)).toThrow();
  });

  it("rejects agreement when the claim is absent from the actual cited excerpts", () => {
    const abstractText = "Methods were recorded. Both records report the same sample description.";
    const excerptOnly = "Methods were recorded.";
    const splitStudies = studies.map((study) => ({
      ...study,
      abstract: [{ label: "Methods", text: abstractText }],
    })) as [EvidenceStudy, EvidenceStudy];
    const base = output();
    const candidate = {
      ...base,
      studies: base.studies.map((record) => ({ ...record, evidenceQuote: abstractText })),
      agreements: [{
        text: "Both records report the same sample description.",
        sources: [
          { pmid: "123", quote: excerptOnly },
          { pmid: "456", quote: excerptOnly },
        ],
      }],
    };
    expect(() => validateEvidenceAnalysis(candidate, splitStudies)).toThrow();
  });

  it("rejects clinical statements absent from their attached genuine source excerpt", () => {
    const abstractText = "Methods were recorded. The authors reported a relevant clinical outcome.";
    const splitStudies = studies.map((study) => ({
      ...study,
      abstract: [{ label: "Methods", text: abstractText }],
    })) as [EvidenceStudy, EvidenceStudy];
    const base = output();
    const candidate = {
      ...base,
      studies: base.studies.map((record) => ({ ...record, evidenceQuote: abstractText })),
      clinicalImplications: [{
        text: "The authors reported a relevant clinical outcome.",
        sources: [{ pmid: "456", quote: "Methods were recorded." }],
      }],
    };
    expect(() => validateEvidenceAnalysis(candidate, splitStudies)).toThrow();
  });

  it("rejects empty, refused or unexpected result structures", () => {
    expect(() => validateEvidenceAnalysis(undefined, studies)).toThrow();
    expect(() => validateEvidenceAnalysis({ ...output(), citations: ["Invented"] }, studies)).toThrow();
  });

  it("requires abstract-specific semantic signals for objective, design, methods, population and findings", () => {
    const source: EvidenceStudy = {
      ...studies[1],
      abstract: [{ label: "Abstract", text: "This study aimed to evaluate intervention A. This randomized controlled trial enrolled 120 adults with condition X. Data were collected at baseline. The dosage increased to 10 mg daily. The intervention group had a significantly lower mean score at follow-up." }],
    };
    const selected: [EvidenceStudy, EvidenceStudy] = [studies[0], source];
    const cases = [
      ["objective", "Data were collected at baseline."],
      ["design", "Data were collected at baseline."],
      ["methods", "The intervention group had a significantly lower mean score at follow-up."],
      ["population", "Data were collected at baseline."],
      ["findings", "Data were collected at baseline."],
      ["findings", "The dosage increased to 10 mg daily."],
    ] as const;
    for (const [field, quote] of cases) {
      const candidate = output();
      const record = required(candidate.studies[1]);
      record.evidenceType = "unclear";
      record.evidenceQuote = required(source.abstract[0]).text;
      Object.assign(record, { [field]: quote });
      expect(() => validateEvidenceAnalysis(candidate, selected), field).toThrow();
    }
    const titleOnly = output();
    const titleSource = { ...source, title: "A randomized controlled trial of intervention A" };
    required(titleOnly.studies[1]).evidenceType = "unclear";
    Object.assign(required(titleOnly.studies[1]), { design: titleSource.title });
    expect(() => validateEvidenceAnalysis(titleOnly, [studies[0], titleSource])).toThrow();
  });


  it("rejects generic keywords as proof of outcomes, eligibility or reported limitations", () => {
    const source: EvidenceStudy = {
      ...studies[1],
      abstract: [{ label: "Abstract", text: "Participants were included. The score was recorded. The study had bias." }],
    };
    const selected: [EvidenceStudy, EvidenceStudy] = [studies[0], source];
    const cases = [
      ["inclusionCriteria", "Participants were included."],
      ["outcomes", "The score was recorded."],
      ["reportedLimitations", "The study had bias."],
    ] as const;
    for (const [field, quote] of cases) {
      const candidate = output();
      const record = required(candidate.studies[1]);
      record.evidenceType = "unclear";
      record.evidenceQuote = required(source.abstract[0]).text;
      Object.assign(record, { [field]: quote });
      expect(() => validateEvidenceAnalysis(candidate, selected), field).toThrow();
    }
  });

  it("accepts explicit abstract language for objectives, methods, outcomes and eligibility", () => {
    const abstract = "This study aimed to evaluate intervention A. Methods: participants were randomly assigned. Inclusion criteria required adults aged 18 to 65 years. The primary outcome was measured at 12 weeks.";
    const source: EvidenceStudy = { ...studies[1], abstract: [{ label: "Abstract", text: abstract }] };
    const candidate = output();
    const record = required(candidate.studies[1]);
    record.evidenceType = "unclear";
    record.evidenceQuote = abstract;
    Object.assign(record, {
      objective: "This study aimed to evaluate intervention A.",
      methods: "Methods: participants were randomly assigned.",
      inclusionCriteria: "Inclusion criteria required adults aged 18 to 65 years.",
      outcomes: "The primary outcome was measured at 12 weeks.",
    });
    expect(() => validateEvidenceAnalysis(candidate, [studies[0], source])).not.toThrow();
  });

  it("does not classify background mentions of patients or animals as the study evidence type", () => {
    const backgroundOnlyHuman = { ...studies[1], abstract: [{ label: "Background", text: "Patients with this disease are commonly treated with therapy A." }] };
    const backgroundOnlyAnimal = { ...studies[1], abstract: [{ label: "Background", text: "Animal models are often used to study this disease." }] };
    const humanOutput = output();
    required(humanOutput.studies[1]).evidenceType = "clinical";
    required(humanOutput.studies[1]).evidenceQuote = required(backgroundOnlyHuman.abstract[0]).text;
    expect(() => validateEvidenceAnalysis(humanOutput, [studies[0], backgroundOnlyHuman])).toThrow();

    const animalOutput = output();
    required(animalOutput.studies[1]).evidenceType = "animal";
    required(animalOutput.studies[1]).evidenceQuote = required(backgroundOnlyAnimal.abstract[0]).text;
    expect(() => validateEvidenceAnalysis(animalOutput, [studies[0], backgroundOnlyAnimal])).toThrow();
  });

  it("requires abstract wording for review classification, not publication metadata alone", () => {
    const metadataOnly = { ...studies[1], pubTypes: ["Systematic Review"], abstract: [{ label: "Abstract", text: "This study evaluated the available evidence." }] };
    const candidate = output();
    required(candidate.studies[1]).evidenceType = "review";
    required(candidate.studies[1]).evidenceQuote = required(metadataOnly.abstract[0]).text;
    expect(() => validateEvidenceAnalysis(candidate, [studies[0], metadataOnly])).toThrow();

    const explicit = { ...metadataOnly, abstract: [{ label: "Abstract", text: "This systematic review evaluated the available evidence." }] };
    const accepted = output();
    required(accepted.studies[1]).evidenceType = "review";
    required(accepted.studies[1]).evidenceQuote = required(explicit.abstract[0]).text;
    expect(() => validateEvidenceAnalysis(accepted, [studies[0], explicit])).not.toThrow();

    for (const abstractText of [
      "This systematic review was cited in earlier clinical guidelines.",
      "This meta-analysis was mentioned in the background of the present study.",
    ]) {
      const incidental = { ...metadataOnly, abstract: [{ label: "Abstract", text: abstractText }] };
      const rejected = output();
      required(rejected.studies[1]).evidenceType = "review";
      required(rejected.studies[1]).evidenceQuote = abstractText;
      expect(() => validateEvidenceAnalysis(rejected, [studies[0], incidental]), abstractText).toThrow();
    }
  });

  it("accepts explicit study-level wording for clinical, animal, in-vitro and review evidence types", () => {
    const cases = [
      ["clinical", "This clinical trial enrolled 120 patients with condition X.", ["Randomized Controlled Trial"]],
      ["animal", "Animal models were used to evaluate intervention A.", ["Journal Article"]],
      ["in-vitro", "The in vitro study was conducted using cultured human cells.", ["Journal Article"]],
      ["review", "This systematic review evaluated the available clinical evidence.", ["Systematic Review"]],
    ] as const;
    for (const [evidenceType, abstractText, pubTypes] of cases) {
      const source: EvidenceStudy = { ...studies[1], pubTypes: [...pubTypes], abstract: [{ label: "Abstract", text: abstractText }] };
      const candidate = output();
      required(candidate.studies[1]).evidenceType = evidenceType;
      required(candidate.studies[1]).evidenceQuote = abstractText;
      expect(() => validateEvidenceAnalysis(candidate, [studies[0], source]), evidenceType).not.toThrow();
    }
  });



  it("rejects review wording in the abstract when PubMed publication type does not identify a review", () => {
    const source: EvidenceStudy = {
      ...studies[1],
      pubTypes: ["Randomized Controlled Trial"],
      abstract: [{ label: "Abstract", text: "This systematic review evaluated the available clinical evidence." }],
    };
    const candidate = output();
    required(candidate.studies[1]).evidenceType = "review";
    required(candidate.studies[1]).evidenceQuote = required(source.abstract[0]).text;
    expect(() => validateEvidenceAnalysis(candidate, [studies[0], source])).toThrow();
  });

  it("does not label a study clinical when the same evidence quote identifies animal or in-vitro work", () => {
    const cases = [
      "This clinical trial enrolled 120 patients, and animal models were used for the experiments.",
      "This clinical trial enrolled 120 patients, while cells were cultured and exposed in vitro.",
    ];
    for (const abstractText of cases) {
      const source: EvidenceStudy = { ...studies[1], abstract: [{ label: "Abstract", text: abstractText }] };
      const candidate = output();
      required(candidate.studies[1]).evidenceType = "clinical";
      required(candidate.studies[1]).evidenceQuote = abstractText;
      expect(() => validateEvidenceAnalysis(candidate, [studies[0], source])).toThrow();
    }
  });

  it("accepts common plural animal and in-vitro study descriptions", () => {
    const cases = [
      ["animal", "Mice were treated with intervention A and monitored for 12 weeks."],
      ["animal", "Rats were randomly assigned to two treatment groups."],
      ["in-vitro", "In vitro experiments were performed using cultured human cells."],
      ["in-vitro", "Ex vivo studies were conducted on isolated tissue samples."],
    ] as const;
    for (const [evidenceType, abstractText] of cases) {
      const source: EvidenceStudy = { ...studies[1], abstract: [{ label: "Abstract", text: abstractText }] };
      const candidate = output();
      required(candidate.studies[1]).evidenceType = evidenceType;
      required(candidate.studies[1]).evidenceQuote = abstractText;
      expect(() => validateEvidenceAnalysis(candidate, [studies[0], source]), abstractText).not.toThrow();
    }
  });

  it("recognizes singular passive wording for animal and in-vitro study evidence", () => {
    const cases = [
      ["animal", "A rat was treated with intervention A and monitored for 12 weeks."],
      ["in-vitro", "A cell was cultured and exposed to compound A."],
      ["in-vitro", "A tissue was isolated and treated with compound A."],
    ] as const;
    for (const [evidenceType, abstractText] of cases) {
      const source: EvidenceStudy = { ...studies[1], abstract: [{ label: "Abstract", text: abstractText }] };
      const candidate = output();
      required(candidate.studies[1]).evidenceType = evidenceType;
      required(candidate.studies[1]).evidenceQuote = abstractText;
      expect(() => validateEvidenceAnalysis(candidate, [studies[0], source]), abstractText).not.toThrow();
    }
  });

  it("recognizes singular animal-model and patient study descriptions", () => {
    const cases = [
      ["animal", "An animal model was used to evaluate intervention A."],
      ["animal", "A mouse model was treated with intervention A."],
      ["clinical", "A patient was enrolled and treated with intervention A."],
    ] as const;
    for (const [evidenceType, abstractText] of cases) {
      const source: EvidenceStudy = { ...studies[1], abstract: [{ label: "Abstract", text: abstractText }] };
      const candidate = output();
      required(candidate.studies[1]).evidenceType = evidenceType;
      required(candidate.studies[1]).evidenceQuote = abstractText;
      expect(() => validateEvidenceAnalysis(candidate, [studies[0], source]), abstractText).not.toThrow();
    }
  });

  it("does not treat generic random assignment as proof of human participants", () => {
    const abstractText = "Rats were randomly assigned to two treatment groups.";
    const source: EvidenceStudy = { ...studies[1], abstract: [{ label: "Abstract", text: abstractText }] };
    const candidate = output();
    required(candidate.studies[1]).evidenceType = "animal";
    required(candidate.studies[1]).evidenceQuote = abstractText;
    expect(() => validateEvidenceAnalysis(candidate, [studies[0], source])).not.toThrow();
  });

  it("does not treat generic participants or subjects as proof of a human clinical study", () => {
    const unsupportedTexts = [
      "Participants were randomly assigned to two treatment groups.",
      "Participants were enrolled into two experimental groups.",
      "Subjects were assigned to two treatment groups.",
    ];
    for (const abstractText of unsupportedTexts) {
      const source: EvidenceStudy = { ...studies[1], abstract: [{ label: "Abstract", text: abstractText }] };
      const unsupported = output();
      required(unsupported.studies[1]).evidenceType = "clinical";
      required(unsupported.studies[1]).evidenceQuote = abstractText;
      expect(() => validateEvidenceAnalysis(unsupported, [studies[0], source]), abstractText).toThrow();
    }

    const supportedTexts = [
      "Human participants were randomly assigned to two treatment groups.",
      "Patients were enrolled into two treatment groups.",
    ];
    for (const abstractText of supportedTexts) {
      const source: EvidenceStudy = { ...studies[1], abstract: [{ label: "Abstract", text: abstractText }] };
      const supported = output();
      required(supported.studies[1]).evidenceType = "clinical";
      required(supported.studies[1]).evidenceQuote = abstractText;
      expect(() => validateEvidenceAnalysis(supported, [studies[0], source])).not.toThrow();
    }
  });

  it("rejects animal or clinical labels when one excerpt signals both human and animal research", () => {
    const abstractText = "Mice were treated with intervention A, and patients were enrolled to receive intervention B.";
    for (const evidenceType of ["animal", "clinical"] as const) {
      const source: EvidenceStudy = { ...studies[1], abstract: [{ label: "Abstract", text: abstractText }] };
      const candidate = output();
      required(candidate.studies[1]).evidenceType = evidenceType;
      required(candidate.studies[1]).evidenceQuote = abstractText;
      expect(() => validateEvidenceAnalysis(candidate, [studies[0], source]), evidenceType).toThrow();
    }
  });

  it("rejects a single evidence-setting label when one excerpt signals both animal and in-vitro work", () => {
    const abstractText = "Mice were treated with intervention A, and isolated cells were cultured and exposed to compound B.";
    for (const evidenceType of ["animal", "in-vitro"] as const) {
      const source: EvidenceStudy = { ...studies[1], abstract: [{ label: "Abstract", text: abstractText }] };
      const candidate = output();
      required(candidate.studies[1]).evidenceType = evidenceType;
      required(candidate.studies[1]).evidenceQuote = abstractText;
      expect(() => validateEvidenceAnalysis(candidate, [studies[0], source]), evidenceType).toThrow();
    }
  });

  it("does not classify incidental animal or cell mentions as performed study designs", () => {
    const cases = [
      ["animal", "Animal models are discussed as a possible future direction."],
      ["in-vitro", "The clinical protocol was informed by prior in vitro studies."],
    ] as const;
    for (const [evidenceType, abstractText] of cases) {
      const source: EvidenceStudy = { ...studies[1], abstract: [{ label: "Abstract", text: abstractText }] };
      const candidate = output();
      required(candidate.studies[1]).evidenceType = evidenceType;
      required(candidate.studies[1]).evidenceQuote = abstractText;
      expect(() => validateEvidenceAnalysis(candidate, [studies[0], source]), abstractText).toThrow();
    }
  });
});