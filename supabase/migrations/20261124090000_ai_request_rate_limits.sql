-- Durable, privacy-preserving shared limits for anonymous AI requests.
-- The application stores only an HMAC digest of the trusted Cloudflare client IP.

create table public.ai_request_limits (
  identifier_hash text primary key
    check (identifier_hash ~ '^[0-9a-f]{64}$'),
  hour_window_start timestamptz not null,
  hour_count integer not null check (hour_count between 0 and 6),
  day_window_start timestamptz not null,
  day_count integer not null check (day_count between 0 and 20),
  updated_at timestamptz not null default pg_catalog.now()
);

alter table public.ai_request_limits enable row level security;

revoke all on table public.ai_request_limits from public, anon, authenticated;
grant all on table public.ai_request_limits to service_role;

create or replace function public.consume_ai_request_limit(
  p_identifier_hash text
)
returns table (
  allowed boolean,
  retry_after_seconds integer
)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_now timestamptz := pg_catalog.clock_timestamp();
  v_hour_start timestamptz;
  v_day_start timestamptz;
  v_saved_hour_start timestamptz;
  v_saved_hour_count integer;
  v_saved_day_start timestamptz;
  v_saved_day_count integer;
  v_retry_hour integer := 0;
  v_retry_day integer := 0;
begin
  if p_identifier_hash is null or p_identifier_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid AI rate-limit identifier';
  end if;

  v_hour_start := pg_catalog.to_timestamp(
    pg_catalog.floor(pg_catalog.date_part('epoch', v_now) / 3600) * 3600
  );
  v_day_start := pg_catalog.to_timestamp(
    pg_catalog.floor(pg_catalog.date_part('epoch', v_now) / 86400) * 86400
  );

  insert into public.ai_request_limits as limits (
    identifier_hash,
    hour_window_start,
    hour_count,
    day_window_start,
    day_count,
    updated_at
  )
  values (
    p_identifier_hash,
    v_hour_start,
    1,
    v_day_start,
    1,
    v_now
  )
  on conflict (identifier_hash) do update
  set
    hour_window_start = excluded.hour_window_start,
    hour_count = case
      when limits.hour_window_start = excluded.hour_window_start
        then limits.hour_count + 1
      else 1
    end,
    day_window_start = excluded.day_window_start,
    day_count = case
      when limits.day_window_start = excluded.day_window_start
        then limits.day_count + 1
      else 1
    end,
    updated_at = excluded.updated_at
  where
    (limits.hour_window_start <> excluded.hour_window_start or limits.hour_count < 6)
    and
    (limits.day_window_start <> excluded.day_window_start or limits.day_count < 20)
  returning limits.hour_count into v_saved_hour_count;

  if found then
    -- Opportunistic cleanup keeps abandoned identifiers from accumulating indefinitely.
    if pg_catalog.random() < 0.01 then
      delete from public.ai_request_limits
      where updated_at < v_now - interval '2 days';
    end if;

    return query select true, 0;
    return;
  end if;

  select
    limits.hour_window_start,
    limits.hour_count,
    limits.day_window_start,
    limits.day_count
  into
    v_saved_hour_start,
    v_saved_hour_count,
    v_saved_day_start,
    v_saved_day_count
  from public.ai_request_limits as limits
  where limits.identifier_hash = p_identifier_hash;

  if not found then
    return query select false, 60;
    return;
  end if;

  if v_saved_hour_start = v_hour_start and v_saved_hour_count >= 6 then
    v_retry_hour := greatest(
      1,
      pg_catalog.ceil(pg_catalog.date_part(
        'epoch',
        v_hour_start + interval '1 hour' - v_now
      ))::integer
    );
  end if;

  if v_saved_day_start = v_day_start and v_saved_day_count >= 20 then
    v_retry_day := greatest(
      1,
      pg_catalog.ceil(pg_catalog.date_part(
        'epoch',
        v_day_start + interval '1 day' - v_now
      ))::integer
    );
  end if;

  return query select false, greatest(1, v_retry_hour, v_retry_day);
end;
$function$;

revoke all on function public.consume_ai_request_limit(text) from public, anon, authenticated;
grant execute on function public.consume_ai_request_limit(text) to service_role;
