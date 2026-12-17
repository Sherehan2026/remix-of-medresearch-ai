import { describe, expect, it } from "vitest";
import type { Study } from "@/lib/pubmed";
import { toBibTeX, toRis } from "@/lib/citation-export";
import { vancouver } from "@/lib/pubmed";
import { decodeStudy } from "@/lib/library";

const study: Study = {
  pmid: "123456", title: "A study on {evidence} & outcomes", authors: ["Smith AB", "Jones CD"],
  journal: "J Test", journalFull: "Journal of Tests", year: "2024", volume: "12", issue: "3",
  pages: "45-52", doi: "10.1000/example", abstract: [], pubTypes: ["Journal Article"],
  sourceUrl: "https://doi.org/10.1000/example",
  sourceReferences: [{ provider: "Crossref", identifierType: "doi", identifier: "10.1000/example", recordUrl: "https://api.crossref.org/works/10.1000%2Fexample" }],
};

describe("citation export", () => {
  it("exports RIS with authors, publication metadata and identifiers", () => {
    const ris = toRis([study]);
    expect(ris).toContain("TY  - JOUR");
    expect(ris).toContain("AU  - Smith, AB");
    expect(ris).toContain("TI  - A study on {evidence} & outcomes");
    expect(ris).toContain("JO  - Journal of Tests");
    expect(ris).toContain("DO  - 10.1000/example");
    expect(ris).toContain("SP  - 45");
    expect(ris).toContain("EP  - 52");
    expect(ris).toContain("AN  - PMID: 123456");
    expect(ris).toContain("ER  - ");
  });

  it("preserves source-specific publication dates and year conflicts in RIS notes", () => {
    const record: Study = {
      ...study,
      year: "2026",
      metadataConflicts: ["year"],
      publicationDates: {
        pubmed: { journalIssue: { year: "2026", month: "Dec", day: "8" }, articleDates: [{ year: "2026", month: "12", day: "8" }] },
        crossref: { published: [[2027, 2]], publishedOnline: [[2026, 12, 8]], publishedPrint: [[2027, 2]] },
      },
    };
    const ris = toRis([record]);
    expect(ris).toContain("PubMed journal issue date: 2026 Dec 8");
    expect(ris).toContain("PubMed article date: 2026 12 8");
    expect(ris).toContain("Crossref publishedOnline date: 2026-12-8");
    expect(ris).toContain("Crossref publishedPrint date: 2027-2");
    expect(ris).toContain("Publication year conflict: source years disagree; no authoritative year selected.");
    expect(ris).not.toContain("PY  - 2026");
  });

  it("maps only explicit recognized publication types to RIS and BibTeX item types", () => {
    const cases: Array<{ type: string[]; ris: string; bib: string }> = [
      { type: ["journal-article"], ris: "JOUR", bib: "@article{" },
      { type: ["Review"], ris: "JOUR", bib: "@article{" },
      { type: ["book"], ris: "BOOK", bib: "@book{" },
      { type: ["book-chapter"], ris: "CHAP", bib: "@incollection{" },
      { type: ["proceedings-article"], ris: "CPAPER", bib: "@inproceedings{" },
      { type: ["report"], ris: "RPRT", bib: "@techreport{" },
      { type: ["thesis"], ris: "THES", bib: "@misc{" },
      { type: ["dataset"], ris: "DATA", bib: "@misc{" },
      { type: ["preprint"], ris: "UNPB", bib: "@unpublished{" },
    ];
    for (const item of cases) {
      const record = { ...study, pubTypes: item.type };
      expect(toRis([record])).toContain(`TY  - ${item.ris}`);
      expect(toBibTeX([record])).toContain(item.bib);
    }
  });

  it("uses generic export types for absent, unknown, or conflicting publication type metadata", () => {
    for (const record of [
      { ...study, pubTypes: [] },
      { ...study, pubTypes: ["provider-specific-unrecognized-type"] },
      { ...study, pubTypes: ["book", "journal-article"] },
      { ...study, pubTypes: ["book"], metadataConflicts: ["pubTypes"] as NonNullable<Study["metadataConflicts"]> },
    ]) {
      expect(toRis([record])).toContain("TY  - GEN");
      expect(toRis([record])).not.toContain("TY  - JOUR");
      expect(toBibTeX([record])).toContain("@misc{");
      expect(toBibTeX([record])).not.toContain("@article{");
    }
  });

  it("does not label books, chapters, conference papers or generic records as journal containers", () => {
    const nonArticles: Study[] = [
      { ...study, pubTypes: ["book"] },
      { ...study, pubTypes: ["book-chapter"] },
      { ...study, pubTypes: ["proceedings-article"] },
      { ...study, pubTypes: [] },
    ];
    for (const record of nonArticles) {
      expect(toRis([record])).not.toContain("JO  -");
      expect(toBibTeX([record])).not.toContain("journal =");
    }
    const article = { ...study, pubTypes: ["journal-article"] };
    expect(toRis([article])).toContain("JO  - Journal of Tests");
    expect(toBibTeX([article])).toContain("journal = {Journal of Tests}");
  });

  it("preserves family/given-name boundaries for PubMed, Europe PMC and Crossref authors", () => {
    const initials = toBibTeX([{ ...study, authors: ["Smith AB", "van der Waals J"] }]);
    expect(initials).toContain("author = {Smith, AB and van der Waals, J}");
    const fullNames = toBibTeX([{ ...study, authors: ["Smith, John A", "Jones, Mary B"] }]);
    expect(fullNames).toContain("author = {Smith, John A and Jones, Mary B}");
    const ris = toRis([{ ...study, authors: ["Smith AB", "Smith, John A"] }]);
    expect(ris).toContain("AU  - Smith, AB");
    expect(ris).toContain("AU  - Smith, John A");
  });

  it("exports BibTeX with escaped special characters and available fields only", () => {
    const bib = toBibTeX([study]);
    expect(bib).toContain("@article{Smith2024A1,");
    expect(bib).toContain("title = {A study on \\{evidence\\} \\& outcomes}");
    expect(bib).toContain("author = {Smith, AB and Jones, CD}");
    expect(bib).toContain("doi = {10.1000/example}");
    expect(bib).toContain("pmid = {123456}");
    const special = toBibTeX([{ ...study, title: "Cost $5 ^ 2 ~ 10" }]);
    expect(special).toContain(String.raw`Cost \$5 \textasciicircum{} 2 \textasciitilde{} 10`);
  });

  it("retains all provider record identifiers as provenance in RIS and BibTeX", () => {
    const linked: Study = {
      ...study,
      sourceReferences: [
        { provider: "PubMed", identifierType: "pmid", identifier: "123456", recordUrl: "https://pubmed.ncbi.nlm.nih.gov/123456/" },
        { provider: "OpenAlex", identifierType: "openalex", identifier: "https://openalex.org/W1234567890", recordUrl: "https://openalex.org/W1234567890" },
        { provider: "Crossref", identifierType: "doi", identifier: "10.1000/example", recordUrl: "https://api.crossref.org/works/10.1000%2Fexample" },
      ],
    };
    const ris = toRis([linked]);
    const bib = toBibTeX([linked]);
    expect(ris).toContain("N1  - Source record: PubMed:pmid:123456");
    expect(ris).toContain("N1  - Source record: OpenAlex:openalex:https://openalex.org/W1234567890");
    expect(ris).toContain("N1  - Source record: Crossref:doi:10.1000/example");
    expect(ris).toContain("N1  - Source record URL: PubMed: https://pubmed.ncbi.nlm.nih.gov/123456/");
    expect(ris).toContain("N1  - Source record URL: OpenAlex: https://openalex.org/W1234567890");
    expect(ris).toContain("N1  - Source record URL: Crossref: https://api.crossref.org/works/10.1000%2Fexample");
    expect(bib).toContain("Source records: PubMed:pmid:123456; OpenAlex:openalex:https://openalex.org/W1234567890; Crossref:doi:10.1000/example");
    expect(bib).toContain(String.raw`note = {Source records: PubMed:pmid:123456; OpenAlex:openalex:https://openalex.org/W1234567890; Crossref:doi:10.1000/example; Source record URLs: PubMed: https://pubmed.ncbi.nlm.nih.gov/123456/; OpenAlex: https://openalex.org/W1234567890; Crossref: https://api.crossref.org/works/10.1000\%2Fexample}`);
  });

  it("emits a single note field when source provenance and fallback identifiers coexist", () => {
    const source = {
      ...study,
      pmid: "PMCID:unparseable-provider-id",
      doi: "",
      sourceReferences: [{
        provider: "Europe PMC" as const,
        identifierType: "europepmc" as const,
        identifier: "MED:123456",
        recordUrl: "https://europepmc.org/article/MED/123456",
      }],
    };
    const bib = toBibTeX([source]);
    expect(bib.match(/^\s*note\s*=/gm)).toHaveLength(1);
    expect(bib).toContain("Source records: Europe PMC:europepmc:MED:123456");
    expect(bib).toContain("MedResearch source ID: PMCID:unparseable-provider-id");
  });

  it("preserves PMCID and non-DOI source identifiers in BibTeX", () => {
    const pmcidStudy = { ...study, pmid: "PMCID:PMC7654321", doi: "" };
    const pmcidBib = toBibTeX([pmcidStudy]);
    expect(pmcidBib).toContain("pmcid = {PMC7654321}");
    expect(pmcidBib).not.toContain("pmid = {");
    const pmcidUrlBib = toBibTeX([{ ...study, pmid: "PMCID:https://www.ncbi.nlm.nih.gov/pmc/articles/PMC7654321/", doi: "" }]);
    expect(pmcidUrlBib).toContain("pmcid = {PMC7654321}");
    expect(pmcidUrlBib).not.toContain("pmcid = {https://");

    const openAlexStudy = { ...study, pmid: "OPENALEX:W1234567890", doi: "" };
    const openAlexBib = toBibTeX([openAlexStudy]);
    expect(openAlexBib).toContain("MedResearch source ID: OPENALEX:W1234567890");
  });

  it("parses en-dash and em-dash page ranges without corrupting electronic article numbers", () => {
    const enDash = toRis([{ ...study, pages: "101–109" }]);
    expect(enDash).toContain("SP  - 101");
    expect(enDash).toContain("EP  - 109");
    const emDash = toRis([{ ...study, pages: "e12345" }]);
    expect(emDash).toContain("SP  - e12345");
    expect(emDash).not.toContain("EP  -");
  });

  it("keeps RIS fields on one line and ignores unverified stored source URLs", () => {
    const ris = toRis([{ ...study, pmid: "unverified-id", title: `First line\nTY  - BOOK`, sourceUrl: `https://example.org/a\nER  - `, doi: "" }]);
    expect(ris).toContain("TI  - First line TY - BOOK");
    expect(ris).not.toContain("example.org");
    expect(ris).not.toContain("UR  -");
    expect(ris.split("\n").every((line) => !/^TY - BOOK$|^ER - $/.test(line))).toBe(true);
  });

  it("never exports an untrusted stored URL when no verifiable identifier exists", () => {
    const unverified: Study = {
      ...study,
      pmid: "OPENALEX:unknown",
      doi: "",
      sourceUrl: "https://attacker.example/fake-record",
      sourceReferences: [
        { provider: "OpenAlex", identifierType: "openalex", identifier: "not-a-work-id", recordUrl: "https://attacker.example/fake-record" },
      ],
    };
    const ris = toRis([unverified]);
    const bib = toBibTeX([unverified]);
    expect(ris).not.toContain("attacker.example");
    expect(ris).not.toContain("UR  -");
    expect(ris).not.toContain("Source record: OpenAlex:openalex:not-a-work-id");
    expect(bib).not.toContain("attacker.example");
    expect(bib).not.toContain("url =");
    expect(bib).not.toContain("Source records: OpenAlex:openalex:not-a-work-id");
  });

  it("omits bibliographic fields flagged as conflicting instead of exporting a selected value as authoritative", () => {
    const conflicted: Study = {
      ...study,
      metadataConflicts: ["title", "authors", "journalFull", "year", "volume", "issue", "pages", "doi"],
    };
    const ris = toRis([conflicted]);
    const bib = toBibTeX([conflicted]);
    expect(ris).not.toContain("TI  -");
    expect(ris).not.toContain("AU  -");
    expect(ris).not.toContain("JO  -");
    expect(ris).not.toContain("PY  -");
    expect(ris).not.toContain("VL  -");
    expect(ris).not.toContain("IS  -");
    expect(ris).not.toContain("SP  -");
    expect(ris).not.toContain("DO  -");
    expect(bib).not.toContain("title =");
    expect(bib).not.toContain("author =");
    expect(bib).not.toContain("journal =");
    expect(bib).not.toContain("year =");
    expect(bib).not.toContain("volume =");
    expect(bib).not.toContain("number =");
    expect(bib).not.toContain("pages =");
    expect(bib).not.toContain("doi =");
    expect(ris).toContain("AN  - PMID: 123456");
    expect(bib).toContain("pmid = {123456}");
  });

  it("withholds conflicted DOI identifiers and DOI record URLs from export provenance", () => {
    const conflicted: Study = {
      ...study,
      metadataConflicts: ["doi"],
      sourceReferences: [
        { provider: "Crossref", identifierType: "doi", identifier: "10.9999/conflicted", recordUrl: "https://api.crossref.org/works/10.9999%2Fconflicted" },
        { provider: "PubMed", identifierType: "pmid", identifier: "123456", recordUrl: "https://pubmed.ncbi.nlm.nih.gov/123456/" },
      ],
    };
    const ris = toRis([conflicted]);
    const bib = toBibTeX([conflicted]);
    expect(ris).not.toContain("10.9999/conflicted");
    expect(ris).not.toContain("api.crossref.org");
    expect(bib).not.toContain("10.9999/conflicted");
    expect(bib).not.toContain("api.crossref.org");
    expect(ris).toContain("Source record: PubMed:pmid:123456");
    expect(bib).toContain("PubMed:pmid:123456");
  });

  it("does not export an unresolved numeric identifier as a verified BibTeX PMID", () => {
    const unresolved: Study = {
      ...study,
      pmid: "123456",
      identityStatus: "unresolved",
    };
    const bib = toBibTeX([unresolved]);
    expect(bib).not.toContain("pmid = {123456}");
    expect(bib).toContain("Unresolved source ID: 123456");
    expect(bib).toContain("Identity unresolved; verify before citation.");
  });

  it("does not export an unresolved PMCID as a verified BibTeX PMCID", () => {
    const unresolved: Study = {
      ...study,
      pmid: "PMCID:PMC7654321",
      identityStatus: "unresolved",
    };
    const bib = toBibTeX([unresolved]);
    expect(bib).not.toContain("pmcid = {PMC7654321}");
    expect(bib).toContain("Unresolved source ID: PMCID:PMC7654321");
    expect(bib).toContain("Identity unresolved; verify before citation.");
  });

  it("does not label an unresolved numeric identifier as a verified PMID in Vancouver citations", () => {
    const unresolved: Study = {
      ...study,
      pmid: "123456",
      identityStatus: "unresolved",
    };
    const citation = vancouver(unresolved);
    expect(citation).toContain("Source ID: 123456.");
    expect(citation).not.toContain("PMID: 123456.");
    expect(citation).toContain("[IDENTITY UNRESOLVED — VERIFY BEFORE CITATION]");
  });

  it("does not leak conflicted author, year or title values into the BibTeX entry key", () => {
    const conflicted: Study = { ...study, title: "SecretTitle", authors: ["SecretAuthor AB"], year: "2099", metadataConflicts: ["title", "authors", "year"] };
    const bib = toBibTeX([conflicted]);
    expect(bib.startsWith("@article{medresearchndstudy1,")).toBe(true);
    expect(bib).not.toContain("SecretTitle");
    expect(bib).not.toContain("SecretAuthor");
    expect(bib).not.toContain("2099");
  });
  it("omits conflicted metadata from Vancouver citations too", () => {
    const conflicted: Study = { ...study, metadataConflicts: ["title", "authors", "journal", "year", "volume", "issue", "pages", "doi"] };
    const citation = vancouver(conflicted);
    expect(citation).not.toContain("Smith AB");
    expect(citation).not.toContain("A study on");
    expect(citation).not.toContain("J Test");
    expect(citation).not.toContain("2024");
    expect(citation).not.toContain("10.1000/example");
    expect(citation).toContain("PMID: 123456");
  });
  it("returns an empty string for an empty library", () => {
    expect(toRis([])).toBe("");
    expect(toBibTeX([])).toBe("");
  });

  it("preserves DOI-only source identity and DOI URLs in RIS and BibTeX exports", () => {
    const crossref: Study = {
      ...study,
      pmid: "DOI:10.1000/example",
      doi: "10.1000/example",
      source: "Crossref",
      sourceUrl: "https://doi.org/10.1000/example",
      metadataSources: ["Crossref"],
    };
    const ris = toRis([crossref]);
    const bib = toBibTeX([crossref]);
    expect(ris).toContain("ID  - DOI:10.1000/example");
    expect(ris).toContain("DO  - 10.1000/example");
    expect(ris).toContain("UR  - https://doi.org/10.1000/example");
    expect(ris).not.toContain("AN  - PMID:");
    expect(bib).toContain("doi = {10.1000/example}");
    expect(bib).toContain("url = {https://doi.org/10.1000/example}");
    expect(bib).not.toContain("pmid = {");
  });
  it("exports RIS and BibTeX from a reference restored from the saved-library JSON payload", () => {
    const restored = decodeStudy({
      pmid: "PMCID:PMC7654321",
      title: study.title,
      authors: study.authors.join("; "),
      journal: study.journalFull,
      publication_year: study.year,
      abstract: "Restored abstract",
      url: "https://www.ncbi.nlm.nih.gov/pmc/articles/PMC7654321/",
      notes: "MEDRESEARCH_STUDY_JSON:" + JSON.stringify({
        ...study,
        pmid: "PMCID:PMC7654321",
        source: "Europe PMC",
        metadataSources: ["Europe PMC", "Crossref"],
        sourceReferences: [
          { provider: "Europe PMC", identifierType: "pmcid", identifier: "PMC7654321", recordUrl: "https://europepmc.org/article/PMC/PMC7654321" },
          { provider: "Crossref", identifierType: "doi", identifier: "10.1000/example", recordUrl: "https://api.crossref.org/works/10.1000%2Fexample" },
        ],
      }),
    });

    const ris = toRis([restored]);
    const bib = toBibTeX([restored]);
    expect(restored.pmid).toBe("PMCID:PMC7654321");
    expect(ris).toContain("ID  - PMCID:PMC7654321");
    expect(ris).toContain("DO  - 10.1000/example");
    expect(ris).toContain("UR  - https://europepmc.org/article/PMC/PMC7654321");
    expect(bib).toContain("pmcid = {PMC7654321}");
    expect(bib).toContain("doi = {10.1000/example}");
    expect(bib).toContain("url = {https://europepmc.org/article/PMC/PMC7654321}");
  });

  it("exports DOI only when the DOI matches a provider-verified record in RIS, BibTeX and Vancouver", () => {
    const unverified: Study = {
      ...study,
      doi: "10.9999/unverified",
      sourceUrl: "https://attacker.example/record",
      metadataSources: [],
      sourceReferences: [],
    };
    expect(toRis([unverified])).not.toContain("DO  -");
    expect(toBibTeX([unverified])).not.toContain("doi =");
    expect(vancouver(unverified)).not.toContain("doi:");

    const mismatched: Study = {
      ...study,
      doi: "10.1000/claimed",
      metadataSources: [],
      sourceUrl: "",
      sourceReferences: [{
        provider: "Crossref", identifierType: "doi", identifier: "10.1000/different",
        recordUrl: "https://doi.org/10.1000/different",
      }],
    };
    expect(toRis([mismatched])).not.toContain("DO  -");
    expect(toBibTeX([mismatched])).not.toContain("doi =");
    expect(vancouver(mismatched)).not.toContain("doi:");
  });

  it("does not export an unverified DOI from unresolved identity records", () => {
    const unresolved: Study = {
      ...study,
      pmid: "DOI:10.1000/conflicted",
      doi: "10.1000/conflicted",
      identityStatus: "unresolved",
      source: "Crossref",
      sourceUrl: "https://api.crossref.org/works/10.1000/conflicted",
    };
    const ris = toRis([unresolved]);
    const bib = toBibTeX([unresolved]);
    expect(ris).not.toContain("AN  - PMID:");
    expect(ris).toContain("ID  - DOI:10.1000/conflicted");
    expect(ris).not.toContain("DO  - 10.1000/conflicted");
    expect(ris).toContain("ID  - DOI:10.1000/conflicted");
    expect(bib).not.toContain("doi = {10.1000/conflicted}");
    expect(bib).toContain("Unresolved source ID: DOI:10.1000/conflicted");
  });

  it("formats Vancouver authors and retains source identity without printing unresolved DOI", () => {
    const unresolved: Study = {
      ...study,
      pmid: "DOI:10.1000/conflicted",
      doi: "10.1000/conflicted",
      identityStatus: "unresolved",
    };
    const citation = vancouver(unresolved);
    expect(citation).toContain("Smith AB, Jones CD.");
    expect(citation).toContain("Source ID: DOI:10.1000/conflicted.");
    expect(citation).not.toContain("doi:10.1000/conflicted");
  });

  it("formats structured family/given names as Vancouver family initials", () => {
    const citation = vancouver({ ...study, authors: ["Smith, John A", "van der Waals, Jan Pieter"] });
    expect(citation).toContain("Smith JA, van der Waals JP.");
  });

  it("uses the first six authors followed by et al. in Vancouver citations", () => {
    const authors = ["Smith AB", "Jones CD", "Brown EF", "Taylor GH", "Wilson IJ", "Martin KL", "Davis MN"];
    const citation = vancouver({ ...study, authors });
    expect(citation).toContain("Smith AB, Jones CD, Brown EF, Taylor GH, Wilson IJ, Martin KL, et al.");
    expect(citation).not.toContain("Davis MN");
  });
});
