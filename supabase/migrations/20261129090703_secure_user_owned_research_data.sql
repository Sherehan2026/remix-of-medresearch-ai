-- Baseline schema and ownership policies for user-owned research data.
-- This migration is already applied to the production Supabase project.
-- It is tracked here so new environments can reproduce the same schema.

create table if not exists public.research_projects (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  description text,
  query text,
  status text default 'active',
  user_id uuid,
  created_at timestamptz default now()
);

create table if not exists public.saved_studies (
  id uuid primary key default gen_random_uuid(),
  project_id uuid references public.research_projects(id) on delete cascade,
  title text not null,
  authors text,
  journal text,
  publication_year text,
  abstract text,
  url text,
  pmid text,
  notes text,
  user_id uuid,
  created_at timestamptz default now()
);

create index if not exists research_projects_user_id_idx
  on public.research_projects(user_id);
create index if not exists saved_studies_project_id_idx
  on public.saved_studies(project_id);
create index if not exists saved_studies_user_id_idx
  on public.saved_studies(user_id);

alter table public.research_projects enable row level security;
alter table public.saved_studies enable row level security;

create policy research_projects_select_own
  on public.research_projects for select to authenticated
  using (user_id = (select auth.uid()));

create policy research_projects_insert_own
  on public.research_projects for insert to authenticated
  with check (user_id = (select auth.uid()));

create policy research_projects_update_own
  on public.research_projects for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create policy research_projects_delete_own
  on public.research_projects for delete to authenticated
  using (user_id = (select auth.uid()));

create policy saved_studies_select_own
  on public.saved_studies for select to authenticated
  using (
    user_id = (select auth.uid())
    and (
      project_id is null
      or exists (
        select 1 from public.research_projects p
        where p.id = saved_studies.project_id
          and p.user_id = (select auth.uid())
      )
    )
  );

create policy saved_studies_insert_own
  on public.saved_studies for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and (
      project_id is null
      or exists (
        select 1 from public.research_projects p
        where p.id = saved_studies.project_id
          and p.user_id = (select auth.uid())
      )
    )
  );

create policy saved_studies_update_own
  on public.saved_studies for update to authenticated
  using (
    user_id = (select auth.uid())
    and (
      project_id is null
      or exists (
        select 1 from public.research_projects p
        where p.id = saved_studies.project_id
          and p.user_id = (select auth.uid())
      )
    )
  )
  with check (
    user_id = (select auth.uid())
    and (
      project_id is null
      or exists (
        select 1 from public.research_projects p
        where p.id = saved_studies.project_id
          and p.user_id = (select auth.uid())
      )
    )
  );

create policy saved_studies_delete_own
  on public.saved_studies for delete to authenticated
  using (user_id = (select auth.uid()));
