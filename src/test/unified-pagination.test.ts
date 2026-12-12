import { describe, expect, it } from "vitest";
import { paginateUnifiedStudyWindow } from "@/lib/unified-pagination";
import type { Study } from "@/lib/pubmed";

function record(
  pmid: string,
  source: NonNullable<Study["source"]>,
  doi = "",
): Study {
  return {
    pmid,
    doi,
    title: pmid,
    authors: [],
    journal: "",
    journalFull: "",
    year: "",
    volume: "",
    issue: "",
    pages: "",
    abstract: [],
    pubTypes: [],
    source,
    metadataSources: [source],
  };
}

describe("unified literature pagination", () => {
  it("deduplicates overlapping provider prefixes before slicing pages", () => {
    const pageOne = paginateUnifiedStudyWindow(
      [
        [record("1", "PubMed"), record("2", "PubMed")],
        [record("1", "Europe PMC"), record("3", "Europe PMC")],
      ],
      1,
      2,
    );
    const pageTwo = paginateUnifiedStudyWindow(
      [
        [record("1", "PubMed"), record("2", "PubMed")],
        [record("1", "Europe PMC"), record("3", "Europe PMC")],
      ],
      2,
      2,
    );

    expect(pageOne.studies.map((study) => study.pmid)).toEqual(["1", "3"]);
    expect(pageTwo.studies.map((study) => study.pmid)).toEqual(["2"]);
    expect(
      pageOne.studies.some((study) =>
        pageTwo.studies.some((next) => next.pmid === study.pmid),
      ),
    ).toBe(false);
  });

  it("keeps distinct verified records when only one provider returns results", () => {
    const result = paginateUnifiedStudyWindow(
      [
        [record("11", "PubMed"), record("12", "PubMed")],
        [],
        [],
        [],
      ],
      1,
      10,
    );

    expect(result.studies.map((study) => study.pmid)).toEqual(["11", "12"]);
    expect(result.uniqueCount).toBe(2);
    expect(result.hasNextPage).toBe(false);
  });

  it("reports unique records in the candidate window rather than adding provider hit counts", () => {
    const result = paginateUnifiedStudyWindow(
      [
        [record("21", "PubMed"), record("22", "PubMed")],
        [record("21", "Europe PMC"), record("23", "Europe PMC")],
        [record("21", "OpenAlex"), record("24", "OpenAlex")],
      ],
      1,
      10,
    );

    expect(result.uniqueCount).toBe(4);
    expect(result.studies).toHaveLength(4);
  });

  it("marks a bounded window as truncated instead of implying later pages are available", () => {
    const result = paginateUnifiedStudyWindow(
      [[
        record("31", "PubMed"),
        record("32", "PubMed"),
        record("33", "PubMed"),
      ]],
      2,
      2,
      2,
    );

    expect(result.studies).toEqual([]);
    expect(result.uniqueCount).toBe(2);
    expect(result.hasNextPage).toBe(false);
    expect(result.windowTruncated).toBe(true);
  });

  it("marks the window as incomplete when a provider reports more results beyond its fetched prefix", () => {
    const result = paginateUnifiedStudyWindow(
      [[record("41", "PubMed"), record("42", "PubMed")]],
      1,
      2,
      2,
      true,
    );

    expect(result.studies.map((study) => study.pmid)).toEqual(["41", "42"]);
    expect(result.hasNextPage).toBe(false);
    expect(result.windowTruncated).toBe(true);
  });

  it("enforces the per-provider window cap even if a caller passes oversized arrays", () => {
    const result = paginateUnifiedStudyWindow(
      [[
        record("51", "PubMed"),
        record("52", "PubMed"),
        record("53", "PubMed"),
      ]],
      1,
      10,
      2,
    );

    expect(result.studies.map((study) => study.pmid)).toEqual(["51", "52"]);
    expect(result.uniqueCount).toBe(2);
    expect(result.windowTruncated).toBe(true);
  });

  it("rejects invalid page parameters", () => {
    expect(() => paginateUnifiedStudyWindow([], 0, 10)).toThrow(RangeError);
    expect(() => paginateUnifiedStudyWindow([], 1, 0)).toThrow(RangeError);
    expect(() => paginateUnifiedStudyWindow([], 1, 10, 0)).toThrow(RangeError);
  });
});
