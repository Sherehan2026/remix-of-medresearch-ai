import { describe, expect, it } from "vitest";
import { evidenceInputSchema, hasExactPubMedRecordSet, hasVerifiableAbstract, matchesAuthoritativePubMedStudy, retainAvailableComparisonSelections, studyFields, toggleComparisonSelection, validateEvidenceAnalysis, type EvidenceStudy } from "@/lib/evidence";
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
    pubTypes: ["Clinical Trial"], source: "PubMed",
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
  it("preserves missing sample sizes as unavailable and rejects invented numbers in study data", () => {
    const result = validateEvidenceAnalysis(output(), studies);
    expect(required(result.studies[0]).sampleSize).toBeNull();
    const bad = output(); Object.assign(required(bad.studies[0]), { sampleSize: "1000 participants" });
    expect(() => validateEvidenceAnalysis(bad, studies)).toThrow();
  });
  it("rejects unknown study IDs and fabricated source excerpts", () => {
    const bad = output(); const first = required(bad.studies[0]); first.pmid = "999";
    expect(() => validateEvidenceAnalysis(bad, studies)).toThrow();
    first.pmid = "123"; first.evidenceQuote = "A clinical trial proved benefit.";
    expect(() => validateEvidenceAnalysis(bad, studies)).toThrow();
  });
  it("rejects a quote that matches only part of a source word", () => {
    const bad = output();
    Object.assign(required(bad.studies[0]), { methods: "ultured human cells" });
    expect(() => validateEvidenceAnalysis(bad, studies)).toThrow();
  });
  it("accepts an exact excerpt with intact word boundaries", () => {
    const valid = output();
    Object.assign(required(valid.studies[0]), { methods: "Cultured human cells" });
    expect(validateEvidenceAnalysis(valid, studies).studies[0]?.methods).toBe("Cultured human cells");
  });
  it("does not accept title-only claims as reported numerical results", () => {
    const bad = output(); Object.assign(required(bad.studies[0]), { numericalResults: "Cell study" });
    expect(() => validateEvidenceAnalysis(bad, studies)).toThrow();
  });
  it("requires two studies to support a claimed agreement", () => {
    const bad = { ...output(), agreements: [{ text: "Similar designs.", sources: [{ pmid: "123", quote: required(studies[0].abstract[0]).text }] }] };
    expect(() => validateEvidenceAnalysis(bad, studies)).toThrow();
  });
  it("rejects unsupported statistics in interpretations", () => {
    const bad = { ...output(), clinicalImplications: [{ text: "There were 999 participants.", sources: [{ pmid: "456", quote: required(studies[1].abstract[0]).text }] }] };
    expect(() => validateEvidenceAnalysis(bad, studies)).toThrow();
  });
  it("blocks treatment recommendations in every interpretation section", () => {
    const sections = ["agreements", "disagreements", "limitations", "clinicalImplications"] as const;
    const advice = [
      "Clinicians should prescribe this treatment to patients.",
      "Patients may benefit from starting this medication.",
      "Clinicians could consider administering the intervention.",
      "The treatment is recommended for patients.",
      "This treatment should be offered to patients.",
      "This medication may be appropriate for patients.",
      "The intervention must be administered to people.",
      "This medication could be offered to patients.",
      "This treatment may be considered for selected patients.",
      "The drug might be prescribed to people with this condition.",
      "We recommend that clinicians use this intervention.",
      "The evidence supports use of this treatment in patients.",
      "The findings warrant treatment for selected patients.",
      "The authors advise healthcare professionals to prescribe this medication.",
      "Patients are urged to receive this treatment.",
      "Clinicians are encouraged to prescribe this medication.",
      "The evidence urges clinicians to use this intervention.",
    ];
    for (const section of sections) {
      for (const text of advice) {
        const bad = {
          ...output(),
          [section]: [{ text, sources: [{ pmid: "456", quote: required(studies[1].abstract[0]).text }] }],
        };
        expect(() => validateEvidenceAnalysis(bad, studies), section + ": " + text).toThrow();
      }
    }
  });
  it("continues to allow cautious non-prescriptive research relevance language", () => {
    const cautious = {
      ...output(),
      clinicalImplications: [{
        text: "These findings may warrant further study in larger clinical populations.",
        sources: [{ pmid: "456", quote: required(studies[1].abstract[0]).text }],
      }],
    };
    const result = validateEvidenceAnalysis(cautious, studies);
    expect(result.clinicalImplications[0]?.semanticSupport).toBe("unverified");
    expect(result.clinicalImplications[0]?.crossStudyComparability).toBe("not-applicable");
    expect(result.clinicalImplications[0]?.sources[0]).toMatchObject({
      evidenceScope: "pubmed-abstract",
      quoteVerification: "normalized-text-match",
    });
    expect(result.clinicalImplications[0]?.sources[0]?.quote).toBe(required(studies[1].abstract[0]).text);
  });
  it("marks cross-study agreement and disagreement as not semantically verified", () => {
    const sourceA = required(studies[0].abstract[0]).text;
    const sourceB = required(studies[1].abstract[0]).text;
    const result = validateEvidenceAnalysis({
      ...output(),
      agreements: [{ text: "The studies report comparable outcomes.", sources: [{ pmid: "123", quote: sourceA }, { pmid: "456", quote: sourceB }] }],
      disagreements: [{ text: "The findings differ.", sources: [{ pmid: "123", quote: sourceA }, { pmid: "456", quote: sourceB }] }],
    }, studies);
    expect(result.agreements[0]?.crossStudyComparability).toBe("unverified");
    expect(result.disagreements[0]?.crossStudyComparability).toBe("unverified");
    expect(result.limitations).toEqual([]);
  });
  it("rejects empty, refused or unexpected result structures", () => {
    expect(() => validateEvidenceAnalysis(undefined, studies)).toThrow();
    expect(() => validateEvidenceAnalysis({ ...output(), citations: ["Invented"] }, studies)).toThrow();
  });
});
describe("exact authoritative PubMed record set", () => {
  it("accepts each requested PMID exactly once", () => {
    expect(hasExactPubMedRecordSet(["123", "456"], [{ pmid: "123" }, { pmid: "456" }])).toBe(true);
  });

  it("rejects duplicate records even when the unique PMID count matches the request", () => {
    expect(hasExactPubMedRecordSet(["123", "456"], [{ pmid: "123" }, { pmid: "123" }])).toBe(false);
  });

  it("rejects missing, unexpected, or duplicate requested identifiers", () => {
    expect(hasExactPubMedRecordSet(["123", "456"], [{ pmid: "123" }])).toBe(false);
    expect(hasExactPubMedRecordSet(["123", "456"], [{ pmid: "123" }, { pmid: "789" }])).toBe(false);
    expect(hasExactPubMedRecordSet(["123", "123"], [{ pmid: "123" }, { pmid: "123" }])).toBe(false);
  });
});
