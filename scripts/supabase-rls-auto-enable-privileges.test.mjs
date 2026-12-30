import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import postgres from "postgres";

const databaseUrl = process.env.SUPABASE_DB_URL;
assert.ok(databaseUrl, "SUPABASE_DB_URL must be provided by the isolated local Supabase CLI");

const parsedUrl = new URL(databaseUrl);
assert.ok(
  ["127.0.0.1", "localhost", "::1"].includes(parsedUrl.hostname),
  "Privilege migration test refuses non-local database hosts",
);

const sql = postgres(databaseUrl, { max: 1, connect_timeout: 10 });
const rollbackMarker = new Error("ROLLBACK_TEST_TRANSACTION");
const migration = await readFile(
  new URL("../supabase/migrations/20261229130000_revoke_public_rls_auto_enable_execute.sql", import.meta.url),
  "utf8",
);

try {
  try {
    await sql.begin(async (tx) => {
      const existing = await tx`SELECT to_regprocedure('public.rls_auto_enable()')::oid AS function_oid`;
      assert.equal(existing[0].function_oid, null, "isolated local database must not already define public.rls_auto_enable()");

      await tx.unsafe(`
        CREATE FUNCTION public.rls_auto_enable()
        RETURNS event_trigger
        LANGUAGE plpgsql
        AS $$ BEGIN RETURN; END; $$
      `);

      await tx.unsafe(`
        GRANT EXECUTE ON FUNCTION public.rls_auto_enable()
        TO PUBLIC, anon, authenticated, service_role
      `);

      const before = await tx`
        SELECT
          p.oid,
          p.proowner,
          has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_execute,
          has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated_execute,
          has_function_privilege('service_role', p.oid, 'EXECUTE') AS service_role_execute,
          EXISTS (
            SELECT 1
            FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) acl
            WHERE acl.grantee = 0 AND acl.privilege_type = 'EXECUTE'
          ) AS public_execute
        FROM pg_proc p
        WHERE p.oid = 'public.rls_auto_enable()'::regprocedure
      `;
      assert.equal(before.length, 1, "test function must exist before applying migration");
      for (const role of ["anon_execute", "authenticated_execute", "service_role_execute", "public_execute"]) {
        assert.equal(before[0][role], true, `${role} must be granted before migration to prove the positive path`);
      }

      await tx.unsafe(migration);

      const after = await tx`
        SELECT
          p.oid,
          p.proowner,
          has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_execute,
          has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated_execute,
          has_function_privilege('service_role', p.oid, 'EXECUTE') AS service_role_execute,
          has_function_privilege(p.proowner, p.oid, 'EXECUTE') AS owner_execute,
          EXISTS (
            SELECT 1
            FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) acl
            WHERE acl.grantee = 0 AND acl.privilege_type = 'EXECUTE'
          ) AS public_execute
        FROM pg_proc p
        WHERE p.oid = 'public.rls_auto_enable()'::regprocedure
      `;
      assert.equal(after.length, 1, "migration must preserve the function");
      for (const role of ["anon_execute", "authenticated_execute", "service_role_execute", "public_execute"]) {
        assert.equal(after[0][role], false, `${role} must be revoked by the actual migration`);
      }
      assert.equal(after[0].owner_execute, true, "function owner must retain EXECUTE");

      console.log(
        "PASS: actual migration revoked PUBLIC, anon, authenticated, and service_role EXECUTE on an existing event-trigger function; owner EXECUTE remained. Test transaction will roll back.",
      );
      throw rollbackMarker;
    });
  } catch (error) {
    if (error !== rollbackMarker) throw error;
  }
} finally {
  await sql.end({ timeout: 5 });
}
