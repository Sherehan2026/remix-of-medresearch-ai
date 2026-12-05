import { describe, expect, it } from "vitest";
import { interleaveStudiesBySource, type Study } from "@/lib/pubmed";

function study(id: string, source: NonNullable<Study["source"]>): Study {
  return {
    pmid: id, title: id, authors: [], journal: "", journalFull: "", year: "",
    volume: "", issue: "", pages: "", doi: "", abstract: [], pubTypes: [], source,
  };
}

describe("multi-source result ordering", () => {
  it("interleaves sources so one large database cannot fill the whole first page", () => {
    const input = [
      study("p1", "PubMed"), study("p2", "PubMed"), study("p3", "PubMed"),
      study("e1", "Europe PMC"), study("e2", "Europe PMC"),
      study("o1", "OpenAlex"), study("c1", "Crossref"),
    ];
    expect(interleaveStudiesBySource(input, 6).map((item) => item.pmid))
      .toEqual(["p1", "e1", "o1", "c1", "p2", "e2"]);
  });

  it("respects the requested page limit", () => {
    expect(interleaveStudiesBySource([study("p1", "PubMed"), study("e1", "Europe PMC")], 1))
      .toHaveLength(1);
  });

  it("returns an empty list when the requested limit is zero", () => {
    expect(interleaveStudiesBySource([study("p1", "PubMed")], 0)).toEqual([]);
  });
});
