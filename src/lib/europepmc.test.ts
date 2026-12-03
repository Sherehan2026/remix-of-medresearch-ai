import { afterEach, describe, expect, it, vi } from "vitest";
import { searchEuropePMC } from "./europepmc";

afterEach(() => vi.unstubAllGlobals());

describe("Europe PMC search adapter", () => {
  it("maps explicit source identifiers and never invents a PMID", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        hitCount: 1,
        nextCursorMark: "next",
        resultList: { result: [{
          id: "PMC123",
          source: "PMC",
          pmcid: "PMC123",
          doi: "10.1000/example",
          title: "Example medical study",
          authorString: "Smith AB, Jones CD",
          journalTitle: "Example Journal",
          pubYear: "2026",
          abstractText: "Study abstract",
          fullTextUrlList: { fullTextUrl: [{ url: "https://example.org/full-text" }] },
        }] },
      }),
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await searchEuropePMC("malaria", 0, 10);

    expect(result.total).toBe(1);
    expect(result.studies[0]).toMatchObject({
      pmid: "",
      pmcid: "PMC123",
      doi: "10.1000/example",
      source: "Europe PMC",
      sourceId: "PMC:PMC123",
      sourceDatabases: ["Europe PMC"],
      sourceIdentifiers: [{ source: "PMC", id: "PMC123" }],
      fullTextUrl: "https://example.org/full-text",
    });
    expect(result.studies[0].url).toContain("/article/PMC/123");
  });

  it("does not create an empty source identifier or article URL", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        hitCount: 1,
        resultList: { result: [{ source: "MED", title: "Unidentified record" }] },
      }),
    }));
    const result = await searchEuropePMC("test");
    expect(result.studies).toHaveLength(1);
    expect(result.studies[0].sourceId).toBeUndefined();
    expect(result.studies[0].sourceIdentifiers).toEqual([]);
    expect(result.studies[0].url).toBe("");
  });

  it("uses the cursor mark to reach the requested page", async () => {
    const firstPage = {
      ok: true,
      json: async () => ({ hitCount: 21, nextCursorMark: "cursor-2", resultList: { result: [] } }),
    };
    const secondPage = {
      ok: true,
      json: async () => ({ hitCount: 21, nextCursorMark: "cursor-3", resultList: { result: [{
        id: "456", source: "MED", pmid: "456", title: "Second page study", authorString: "Author AB",
      }] } }),
    };
    const fetchMock = vi.fn().mockResolvedValueOnce(firstPage).mockResolvedValueOnce(secondPage);
    vi.stubGlobal("fetch", fetchMock);

    const result = await searchEuropePMC("malaria", 10, 10);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(String(fetchMock.mock.calls[1][0])).toContain("cursorMark=cursor-2");
    expect(result.studies[0].pmid).toBe("456");
    expect(result.total).toBe(21);
  });

  it("reports HTTP failures instead of returning empty search results", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 503 }));
    await expect(searchEuropePMC("malaria")).rejects.toThrow("HTTP 503");
  });
});
