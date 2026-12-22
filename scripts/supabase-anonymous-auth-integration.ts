import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { createClient } from "@supabase/supabase-js";
import postgres from "postgres";

const url = process.env.SUPABASE_URL;
const anonKey = process.env.SUPABASE_ANON_KEY;
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const databaseUrl = process.env.SUPABASE_DB_URL;

assert.ok(url && anonKey && serviceRoleKey && databaseUrl,
  "Anonymous Auth integration requires ephemeral local Supabase credentials");
assert.ok(["127.0.0.1", "localhost", "::1"].includes(new URL(url).hostname),
  "Anonymous Auth integration must target isolated local Supabase, never a hosted project");
assert.ok(["127.0.0.1", "localhost", "::1"].includes(new URL(databaseUrl).hostname),
  "Temporary RPC setup must target the isolated local database");

const issuer = `${new URL(url).origin}/auth/v1`;
const jwksUrl = `${issuer}/.well-known/jwks.json`;
const admin = createClient(url, serviceRoleKey, {
  auth: { autoRefreshToken: false, persistSession: false },
});
const makeGuestClient = () => createClient(url, anonKey, {
  auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
});
const db = postgres(databaseUrl, { max: 1, ssl: false });
type SupabaseJwk = JsonWebKey & { kid?: string; alg?: string; use?: string };

const createdUserIds: string[] = [];
const projectIds: string[] = [];
const studyIds: string[] = [];
let rpcCreated = false;

function decodePart(part: string): Record<string, unknown> {
  return JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
}

function decodeJwt(token: string) {
  const parts = token.split(".");
  assert.equal(parts.length, 3, "Supabase must return a compact JWT");
  return {
    parts,
    header: decodePart(parts[0]),
    claims: decodePart(parts[1]),
    signingInput: Buffer.from(`${parts[0]}.${parts[1]}`, "utf8"),
    signature: Buffer.from(parts[2], "base64url"),
  };
}

async function verifyOriginalEs256Jwt(token: string, label: string, expectedSub: string) {
  const { header, claims, signingInput, signature } = decodeJwt(token);
  assert.equal(header.alg, "ES256", `Guest ${label} must use ES256`);
  assert.equal(typeof header.kid, "string", `Guest ${label} JWT must include kid`);
  assert.ok(header.kid, `Guest ${label} JWT kid must not be empty`);

  const response = await fetch(jwksUrl, { headers: { accept: "application/json" } });
  assert.equal(response.status, 200, "Local Auth JWKS endpoint must be available");
  const jwks = await response.json() as { keys?: SupabaseJwk[] };
  assert.ok(Array.isArray(jwks.keys), "Local Auth JWKS must contain a keys array");
  const matchingKey = jwks.keys.find((key) => key.kid === header.kid);
  assert.ok(matchingKey, `Guest ${label} kid must match a published JWKS key`);
  assert.equal(matchingKey.kty, "EC", "ES256 JWKS key must be elliptic-curve");
  assert.equal(matchingKey.crv, "P-256", "ES256 JWKS key must use P-256");
  if (matchingKey.alg) assert.equal(matchingKey.alg, "ES256");
  if (matchingKey.use) assert.equal(matchingKey.use, "sig");

  const publicKey = await crypto.subtle.importKey(
    "jwk",
    matchingKey,
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["verify"],
  );
  const signatureValid = await crypto.subtle.verify(
    { name: "ECDSA", hash: "SHA-256" },
    publicKey,
    signature,
    signingInput,
  );
  assert.equal(signatureValid, true, `Guest ${label} original JWT signature must verify against matching JWKS key`);

  assert.equal(claims.sub, expectedSub, `Guest ${label} sub must match Auth user.id`);
  assert.equal(claims.iss, issuer, `Guest ${label} issuer must match local Auth`);
  assert.equal(claims.aud, "authenticated", `Guest ${label} aud must be authenticated`);
  assert.equal(claims.role, "authenticated", `Guest ${label} role must be authenticated`);
  assert.equal(claims.is_anonymous, true, `Guest ${label} must be anonymous`);
  assert.ok(typeof claims.iat === "number" && claims.iat <= Math.floor(Date.now() / 1000));
  assert.ok(typeof claims.exp === "number" && claims.exp > Math.floor(Date.now() / 1000));
  return { header, claims, matchingKid: header.kid };
}

async function createGuest(label: string) {
  const client = makeGuestClient();
  const signedIn = await client.auth.signInAnonymously();
  assert.ifError(signedIn.error, `signInAnonymously for Guest ${label}`);
  const user = signedIn.data.user;
  const token = signedIn.data.session?.access_token;
  assert.ok(user?.id, `Guest ${label} must have a real Supabase Auth user id`);
  assert.ok(token, `Guest ${label} must receive a real Supabase-issued JWT`);
  assert.equal(user.is_anonymous, true);
  createdUserIds.push(user.id);

  const cryptographic = await verifyOriginalEs256Jwt(token, label, user.id);
  const verifiedClaims = await client.auth.getClaims(token);
  assert.ifError(verifiedClaims.error, `Supabase getClaims must verify Guest ${label}`);
  assert.equal(verifiedClaims.data?.claims?.sub, user.id);
  const verifiedUser = await client.auth.getUser(token);
  assert.ifError(verifiedUser.error, `Auth user endpoint must accept Guest ${label}`);
  assert.equal(verifiedUser.data.user?.id, user.id);
  assert.equal(verifiedUser.data.user?.is_anonymous, true);
  return { client, id: user.id, token, claims: cryptographic.claims, kid: cryptographic.matchingKid };
}

async function provePostgrestIdentity(label: string, guest: Awaited<ReturnType<typeof createGuest>>) {
  let response: Response;
  for (let attempt = 0; attempt < 20; attempt += 1) {
    response = await fetch(`${url}/rest/v1/rpc/__guest_identity_probe`, {
      method: "POST",
      headers: {
        apikey: anonKey!,
        Authorization: `Bearer ${guest.token}`,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: "{}",
    });
    if (response.status !== 404) break;
    await delay(250);
  }
  const responseBody = await response!.text();
  assert.equal(
    response!.status,
    200,
    `PostgREST identity RPC must accept Guest ${label} original bearer JWT (HTTP ${response!.status}): ${responseBody.slice(0, 500)}`,
  );
  const identity = JSON.parse(responseBody) as {
    uid?: string;
    jwt?: Record<string, unknown>;
  };
  assert.equal(identity.uid, guest.id, `PostgREST auth.uid() must match Guest ${label}`);
  assert.equal(identity.jwt?.sub, guest.id, `PostgREST auth.jwt().sub must match Guest ${label}`);
  assert.equal(identity.jwt?.iss, issuer);
  assert.equal(identity.jwt?.aud, "authenticated");
  assert.equal(identity.jwt?.role, "authenticated");
  assert.equal(identity.jwt?.is_anonymous, true);
  return identity;
}

function isAuthorizationDenial(error: { code?: string; status?: number; message?: string }) {
  return error.code === "42501" || error.status === 401 || error.status === 403
    || /row-level security|permission denied/i.test(error.message ?? "");
}

function assertDenied(result: { error: { code?: string; status?: number; message?: string } | null }, label: string) {
  assert.ok(result.error, `${label} must be denied by database authorization`);
  assert.ok(isAuthorizationDenial(result.error), `${label} must fail specifically due to authorization`);
}

async function createProjectFixture(userId: string, label: string) {
  const result = await admin.from("research_projects").insert({
    title: `anonymous-auth-fixture-project-${label}-${randomUUID()}`,
    user_id: userId,
  }).select("id").single();
  assert.ifError(result.error);
  assert.ok(result.data?.id);
  projectIds.push(result.data.id);
  return result.data.id as string;
}

async function createStudyFixture(userId: string, projectId: string, label: string) {
  const result = await admin.from("saved_studies").insert({
    title: `anonymous-auth-fixture-study-${label}-${randomUUID()}`,
    user_id: userId,
    project_id: projectId,
    pmid: `anonymous-fixture-${randomUUID()}`,
  }).select("id").single();
  assert.ifError(result.error);
  assert.ok(result.data?.id);
  studyIds.push(result.data.id);
  return result.data.id as string;
}

async function exerciseGuest(
  guest: Awaited<ReturnType<typeof createGuest>>,
  other: Awaited<ReturnType<typeof createGuest>>,
  ownProjectId: string,
  otherProjectId: string,
  ownStudyId: string,
  otherStudyId: string,
  label: string,
) {
  const projectList = await guest.client.from("research_projects").select("id,user_id");
  assert.ifError(projectList.error);
  assert.ok((projectList.data ?? []).some((row) => row.id === ownProjectId));
  assert.ok(!(projectList.data ?? []).some((row) => row.id === otherProjectId));
  assert.ok((projectList.data ?? []).every((row) => row.user_id === guest.id));

  const studyList = await guest.client.from("saved_studies").select("id,user_id");
  assert.ifError(studyList.error);
  assert.ok((studyList.data ?? []).some((row) => row.id === ownStudyId));
  assert.ok(!(studyList.data ?? []).some((row) => row.id === otherStudyId));
  assert.ok((studyList.data ?? []).every((row) => row.user_id === guest.id));

  const directProjectRead = await guest.client.from("research_projects").select("id").eq("id", otherProjectId);
  assert.ifError(directProjectRead.error);
  assert.deepEqual(directProjectRead.data, [], `Guest ${label} must not read another guest project by id`);
  const directStudyRead = await guest.client.from("saved_studies").select("id").eq("id", otherStudyId);
  assert.ifError(directStudyRead.error);
  assert.deepEqual(directStudyRead.data, [], `Guest ${label} must not read another guest study by id`);

  const ownProject = await guest.client.from("research_projects")
    .insert({ title: `guest-${label}-crud-project-${randomUUID()}`, user_id: guest.id })
    .select("id").single();
  assert.ifError(ownProject.error);
  const ownProjectIdNew = ownProject.data.id;
  projectIds.push(ownProjectIdNew);

  const ownStudy = await guest.client.from("saved_studies")
    .insert({
      title: `guest-${label}-crud-study-${randomUUID()}`,
      user_id: guest.id,
      project_id: ownProjectIdNew,
      pmid: `guest-${label}-crud-${randomUUID()}`,
    })
    .select("id").single();
  assert.ifError(ownStudy.error);
  const ownStudyIdNew = ownStudy.data.id;
  studyIds.push(ownStudyIdNew);

  const ownProjectUpdate = await guest.client.from("research_projects")
    .update({ title: `guest-${label}-updated` }).eq("id", ownProjectIdNew).select("id").single();
  assert.ifError(ownProjectUpdate.error);
  assert.equal(ownProjectUpdate.data.id, ownProjectIdNew);

  const ownStudyUpdate = await guest.client.from("saved_studies")
    .update({ notes: "owner update verified" }).eq("id", ownStudyIdNew).select("id,notes").single();
  assert.ifError(ownStudyUpdate.error);
  assert.equal(ownStudyUpdate.data.notes, "owner update verified");

  assertDenied(
    await guest.client.from("research_projects")
      .insert({ title: `forged-owner-${label}`, user_id: other.id }),
    `Guest ${label} forged project user_id`,
  );
  assertDenied(
    await guest.client.from("research_projects")
      .update({ user_id: other.id }).eq("id", ownProjectIdNew),
    `Guest ${label} project ownership transfer`,
  );
  assertDenied(
    await guest.client.from("saved_studies")
      .insert({
        title: `forged-study-owner-${label}`,
        user_id: other.id,
        project_id: ownProjectIdNew,
      }),
    `Guest ${label} forged saved_studies user_id`,
  );
  assertDenied(
    await guest.client.from("saved_studies")
      .insert({
        title: `cross-project-attachment-${label}`,
        user_id: guest.id,
        project_id: otherProjectId,
      }),
    `Guest ${label} attaching a study to the other guest project`,
  );

  const crossProjectUpdate = await guest.client.from("research_projects")
    .update({ title: "unauthorized overwrite" }).eq("id", otherProjectId).select("id");
  assert.ifError(crossProjectUpdate.error);
  assert.deepEqual(crossProjectUpdate.data, []);
  const crossProjectDelete = await guest.client.from("research_projects")
    .delete().eq("id", otherProjectId).select("id");
  assert.ifError(crossProjectDelete.error);
  assert.deepEqual(crossProjectDelete.data, []);
  const crossStudyUpdate = await guest.client.from("saved_studies")
    .update({ notes: "unauthorized overwrite" }).eq("id", otherStudyId).select("id");
  assert.ifError(crossStudyUpdate.error);
  assert.deepEqual(crossStudyUpdate.data, []);
  const crossStudyDelete = await guest.client.from("saved_studies")
    .delete().eq("id", otherStudyId).select("id");
  assert.ifError(crossStudyDelete.error);
  assert.deepEqual(crossStudyDelete.data, []);

  const ownStudyDelete = await guest.client.from("saved_studies")
    .delete().eq("id", ownStudyIdNew).select("id");
  assert.ifError(ownStudyDelete.error);
  assert.deepEqual(ownStudyDelete.data, [{ id: ownStudyIdNew }]);
  const ownProjectDelete = await guest.client.from("research_projects")
    .delete().eq("id", ownProjectIdNew).select("id");
  assert.ifError(ownProjectDelete.error);
  assert.deepEqual(ownProjectDelete.data, [{ id: ownProjectIdNew }]);

  const otherStillOwnsRows = await other.client.from("research_projects")
    .select("id").eq("id", otherProjectId);
  assert.ifError(otherStillOwnsRows.error);
  assert.deepEqual(otherStillOwnsRows.data, [{ id: otherProjectId }]);
}

async function cleanup() {
  if (studyIds.length) {
    const result = await admin.from("saved_studies").delete().in("id", studyIds);
    if (result.error) { console.error("Failed to clean anonymous test studies:", result.error.message); process.exitCode = 1; }
  }
  if (projectIds.length) {
    const result = await admin.from("research_projects").delete().in("id", projectIds);
    if (result.error) { console.error("Failed to clean anonymous test projects:", result.error.message); process.exitCode = 1; }
  }
  for (const userId of createdUserIds) {
    const result = await admin.auth.admin.deleteUser(userId);
    if (result.error) { console.error("Failed to clean anonymous test Auth user:", result.error.message); process.exitCode = 1; }
  }
  if (rpcCreated) {
    try {
      await db.unsafe("drop function if exists public.__guest_identity_probe()");
    } catch {
      console.error("Failed to remove temporary guest identity RPC");
      process.exitCode = 1;
    }
  }
  await db.end({ timeout: 5 });
}

try {
  // This temporary SECURITY INVOKER RPC is created through the local DB connection,
  // but identity is never simulated there. Both identity proofs below are HTTP PostgREST calls.
  await db.unsafe(`
    create or replace function public.__guest_identity_probe()
    returns jsonb
    language sql
    stable
    security invoker
    set search_path = ''
    as $function$
      select jsonb_build_object('uid', auth.uid(), 'jwt', auth.jwt())
    $function$
  `);
  rpcCreated = true;
  await db.unsafe("revoke all on function public.__guest_identity_probe() from public, anon");
  await db.unsafe("grant execute on function public.__guest_identity_probe() to authenticated");
  // PostgREST maintains a schema cache; reload it after creating the temporary RPC.
  await db.unsafe("notify pgrst, 'reload schema'");

  const guestA = await createGuest("A");
  const guestB = await createGuest("B");
  assert.notEqual(guestA.id, guestB.id);
  assert.notEqual(guestA.claims.sub, guestB.claims.sub);
  assert.notEqual(guestA.token, guestB.token);
  assert.notEqual(guestA.kid, undefined);
  assert.notEqual(guestB.kid, undefined);

  const identityA = await provePostgrestIdentity("A", guestA);
  const identityB = await provePostgrestIdentity("B", guestB);
  assert.notEqual(identityA.uid, identityB.uid);

  // Mutate only a disposable copy to prove the Auth endpoint rejects a bad signature.
  const signatureBytes = Buffer.from(decodeJwt(guestA.token).signature);
  signatureBytes[0] ^= 0x01;
  const parts = guestA.token.split(".");
  const tamperedToken = `${parts[0]}.${parts[1]}.${signatureBytes.toString("base64url")}`;
  const tamperedResult = await guestA.client.auth.getUser(tamperedToken);
  assert.ok(tamperedResult.error, "Auth must reject the altered ES256 signature");

  const projectA = await createProjectFixture(guestA.id, "A");
  const projectB = await createProjectFixture(guestB.id, "B");
  const studyA = await createStudyFixture(guestA.id, projectA, "A");
  const studyB = await createStudyFixture(guestB.id, projectB, "B");

  await exerciseGuest(guestA, guestB, projectA, projectB, studyA, studyB, "A");
  await exerciseGuest(guestB, guestA, projectB, projectA, studyB, studyA, "B");

  // A third original Auth-issued token is allowed to expire naturally under the
  // local-only 60-second JWT lifetime; no claims or signatures are fabricated.
  const expiringGuest = await createGuest("expiry-check");
  const exp = expiringGuest.claims.exp as number;
  const waitMs = Math.max(0, exp * 1000 - Date.now() + 1000);
  await delay(waitMs);
  const expiredResult = await expiringGuest.client.auth.getUser(expiringGuest.token);
  assert.ok(expiredResult.error, "Auth must reject the original ES256 JWT after its exp time");

  console.log("PASS: Guest A and Guest B received distinct original signInAnonymously() ES256 JWTs.");
  console.log("PASS: each JWT alg/kid matched a local JWKS public key and verified cryptographically with WebCrypto.");
  console.log("PASS: issuer, audience, subject, role, is_anonymous, iat and exp claims were verified.");
  console.log("PASS: altered ES256 signature and naturally expired original JWT were rejected by Auth.");
  console.log("PASS: PostgREST HTTP bearer requests returned the matching auth.uid() and auth.jwt() for both guests.");
  console.log("PASS: each guest completed own SELECT/INSERT/UPDATE/DELETE and was denied forged ownership, ownership transfer, cross-project attachment and cross-guest record access.");
} finally {
  await cleanup();
}
