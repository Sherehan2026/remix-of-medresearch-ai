import { describe, it, expect } from "vitest";
import { broaderQueries } from "@/lib/pubmed";

describe("broaderQueries", () => {
  it("does not broaden Boolean, field-tagged, quoted, or wildcard queries", () => {
    expect(broaderQueries('"metformin" AND colorectal[ti] neoplasm')).toEqual([]);
    expect(broaderQueries("diabetes NOT pregnancy[tiab]")).toEqual([]);
    expect(broaderQueries("asthma[tiab]")).toEqual([]);
    expect(broaderQueries("heart* failure")).toEqual([]);
  });
  it("still broadens uncomplicated free-text queries", () => {
    const q = broaderQueries("metformin colorectal neoplasm");
    expect(q[0]).toBe("metformin colorectal neoplasm");
    expect(q.at(-1)).toBe("metformin[tiab] OR colorectal[tiab] OR neoplasm[tiab]");
  });
  it("returns nothing new for a single plain word", () => {
    expect(broaderQueries("asthma")).toEqual([]);
  });
});
