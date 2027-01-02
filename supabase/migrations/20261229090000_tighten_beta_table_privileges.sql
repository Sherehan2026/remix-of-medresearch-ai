-- Tighten table privileges for the isolated Beta test environment.
-- RLS remains the row-level boundary; grants provide only required operations.

-- Remove broad/inherited table privileges before applying the intended grants.
REVOKE ALL PRIVILEGES ON TABLE
  public.research_projects,
  public.saved_studies,
  public.ai_access_blocks,
  public.ai_usage_reservations
FROM PUBLIC, anon, authenticated, service_role;

-- Browser-side authenticated users access only their own rows through existing RLS.
GRANT SELECT, INSERT, UPDATE, DELETE
ON TABLE public.research_projects, public.saved_studies
TO authenticated;

-- AI access-block configuration is server-managed; DELETE remains unavailable.
GRANT SELECT, INSERT, UPDATE
ON TABLE public.ai_access_blocks
TO service_role;

-- Quota rows are server-managed through SECURITY DEFINER RPCs.
GRANT SELECT, INSERT, UPDATE
ON TABLE public.ai_usage_reservations
TO service_role;

-- Prevent broad maintenance/structural privileges from being inherited by
-- API roles on future public tables created by postgres.
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE MAINTAIN, REFERENCES, TRIGGER, TRUNCATE
  ON TABLES FROM anon, authenticated, service_role;
