-- Run with psql -v grant_user_id=<user uuid> -v admin_user_id=<admin uuid> -f this-file.sql.
-- Use only for the confirmed manual Raise upgrade and only after the feature rollout is approved.
\set ON_ERROR_STOP on
BEGIN;

SELECT set_config('app.manual_raise_target', :'grant_user_id', true);
SELECT set_config('app.manual_raise_admin', :'admin_user_id', true);

DO $$
DECLARE
  v_user uuid := current_setting('app.manual_raise_target')::uuid;
  v_admin uuid := current_setting('app.manual_raise_admin')::uuid;
BEGIN
  IF NOT COALESCE(public.is_admin(v_admin), false) THEN
    RAISE EXCEPTION 'An existing admin is required for the grant audit trail.';
  END IF;
  PERFORM 1 FROM public.profiles
  WHERE id = v_user AND tier = 'RAISE' AND deletion_pending_at IS NULL FOR UPDATE;
  IF NOT FOUND
    OR EXISTS (SELECT FROM public.subscriptions WHERE user_id = v_user)
    OR EXISTS (SELECT FROM public.premium_access_grants WHERE user_id = v_user) THEN
    RAISE EXCEPTION 'Target does not match the confirmed manual Raise upgrade. No changes made.';
  END IF;

  INSERT INTO public.premium_access_grants (user_id, tier, granted_by, legacy_profile_tier)
  VALUES (v_user, 'RAISE', v_admin, 'RAISE');
  UPDATE public.profiles SET tier = 'FREE', updated_at = statement_timestamp() WHERE id = v_user;
  IF public.effective_tier_for_user(v_user) IS DISTINCT FROM 'RAISE' THEN
    RAISE EXCEPTION 'Conversion would change access. No changes made.';
  END IF;
END;
$$;

COMMIT;
