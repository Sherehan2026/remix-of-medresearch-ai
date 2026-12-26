-- Fail closed when settlement cannot be confirmed before a reservation expires.
-- An expired reservation is ambiguous: the provider may already have completed
-- and charged for the AI request. Never release that quota slot automatically.
-- Only an explicit, successful refund may return a slot to the daily allowance.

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
       status in ('consumed', 'expired')
       or (status = 'reserved' and expires_at > pg_catalog.clock_timestamp())
     );

  if v_used >= v_limit then
    return query select false, null::uuid, v_used, 0, v_resets_at;
    return;
  end if;

  insert into public.ai_usage_reservations (
    user_id, feature, quota_date, status, expires_at
  ) values (
    p_user_id, p_feature, v_today, 'reserved', pg_catalog.clock_timestamp() + interval '15 minutes'
  )
  returning id into v_reservation_id;

  return query select true, v_reservation_id, v_used + 1, v_limit - v_used - 1, v_resets_at;
end;
$$;

revoke all on function public.reserve_ai_usage(uuid, text) from public, anon, authenticated;
grant execute on function public.reserve_ai_usage(uuid, text) to service_role;
