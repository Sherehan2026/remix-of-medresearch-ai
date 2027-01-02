import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  handler: undefined as undefined | ((args: { data: unknown; context?: { userId: string; claims: Record<string, unknown> } }) => Promise<unknown>),
  inputValidator: undefined as undefined | ((input: unknown) => unknown),
  middlewareFunctions: [] as unknown[],
  authMiddleware: undefined as undefined | ((args: { next: (args?: unknown) => Promise<unknown> }) => Promise<unknown>),
  createClient: vi.fn(),
  getClaims: vi.fn(),
  fetchPubMedStudies: vi.fn(),
  runEvidenceAnalysis: vi.fn(),
  getRequest: vi.fn(),
  setResponseHeader: vi.fn(),
  reserveAiUsage: vi.fn(),
  settleAiUsage: vi.fn(),
}));

vi.mock("@tanstack/react-start", () => ({
  createMiddleware: () => ({ server: (handler: typeof mocks.authMiddleware) => { mocks.authMiddleware = handler; return handler; } }),
  createServerFn: () => ({
    middleware: (...middlewareFunctions: unknown[]) => {
      mocks.middlewareFunctions = middlewareFunctions;
      return {
        inputValidator: (validator: (input: unknown) => unknown) => {
          mocks.inputValidator = validator;
          return {
            handler: (handler: (args: { data: unknown; context?: { userId: string; claims: Record<string, unknown> } }) => Promise<unknown>) => {
              mocks.handler = handler;
              return {};
            },
          };
        },
      };
    },
  }),
}));
vi.mock("@tanstack/react-start/server", () => ({
  getRequest: mocks.getRequest,
  setResponseHeader: mocks.setResponseHeader,
}));
vi.mock("@supabase/supabase-js", () => ({ createClient: mocks.createClient }));
vi.mock("@/lib/ai/quota.server", () => ({
  reserveAiUsage: mocks.reserveAiUsage,
  settleAiUsage: mocks.settleAiUsage,
}));
vi.mock("@/lib/pubmed", () => ({
  fetchPubMedStudies: mocks.fetchPubMedStudies,
  verifiedStudyAbstractSourceUrl: (study: Study | undefined) =>
    study?.abstractSource?.provider === "PubMed" &&
    study.abstractSource.identifierType === "pmid" &&
    study.abstractSource.identifier === study.pmid &&
    study.abstractSource.recordUrl === `https://pubmed.ncbi.nlm.nih.gov/${study.pmid}/` &&
    study.sourceReferences?.some((reference) =>
      reference.provider === "PubMed" && reference.identifierType === "pmid" &&
      reference.identifier === study.pmid && reference.recordUrl === study.abstractSource?.recordUrl
    ) ? study.abstractSource.recordUrl : "",
}));
vi.mock("@/lib/ai/evidence.server", () => ({ runEvidenceAnalysis: mocks.runEvidenceAnalysis }));

import "@/lib/evidence.functions";
import type { Study } from "@/lib/pubmed";
import type { EvidenceStudy } from "@/lib/evidence";

const makeSource = (pmid: string, title: string, doi: string): Study => ({
  pmid, title, authors: [], journal: "J Test", journalFull: "Journal of Testing",
  year: "2024", volume: "", issue: "", pages: "", doi,
  abstract: [{ label: "BACKGROUND", text: "Background text." }, { label: "METHODS", text: "Methods text." }],
  pubTypes: ["Clinical Trial"], source: "PubMed", editorialStatusChecked: true,
  sourceReferences: [{ provider: "PubMed", identifierType: "pmid", identifier: pmid, recordUrl: `https://pubmed.ncbi.nlm.nih.gov/${pmid}/` }],
  abstractSource: { provider: "PubMed", identifierType: "pmid", identifier: pmid, recordUrl: `https://pubmed.ncbi.nlm.nih.gov/${pmid}/` },
});
const sourceOne = makeSource("123", "A Clinical Study", "10.1000/test");
const sourceTwo = makeSource("456", "Second Study", "10.1000/second");
const makeCandidate = (source: Study): EvidenceStudy => ({
  pmid: source.pmid, doi: source.doi, title: source.title, journal: "Untrusted display journal",
  year: "2024", pubTypes: ["Clinical Trial"], abstract: source.abstract,
  sourceReferences: [], abstractSource: undefined,
});
const candidateOne = makeCandidate(sourceOne);
const candidateTwo = makeCandidate(sourceTwo);

async function invoke(studies: EvidenceStudy[] = [candidateOne, candidateTwo]) {
  if (!mocks.handler || !mocks.inputValidator || !mocks.authMiddleware) {
    throw new Error("Evidence handler, validator, and production auth middleware must be registered.");
  }
  // Execute the actual production middleware before entering the captured evidence handler.
  return mocks.authMiddleware({ next: async (args?: unknown) => {
    const data = mocks.inputValidator?.({ studies });
    const context = (args as { context?: { userId: string; claims: Record<string, unknown> } } | undefined)?.context;
    return mocks.handler?.({ data, ...(context ? { context } : {}) });
  } });
}

describe("Evidence Analysis server verification boundary", () => {
  beforeEach(() => {
    vi.stubEnv("LOVABLE_API_KEY", "test-api-key");
    vi.stubEnv("SUPABASE_URL", "https://example.supabase.co");
    vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", "sb_publishable_test-key");
    mocks.createClient.mockReset().mockReturnValue({ auth: { getClaims: mocks.getClaims } });
    mocks.getClaims.mockReset().mockResolvedValue({ data: { claims: { sub: "test-user", role: "authenticated", is_anonymous: false } }, error: null });
    mocks.getRequest.mockReturnValue({
      headers: new Headers({ Authorization: "Bearer a.b.c" }),
      signal: new AbortController().signal,
    });
    mocks.fetchPubMedStudies.mockReset().mockResolvedValue([sourceOne, sourceTwo]);
    mocks.runEvidenceAnalysis.mockReset().mockResolvedValue({ ok: true, quotaOutcome: "consume" });
    mocks.setResponseHeader.mockReset();
    mocks.reserveAiUsage.mockReset().mockResolvedValue({
      ok: true,
      reservationId: "test-reservation",
      used: 1,
      remaining: 2,
      resetsAt: "2026-12-25T00:00:00.000Z",
    });
    mocks.settleAiUsage.mockReset().mockResolvedValue(true);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("registers and executes the production Supabase authentication middleware on the server function", async () => {
    expect(mocks.middlewareFunctions.flat()).toContain(mocks.authMiddleware);
    await invoke();
    expect(mocks.getClaims).toHaveBeenCalledWith("a.b.c");
    expect(mocks.fetchPubMedStudies).toHaveBeenCalledTimes(1);
    expect(mocks.reserveAiUsage).toHaveBeenCalledWith("test-user", "evidence-analysis");
  });

  it("rejects an unauthenticated request before PubMed or AI is contacted", async () => {
    mocks.getRequest.mockReturnValue({ headers: new Headers(), signal: new AbortController().signal });
    await expect(invoke()).rejects.toMatchObject({ statusCode: 401 });
    expect(mocks.createClient).not.toHaveBeenCalled();
    expect(mocks.fetchPubMedStudies).not.toHaveBeenCalled();
    expect(mocks.runEvidenceAnalysis).not.toHaveBeenCalled();
  });

  it("rejects invalid, expired, and unverifiable JWTs before PubMed or AI is contacted", async () => {
    mocks.getClaims.mockResolvedValueOnce({ data: null, error: { status: 401, message: "Invalid JWT" } });
    await expect(invoke()).rejects.toMatchObject({ statusCode: 401 });

    const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
    const payload = Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) - 60 })).toString("base64url");
    mocks.getRequest.mockReturnValue({
      headers: new Headers({ Authorization: `Bearer ${header}.${payload}.signature` }),
      signal: new AbortController().signal,
    });
    mocks.getClaims.mockResolvedValueOnce({ data: null, error: {} });
    await expect(invoke()).rejects.toMatchObject({ statusCode: 401 });

    mocks.getRequest.mockReturnValue({
      headers: new Headers({ Authorization: "Bearer a.b.c" }),
      signal: new AbortController().signal,
    });
    mocks.getClaims.mockResolvedValueOnce({ data: null, error: { message: "Auth network unavailable" } });
    await expect(invoke()).rejects.toMatchObject({ statusCode: 503 });
    expect(mocks.fetchPubMedStudies).not.toHaveBeenCalled();
    expect(mocks.runEvidenceAnalysis).not.toHaveBeenCalled();
  });

  it("rejects duplicate or malformed PMID input before any PubMed or AI request", async () => {
    await expect(invoke([candidateOne, candidateOne])).rejects.toThrow();
    await expect(invoke([{ ...candidateOne, pmid: "0" }, candidateTwo])).rejects.toThrow();
    expect(mocks.fetchPubMedStudies).not.toHaveBeenCalled();
    expect(mocks.runEvidenceAnalysis).not.toHaveBeenCalled();
  });

  it("does not invoke AI when a selected PubMed record is missing", async () => {
    mocks.fetchPubMedStudies.mockResolvedValue([sourceOne]);
    expect(await invoke()).toMatchObject({ ok: false, status: 422 });
    expect(mocks.runEvidenceAnalysis).not.toHaveBeenCalled();
  });

  it("does not invoke AI when an authoritative record has no abstract", async () => {
    mocks.fetchPubMedStudies.mockResolvedValue([sourceOne, { ...sourceTwo, abstract: [] }]);
    expect(await invoke()).toMatchObject({ ok: false, status: 422 });
    expect(mocks.runEvidenceAnalysis).not.toHaveBeenCalled();
  });

  it("does not invoke AI when the selected title differs from PubMed", async () => {
    expect(await invoke([{ ...candidateOne, title: "Unverified title" }, candidateTwo])).toMatchObject({ ok: false, status: 422 });
    expect(mocks.runEvidenceAnalysis).not.toHaveBeenCalled();
  });

  it("does not invoke AI when PubMed is unavailable", async () => {
    mocks.fetchPubMedStudies.mockRejectedValue(new Error("PubMed unavailable"));
    expect(await invoke()).toMatchObject({ ok: false, status: 503 });
    expect(mocks.runEvidenceAnalysis).not.toHaveBeenCalled();
  });

  it("consumes quota when the provider reports a failure after dispatch", async () => {
    mocks.runEvidenceAnalysis.mockResolvedValueOnce({
      ok: false, quotaOutcome: "consume", status: 500, message: "Provider outcome is ambiguous.",
    });
    await invoke();
    expect(mocks.settleAiUsage).toHaveBeenCalledWith("test-reservation", "consume");
  });

  it("refunds quota only for a confirmed pre-dispatch AI failure", async () => {
    mocks.runEvidenceAnalysis.mockResolvedValueOnce({
      ok: false, quotaOutcome: "refund", status: 503, message: "AI access check unavailable.",
    });
    await invoke();
    expect(mocks.settleAiUsage).toHaveBeenCalledWith("test-reservation", "refund");
  });

  it("does not refund quota after an unexpected exception with unknown provider dispatch state", async () => {
    mocks.runEvidenceAnalysis.mockRejectedValueOnce(new Error("unexpected transport failure"));
    await expect(invoke()).rejects.toThrow("unexpected transport failure");
    expect(mocks.settleAiUsage).not.toHaveBeenCalled();
  });

  it("passes freshly fetched PubMed records, not client metadata, to AI after verification", async () => {
    await invoke();
    expect(mocks.runEvidenceAnalysis).toHaveBeenCalledTimes(1);
    const [, passedStudies] = mocks.runEvidenceAnalysis.mock.calls[0] as [string, EvidenceStudy[], AbortSignal];
    expect(passedStudies.map((study) => study.pmid)).toEqual(["123", "456"]);
    expect(passedStudies[0]?.journal).toBe("Journal of Testing");
    expect(passedStudies[0]?.abstract).toEqual(sourceOne.abstract);
    expect(passedStudies[0]?.sourceReferences).toEqual(sourceOne.sourceReferences);
    expect(mocks.settleAiUsage).toHaveBeenCalledWith("test-reservation", "consume");
  });
});
