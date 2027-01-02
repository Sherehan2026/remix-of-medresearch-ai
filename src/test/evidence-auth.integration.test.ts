import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createHmac, randomUUID } from "node:crypto";

const mocks = vi.hoisted(() => ({
  handler: undefined as undefined | ((args: { data: unknown; context?: { userId: string; claims: Record<string, unknown> } }) => Promise<unknown>),
  inputValidator: undefined as undefined | ((input: unknown) => unknown),
  authMiddleware: undefined as undefined | ((args: { next: (args?: unknown) => Promise<unknown> }) => Promise<unknown>),
  fetchPubMedStudies: vi.fn(),
  runEvidenceAnalysis: vi.fn(),
  getRequest: vi.fn(),
  setResponseHeader: vi.fn(),
}));

vi.mock("@tanstack/react-start", () => ({
  createMiddleware: () => ({
    server: (handler: typeof mocks.authMiddleware) => {
      mocks.authMiddleware = handler;
      return handler;
    },
  }),
  createServerFn: () => ({
    middleware: () => ({
      inputValidator: (validator: (input: unknown) => unknown) => {
        mocks.inputValidator = validator;
        return {
          handler: (handler: (args: { data: unknown; context?: { userId: string; claims: Record<string, unknown> } }) => Promise<unknown>) => {
            mocks.handler = handler;
            return {};
          },
        };
      },
    }),
  }),
}));
vi.mock("@tanstack/react-start/server", () => ({
  getRequest: mocks.getRequest,
  setResponseHeader: mocks.setResponseHeader,
}));
vi.mock("@/lib/pubmed", () => ({
  fetchPubMedStudies: mocks.fetchPubMedStudies,
  verifiedStudyAbstractSourceUrl: (study: Study | undefined) =>
    study?.abstractSource?.provider === "PubMed" &&
    study.abstractSource.identifierType === "pmid" &&
    study.abstractSource.identifier === study.pmid &&
    study.abstractSource.recordUrl === `https://pubmed.ncbi.nlm.nih.gov/${study.pmid}/` &&
    study.sourceReferences?.some((reference) =>
      reference.provider === "PubMed" &&
      reference.identifierType === "pmid" &&
      reference.identifier === study.pmid &&
      reference.recordUrl === study.abstractSource?.recordUrl
    ) ? study.abstractSource.recordUrl : "",
}));
vi.mock("@/lib/ai/evidence.server", () => ({
  runEvidenceAnalysis: mocks.runEvidenceAnalysis,
}));

import { createClient } from "@supabase/supabase-js";
import "@/lib/evidence.functions";
import type { Study } from "@/lib/pubmed";
import type { EvidenceStudy } from "@/lib/evidence";

const supabaseUrl = process.env["SUPABASE_URL"] ?? "";
const publishableKey = process.env["SUPABASE_PUBLISHABLE_KEY"] ?? "";
const serviceRoleKey = process.env["SUPABASE_SERVICE_ROLE_KEY"] ?? "";
const jwtSecret = process.env["JWT_SECRET"] ?? "";
const localHost = supabaseUrl ? new URL(supabaseUrl).hostname : "";
const hasLocalSupabase = Boolean(
  supabaseUrl && publishableKey && serviceRoleKey && jwtSecret &&
  ["127.0.0.1", "localhost", "::1"].includes(localHost)
);

const makeSource = (pmid: string, title: string, doi: string): Study => ({
  pmid,
  title,
  authors: [],
  journal: "J Test",
  journalFull: "Journal of Testing",
  year: "2024",
  volume: "",
  issue: "",
  pages: "",
  doi,
  abstract: [
    { label: "BACKGROUND", text: "Background text." },
    { label: "METHODS", text: "Methods text." },
  ],
  pubTypes: ["Clinical Trial"],
  source: "PubMed",
  editorialStatusChecked: true,
  sourceReferences: [{
    provider: "PubMed",
    identifierType: "pmid",
    identifier: pmid,
    recordUrl: `https://pubmed.ncbi.nlm.nih.gov/${pmid}/`,
  }],
  abstractSource: {
    provider: "PubMed",
    identifierType: "pmid",
    identifier: pmid,
    recordUrl: `https://pubmed.ncbi.nlm.nih.gov/${pmid}/`,
  },
});
const sourceOne = makeSource("123", "A Clinical Study", "10.1000/test");
const sourceTwo = makeSource("456", "Second Study", "10.1000/second");
const makeCandidate = (source: Study): EvidenceStudy => ({
  pmid: source.pmid,
  doi: source.doi,
  title: source.title,
  journal: "Untrusted client journal",
  year: "2024",
  pubTypes: ["Clinical Trial"],
  abstract: source.abstract,
  sourceReferences: [],
  abstractSource: undefined,
});
const candidates = [makeCandidate(sourceOne), makeCandidate(sourceTwo)];

function createJwt(payload: Record<string, unknown>, secret: string): string {
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const unsigned = `${header}.${body}`;
  return `${unsigned}.${createHmac("sha256", secret).update(unsigned).digest("base64url")}`;
}

let admin: ReturnType<typeof createClient>;
let accessToken = "";
let userId = "";

async function invoke(authorization: string | null = `Bearer ${accessToken}`) {
  if (!mocks.handler || !mocks.inputValidator || !mocks.authMiddleware) {
    throw new Error("Production auth middleware and analyzeEvidence handler were not registered.");
  }
  const headers = new Headers();
  if (authorization) headers.set("Authorization", authorization);
  const request = new Request("http://127.0.0.1/api/evidence-analysis-test", { headers });
  mocks.getRequest.mockReturnValue(request);
  return mocks.authMiddleware({
    next: async (args?: unknown) => {
      const data = mocks.inputValidator?.({ studies: candidates });
      const context = (args as { context?: { userId: string; claims: Record<string, unknown> } } | undefined)?.context;
      return mocks.handler?.({ data, ...(context ? { context } : {}) });
    },
  });
}

describe.skipIf(!hasLocalSupabase)("real Supabase JWT to analyzeEvidence integration", () => {
  beforeAll(async () => {
    admin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const client = createClient(supabaseUrl, publishableKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const email = `evidence-auth-${randomUUID()}@example.test`;
    const password = `Local-Evidence-${randomUUID()}-aA1!`;
    const created = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
    });
    if (created.error || !created.data.user) {
      throw new Error(`Could not create isolated local Auth user: ${created.error?.message ?? "missing user"}`);
    }
    userId = created.data.user.id;
    const login = await client.auth.signInWithPassword({ email, password });
    if (login.error || !login.data.session?.access_token) {
      throw new Error(`Could not obtain a real local Supabase JWT: ${login.error?.message ?? "missing session"}`);
    }
    accessToken = login.data.session.access_token;
  }, 30_000);

  beforeEach(() => {
    vi.stubEnv("LOVABLE_API_KEY", "isolated-test-placeholder");
    mocks.getRequest.mockReset();
    mocks.fetchPubMedStudies.mockReset().mockResolvedValue([sourceOne, sourceTwo]);
    mocks.runEvidenceAnalysis.mockReset().mockResolvedValue({ ok: true, quotaOutcome: "consume" as const });
    mocks.setResponseHeader.mockReset();
  });

  afterAll(async () => {
    if (userId && admin) {
      const removed = await admin.auth.admin.deleteUser(userId);
      if (removed.error) throw new Error(`Could not remove isolated local Auth user: ${removed.error.message}`);
    }
    vi.unstubAllEnvs();
  });

  it("verifies a real Supabase-issued JWT before re-fetching PubMed and invoking mocked AI", async () => {
    await expect(invoke()).resolves.toMatchObject({ ok: true });
    expect(mocks.fetchPubMedStudies).toHaveBeenCalledTimes(1);
    expect(mocks.fetchPubMedStudies).toHaveBeenCalledWith(["123", "456"], expect.any(AbortSignal));
    expect(mocks.runEvidenceAnalysis).toHaveBeenCalledTimes(1);
    const [, verifiedStudies] = mocks.runEvidenceAnalysis.mock.calls[0] as [string, EvidenceStudy[], AbortSignal];
    expect(verifiedStudies.map((study) => study.pmid)).toEqual(["123", "456"]);
    expect(verifiedStudies[0]?.journal).toBe("Journal of Testing");
    expect(verifiedStudies[0]?.abstract).toEqual(sourceOne.abstract);
    expect(verifiedStudies[0]?.sourceReferences).toEqual(sourceOne.sourceReferences);
  });

  it("refunds an evidence-analysis reservation when AI reports a failure", async () => {
    mocks.runEvidenceAnalysis.mockResolvedValueOnce({
      ok: false, quotaOutcome: "refund" as const, status: 500,
      message: "AI access was unavailable before provider dispatch.",
    });

    await expect(invoke()).resolves.toMatchObject({ ok: false, status: 500 });
    const { data: rows, error } = await admin.from("ai_usage_reservations")
      .select("status")
      .eq("user_id", userId)
      .eq("feature", "evidence-analysis")
      .order("created_at", { ascending: false })
      .limit(1);
    expect(error).toBeNull();
    expect((rows as Array<{ status: string }> | null)?.[0]?.status).toBe("refunded");
  });

  it("rejects missing credentials before PubMed or AI", async () => {
    await expect(invoke(null)).rejects.toMatchObject({ statusCode: 401 });
    expect(mocks.fetchPubMedStudies).not.toHaveBeenCalled();
    expect(mocks.runEvidenceAnalysis).not.toHaveBeenCalled();
  });

  it("rejects expired and forged JWTs before PubMed or AI", async () => {
    const now = Math.floor(Date.now() / 1000);
    const common = {
      aud: "authenticated",
      iat: now - 120,
      iss: `${supabaseUrl}/auth/v1`,
      role: "authenticated",
      sub: userId,
    };
    const expired = createJwt({ ...common, exp: now - 60 }, jwtSecret);
    const forged = createJwt({ ...common, exp: now + 3600 }, "not-the-local-jwt-secret");
    for (const token of [expired, forged, "not-a-jwt"]) {
      await expect(invoke(`Bearer ${token}`)).rejects.toMatchObject({ statusCode: 401 });
    }
    expect(mocks.fetchPubMedStudies).not.toHaveBeenCalled();
    expect(mocks.runEvidenceAnalysis).not.toHaveBeenCalled();
  });

  it("does not invoke AI when the authoritative PubMed abstract differs", async () => {
    mocks.fetchPubMedStudies.mockResolvedValue([
      sourceOne,
      { ...sourceTwo, abstract: [{ label: "METHODS", text: "Altered authoritative text." }] },
    ]);
    await expect(invoke()).resolves.toMatchObject({ ok: false, status: 422 });
    expect(mocks.runEvidenceAnalysis).not.toHaveBeenCalled();
  });

  it("does not invoke AI when PubMed times out or returns a malformed record", async () => {
    mocks.fetchPubMedStudies.mockRejectedValueOnce(new Error("PubMed request timed out"));
    await expect(invoke()).resolves.toMatchObject({ ok: false, status: 503 });
    mocks.fetchPubMedStudies.mockRejectedValueOnce(new Error("PubMed returned malformed study details"));
    await expect(invoke()).resolves.toMatchObject({ ok: false, status: 503 });
    expect(mocks.runEvidenceAnalysis).not.toHaveBeenCalled();
  });
});
