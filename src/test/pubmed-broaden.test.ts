import { describe, it, expect } from "vitest";
import { broaderQueries } from "@/lib/pubmed";

describe("broaderQueries", () => {
  it("does not broaden Boolean, field-tagged, quoted, or wildcard queries", () => {
    expect(broaderQueries('"metformin" AND colorectal[ti] neoplasm')).toEqual([]);
    expect(broaderQueries("diabetes NOT pregnancy[tiab]")).toEqual([]);
    expect(broaderQueries("asthma[tiab]")).toEqual([]);
    expect(broaderQueries("heart* failure")).toEqual([]);
    expect(broaderQueries("gene:therapy")).toEqual([]);
    expect(broaderQueries("C++ therapy")).toEqual([]);
    expect(broaderQueries("HIV-1 infection")).toEqual(["HIV-1[tiab] OR infection[tiab]"]);
  });
  it("still broadens uncomplicated free-text queries", () => {
    const q = broaderQueries("metformin colorectal neoplasm");
    expect(q).toEqual(["metformin[tiab] OR colorectal[tiab] OR neoplasm[tiab]"]);
  });
  it("never creates a narrower prefix-only fallback for multi-term queries", () => {
    expect(broaderQueries("metformin colorectal neoplasm cancer")).toEqual([
      "metformin[tiab] OR colorectal[tiab] OR neoplasm[tiab] OR cancer[tiab]",
    ]);
  });
  it("does not label whitespace normalization as a new broader query", () => {
    expect(broaderQueries("metformin   colorectal")).toEqual([
      "metformin[tiab] OR colorectal[tiab]",
    ]);
  });
  it("preserves clinically meaningful terms such as effect, risk, and patients", () => {
    expect(broaderQueries("effect of metformin in patients")).toEqual([
      "effect metformin patients",
      "effect[tiab] OR metformin[tiab] OR patients[tiab]",
    ]);
    expect(broaderQueries("risk of treatment")).toEqual([
      "risk treatment",
      "risk[tiab] OR treatment[tiab]",
    ]);
  });
  it("returns nothing new for a single plain word", () => {
    expect(broaderQueries("asthma")).toEqual([]);
  });
});
