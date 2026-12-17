import { describe, expect, it } from "vitest";
import type { Study } from "@/lib/pubmed";
import { toRis } from "@/lib/citation-export";

describe("unresolved identity RIS export", () => {
  it("preserves the source identifier as unverified provenance, not a verified PMID or DOI", () => {
    const unresolved: Study = {
      pmid: "123456",
      title: "A study with unresolved identity",
      authors: ["Smith AB"],
      journal: "J Test",
      journalFull: "Journal of Tests",
      year: "2024",
      volume: "12",
      issue: "3",
      pages: "45-52",
      doi: "10.1000/example",
      abstract: [],
      pubTypes: [],
      source: "Crossref",
      sourceUrl: "https://api.crossref.org/works/10.1000%2Fexample",
      identityStatus: "unresolved",
      sourceReferences: [{
        provider: "Crossref",
        identifierType: "doi",
        identifier: "10.1000/example",
        recordUrl: "https://api.crossref.org/works/10.1000%2Fexample",
      }],
    };

    const ris = toRis([unresolved]);

    expect(ris).toContain("ID  - 123456");
    expect(ris).toContain("N1  - Identity unresolved; verify before citation.");
    expect(ris).not.toContain("AN  - PMID: 123456");
    expect(ris).not.toContain("DO  - 10.1000/example");
  });
});
