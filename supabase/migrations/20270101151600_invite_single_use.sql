-- Keep invite links single-use and expire unused links after 48 hours.
-- Safe to run more than once. Does not delete family members or schedule rows.

ALTER TABLE IF EXISTS public.family_invites
  ALTER COLUMN expires_at SET DEFAULT (NOW() + INTERVAL '48 hours');

ALTER TABLE IF EXISTS public.family_invites
  ALTER COLUMN used_at DROP NOT NULL;
