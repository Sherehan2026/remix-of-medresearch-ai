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

async function requestRpcWithRetry(
  label: string,
  functionName: string,
  token: string | undefined,
  maxAttempts = 20,
  retryDelayMs = 250,
  initialAttempt?: { status: number; body: string },
) {
  const startedAt = Date.now();
  const attempts: Array<{ status: number; elapsedMs: number; body: string }> = [];
  let response: Response | undefined;
  let responseBody = "";

  if (initialAttempt) {
    responseBody = initialAttempt.body;
    attempts.push({ ...initialAttempt, elapsedMs: Date.now() - startedAt });
    console.log(`[PostgREST retry] ${label} attempt=1/${maxAttempts} HTTP=${initialAttempt.status} elapsedMs=0 waitMs=${retryDelayMs} body=${initialAttempt.body.slice(0, 240)}`);
    assert.equal(initialAttempt.status, 404, `${label} pre-reload response must be the schema-cache HTTP 404`);
    await delay(retryDelayMs);
  }

  const firstNetworkAttempt = initialAttempt ? 2 : 1;
  for (let attempt = firstNetworkAttempt; attempt <= maxAttempts; attempt += 1) {
    const headers: Record<string, string> = {
      apikey: anonKey!,
      "Content-Type": "application/json",
      Accept: "application/json",
    };
    if (token) headers.Authorization = `Bearer ${token}`;

    response = await fetch(`${url}/rest/v1/rpc/${functionName}`, {
      method: "POST",
      headers,
      body: "{}",
    });
    responseBody = await response.text();
    const elapsedMs = Date.now() - startedAt;
    attempts.push({ status: response.status, elapsedMs, body: responseBody });
    console.log(
      `[PostgREST retry] ${label} attempt=${attempt}/${maxAttempts} HTTP=${response.status} elapsedMs=${elapsedMs} waitMs=${response.status === 404 && attempt < maxAttempts ? retryDelayMs : 0} body=${responseBody.slice(0, 240)}`,
    );

    if (response.status !== 404 || attempt === maxAttempts) break;
    await delay(retryDelayMs);
  }

  const elapsedMs = Date.now() - startedAt;
  console.log(
    `[PostgREST retry] ${label} summary attempts=${attempts.length} statuses=${attempts.map((entry) => entry.status).join(",")} elapsedMs=${elapsedMs} finalHTTP=${response?.status}`,
  );
  assert.ok(response, `${label} must produce an HTTP response`);
  return { response, responseBody, attempts, elapsedMs };
}

async function provePostgrestIdentity(
  label: string,
  guest: Awaited<ReturnType<typeof createGuest>>,
  initialAttempt: { status: number; body: string },
) {
  const result = await requestRpcWithRetry(
    `Guest ${label} identity`,
    "__guest_identity_probe",
    guest.token,
    20,
    250,
    initialAttempt,
  );
  assert.equal(
    result.attempts[0]?.status,
    404,
    `Guest ${label} must record the initial HTTP 404 while PostgREST schema cache is stale`,
  );
  assert.ok(
    result.attempts.some((attempt) => attempt.status === 404),
    `Guest ${label} retry trace must preserve the initial schema-cache HTTP 404`,
  );
  assert.equal(
    result.response.status,
    200,
    `PostgREST must succeed after schema-cache reload for Guest ${label} (HTTP ${result.response.status}): ${result.responseBody.slice(0, 500)}`,
  );
  const identity = JSON.parse(result.responseBody) as {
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

async function verifyRpcPrivileges() {
  const rows = await db.unsafe(`
    select
      p.prosecdef as security_definer,
      p.proacl::text as proacl,
      has_function_privilege('anon', p.oid, 'EXECUTE') as anon_execute,
      has_function_privilege('authenticated', p.oid, 'EXECUTE') as authenticated_execute,
      exists (
        select 1
        from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) acl
        where acl.grantee = 0 and acl.privilege_type = 'EXECUTE'
      ) as public_execute
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname = '__guest_identity_probe'
      and pg_get_function_identity_arguments(p.oid) = ''
  `);
  assert.equal(rows.length, 1, "Temporary identity RPC must exist exactly once in pg_proc");
  const privilege = rows[0] as {
    security_definer: boolean;
    proacl: string | null;
    anon_execute: boolean;
    authenticated_execute: boolean;
    public_execute: boolean;
  };
  assert.equal(privilege.security_definer, false, "RPC must be SECURITY INVOKER (prosecdef=false)");
  assert.ok(privilege.proacl, "RPC proacl must be explicit rather than inherited from default privileges");
  assert.equal(privilege.public_execute, false, "PUBLIC must not have EXECUTE in proacl");
  assert.equal(privilege.anon_execute, false, "anon must not have EXECUTE");
  assert.equal(privilege.authenticated_execute, true, "authenticated must have EXECUTE");
  console.log(
    `PASS: RPC catalog privilege proof SECURITY INVOKER prosecdef=${privilege.security_definer} proacl=${privilege.proacl} PUBLIC_EXECUTE=${privilege.public_execute} anon_EXECUTE=${privilege.anon_execute} authenticated_EXECUTE=${privilege.authenticated_execute}.`,
  );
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
  // The direct PostgreSQL connection is restricted above to loopback and the
  // ephemeral local Supabase database. Use it for privileged test fixtures so
  // service_role does not need table INSERT/SELECT grants.
  const rows = await db`
    insert into public.research_projects (title, user_id)
    values (${`anonymous-auth-fixture-project-${label}-${randomUUID()}`}, ${userId}::uuid)
    returning id::text as id
  `;
  assert.equal(rows.length, 1, "Local PostgreSQL must create exactly one project fixture");
  const id = String(rows[0].id);
  projectIds.push(id);
  return id;
}

async function createStudyFixture(userId: string, projectId: string, label: string) {
  const rows = await db`
    insert into public.saved_studies (title, user_id, project_id, pmid)
    values (
      ${`anonymous-auth-fixture-study-${label}-${randomUUID()}`},
      ${userId}::uuid,
      ${projectId}::uuid,
      ${`anonymous-fixture-${randomUUID()}`}
    )
    returning id::text as id
  `;
  assert.equal(rows.length, 1, "Local PostgreSQL must create exactly one saved-study fixture");
  const id = String(rows[0].id);
  studyIds.push(id);
  return id;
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
  const failures: string[] = [];
  const attempt = async (label: string, operation: () => Promise<unknown>) => {
    try {
      await operation();
      console.log(`CLEANUP: ${label} attempted successfully.`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      failures.push(`${label}: ${message}`);
      console.error(`CLEANUP ERROR: ${label}: ${message}`);
    }
  };

  // Cleanup uses the same isolated loopback PostgreSQL connection as fixture
  // creation; no service_role DELETE privilege is needed or granted.
  await attempt("delete temporary saved studies", async () => {
    if (!studyIds.length) return;
    await db`delete from public.saved_studies where id::text = any(${studyIds}::text[])`;
  });
  await attempt("delete temporary research projects", async () => {
    if (!projectIds.length) return;
    await db`delete from public.research_projects where id::text = any(${projectIds}::text[])`;
  });
  for (const userId of createdUserIds) {
    await attempt(`delete temporary Auth user ${userId}`, async () => {
      const result = await admin.auth.admin.deleteUser(userId);
      if (result.error) throw new Error(result.error.message);
    });
  }
  await attempt("drop temporary identity RPC", async () => {
    if (rpcCreated) await db.unsafe("drop function if exists public.__guest_identity_probe()");
  });
  await attempt("reload PostgREST schema after temporary RPC removal", async () => {
    if (rpcCreated) await db.unsafe("notify pgrst, 'reload schema'");
  });

  // Independent verification reads occur after all deletion attempts; deletion responses
  // themselves are never treated as proof that cleanup succeeded.
  await attempt("independently verify no temporary saved studies remain", async () => {
    if (!studyIds.length) return;
    const remaining = await db`
      select id::text as id from public.saved_studies where id::text = any(${studyIds}::text[])
    `;
    assert.deepEqual(remaining, [], "Independent cleanup query found temporary saved_studies rows");
    console.log("PASS: independent PostgreSQL query confirms all temporary study rows are absent.");
  });
  await attempt("independently verify no temporary projects remain", async () => {
    if (!projectIds.length) return;
    const remaining = await db`
      select id::text as id from public.research_projects where id::text = any(${projectIds}::text[])
    `;
    assert.deepEqual(remaining, [], "Independent cleanup query found temporary research_projects rows");
    console.log("PASS: independent PostgreSQL query confirms all temporary project rows are absent.");
  });
  await attempt("independently verify no temporary Auth users remain", async () => {
    if (!createdUserIds.length) return;
    const remainingUsers = await db`
      select id::text as id from auth.users where id = any(${createdUserIds}::uuid[])
    `;
    assert.deepEqual(remainingUsers, [], "Independent auth.users query found temporary Auth users");
    console.log("PASS: independent auth.users query confirms all temporary Auth users are absent.");
  });
  await attempt("independently verify temporary RPC is absent", async () => {
    const remainingRpc = await db.unsafe(`
      select p.oid
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public'
        and p.proname = '__guest_identity_probe'
        and pg_get_function_identity_arguments(p.oid) = ''
    `);
    assert.equal(remainingRpc.length, 0, "Independent pg_proc query found the temporary RPC");
    console.log("PASS: independent pg_proc query confirms temporary RPC is absent.");
  });
  await attempt("close local PostgreSQL client", async () => {
    await db.end({ timeout: 5 });
  });

  if (failures.length) {
    process.exitCode = 1;
    throw new Error(`Independent cleanup verification failed: ${failures.join(" | ")}`);
  }
}
try {
  // Create the real Auth-issued guest identities before introducing the RPC, so the
  // first HTTP call can observe the expected stale PostgREST schema-cache window.
  const guestA = await createGuest("A");
  const guestB = await createGuest("B");
  assert.notEqual(guestA.id, guestB.id);
  assert.notEqual(guestA.claims.sub, guestB.claims.sub);
  assert.notEqual(guestA.token, guestB.token);
  assert.notEqual(guestA.kid, undefined);
  assert.notEqual(guestB.kid, undefined);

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
  await verifyRpcPrivileges();

  // Capture a real HTTP 404 while PostgREST still has the pre-creation schema cache.
  // Only after both guests independently observe that 404 do we notify PostgREST;
  // the bounded retry helper then records the 404 -> 200 transition per guest.
  const staleCacheResponseA = await fetch(`${url}/rest/v1/rpc/__guest_identity_probe`, {
    method: "POST",
    headers: {
      apikey: anonKey!,
      Authorization: `Bearer ${guestA.token}`,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: "{}",
  });
  const staleCacheBodyA = await staleCacheResponseA.text();
  console.log(`[PostgREST retry] Guest A pre-reload HTTP=${staleCacheResponseA.status} body=${staleCacheBodyA.slice(0, 240)}`);
  assert.equal(staleCacheResponseA.status, 404, "Guest A must observe HTTP 404 before the schema-cache reload notification");

  const staleCacheResponseB = await fetch(`${url}/rest/v1/rpc/__guest_identity_probe`, {
    method: "POST",
    headers: {
      apikey: anonKey!,
      Authorization: `Bearer ${guestB.token}`,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: "{}",
  });
  const staleCacheBodyB = await staleCacheResponseB.text();
  console.log(`[PostgREST retry] Guest B pre-reload HTTP=${staleCacheResponseB.status} body=${staleCacheBodyB.slice(0, 240)}`);
  assert.equal(staleCacheResponseB.status, 404, "Guest B must observe HTTP 404 before the schema-cache reload notification");

  await db.unsafe("notify pgrst, 'reload schema'");
  const identityA = await provePostgrestIdentity("A", guestA, {
    status: staleCacheResponseA.status,
    body: staleCacheBodyA,
  });
  const identityB = await provePostgrestIdentity("B", guestB, {
    status: staleCacheResponseB.status,
    body: staleCacheBodyB,
  });
  assert.notEqual(identityA.uid, identityB.uid);

  const anonymousResponse = await fetch(`${url}/rest/v1/rpc/__guest_identity_probe`, {
    method: "POST",
    headers: {
      apikey: anonKey!,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: "{}",
  });
  const anonymousBody = await anonymousResponse.text();
  console.log(`[RPC privilege HTTP] anon request HTTP=${anonymousResponse.status} body=${anonymousBody.slice(0, 240)}`);
  assert.ok(
    anonymousResponse.status === 401 || anonymousResponse.status === 403,
    `HTTP PostgREST must deny anon execution (received ${anonymousResponse.status}): ${anonymousBody.slice(0, 500)}`,
  );

  const permanent404 = await requestRpcWithRetry(
    "permanent missing-RPC regression",
    "__guest_identity_probe_does_not_exist",
    guestA.token,
    3,
    100,
  );
  assert.equal(permanent404.response.status, 404);
  assert.equal(permanent404.attempts.length, 3, "Permanent 404 must exhaust the bounded retry count");
  assert.ok(permanent404.attempts.every((attempt) => attempt.status === 404));
  console.log("PASS: permanent missing-RPC HTTP 404 remains an error after all bounded retries.");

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
