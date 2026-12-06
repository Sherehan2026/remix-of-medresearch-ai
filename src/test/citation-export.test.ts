import { describe, expect, it } from "vitest";
import type { Study } from "@/lib/pubmed";
import { toBibTeX, toRis } from "@/lib/citation-export";

const study: Study = {
  pmid: "123456", title: "A study on {evidence} & outcomes", authors: ["Smith AB", "Jones CD"],
  journal: "J Test", journalFull: "Journal of Tests", year: "2024", volume: "12", issue: "3",
  pages: "45-52", doi: "10.1000/example", abstract: [], pubTypes: [],
  sourceUrl: "https://doi.org/10.1000/example",
};

describe("citation export", () => {
  it("exports RIS with authors, publication metadata and identifiers", () => {
    const ris = toRis([study]);
    expect(ris).toContain("TY  - JOUR");
    expect(ris).toContain("AU  - Smith AB");
    expect(ris).toContain("TI  - A study on {evidence} & outcomes");
    expect(ris).toContain("JO  - Journal of Tests");
    expect(ris).toContain("DO  - 10.1000/example");
    expect(ris).toContain("AN  - PMID: 123456");
    expect(ris).toContain("ER  - ");
  });

  it("exports BibTeX with escaped special characters and available fields only", () => {
    const bib = toBibTeX([study]);
    expect(bib).toContain("@article{Smith2024A1,");
    expect(bib).toContain("title = {A study on \\{evidence\\} \\& outcomes}");
    expect(bib).toContain("author = {Smith AB and Jones CD}");
    expect(bib).toContain("doi = {10.1000/example}");
    expect(bib).toContain("pmid = {123456}");
  });

  it("preserves abstracts and rejects unsafe source URLs", () => {
    const withAbstract: Study = {
      ...study,
      abstract: [{ label: "BACKGROUND", text: "A 50% improvement & safety \nline two." }],
      sourceUrl: "javascript:alert(1)",
    };
    const ris = toRis([withAbstract]);
    const bib = toBibTeX([withAbstract]);
    expect(ris).toContain("AB  - BACKGROUND: A 50% improvement & safety line two.");
    expect(ris).not.toContain("javascript:");
    expect(bib).toContain("abstract = {BACKGROUND: A 50\\% improvement \\& safety line two.}");
    expect(bib).not.toContain("javascript:");
  });

  it("creates distinct BibTeX keys for duplicate author-year-title combinations", () => {
    const duplicate = { ...study };
    const bib = toBibTeX([study, duplicate]);
    expect(bib.match(/@article\\{/g)).toHaveLength(2);
    expect(bib).toContain("@article{Smith2024A1,");
    expect(bib).toContain("@article{Smith2024A2,");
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
});
