create table public.ai_access_blocks (
  feature text primary key
    check (feature in ('pico', 'evidence-analysis')),
  status integer not null
    check (status in (401, 402, 403, 404)),
  message text not null,
  updated_at timestamptz not null default now()
);

alter table public.ai_access_blocks enable row level security;

revoke all on table public.ai_access_blocks from public, anon, authenticated;
grant select, insert, update, delete on table public.ai_access_blocks to service_role;
