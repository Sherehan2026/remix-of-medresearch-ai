-- Enforce non-null ownership and timestamps on research data.
-- The live project had no legacy rows without these values at migration time.
alter table public.research_projects
  alter column user_id set not null,
  alter column created_at set not null,
  alter column created_at set default now();
alter table public.saved_studies
  alter column user_id set not null,
  alter column created_at set not null,
  alter column created_at set default now();
