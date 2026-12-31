-- Run before reverting grant-aware database routines or dropping their schema.
-- psql -v grant_user_id=<user uuid> -v admin_user_id=<admin uuid> -f this-file.sql
\set ON_ERROR_STOP on
BEGIN;
LOCK TABLE public.deck_download_events IN SHARE ROW EXCLUSIVE MODE;

SELECT set_config('app.manual_raise_target', :'grant_user_id', true);
SELECT set_config('app.manual_raise_admin', :'admin_user_id', true);

DO $$
DECLARE
  v_user uuid := current_setting('app.manual_raise_target')::uuid;
  v_admin uuid := current_setting('app.manual_raise_admin')::uuid;
  v_grant uuid;
BEGIN
  IF NOT COALESCE(public.is_admin(v_admin), false) THEN
    RAISE EXCEPTION 'An existing admin is required for the rollback audit trail.';
  END IF;
  PERFORM 1 FROM public.profiles
  WHERE id = v_user AND tier = 'FREE' AND deletion_pending_at IS NULL FOR UPDATE;
  IF NOT FOUND OR EXISTS (SELECT FROM public.subscriptions WHERE user_id = v_user) THEN
    RAISE EXCEPTION 'The converted account changed. No changes made.';
  END IF;
  SELECT id INTO v_grant
  FROM public.premium_access_grants
  WHERE user_id = v_user AND legacy_profile_tier = 'RAISE'
    AND ended_at IS NULL AND expires_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'The original conversion grant is no longer active. No changes made.';
  END IF;

  -- The delete guard protects the account until this transaction commits.
  UPDATE public.profiles SET tier = 'RAISE', updated_at = statement_timestamp() WHERE id = v_user;
  UPDATE public.premium_access_grants
  SET ended_at = statement_timestamp(), ended_by = v_admin WHERE id = v_grant;
END;
$$;

COMMIT;
