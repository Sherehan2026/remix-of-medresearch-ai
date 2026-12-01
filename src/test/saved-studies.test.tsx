import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { StudyCard } from "@/components/StudyCard";
import { useSaved } from "@/lib/library";
import type { Study } from "@/lib/pubmed";
import type { UnifiedStudy } from "@/lib/multisource-search";

const mockState = vi.hoisted(() => ({ rows: [] as Array<Record<string, unknown>> }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      getUser: vi.fn(async () => ({ data: { user: { id: "test-user" } }, error: null })),
      onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe: vi.fn() } } })),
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
afterEach(() => { cleanup(); mockState.rows = []; });
describe("Saved PubMed records", () => {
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
});
