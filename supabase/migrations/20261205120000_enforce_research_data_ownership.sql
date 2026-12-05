-- Enforce user ownership and consistent timestamps at the database boundary.
-- Existing RLS policies already restrict access to the authenticated owner.
-- NOT VALID lets existing legacy rows remain while enforcing new/updated rows.

alter table public.research_projects
  add constraint research_projects_user_id_required
  check (user_id is not null) not valid;
alter table public.research_projects
  validate constraint research_projects_user_id_required;

alter table public.saved_studies
  add constraint saved_studies_user_id_required
  check (user_id is not null) not valid;
alter table public.saved_studies
  validate constraint saved_studies_user_id_required;

alter table public.research_projects
  alter column created_at set default now();
alter table public.saved_studies
  alter column created_at set default now();

-- Do not expose the administrative feature-block table to client roles.
alter table public.ai_access_blocks enable row level security;
revoke all on table public.ai_access_blocks from anon, authenticated;
grant select, insert, update on table public.ai_access_blocks to service_role;
