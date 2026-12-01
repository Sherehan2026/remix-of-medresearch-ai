import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { StudyCard } from "@/components/StudyCard";
import { decodeSavedStudy, savedStudyIdentity, savedStudyMatches, savedStudyUrl, useSaved } from "@/lib/library";
import type { Study } from "@/lib/pubmed";
import type { UnifiedStudy } from "@/lib/multisource-search";

const mockState = vi.hoisted(() => ({ rows: [] as Array<Record<string, unknown>>, authListeners: [] as Array<(event: string, session: unknown) => void> }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      getUser: vi.fn(async () => ({ data: { user: { id: "test-user" } }, error: null })),
      onAuthStateChange: vi.fn((callback: (event: string, session: unknown) => void) => { mockState.authListeners.push(callback); return { data: { subscription: { unsubscribe: vi.fn() } } }; }),
    },
    from: vi.fn(() => {
      const filters: Array<[string, unknown]> = [];
      let deleting = false;
      const query: any = {
        select() { return this; },
        eq(column: string, value: unknown) { filters.push([column, value]); return this; },
        order() { return Promise.resolve({ data: mockState.rows.filter(row => filters.every(([key, value]) => row[key] === value)), error: null }); },
        maybeSingle() { return Promise.resolve({ data: mockState.rows.find(row => filters.every(([key, value]) => row[key] === value)) ?? null, error: null }); },
        insert(row: Record<string, unknown>) { mockState.rows.push(row); return Promise.resolve({ error: null }); },
        delete() { deleting = true; return this; },
        then(resolve: (value: { error: null }) => unknown, reject?: (reason: unknown) => unknown) {
          if (deleting) mockState.rows = mockState.rows.filter(row => !filters.every(([key, value]) => row[key] === value));
          return Promise.resolve({ error: null }).then(resolve, reject);
        },
      };
      return query;
    }),
  },
}));

const study: Study = { pmid: "123456", title: "Saved library test fixture", authors: ["Smith AB"], journal: "Journal", journalFull: "Journal", year: "2020", volume: "", issue: "", pages: "", doi: "", abstract: [], pubTypes: [] };
function SavedReadback() { const saved = useSaved(); return <span data-testid="saved-pmids">{saved.map((s) => s.pmid).join(",")}</span>; }
function SavedMetadataReadback() {
  const saved = useSaved();
  const study = saved[0] as UnifiedStudy | undefined;
  return <span data-testid="saved-metadata">{study ? JSON.stringify({
    source: study.source,
    sourceId: study.sourceId,
    sourcesFoundIn: study.sourcesFoundIn,
    fieldSources: study.fieldSources,
    recordType: study.recordType,
    abstractAvailability: study.abstractAvailability,
    url: study.url,
  }) : ""}</span>;
}
afterEach(() => { cleanup(); mockState.rows = []; mockState.authListeners.forEach((listener) => listener("SIGNED_OUT", null)); mockState.authListeners = []; });

describe("source-aware saved study URLs", () => {
  it("preserves an explicit DOI or source URL", () => {
    expect(savedStudyUrl({ ...study, pmid: "CROSSREF:10.1000/x", url: "https://doi.org/10.1000/x" } as Study)).toBe("https://doi.org/10.1000/x");
  });
  it("does not invent a PubMed URL for non-PubMed identifiers", () => {
    expect(savedStudyUrl({ ...study, pmid: "NCT01234567" })).toBe("");
    expect(savedStudyUrl({ ...study, pmid: "OPENALEX:W123" })).toBe("");
  });
  it("uses PubMed URL only for numeric PMID", () => {
    expect(savedStudyUrl({ ...study, pmid: "123456" })).toBe("https://pubmed.ncbi.nlm.nih.gov/123456/");
  });
});


describe("stable saved-study identity", () => {
  it("uses normalized DOI across source-specific identifiers", () => {
    const a = { ...study, pmid: "123456", doi: "https://doi.org/10.1000/ABC" } as Study;
    const b = { ...study, pmid: "CROSSREF:10.1000/abc", doi: "10.1000/abc" } as Study;
    expect(savedStudyIdentity(a)).toBe("doi:10.1000/abc");
    expect(savedStudyIdentity(a)).toBe(savedStudyIdentity(b));
  });
  it("uses PMID and PMCID for records without DOI", () => {
    expect(savedStudyIdentity({ ...study, pmid: "PMID:123456", doi: "" })).toBe("pmid:123456");
    expect(savedStudyIdentity({ ...study, pmid: "pmc1234567", doi: "" })).toBe("pmcid:PMC1234567");
  });

  it("matches legacy records to enriched records through a shared PMID", () => {
    const legacy = { ...study, pmid: "123456", doi: "" } as Study;
    const enriched = { ...study, pmid: "123456", doi: "10.1000/new", source: "Crossref", sourceId: "10.1000/new" } as UnifiedStudy;
    expect(savedStudyMatches(legacy, enriched)).toBe(true);
  });
  it("does not merge records when both have conflicting DOIs or PMIDs", () => {
    const a = { ...study, pmid: "123456", doi: "10.1000/a" } as Study;
    const b = { ...study, pmid: "123456", doi: "10.1000/b" } as Study;
    const c = { ...study, pmid: "654321", doi: "10.1000/a" } as Study;
    expect(savedStudyMatches(a, b)).toBe(false);
    expect(savedStudyMatches(a, c)).toBe(false);
  });
  it("does not match different source-local records by title alone", () => {
    const a = { ...study, pmid: "W123", doi: "", source: "OpenAlex", sourceId: "W123" } as UnifiedStudy;
    const b = { ...study, pmid: "W456", doi: "", source: "OpenAlex", sourceId: "W456" } as UnifiedStudy;
    expect(savedStudyMatches(a, b)).toBe(false);
  });

  it("keeps source-local identifiers separate across databases", () => {
    const a = { ...study, pmid: "W123", doi: "", source: "OpenAlex", sourceId: "W123" } as UnifiedStudy;
    const b = { ...study, pmid: "W123", doi: "", source: "Crossref", sourceId: "W123" } as UnifiedStudy;
    expect(savedStudyIdentity(a)).not.toBe(savedStudyIdentity(b));
  });
});

describe("Saved multi-source metadata decoding", () => {
  it("restores provenance, source identifiers, record type, and URLs from the persisted payload", () => {
    const expected: UnifiedStudy = {
      ...study,
      pmid: "CROSSREF:10.1000/provenance",
      source: "Crossref",
      sourceId: "10.1000/provenance",
      sourcesFoundIn: ["Crossref", "Europe PMC"],
      fieldSources: { title: "Crossref", abstract: "Europe PMC" },
      recordType: "published-article",
      abstractAvailability: "available",
      fullTextLinkAvailable: false,
      url: "https://doi.org/10.1000/provenance",
      abstract: [{ label: "", text: "Abstract from Europe PMC." }],
    };
    const decoded = decodeSavedStudy({
      pmid: expected.pmid,
      title: expected.title,
      authors: expected.authors.join("; "),
      journal: expected.journal,
      publication_year: expected.year,
      abstract: expected.abstract.map((part) => part.text).join("\n\n"),
      notes: "MEDRESEARCH_STUDY_JSON:" + JSON.stringify(expected),
    });
    expect(decoded).toEqual(expected);
  });

  it("falls back to legacy column data when no structured payload exists", () => {
    const decoded = decodeSavedStudy({
      pmid: "123456", title: "Legacy study", authors: "Smith AB; Jones CD",
      journal: "Journal", publication_year: "2020", abstract: "Legacy abstract", notes: null,
    });
    expect(decoded).toMatchObject({
      pmid: "123456", title: "Legacy study", authors: ["Smith AB", "Jones CD"],
      journal: "Journal", year: "2020", abstract: [{ label: "", text: "Legacy abstract" }],
    });
    expect((decoded as UnifiedStudy).source).toBeUndefined();
  });
});

describe("Saved PubMed records", () => {

  it("saves and unsaves the exact study in the authenticated Supabase library", async () => {
    render(<><StudyCard s={study} /><SavedReadback /></>);
    await waitFor(() => expect(screen.getByTestId("saved-pmids")).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "Save Study" }));
    await waitFor(() => expect(screen.getByTestId("saved-pmids")).toHaveTextContent("123456"));
    expect(mockState.rows).toHaveLength(1);
    expect(mockState.rows[0]).toMatchObject({ pmid: "123456", user_id: "test-user", title: study.title });
    expect(screen.getByRole("button", { name: "Unsave study" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: "Unsave study" }));
    await waitFor(() => expect(mockState.rows).toHaveLength(0));
    expect(screen.getByTestId("saved-pmids")).toBeEmptyDOMElement();
  });

  it("toggles off a legacy row when an enriched record shares its PMID", async () => {
    mockState.rows = [{
      id: "legacy-row", user_id: "test-user", pmid: "123456",
      title: study.title, authors: "Smith AB", journal: "Journal",
      publication_year: "2020", abstract: null, notes: null,
      created_at: "2026-01-01T00:00:00Z",
    }];
    const enriched = { ...study, doi: "10.1000/legacy-match", source: "Crossref", sourceId: "10.1000/legacy-match" } as UnifiedStudy;
    render(<><StudyCard s={enriched} /><SavedReadback /></>);
    await waitFor(() => expect(screen.getByTestId("saved-pmids")).toHaveTextContent("123456"));
    fireEvent.click(screen.getByRole("button", { name: "Unsave study" }));
    await waitFor(() => expect(mockState.rows).toHaveLength(0));
  });

  it("round-trips multi-source provenance and record metadata through saved-study storage", async () => {
    const multiSourceStudy: UnifiedStudy = {
      ...study,
      pmid: "CROSSREF:10.1000/provenance",
      source: "Crossref",
      sourceId: "10.1000/provenance",
      sourcesFoundIn: ["Crossref", "Europe PMC"],
      fieldSources: { title: "Crossref", abstract: "Europe PMC" },
      recordType: "published-article",
      abstractAvailability: "available",
      fullTextLinkAvailable: false,
      url: "https://doi.org/10.1000/provenance",
      abstract: [{ label: "", text: "Abstract from Europe PMC." }],
    };
    const first = render(<><StudyCard s={multiSourceStudy} /><SavedReadback /></>);
    fireEvent.click(screen.getByRole("button", { name: "Save Study" }));
    await waitFor(() => expect(mockState.rows).toHaveLength(1));
    expect(mockState.rows[0].notes).toContain("MEDRESEARCH_STUDY_JSON:");
    first.unmount();

    render(<SavedMetadataReadback />);
    await waitFor(() => expect(screen.getByTestId("saved-metadata")).not.toHaveTextContent(""));
    const metadata = JSON.parse(screen.getByTestId("saved-metadata").textContent || "{}");
    expect(metadata).toEqual({
      source: "Crossref",
      sourceId: "10.1000/provenance",
      sourcesFoundIn: ["Crossref", "Europe PMC"],
      fieldSources: { title: "Crossref", abstract: "Europe PMC" },
      recordType: "published-article",
      abstractAvailability: "available",
      url: "https://doi.org/10.1000/provenance",
    });
  });
});
