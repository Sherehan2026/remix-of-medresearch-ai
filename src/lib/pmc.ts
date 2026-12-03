/**
 * PMC Open Access full-text retrieval through NCBI's official BioC API.
 * This endpoint covers the PMC Open Access subset / author manuscript collection,
 * not every PMC record. Callers must still respect each article's license terms.
 */
const BIOC_ENDPOINT = "https://www.ncbi.nlm.nih.gov/research/bionlp/RESTful/pmcoa.cgi";

type BioCPassage = {
  text?: string;
  infons?: Record<string, string>;
};
type BioCDocument = {
  id?: string;
  infons?: Record<string, string>;
  passages?: BioCPassage[];
};
type BioCResponse = {
  source?: string;
  date?: string;
  key?: string;
  documents?: BioCDocument[];
}[];

export type PmcFullText = {
  pmcid: string;
  passages: { section: string; text: string }[];
  fullText: string;
  sourceUrl: string;
  license: string;
  accessNote: string;
};

const ACCESS_NOTE =
  "Retrieved from the PMC BioC Open Access service. Availability through this endpoint does not replace checking the article's individual license before reuse or redistribution.";

export function normalizePmcid(value: string): string {
  const normalized = value.trim().toUpperCase().replace(/^PMC/, "");
  if (!/^\d+$/.test(normalized)) {
    throw new Error("A valid PMCID is required (for example, PMC123456).");
  }
  return `PMC${normalized}`;
}

export async function fetchPmcFullText(value: string): Promise<PmcFullText> {
  const pmcid = normalizePmcid(value);
  const sourceUrl = `${BIOC_ENDPOINT}/BioC_json/${pmcid}/unicode`;
  const response = await fetch(sourceUrl, { headers: { Accept: "application/json" } });
  if (response.status === 404) {
    throw new Error("Full text is not available through the PMC Open Access BioC service for this record.");
  }
  if (!response.ok) {
    throw new Error(`PMC full-text retrieval failed (HTTP ${response.status}).`);
  }

  const payload = await response.json() as BioCResponse;
  const documents = payload.flatMap((collection) => collection.documents ?? []);
  const document = documents.find((item) => {
    const returnedId = typeof item.id === "string" ? item.id.trim().toUpperCase() : "";
    return returnedId === pmcid || returnedId === pmcid.slice(3);
  });
  if (!document) {
    throw new Error(`PMC returned no BioC document matching the requested identifier ${pmcid}; article text could not be verified.`);
  }
  if (!Array.isArray(document.passages)) {
    throw new Error("PMC returned an unexpected BioC response; no article text could be verified.");
  }

  const passages = document.passages
    .map((passage) => ({
      section: passage.infons?.section_type || passage.infons?.section || passage.infons?.type || "Article text",
      text: passage.text?.trim() ?? "",
    }))
    .filter((passage) => passage.text.length > 0);
  if (!passages.length) {
    throw new Error("PMC returned no readable full-text passages for this record.");
  }

  return {
    pmcid,
    passages,
    fullText: passages.map((passage) => passage.text).join("\n\n"),
    sourceUrl,
    license: document.infons?.license || "Not supplied by the BioC response; verify the article's license on its PMC record before reuse.",
    accessNote: ACCESS_NOTE,
  };
}
