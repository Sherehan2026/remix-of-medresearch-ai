import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchPmcFullText, normalizePmcid } from "./pmc";

afterEach(() => vi.unstubAllGlobals());

describe("PMC BioC full-text adapter", () => {
  it("normalizes PMCID values", () => {
    expect(normalizePmcid("pmc123456")).toBe("PMC123456");
    expect(normalizePmcid("123456")).toBe("PMC123456");
  });

  it("rejects invalid identifiers before making a request", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await expect(fetchPmcFullText("not-a-pmcid")).rejects.toThrow("valid PMCID");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("extracts labeled passages from the official BioC JSON collection array", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ([{
        source: "PMC",
        date: "20261203",
        key: "BioC",
        documents: [{
          id: "PMC123456",
          infons: { license: "CC BY" },
          passages: [
            { infons: { section_type: "TITLE" }, text: "A clinical study" },
            { infons: { section_type: "ABSTRACT" }, text: "Abstract text." },
            { infons: { section_type: "METHODS" }, text: "Methods text." },
          ],
        }],
      }]),
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await fetchPmcFullText("pmc123456");

    expect(result.pmcid).toBe("PMC123456");
    expect(result.passages).toHaveLength(3);
    expect(result.passages[2]).toEqual({ section: "METHODS", text: "Methods text." });
    expect(result.fullText).toContain("Abstract text.");
    expect(result.license).toBe("CC BY");
    expect(result.accessNote).toContain("individual license");
    expect(String(fetchMock.mock.calls[0][0])).toContain("/BioC_json/PMC123456/unicode");
  });

  it("explains when a record is not available through the OA endpoint", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 404 }));
    await expect(fetchPmcFullText("PMC123456")).rejects.toThrow("not available through the PMC Open Access BioC service");
  });

  it("rejects a BioC document whose identifier does not match the requested PMCID", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ([{
        source: "PMC",
        documents: [{
          id: "PMC999999",
          passages: [{ infons: { section_type: "ABSTRACT" }, text: "Text from a different article." }],
        }],
      }]),
    }));

    await expect(fetchPmcFullText("PMC123456")).rejects.toThrow(
      "no BioC document matching the requested identifier PMC123456",
    );
  });

  it("does not treat an empty or unexpected response as full text", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ([{ source: "PMC", documents: [{ id: "PMC123456", passages: [] }] }]),
    }));
    await expect(fetchPmcFullText("PMC123456")).rejects.toThrow("no readable full-text passages");
  });
});
