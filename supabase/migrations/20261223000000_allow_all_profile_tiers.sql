-- Older projects only allow FREE and PRO on profiles. Match the billing catalog.
ALTER TABLE public.profiles
  DROP CONSTRAINT IF EXISTS profiles_tier_check,
  ADD CONSTRAINT profiles_tier_check CHECK (tier IN ('FREE', 'PRO', 'PRO_PLUS', 'RAISE'));
