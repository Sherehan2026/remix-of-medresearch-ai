-- Tie every research record to a real Supabase Auth user.
-- Account deletion cascades to that user's projects and saved references.
alter table public.research_projects
  add constraint research_projects_user_id_fkey
  foreign key (user_id) references auth.users(id) on delete cascade;

alter table public.saved_studies
  add constraint saved_studies_user_id_fkey
  foreign key (user_id) references auth.users(id) on delete cascade;
