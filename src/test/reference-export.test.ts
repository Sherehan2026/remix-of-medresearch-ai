import { describe, expect, it } from "vitest";
import { toBibTeX, toRis, type ExportableStudy } from "@/lib/reference-export";

const article: ExportableStudy = {
  pmid: "123456", title: "A study with {braces} & symbols", authors: ["Smith AB"], journal: "J Test",
  journalFull: "Journal of Testing", year: "2024", volume: "12", issue: "2", pages: "10-18",
  doi: "10.1000/example", abstract: [{ label: "", text: "An abstract." }], pubTypes: ["Journal Article"],
  source: "PubMed", sourceId: "123456", url: "https://pubmed.ncbi.nlm.nih.gov/123456/",
};

const trial: ExportableStudy = {
  ...article, pmid: "NCT01234567", source: "ClinicalTrials.gov", sourceId: "NCT01234567",
  recordType: "clinical-trial-registry", contentLabel: "Registry summary", sourcesFoundIn: ["ClinicalTrials.gov", "Europe PMC"],
  abstract: [{ label: "Study summary", text: "Registry details." }],
};

describe("reference export", () => {
  it("exports article identifiers and source metadata to RIS", () => {
    const ris = toRis([article]);
    expect(ris).toContain("TY  - JOUR");
    expect(ris).toContain("ID  - PMID:123456");
    expect(ris).toContain("DB  - PubMed");
    expect(ris).toContain("AB  - An abstract.");
    expect(ris).toContain("DO  - 10.1000/example");
  });

  it("exports registry records without inventing a PMID or journal abstract", () => {
    const ris = toRis([trial]);
    expect(ris).toContain("TY  - ELEC");
    expect(ris).toContain("ID  - NCT01234567");
    expect(ris).toContain("N1  - Registry details.");
    expect(ris).toContain("DB  - Europe PMC");
    expect(ris).not.toContain("AB  - Registry details.");
    expect(ris).not.toContain("PMID:");
  });

  it("exports BibTeX with escaped special characters and correct record types", () => {
    const bib = toBibTeX([article, trial]);
    expect(bib).toContain("@article{");
    expect(bib).toContain("\\{braces\\}");
    expect(bib).toContain("\\&");
    expect(bib).toContain("@misc{");
    expect(bib).toContain("howpublished = {Journal of Testing}");
    expect(bib).toContain("note = {Registry details.; NCT01234567; Sources: ClinicalTrials.gov, Europe PMC}");
    expect(bib).not.toContain("abstract = {Registry details.}");
  });

  it("returns an empty string for an empty selection", () => {
    expect(toRis([])).toBe("");
    expect(toBibTeX([])).toBe("");
  });
});
