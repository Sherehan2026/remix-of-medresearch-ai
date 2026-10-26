import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { StudyCard } from "@/components/StudyCard";
import { removeSaved, useSaved } from "@/lib/library";
import type { Study } from "@/lib/pubmed";

const study: Study = { pmid: "123456", title: "Saved library test fixture", authors: ["Smith AB"], journal: "Journal", journalFull: "Journal", year: "2020", volume: "", issue: "", pages: "", doi: "", abstract: [], pubTypes: [] };
function SavedReadback() { const saved = useSaved(); return <span data-testid="saved-pmids">{saved.map((s) => s.pmid).join(",")}</span>; }
afterEach(() => { cleanup(); act(() => removeSaved(study.pmid)); });
describe("Saved PubMed records", () => {
  it("saves and unsaves the exact study in the existing persistent library", () => {
    render(<><StudyCard s={study} /><SavedReadback /></>);
    fireEvent.click(screen.getByRole("button", { name: "Save Study" }));
    expect(screen.getByTestId("saved-pmids")).toHaveTextContent("123456");
    expect(JSON.parse(localStorage.getItem("medresearch.saved.v1") ?? "[]")).toEqual([study]);
    expect(screen.getByRole("button", { name: "Unsave study" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: "Unsave study" }));
    expect(JSON.parse(localStorage.getItem("medresearch.saved.v1") ?? "[]")).toEqual([]);
    expect(screen.getByTestId("saved-pmids")).toBeEmptyDOMElement();
  });
});