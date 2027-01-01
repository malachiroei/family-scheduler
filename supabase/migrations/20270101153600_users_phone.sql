-- Allow phone-based invite accounts while keeping existing email logins.
-- Safe to run more than once. Does not change existing admin rows.

ALTER TABLE IF EXISTS public.family_users
  ADD COLUMN IF NOT EXISTS phone TEXT;

ALTER TABLE IF EXISTS public.family_users
  ALTER COLUMN email DROP NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS family_users_phone_key
  ON public.family_users (phone)
  WHERE phone IS NOT NULL;
