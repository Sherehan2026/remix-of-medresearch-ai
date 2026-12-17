import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Study } from "@/lib/pubmed";
import { StudyCard } from "@/components/StudyCard";

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, to, ...props }: React.ComponentProps<"a"> & { to: string }) => <a href={to} {...props}>{children}</a>,
}));
vi.mock("@/lib/library", () => ({
  toggleSaved: vi.fn(async () => undefined),
  useSaved: () => [],
}));
vi.mock("@/components/ui/button", () => ({
  Button: ({ children, ...props }: React.ComponentProps<"button">) => <button {...props}>{children}</button>,
}));
vi.mock("@/lib/pubmed", () => ({
  formatPublicationTypeLabel: (value: string) => value,
  studyIdentifierLabel: (study: { pmid: string }) => study.pmid,
  verifiedStudyFieldSourceUrl: () => "",
  verifiedStudyAbstractSourceUrl: () => "",
  verifiedStudyDoiUrl: () => "",
  verifiedStudyPrimarySourceUrl: () => "",
}));

const baseStudy: Study = {
  pmid: "123456",
  title: "Candidate title that must not be presented as verified",
  authors: ["Candidate Author AB"],
  journal: "Candidate Journal",
  journalFull: "Candidate Journal Full Name",
  year: "2099",
  volume: "12",
  issue: "3",
  pages: "10-20",
  doi: "10.1000/candidate",
  abstract: [{ label: "Background", text: "Abstract text from the indexed source." }],
  pubTypes: ["Journal Article"],
  source: "PubMed",
};

afterEach(() => cleanup());

describe("StudyCard metadata conflict disclosure", () => {
  it("withholds conflicted identity and bibliographic values while showing a clear warning", () => {
    render(<StudyCard s={{
      ...baseStudy,
      metadataConflicts: ["title", "authors", "journal", "journalFull", "year", "doi"],
    }} />);

    expect(screen.getByText("Title withheld — source records disagree")).toBeInTheDocument();
    expect(screen.getByText(/Conflicting DOI values were withheld/)).toBeInTheDocument();
    expect(screen.getByText(/Source metadata disagreement: title, authors, journal, full journal name, publication year/)).toBeInTheDocument();
    expect(screen.queryByText(baseStudy.title)).not.toBeInTheDocument();
    expect(screen.queryByText(baseStudy.authors[0]!)).not.toBeInTheDocument();
    expect(screen.queryByText(baseStudy.journalFull)).not.toBeInTheDocument();
    expect(screen.queryByText(baseStudy.year)).not.toBeInTheDocument();
    expect(screen.queryByText(new RegExp(baseStudy.doi))).not.toBeInTheDocument();
  });

  it("shows distinct PubMed and Crossref publication dates and the year conflict", () => {
    render(<StudyCard s={{
      ...baseStudy,
      metadataConflicts: ["year"],
      publicationDates: {
        pubmed: { journalIssue: { year: "2026", month: "Dec", day: "8" }, articleDates: [{ year: "2026", month: "12", day: "8" }] },
        crossref: { published: [[2027, 2]], publishedOnline: [[2026, 12, 8]], publishedPrint: [[2027, 2]], issued: [[2027, 2, 1]] },
      },
    }} />);
    expect(screen.getByText(/PubMed journal issue date: 2026 Dec 8/)).toBeInTheDocument();
    expect(screen.getByText(/PubMed article date: 2026 12 8/)).toBeInTheDocument();
    expect(screen.getByText(/Crossref online publication date: 2026-12-8/)).toBeInTheDocument();
    expect(screen.getByText(/Crossref print publication date: 2027-2/)).toBeInTheDocument();
    expect(screen.getByText(/Crossref issued date: 2027-2-1/)).toBeInTheDocument();
    expect(screen.getByText(/Publication year conflict: sources disagree/)).toBeInTheDocument();
    expect(screen.queryByText((_, node) => node?.textContent === "Candidate Journal Full Name · 2099")).not.toBeInTheDocument();
  });

  it("shows an unchecked-status warning without crashing when no editorial flags exist", () => {
    render(<StudyCard s={baseStudy} />);
    expect(screen.getByText(/Editorial status not verified against PubMed/)).toBeInTheDocument();
    expect(screen.getByText(/absence of a notice has not been established/)).toBeInTheDocument();
  });

  it("identifies a retraction notice distinctly from a retracted original article", () => {
    render(<StudyCard s={{ ...baseStudy, editorialStatusChecked: true, editorialFlags: ["retraction_notice"], editorialRelations: [{ type: "RetractionOf", relatedPmid: "654321" }] }} />);
    expect(screen.getByText(/This record is a retraction notice, not the original study/)).toBeInTheDocument();
    expect(screen.getByText(/RetractionOf PMID 654321/)).toBeInTheDocument();
  });

  it("shows the verified values when no metadata conflict is recorded", () => {
    render(<StudyCard s={baseStudy} />);

    expect(screen.getByText(baseStudy.title)).toBeInTheDocument();
    expect(screen.getByText(baseStudy.authors[0]!)).toBeInTheDocument();
    expect(screen.getByText(baseStudy.journalFull)).toBeInTheDocument();
    expect(screen.getByText((_, node) => node?.textContent === `${baseStudy.journalFull} · ${baseStudy.year}`)).toBeInTheDocument();
    expect(screen.queryByText(/Source metadata disagreement/)).not.toBeInTheDocument();
  });
});
