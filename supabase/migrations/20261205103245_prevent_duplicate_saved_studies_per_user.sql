-- Prevent duplicate saved study identifiers for the same user.
-- NULL and empty identifiers remain allowed for legacy/incomplete records.

create unique index if not exists saved_studies_user_pmid_unique
  on public.saved_studies(user_id, pmid)
  where user_id is not null
    and pmid is not null
    and btrim(pmid) <> '';
