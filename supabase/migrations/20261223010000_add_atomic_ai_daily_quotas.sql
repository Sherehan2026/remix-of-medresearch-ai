-- Durable per-user AI quotas. Drafts and study content are never stored here.
create table public.ai_usage_reservations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  feature text not null check (feature in ('pico', 'evidence-analysis')),
  quota_date date not null,
  status text not null check (status in ('reserved', 'consumed', 'refunded', 'expired')),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  completed_at timestamptz
);

create index ai_usage_reservations_daily_lookup
  on public.ai_usage_reservations (user_id, feature, quota_date, status);

alter table public.ai_usage_reservations enable row level security;
revoke all on table public.ai_usage_reservations from public, anon, authenticated;
grant select, insert, update on table public.ai_usage_reservations to service_role;

create or replace function public.reserve_ai_usage(
  p_user_id uuid,
  p_feature text
)
returns table (
  allowed boolean,
  reservation_id uuid,
  used integer,
  remaining integer,
  resets_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_today date := (pg_catalog.now() at time zone 'UTC')::date;
  v_limit integer;
  v_used integer;
  v_reservation_id uuid;
  v_resets_at timestamptz;
begin
  if p_user_id is null then
    raise exception 'user_id is required';
  end if;

  v_limit := case p_feature
    when 'pico' then 5
    when 'evidence-analysis' then 3
    else null
  end;
  if v_limit is null then
    raise exception 'unsupported AI feature';
  end if;

  v_resets_at := ((v_today + 1)::timestamp at time zone 'UTC');

  -- Serialize reservations for this user, feature, and UTC day.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_user_id::text || ':' || p_feature || ':' || v_today::text, 0)
  );

  update public.ai_usage_reservations
     set status = 'expired', completed_at = pg_catalog.clock_timestamp()
   where user_id = p_user_id
     and feature = p_feature
     and quota_date = v_today
     and status = 'reserved'
     and expires_at <= pg_catalog.clock_timestamp();

  select pg_catalog.count(*)::integer
    into v_used
    from public.ai_usage_reservations
   where user_id = p_user_id
     and feature = p_feature
     and quota_date = v_today
     and (
       status = 'consumed'
       or (status = 'reserved' and expires_at > pg_catalog.clock_timestamp())
     );

  if v_used >= v_limit then
    return query select false, null::uuid, v_used, 0, v_resets_at;
    return;
  end if;

  insert into public.ai_usage_reservations (
    user_id, feature, quota_date, status, expires_at
  ) values (
    p_user_id, p_feature, v_today, 'reserved', pg_catalog.now() + interval '15 minutes'
  )
  returning id into v_reservation_id;

  return query select true, v_reservation_id, v_used + 1, v_limit - v_used - 1, v_resets_at;
end;
$$;

create or replace function public.settle_ai_usage(
  p_reservation_id uuid,
  p_outcome text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_target_status text;
  v_current_status text;
begin
  if p_outcome not in ('consume', 'refund') then
    raise exception 'unsupported reservation outcome';
  end if;
  v_target_status := case p_outcome when 'consume' then 'consumed' else 'refunded' end;

  -- A reservation can be settled only while it is still live. The UPDATE
  -- locks the row and rechecks its predicate after any concurrent settlement.
  -- clock_timestamp() observes expiry after lock waits (unlike transaction now()).
  update public.ai_usage_reservations
     set status = case
           when expires_at <= pg_catalog.clock_timestamp() then 'expired'
           else v_target_status
         end,
         completed_at = pg_catalog.clock_timestamp()
   where id = p_reservation_id
     and status = 'reserved'
  returning status into v_current_status;

  if found then
    return v_current_status = v_target_status;
  end if;

  -- Only the exact winning outcome is idempotently acknowledged. A competing
  -- outcome, an expired reservation, or an unknown ID cannot settle the quota.
  select status into v_current_status
    from public.ai_usage_reservations
   where id = p_reservation_id;

  return v_current_status = v_target_status;
end;
$$;

revoke all on function public.reserve_ai_usage(uuid, text) from public, anon, authenticated;
revoke all on function public.settle_ai_usage(uuid, text) from public, anon, authenticated;
grant execute on function public.reserve_ai_usage(uuid, text) to service_role;
grant execute on function public.settle_ai_usage(uuid, text) to service_role;
