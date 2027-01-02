-- Supabase-managed projects may expose this event-trigger function, while the
-- isolated local CI stack does not create it. Revoke API-role execution where present.
DO $migration$
BEGIN
  IF to_regprocedure('public.rls_auto_enable()') IS NOT NULL THEN
    EXECUTE 'REVOKE EXECUTE ON FUNCTION public.rls_auto_enable() FROM PUBLIC, anon, authenticated, service_role';
  ELSE
    RAISE NOTICE 'public.rls_auto_enable() is absent; no function grant exists to revoke in this environment';
  END IF;
END
$migration$;
