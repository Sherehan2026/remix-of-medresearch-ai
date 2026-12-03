import { describe, expect, it } from "vitest";
import { deduplicateStudies, type UnifiedStudy } from "@/lib/multisource-search";
import { vancouver } from "@/lib/pubmed";

const record = (
  source: UnifiedStudy["source"],
  sourceId: string,
  title: string,
  doi = "",
  pmid = sourceId,
): UnifiedStudy => ({
  source,
  sourcesFoundIn: [source],
  sourceId,
  pmid,
  title,
  doi,
  url: "https://example.org/record",
  authors: [],
  journal: "",
  journalFull: "",
  year: "2024",
  volume: "",
  issue: "",
  pages: "",
  abstract: [],
  pubTypes: [],
});

describe("multi-source literature normalization", () => {
  it("formats ClinicalTrials.gov identifiers without falsely labeling them as PMIDs", () => {
    const trial = record("ClinicalTrials.gov", "NCT:NCT00000001", "A registered trial");
    expect(vancouver(trial)).toContain("ClinicalTrials.gov Identifier");
    expect(vancouver(trial)).not.toContain("PMID:");
  });

  it("does not append a PMID label to Crossref or OpenAlex identifiers", () => {
    const crossref = record("Crossref", "CROSSREF:10.1000/example", "A published study", "10.1000/example");
    const openAlex = record("OpenAlex", "OPENALEX:W123", "Another published study", "10.1000/another");
    expect(vancouver(crossref)).toContain("doi:10.1000/example");
    expect(vancouver(crossref)).not.toContain("PMID:");
    expect(vancouver(openAlex)).not.toContain("PMID:");
  });

  it("preserves source records that have no usable title", () => {
    const missingTitle = record("Crossref", "10.1000/no-title", "Untitled record");
    const normal = record("PubMed", "456", "A separate clinical study");
    expect(deduplicateStudies([missingTitle, normal])).toHaveLength(2);
  });

  it("enriches an untitled record from another source when a strong identifier matches", () => {
    const sparse = record("Crossref", "10.1000/shared", "Untitled record", "10.1000/shared", "CROSSREF:10.1000/shared");
    const complete = record("PubMed", "789", "A recovered clinical study title", "10.1000/shared", "789");
    const merged = deduplicateStudies([sparse, complete]);
    expect(merged).toHaveLength(1);
    expect(merged[0].title).toBe("A recovered clinical study title");
    expect(merged[0].sourcesFoundIn).toEqual(["Crossref", "PubMed"]);
    expect(merged[0].fieldSources?.title).toBe("PubMed");
  });

  it("labels ClinicalTrials.gov records as registry entries, not published articles", () => {
    const trial = record("ClinicalTrials.gov", "NCT00000001", "A registered study");
    trial.recordType = "clinical-trial-registry";
    expect(trial.recordType).toBe("clinical-trial-registry");
  });

  it("does not label a registry brief summary as a journal abstract", () => {
    const trial = record("ClinicalTrials.gov", "NCT00000002", "A registry entry");
    trial.recordType = "clinical-trial-registry";
    trial.abstract = [{ label: "Study summary", text: "Registry-provided summary." }];
    trial.contentLabel = "Registry summary";
    trial.abstractAvailability = "unavailable";
    expect(trial.contentLabel).toBe("Registry summary");
    expect(trial.abstractAvailability).toBe("unavailable");
  });

  it("keeps abstract availability separate from full-text link availability", () => {
    const study = record("Europe PMC", "PMID:123", "A paper");
    study.abstract = [{ label: "", text: "Abstract text only." }];
    study.abstractAvailability = "available";
    study.fullTextLinkAvailable = false;
    expect(study.abstractAvailability).toBe("available");
    expect(study.fullTextLinkAvailable).toBe(false);
  });

  it("tracks journal title and full-text link metadata source", () => {
    const primary = record("PubMed", "124", "Another clinical study", "10.1000/fulltext", "124");
    const secondary = record("Europe PMC", "PMID:124", "Another clinical study", "10.1000/fulltext", "PMID:124");
    secondary.journalFull = "Example Journal";
    secondary.fullTextLinkAvailable = true;
    const [merged] = deduplicateStudies([primary, secondary]);
    expect(merged.fieldSources?.journalFull).toBe("Europe PMC");
    expect(merged.fieldSources?.fullTextLinkAvailable).toBe("Europe PMC");
  });

  it("tracks the source of fields enriched from a second database", () => {
    const primary = record("PubMed", "123", "A clinical study", "10.1000/enriched", "123");
    const secondary = record("Europe PMC", "PMID:123", "A clinical study", "10.1000/enriched", "PMID:123");
    secondary.abstract = [{ label: "", text: "Abstract supplied by Europe PMC." }];
    const [merged] = deduplicateStudies([primary, secondary]);
    expect(merged.fieldSources?.title).toBe("PubMed");
    expect(merged.fieldSources?.abstract).toBe("Europe PMC");
    expect(merged.sourcesFoundIn).toEqual(["PubMed", "Europe PMC"]);
  });

  it("deduplicates records by DOI and retains both source labels", () => {
    const records = [
      record("PubMed", "123", "A clinical study", "10.1000/ABC", "123"),
      record("Europe PMC", "PMID:123", "A clinical study", "https://doi.org/10.1000/abc", "PMID:123"),
    ];
    const merged = deduplicateStudies(records);
    expect(merged).toHaveLength(1);
    expect(merged[0].sourcesFoundIn).toEqual(["PubMed", "Europe PMC"]);
  });

  it("deduplicates records by PMID when DOI is unavailable", () => {
    const records = [
      record("PubMed", "123", "A clinical study", "", "123"),
      record("Europe PMC", "PMID:123", "A clinical study", "", "PMID:123"),
    ];
    expect(deduplicateStudies(records)).toHaveLength(1);
  });

  it("keeps distinct records when no shared identifier or sufficiently specific title exists", () => {
    expect(deduplicateStudies([
      record("OpenAlex", "W1", "Study alpha"),
      record("ClinicalTrials.gov", "NCT1", "Trial beta"),
    ])).toHaveLength(2);
  });

  it("merges transitive DOI and PMID matches without losing source provenance", () => {
    const records = [
      record("PubMed", "123", "Original title", "10.1000/chain", "123"),
      record("Europe PMC", "PMID:123", "Original title", "", "PMID:123"),
      record("OpenAlex", "W1", "Original title", "https://doi.org/10.1000/chain", "OPENALEX:W1"),
    ];
    const merged = deduplicateStudies(records);
    expect(merged).toHaveLength(1);
    expect(merged[0].sourcesFoundIn).toEqual(["PubMed", "Europe PMC", "OpenAlex"]);
  });

  it("does not merge records with different strong identifiers solely because titles match", () => {
    const records = [
      record("PubMed", "123", "A shared generic title", "10.1000/first", "123"),
      record("Crossref", "10.1000/second", "A shared generic title", "10.1000/second", "CROSSREF:10.1000/second"),
    ];
    expect(deduplicateStudies(records)).toHaveLength(2);
  });

  it("does not merge records when a shared PMID conflicts with different DOIs", () => {
    const records = [
      record("PubMed", "123", "A clinical study", "10.1000/first", "123"),
      record("Europe PMC", "PMID:123", "A clinical study", "10.1000/second", "PMID:123"),
    ];
    expect(deduplicateStudies(records)).toHaveLength(2);
  });

  it("does not merge long matching titles when authors differ", () => {
    const first = record("OpenAlex", "W1", "A sufficiently long and specific research title describing a clinical intervention", "", "OPENALEX:W1");
    const second = record("Crossref", "10.1000/other", "A sufficiently long and specific research title describing a clinical intervention", "10.1000/other", "CROSSREF:10.1000/other");
    first.authors = ["Smith J"];
    second.authors = ["Jones A"];
    expect(deduplicateStudies([first, second])).toHaveLength(2);
  });

  it("does not merge generic titles without a shared strong identifier", () => {
    const records = [
      record("PubMed", "100", "Editorial"),
      record("Crossref", "10.1000/editorial", "Editorial", "10.1000/editorial"),
    ];
    expect(deduplicateStudies(records)).toHaveLength(2);
  });
});
