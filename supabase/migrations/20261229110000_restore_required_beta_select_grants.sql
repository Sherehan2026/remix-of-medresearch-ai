-- Restore only the SELECT privileges required by anonymous-denial
-- assertions and privileged local browser-test fixtures.
-- RLS remains enabled; no anon policies are created, so anonymous users
-- can execute SELECT but cannot see user-owned rows.

GRANT SELECT
ON TABLE public.research_projects, public.saved_studies
TO anon;

-- The local E2E harness uses service_role to inspect isolated test fixtures.
-- Do not grant service_role DELETE or broader privileges on research data.
GRANT SELECT
ON TABLE public.saved_studies
TO service_role;
