-- Structured task fields, calendar feeds, 7-day invites. Safe to run more than once.

ALTER TABLE IF EXISTS public.schedule ADD COLUMN IF NOT EXISTS end_time TEXT;
ALTER TABLE IF EXISTS public.schedule ADD COLUMN IF NOT EXISTS location TEXT;
ALTER TABLE IF EXISTS public.schedule ADD COLUMN IF NOT EXISTS archived BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE IF NOT EXISTS public.calendar_feeds (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  member_filter TEXT,
  token_hash TEXT NOT NULL UNIQUE,
  token_prefix TEXT NOT NULL,
  created_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  revoked_at TIMESTAMPTZ
);

ALTER TABLE IF EXISTS public.family_invites
  ALTER COLUMN expires_at SET DEFAULT (NOW() + INTERVAL '7 days');
