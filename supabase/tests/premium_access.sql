BEGIN;

SELECT set_config('test.premium_admin', gen_random_uuid()::text, true);
SELECT set_config('test.premium_free', gen_random_uuid()::text, true);
SELECT set_config('test.premium_paid', gen_random_uuid()::text, true);

INSERT INTO auth.users (id, email, raw_user_meta_data)
SELECT current_setting(setting)::uuid, current_setting(setting) || '@example.invalid', '{}'
FROM (VALUES ('test.premium_admin'), ('test.premium_free'), ('test.premium_paid')) AS accounts(setting);
INSERT INTO public.admin_emails (email) VALUES (current_setting('test.premium_admin') || '@example.invalid');
INSERT INTO public.subscriptions (
  user_id, plan_code, entitlement_tier, billing_interval, razorpay_subscription_id, provider_status, current_period_end
) VALUES (
  current_setting('test.premium_paid')::uuid, 'FOUNDER_MONTHLY', 'PRO_PLUS', 'monthly',
  'test_' || current_setting('test.premium_paid'), 'active', now() + interval '30 days'
);
SELECT public.apply_subscription_entitlement(
  'test_' || current_setting('test.premium_paid'), 'active', null, null,
  now(), now() + interval '30 days', false, null, null, '{}'
);

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', current_setting('test.premium_free'), true);
DO $$
DECLARE v_user uuid := auth.uid();
BEGIN
  BEGIN
    PERFORM public.admin_get_premium_access(v_user::text);
    RAISE EXCEPTION 'Non-admin could look up an account';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM public.admin_set_premium_access(v_user, null, 'RAISE', null);
    RAISE EXCEPTION 'Non-admin could grant access';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM 1 FROM public.premium_access_grants;
    RAISE EXCEPTION 'Authenticated caller could read the raw grant ledger';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END;
$$;

SELECT set_config('request.jwt.claim.sub', current_setting('test.premium_admin'), true);
DO $$
DECLARE
  v_free uuid := current_setting('test.premium_free')::uuid;
  v_paid uuid := current_setting('test.premium_paid')::uuid;
  v_result jsonb;
  v_previous uuid;
BEGIN
  v_result := public.admin_get_premium_access(v_free || '@example.invalid');
  IF v_result->>'id' IS DISTINCT FROM v_free::text THEN
    RAISE EXCEPTION 'Exact account lookup failed';
  END IF;
  BEGIN
    PERFORM public.admin_set_premium_access(v_free, null, 'RAISE', now() - interval '1 second');
    RAISE EXCEPTION 'Accepted a past expiry';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;

  v_result := public.admin_set_premium_access(v_free, null, 'RAISE', null);
  IF v_result->>'effective_tier' IS DISTINCT FROM 'RAISE' OR v_result->>'base_tier' IS DISTINCT FROM 'FREE'
    OR v_result->>'paid_tier' IS NOT NULL OR v_result #>> '{grant,expires_at}' IS NOT NULL THEN
    RAISE EXCEPTION 'Permanent grant did not preserve baseline and billing';
  END IF;

  v_result := public.admin_set_premium_access(v_paid, null, 'PRO', now() + interval '1 week');
  IF v_result->>'effective_tier' IS DISTINCT FROM 'PRO_PLUS' THEN
    RAISE EXCEPTION 'Lower grant downgraded a paying customer';
  END IF;
  v_previous := (v_result #>> '{grant,id}')::uuid;
  v_result := public.admin_set_premium_access(v_paid, v_previous, 'RAISE', now() + interval '1 week');
  IF v_result->>'effective_tier' IS DISTINCT FROM 'RAISE' OR v_result->>'paid_tier' IS DISTINCT FROM 'PRO_PLUS' THEN
    RAISE EXCEPTION 'Higher grant changed the billed plan or did not grant access';
  END IF;
  BEGIN
    PERFORM public.admin_set_premium_access(v_paid, v_previous, null, null);
    RAISE EXCEPTION 'An outdated preview could revoke the replacement grant';
  EXCEPTION WHEN serialization_failure THEN NULL;
  END;
END;
$$;

SELECT set_config('request.jwt.claim.sub', current_setting('test.premium_free'), true);
DO $$
DECLARE v_user uuid := auth.uid();
BEGIN
  IF (public.get_current_user_tier_limit()).tier IS DISTINCT FROM 'RAISE'
    OR (public.get_tier_limit_for_user(v_user)).tier IS DISTINCT FROM 'RAISE'
    OR public.get_my_entitlements()->>'tier' IS DISTINCT FROM 'RAISE'
    OR NOT public.has_live_feature_for_user(v_user, 'deck_watermarking')
    OR (SELECT public.premium_access(p)->>'effective_tier' FROM public.profiles p WHERE p.id = v_user)
      IS DISTINCT FROM 'RAISE' THEN
    RAISE EXCEPTION 'User-facing and server-side entitlements disagree';
  END IF;
  IF public.premium_access(
    jsonb_populate_record(NULL::public.profiles, jsonb_build_object('id', current_setting('test.premium_paid')))
  ) IS NOT NULL THEN
    RAISE EXCEPTION 'Profile computed field disclosed another account''s grant';
  END IF;
END;
$$;

RESET ROLE;
RESET request.jwt.claim.sub;
DO $$
DECLARE
  v_free uuid := current_setting('test.premium_free')::uuid;
  v_paid uuid := current_setting('test.premium_paid')::uuid;
  v_admin uuid := current_setting('test.premium_admin')::uuid;
  v_handle text := 'test-' || left(v_free::text, 8);
  v_paid_handle text := 'test-' || left(v_paid::text, 8);
  v_protected_deck uuid;
  v_protected_room uuid;
  v_deck uuid;
  v_link uuid;
  v_room uuid;
BEGIN
  IF EXISTS (SELECT 1 FROM public.subscriptions WHERE user_id = v_free)
    OR NOT EXISTS (
      SELECT 1 FROM public.premium_access_grants
      WHERE user_id = v_paid AND tier = 'PRO' AND granted_by = v_admin AND ended_by = v_admin
    ) THEN
    RAISE EXCEPTION 'Grant created billing state or failed to record replacement history';
  END IF;
  PERFORM public.apply_subscription_entitlement(
    'test_' || v_paid, 'active', null, null, now(), now() + interval '1 month',
    false, null, null, '{"_deckly_plan_code":"SHARE_MONTHLY"}'
  );
  IF public.effective_tier_for_user(v_paid) IS DISTINCT FROM 'RAISE'
    OR (SELECT tier FROM public.profiles WHERE id = v_paid) IS DISTINCT FROM 'PRO' THEN
    RAISE EXCEPTION 'Billing sync overwrote the grant';
  END IF;

  UPDATE public.profiles SET handle = v_paid_handle WHERE id = v_paid;
  INSERT INTO public.decks (user_id, title, slug, status, file_type, allow_download, watermark_enabled, watermark_text)
  VALUES (v_paid, 'Protected deck', 'protected', 'PROCESSED', 'pdf', true, true, 'Confidential')
  RETURNING id INTO v_protected_deck;
  INSERT INTO public.deck_links (deck_id, link_name, link_alias, is_enabled, is_primary)
  VALUES (v_protected_deck, 'Primary', 'protected', true, true);
  INSERT INTO public.data_rooms (user_id, name, slug, is_public)
  VALUES (v_paid, 'Protected room', 'protected-room', true) RETURNING id INTO v_protected_room;
  INSERT INTO public.data_room_documents (data_room_id, deck_id, display_order)
  VALUES (v_protected_room, v_protected_deck, 0);
  IF (public.get_deck_payload(v_paid_handle, 'protected', null)->>'allow_download')::boolean IS DISTINCT FROM true
    OR (public.get_data_room_payload(v_paid_handle, 'protected-room', null)->0->>'allow_download')::boolean
      IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'An active Raise grant did not allow the protected download flow';
  END IF;

  UPDATE public.premium_access_grants
  SET granted_at = now() - interval '2 days', expires_at = now() - interval '1 day'
  WHERE user_id = v_paid AND ended_at IS NULL;
  IF public.effective_tier_for_user(v_paid) IS DISTINCT FROM 'PRO'
    OR public.has_live_feature_for_user(v_paid, 'deck_watermarking') THEN
    RAISE EXCEPTION 'Expired grant continued to authorize Raise without cleanup';
  END IF;
  IF (SELECT allow_download FROM public.get_decks_public(v_paid_handle, 'protected')) IS DISTINCT FROM false
    OR (public.get_deck_payload(v_paid_handle, 'protected', null)->>'allow_download')::boolean IS DISTINCT FROM false
    OR (public.get_data_room_payload(v_paid_handle, 'protected-room', null)->0->>'allow_download')::boolean
      IS DISTINCT FROM false
    OR NOT EXISTS (SELECT FROM public.decks WHERE id = v_protected_deck AND watermark_enabled) THEN
    RAISE EXCEPTION 'Ending Raise exposed a protected download or removed the owner preference';
  END IF;
  IF public.get_deck_payload(v_paid_handle, 'protected', null)->>'watermark_text' IS DISTINCT FROM 'Confidential'
    OR public.get_deck_payload(v_paid_handle, 'protected', null)->>'watermark_enabled' IS DISTINCT FROM 'true'
    OR public.get_data_room_payload(v_paid_handle, 'protected-room', null)->0->>'watermark_enabled' IS DISTINCT FROM 'true'
    OR public.get_data_room_payload(v_paid_handle, 'protected-room', null)->0->>'watermark_text' IS DISTINCT FROM 'Confidential' THEN
    RAISE EXCEPTION 'Ending Raise removed the on-screen watermark';
  END IF;

  UPDATE public.profiles SET handle = v_handle WHERE id = v_free;
  INSERT INTO public.decks(user_id, title, slug, status, allow_download)
  VALUES (v_free, 'Premium access test', 'test-deck', 'PROCESSED', true)
  RETURNING id INTO v_deck;
  INSERT INTO public.deck_links(deck_id, link_name, link_alias, is_enabled, is_primary)
  VALUES (v_deck, 'Primary', 'test-deck', true, true) RETURNING id INTO v_link;
  IF (SELECT allow_download FROM public.get_decks_public(v_handle, 'test-deck')) IS DISTINCT FROM true
    OR (public.get_deck_payload(v_handle, 'test-deck', null)->>'allow_download')::boolean IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Public sharing ignored the owner''s grant';
  END IF;

  INSERT INTO public.data_rooms(user_id, name, slug)
  VALUES (v_free, 'Retention test', 'retention-test') RETURNING id INTO v_room;
  INSERT INTO public.data_room_documents(data_room_id, deck_id, display_order) VALUES (v_room, v_deck, 0);
  UPDATE public.premium_access_grants SET granted_at = now() - interval '15 days'
  WHERE user_id = v_free AND ended_at IS NULL;
  INSERT INTO public.deck_download_events(
    request_id, deck_id, owner_user_id, visitor_id, source_type, deck_link_id, data_room_id, downloaded_at
  ) VALUES
    (gen_random_uuid(), v_deck, v_free, 'before-grant', 'deck_link', v_link, null, now() - interval '20 days'),
    (gen_random_uuid(), v_deck, v_free, 'during-grant-link', 'deck_link', v_link, null, now() - interval '10 days'),
    (gen_random_uuid(), v_deck, v_free, 'during-grant-room', 'data_room', null, v_room, now() - interval '10 days'),
    (gen_random_uuid(), v_deck, v_free, 'recent-link', 'deck_link', v_link, null, now() - interval '1 day'),
    (gen_random_uuid(), v_deck, v_free, 'recent-room', 'data_room', null, v_room, now() - interval '1 day');
END;
$$;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', current_setting('test.premium_admin'), true);
DO $$
DECLARE
  v_free uuid := current_setting('test.premium_free')::uuid;
  v_grant uuid := (public.admin_get_premium_access(v_free::text) #>> '{grant,id}')::uuid;
  v_result jsonb;
BEGIN
  v_result := public.admin_set_premium_access(v_free, v_grant, null, null);
  IF v_result->>'effective_tier' IS DISTINCT FROM 'FREE' OR v_result->>'grant' IS NOT NULL THEN
    RAISE EXCEPTION 'Revocation did not restore baseline access';
  END IF;
  IF (SELECT allow_download FROM public.get_decks_public('test-' || left(v_free::text, 8), 'test-deck'))
      IS DISTINCT FROM false
    OR (public.get_deck_payload('test-' || left(v_free::text, 8), 'test-deck', null)->>'allow_download')::boolean
      IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Public sharing did not enforce revoked download access';
  END IF;
END;
$$;

SELECT set_config('request.jwt.claim.sub', current_setting('test.premium_free'), true);
DO $$
DECLARE
  v_deck uuid := (SELECT id FROM public.decks WHERE user_id = auth.uid());
  v_room uuid := (SELECT id FROM public.data_rooms WHERE user_id = auth.uid());
BEGIN
  IF get_deck_download_analytics(v_deck)->>'total_downloads' IS DISTINCT FROM '2'
    OR get_data_room_download_analytics(v_room)->>'total_downloads' IS DISTINCT FROM '1'
    OR (SELECT count(*) FROM public.deck_download_events WHERE deck_id = v_deck) <> 2 THEN
    RAISE EXCEPTION 'Revoked grant did not limit download analytics reads to the Free window';
  END IF;
END;
$$;

RESET ROLE;
DO $$
DECLARE v_user uuid := current_setting('test.premium_free')::uuid;
BEGIN
  PERFORM public.purge_expired_deck_download_events();
  IF EXISTS (SELECT FROM public.deck_download_events WHERE owner_user_id = v_user AND visitor_id = 'before-grant')
    OR (SELECT count(*) FROM public.deck_download_events
        WHERE owner_user_id = v_user AND visitor_id IN ('during-grant-link', 'during-grant-room')) <> 2 THEN
    RAISE EXCEPTION 'The purge did not preserve only the older events covered by the grant';
  END IF;
END;
$$;

DO $$
DECLARE
  v_user uuid := gen_random_uuid();
  v_admin uuid := current_setting('test.premium_admin')::uuid;
  v_handle text := 'test-' || left(v_user::text, 8);
  v_grant uuid;
  v_regrant uuid;
  v_deck uuid;
  v_link uuid;
  v_room uuid;
  v_legacy_event uuid := gen_random_uuid();
  v_job uuid := gen_random_uuid();
  v_publish_token uuid := gen_random_uuid();
BEGIN
  INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES (v_user, v_user || '@example.invalid', '{}');
  UPDATE public.profiles SET tier = 'PRO', handle = v_handle WHERE id = v_user;
  PERFORM set_config('request.jwt.claim.sub', v_admin::text, true);
  v_grant := (public.admin_set_premium_access(v_user, null, 'RAISE', null) #>> '{grant,id}')::uuid;
  UPDATE public.premium_access_grants
  SET legacy_profile_tier = 'RAISE', granted_at = now() - interval '2 days'
  WHERE id = v_grant;
  INSERT INTO public.decks(user_id, title, slug, status, allow_download)
  VALUES (v_user, 'Access interruption test', 'interruption', 'PROCESSED', true) RETURNING id INTO v_deck;
  INSERT INTO public.deck_links(deck_id, link_name, link_alias, is_enabled, is_primary)
  VALUES (v_deck, 'Primary', 'interruption', true, true) RETURNING id INTO v_link;
  INSERT INTO public.data_rooms(user_id, name, slug, is_public)
  VALUES (v_user, 'Interruption room', 'interruption-room', true) RETURNING id INTO v_room;
  INSERT INTO public.data_room_documents(data_room_id, deck_id, display_order) VALUES (v_room, v_deck, 0);
  INSERT INTO public.deck_download_events(
    id, request_id, deck_id, owner_user_id, visitor_id, source_type, deck_link_id, downloaded_at
  ) VALUES (v_legacy_event, gen_random_uuid(), v_deck, v_user, 'legacy-raise', 'deck_link', v_link, now() - interval '30 days');
  INSERT INTO public.document_processing_jobs (
    id, deck_id, user_id, operation, status, source_content_revision, deadline_at,
    created_at, publish_claim_token, requested_deck_updates
  ) VALUES (
    v_job, v_deck, v_user, 'office_publish', 'publishing', gen_random_uuid(), now() + interval '1 hour',
    now() - interval '1 hour', v_publish_token, '{"allow_download":true}'
  );

  UPDATE public.profiles SET tier = 'FREE' WHERE id = v_user;
  IF NOT (SELECT allow_download FROM public.decks WHERE id = v_deck) THEN
    RAISE EXCEPTION 'A grant with uninterrupted access should preserve the owner setting';
  END IF;
  UPDATE public.premium_access_grants SET expires_at = now() - interval '1 day' WHERE id = v_grant;
  IF public.get_deck_payload(v_handle, 'interruption', null)->>'allow_download' IS DISTINCT FROM 'false'
    OR public.get_data_room_payload(v_handle, 'interruption-room', null)->0->>'allow_download' IS DISTINCT FROM 'false' THEN
    RAISE EXCEPTION 'Sharing still permits downloads during an entitlement gap';
  END IF;

  v_regrant := (public.admin_set_premium_access(v_user, v_grant, 'PRO', null) #>> '{grant,id}')::uuid;
  IF (SELECT allow_download FROM public.decks WHERE id = v_deck)
    OR public.get_deck_payload(v_handle, 'interruption', null)->>'allow_download' IS DISTINCT FROM 'false'
    OR public.get_data_room_payload(v_handle, 'interruption-room', null)->0->>'allow_download' IS DISTINCT FROM 'false' THEN
    RAISE EXCEPTION 'Regranting restored the previous owner setting';
  END IF;
  PERFORM public.purge_expired_deck_download_events();
  IF NOT EXISTS (SELECT FROM public.deck_download_events WHERE id = v_legacy_event) THEN
    RAISE EXCEPTION 'Replacing the conversion grant deleted pre-conversion history';
  END IF;

  PERFORM public.publish_document_processing_job(
    v_job, v_publish_token, v_user || '/published.pdf', v_user || '/thumbnail.webp', 100, 1
  );
  IF (SELECT allow_download FROM public.decks WHERE id = v_deck) THEN
    RAISE EXCEPTION 'A queued replacement revived downloads after the entitlement gap';
  END IF;

  UPDATE public.decks SET allow_download = true WHERE id = v_deck;
  IF public.get_deck_payload(v_handle, 'interruption', null)->>'allow_download' IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'The owner could not enable downloads again';
  END IF;
  PERFORM public.admin_set_premium_access(v_user, v_regrant, null, null);
  UPDATE public.profiles SET tier = 'PRO' WHERE id = v_user;
  IF (SELECT allow_download FROM public.decks WHERE id = v_deck) THEN
    RAISE EXCEPTION 'Revocation and later paid restoration revived downloads';
  END IF;

  v_regrant := (public.admin_set_premium_access(v_user, null, 'RAISE', null) #>> '{grant,id}')::uuid;
  UPDATE public.decks SET allow_download = true WHERE id = v_deck;
  UPDATE public.profiles SET tier = 'FREE' WHERE id = v_user;
  UPDATE public.premium_access_grants SET granted_at = now() - interval '2 days',
    expires_at = now() - interval '1 day' WHERE id = v_regrant;
  UPDATE public.profiles SET tier = 'PRO' WHERE id = v_user;
  IF (SELECT allow_download FROM public.decks WHERE id = v_deck) THEN
    RAISE EXCEPTION 'Restoring a paid plan after passive expiry revived downloads';
  END IF;

  v_regrant := (public.admin_set_premium_access(v_user, v_regrant, 'RAISE', clock_timestamp() + interval '1 day') #>> '{grant,id}')::uuid;
  UPDATE public.decks SET allow_download = true WHERE id = v_deck;
  UPDATE public.profiles SET tier = 'FREE' WHERE id = v_user;
  IF NOT (SELECT allow_download FROM public.decks WHERE id = v_deck) THEN
    RAISE EXCEPTION 'A downgrade with a continuing grant should keep the owner setting';
  END IF;
  v_regrant := (public.admin_set_premium_access(v_user, v_regrant, 'PRO', clock_timestamp() + interval '1 day') #>> '{grant,id}')::uuid;
  IF (SELECT allow_download FROM public.decks WHERE id = v_deck) THEN
    RAISE EXCEPTION 'Replacing a finite grant kept a setting that could cross an expiry gap at commit';
  END IF;
  UPDATE public.decks SET allow_download = true WHERE id = v_deck;
  UPDATE public.profiles SET tier = 'PRO' WHERE id = v_user;
  IF (SELECT allow_download FROM public.decks WHERE id = v_deck) THEN
    RAISE EXCEPTION 'A paid restoration kept a setting that could cross an expiry gap at commit';
  END IF;

  UPDATE public.decks SET allow_download = true WHERE id = v_deck;
  v_job := gen_random_uuid();
  INSERT INTO public.document_processing_jobs (
    id, deck_id, user_id, operation, status, source_content_revision, deadline_at,
    created_at, publish_claim_token, requested_deck_updates
  ) VALUES (
    v_job, v_deck, v_user, 'office_publish', 'publishing', gen_random_uuid(), now() + interval '1 hour',
    clock_timestamp(), v_publish_token, '{"title":"Replacement","allow_download":null}'
  );
  PERFORM public.publish_document_processing_job(
    v_job, v_publish_token, v_user || '/replacement.pdf', v_user || '/replacement.webp', 100, 1
  );
  IF (SELECT allow_download FROM public.decks WHERE id = v_deck) THEN
    RAISE EXCEPTION 'Publishing a legacy null download setting did not default safely to off';
  END IF;

  -- The owner re-enabled the live file after access was restored. An older
  -- replacement that expressly requested Off must still publish with Off.
  UPDATE public.decks SET allow_download = true WHERE id = v_deck;
  v_job := gen_random_uuid();
  INSERT INTO public.document_processing_jobs (
    id, deck_id, user_id, operation, status, source_content_revision, deadline_at,
    created_at, publish_claim_token, requested_deck_updates
  ) VALUES (
    v_job, v_deck, v_user, 'office_publish', 'publishing', gen_random_uuid(), now() + interval '1 hour',
    now() - interval '1 hour', v_publish_token, '{"title":"Explicit off","allow_download":false}'
  );
  PERFORM public.publish_document_processing_job(
    v_job, v_publish_token, v_user || '/explicit-off.pdf', v_user || '/explicit-off.webp', 100, 1
  );
  IF (SELECT allow_download FROM public.decks WHERE id = v_deck) THEN
    RAISE EXCEPTION 'A lapse caused publication to discard an explicit Off';
  END IF;

  UPDATE public.decks SET allow_download = true WHERE id = v_deck;
  UPDATE public.document_processing_settings SET submissions_enabled = true, daily_credit_cap = 100000 WHERE singleton;
  SELECT job_id INTO v_job FROM public.prepare_office_processing_replacement_v2(
    v_user, v_deck, 'untouched.docx', 'docx', 100, 'Untouched setting', null,
    false, false, null, null, null, false, null
  );
  IF EXISTS (SELECT FROM public.document_processing_jobs
      WHERE id = v_job AND requested_deck_updates ? 'allow_download') THEN
    RAISE EXCEPTION 'An untouched setting was recorded as an explicit choice';
  END IF;
  UPDATE public.document_processing_jobs SET status = 'publishing', publish_claim_token = v_publish_token
  WHERE id = v_job;
  PERFORM public.publish_document_processing_job(
    v_job, v_publish_token, v_user || '/untouched.pdf', v_user || '/untouched.webp', 100, 1
  );
  IF NOT (SELECT allow_download FROM public.decks WHERE id = v_deck) THEN
    RAISE EXCEPTION 'An untouched replacement disabled uninterrupted download access';
  END IF;

  SELECT job_id INTO v_job FROM public.prepare_office_processing_draft(
    v_user, 'New draft', 'new-office-draft', null, 'draft.docx', 'docx', 100
  );
  IF NOT EXISTS (SELECT FROM public.document_processing_jobs
      WHERE id = v_job AND user_id = v_user AND status = 'awaiting_upload') THEN
    RAISE EXCEPTION 'Office draft preparation failed after changing the lock order';
  END IF;
END;
$$;

ROLLBACK;
