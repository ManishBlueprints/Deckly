CREATE OR REPLACE FUNCTION public.preserve_converted_raise_download_history()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.premium_access_grants g
    JOIN public.profiles p ON p.id = g.user_id
    WHERE g.user_id = OLD.owner_user_id AND g.legacy_profile_tier = 'RAISE'
      AND (OLD.downloaded_at <= g.granted_at
        OR (g.ended_at IS NULL AND g.expires_at IS NULL)
        OR p.tier = 'RAISE')
  ) THEN
    RETURN NULL;
  END IF;
  RETURN OLD;
END;
$$;

-- Prevent a queued Office replacement from restoring an earlier download setting.
CREATE TABLE public.download_access_interruptions (
  user_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  interrupted_at timestamptz NOT NULL
);
ALTER TABLE public.download_access_interruptions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.download_access_interruptions FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.reset_downloads_if_unentitled(p_owner uuid, p_base_tier text, p_at timestamptz)
RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.billing_tier_features tf
    JOIN public.billing_feature_catalog f ON f.key = tf.feature_key
    WHERE f.key = 'deck_downloads' AND f.availability = 'live' AND tf.included
      AND (tf.tier = p_base_tier OR EXISTS (
        SELECT 1 FROM public.premium_access_grants g
        WHERE g.user_id = p_owner AND g.tier = tf.tier
          AND g.granted_at <= p_at AND g.ended_at IS NULL
          AND (g.expires_at IS NULL OR g.expires_at > p_at)
      ))
  ) THEN
    RETURN;
  END IF;

  UPDATE public.decks SET allow_download = false, updated_at = p_at
  WHERE user_id = p_owner AND allow_download;
  INSERT INTO public.download_access_interruptions(user_id, interrupted_at)
  VALUES (p_owner, p_at)
  ON CONFLICT (user_id) DO UPDATE
  SET interrupted_at = GREATEST(public.download_access_interruptions.interrupted_at, EXCLUDED.interrupted_at);
END;
$$;
REVOKE ALL ON FUNCTION public.reset_downloads_if_unentitled(uuid, text, timestamptz)
  FROM PUBLIC, anon, authenticated, service_role;

-- Check both sides of billing changes. An expired grant may have already
-- interrupted access before a paid plan is restored.
CREATE OR REPLACE FUNCTION public.disable_downloads_on_free_downgrade()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_at timestamptz := clock_timestamp();
BEGIN
  IF NEW.tier IS DISTINCT FROM OLD.tier THEN
    PERFORM public.reset_downloads_if_unentitled(NEW.id, OLD.tier, v_at);
    PERFORM public.reset_downloads_if_unentitled(NEW.id, NEW.tier, v_at);
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_set_premium_access(
  p_user_id uuid, p_expected_grant_id uuid, p_tier text, p_expires_at timestamptz DEFAULT NULL
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_current uuid;
  v_base_tier text;
  v_at timestamptz;
BEGIN
  IF v_actor IS NULL OR NOT COALESCE(public.is_admin(v_actor), false) THEN
    RAISE EXCEPTION 'Admin access required.' USING ERRCODE = '42501';
  END IF;
  IF (p_tier IS NOT NULL AND p_tier NOT IN ('PRO', 'PRO_PLUS', 'RAISE'))
    OR (p_expires_at IS NOT NULL AND (p_tier IS NULL OR NOT isfinite(p_expires_at))) THEN
    RAISE EXCEPTION 'Choose a premium tier and an expiry in the future, or no expiry.' USING ERRCODE = '22023';
  END IF;
  SELECT tier INTO v_base_tier FROM public.profiles
  WHERE id = p_user_id AND deletion_pending_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Account is unavailable or pending deletion.' USING ERRCODE = '22023';
  END IF;

  SELECT id INTO v_current FROM public.premium_access_grants WHERE user_id = p_user_id AND ended_at IS NULL;
  IF v_current IS DISTINCT FROM p_expected_grant_id THEN
    RAISE EXCEPTION 'This grant changed. Look up the account again.' USING ERRCODE = '40001';
  END IF;
  v_at := clock_timestamp();
  IF p_expires_at IS NOT NULL AND p_expires_at <= v_at THEN
    RAISE EXCEPTION 'Choose a premium tier and an expiry in the future, or no expiry.' USING ERRCODE = '22023';
  END IF;

  PERFORM public.reset_downloads_if_unentitled(p_user_id, v_base_tier, v_at);
  IF v_current IS NOT NULL THEN
    UPDATE public.premium_access_grants SET ended_at = v_at, ended_by = v_actor WHERE id = v_current;
  END IF;
  IF p_tier IS NOT NULL THEN
    INSERT INTO public.premium_access_grants(user_id, tier, granted_by, granted_at, expires_at)
    VALUES (p_user_id, p_tier, v_actor, v_at, p_expires_at);
  END IF;
  PERFORM public.reset_downloads_if_unentitled(p_user_id, v_base_tier, v_at);
  RETURN public.admin_get_premium_access(p_user_id::text);
END;
$$;


-- Preserve unchanged settings and ignore queued changes from before an access lapse.
CREATE OR REPLACE FUNCTION public.prepare_office_processing_replacement(
  p_user_id UUID,
  p_deck_id UUID,
  p_source_filename TEXT,
  p_source_file_type TEXT,
  p_source_size_bytes BIGINT,
  p_title TEXT,
  p_description TEXT,
  p_require_email BOOLEAN,
  p_require_password BOOLEAN,
  p_view_password TEXT,
  p_expires_at TIMESTAMPTZ,
  p_allow_download BOOLEAN,
  p_watermark_enabled BOOLEAN DEFAULT FALSE,
  p_watermark_text TEXT DEFAULT NULL
)
RETURNS TABLE(job_id UUID, source_path TEXT)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_job_id UUID := gen_random_uuid();
  v_revision UUID := gen_random_uuid();
  v_watermark_revision UUID := CASE WHEN p_watermark_enabled THEN gen_random_uuid() ELSE NULL END;
  v_deck public.decks;
  v_file_type TEXT := lower(btrim(p_source_file_type));
  v_path TEXT;
  v_limit public.tier_limits;
  v_requested_deck_updates JSONB;
BEGIN
  IF v_file_type NOT IN ('doc', 'docx', 'ppt', 'pptx', 'xls', 'xlsx') THEN RAISE EXCEPTION 'Unsupported Office document type'; END IF;
  IF p_source_size_bytes IS NULL OR p_source_size_bytes <= 0 THEN RAISE EXCEPTION 'Invalid document size'; END IF;
  SELECT * INTO v_deck FROM public.decks WHERE id = p_deck_id FOR UPDATE;
  IF NOT FOUND OR v_deck.user_id <> p_user_id OR v_deck.status <> 'PROCESSED' THEN
    RAISE EXCEPTION 'Deck is not available for replacement';
  END IF;
  IF NOT public.has_live_feature_for_user(p_user_id, 'office_conversion') THEN RAISE EXCEPTION 'Office conversion requires the Share plan'; END IF;
  IF p_watermark_enabled AND NOT public.has_live_feature_for_user(p_user_id, 'deck_watermarking') THEN RAISE EXCEPTION 'Deck watermarking requires the Raise plan'; END IF;
  IF p_watermark_enabled AND char_length(btrim(COALESCE(p_watermark_text, ''))) NOT BETWEEN 1 AND 80 THEN RAISE EXCEPTION 'Watermark text must be between 1 and 80 characters'; END IF;
  v_limit := public.get_tier_limit_for_user(p_user_id);
  IF v_limit IS NULL OR p_source_size_bytes > v_limit.max_viewable_document_size_bytes THEN
    RAISE EXCEPTION 'Document exceeds the viewable document size limit';
  END IF;
  v_requested_deck_updates := jsonb_build_object(
    'title', p_title,
    'description', p_description,
    'require_email', p_require_email,
    'require_password', p_require_password,
    'view_password', CASE
      WHEN p_view_password IS NULL OR btrim(p_view_password) = '' THEN NULL
      WHEN p_view_password LIKE '$2a$%' OR p_view_password LIKE '$2b$%' OR p_view_password LIKE '$2y$%' THEN p_view_password
      ELSE crypt(p_view_password, gen_salt('bf'))
    END,
    'expires_at', p_expires_at
  );
  IF p_allow_download IS NOT NULL THEN
    v_requested_deck_updates := v_requested_deck_updates || jsonb_build_object(
      'allow_download', p_allow_download, 'download_setting_requested_at', clock_timestamp()
    );
  END IF;
  -- A new source supersedes every active job for the old revision.  The Edge
  -- caller uses the captured provider IDs to cancel those jobs immediately.
  UPDATE public.document_processing_jobs
  SET status = 'superseded', completed_at = NOW(), cleanup_after = NOW() + INTERVAL '1 hour'
  WHERE deck_id = p_deck_id
    AND public.is_document_processing_active(status);
  PERFORM public.assert_document_processing_quota(p_user_id, CASE WHEN p_watermark_enabled THEN 6 ELSE 5 END);
  v_path := p_user_id::text || '/processing/' || v_job_id::text || '/source.' || v_file_type;
  INSERT INTO public.document_processing_jobs (
    id, deck_id, user_id, operation, status, source_path, source_filename,
    source_file_type, source_size_bytes, source_content_revision, watermark_revision,
    requested_watermark_enabled, requested_watermark_text, requested_deck_updates, previous_file_url,
    previous_thumbnail_url, previous_watermarked_file_path, reserved_bytes, reserved_credits,
    deadline_at, cleanup_after
  ) VALUES (
    v_job_id, p_deck_id, p_user_id, 'office_publish', 'awaiting_upload', v_path, p_source_filename,
    v_file_type, p_source_size_bytes, v_revision, v_watermark_revision,
    p_watermark_enabled, CASE WHEN p_watermark_enabled THEN btrim(p_watermark_text) ELSE NULL END, v_requested_deck_updates,
    v_deck.file_url, v_deck.thumbnail_url, v_deck.watermarked_file_path,
    p_source_size_bytes, CASE WHEN p_watermark_enabled THEN 6 ELSE 5 END,
    NOW() + INTERVAL '60 minutes', NOW() + INTERVAL '7 days'
  );
  RETURN QUERY SELECT v_job_id, v_path;
END;
$$;

CREATE OR REPLACE FUNCTION public.publish_document_processing_job(
  p_job_id UUID,
  p_publish_claim_token UUID,
  p_document_path TEXT,
  p_thumbnail_path TEXT,
  p_document_size_bytes BIGINT,
  p_page_count INTEGER,
  p_watermark_path TEXT DEFAULT NULL,
  p_provider_engine TEXT DEFAULT NULL,
  p_provider_engine_version TEXT DEFAULT NULL,
  p_provider_task_credits JSONB DEFAULT '{}'::jsonb
)
RETURNS public.decks
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_job public.document_processing_jobs;
  v_deck public.decks;
  v_result public.decks;
BEGIN
  PERFORM set_config('deckly.skip_watermark_enqueue', 'true', TRUE);
  PERFORM set_config('deckly.preserve_watermark_revision', 'true', TRUE);
  PERFORM set_config('deckly.skip_viewable_document_verification', 'true', TRUE);
  SELECT * INTO v_job
  FROM public.document_processing_jobs
  WHERE id = p_job_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Processing job not found'; END IF;
  IF v_job.publish_claim_token IS DISTINCT FROM p_publish_claim_token THEN
    RETURN NULL;
  END IF;
  IF v_job.status <> 'publishing' THEN
    RAISE EXCEPTION 'Processing job is not publishable';
  END IF;
  IF v_job.deadline_at <= NOW() THEN RAISE EXCEPTION 'Processing job timed out'; END IF;
  IF p_document_size_bytes IS NULL OR p_page_count IS NULL
    OR p_document_size_bytes <= 0 OR p_page_count NOT BETWEEN 1 AND 500 THEN
    RAISE EXCEPTION 'Invalid generated document metadata';
  END IF;
  IF v_job.requested_watermark_enabled AND p_watermark_path IS NULL THEN
    RAISE EXCEPTION 'A watermarked artifact is required';
  END IF;

  SELECT * INTO v_deck FROM public.decks WHERE id = v_job.deck_id FOR UPDATE;
  IF NOT FOUND OR v_deck.user_id <> v_job.user_id OR v_deck.status = 'DELETED' THEN
    RAISE EXCEPTION 'Deck is no longer publishable';
  END IF;

  -- A staged replacement never changes the live row until all R2 copies have
  -- completed.  This one transaction makes the new PDF, thumbnail, page count
  -- and protected-download state visible together.
  UPDATE public.decks
  SET file_url = p_document_path,
      thumbnail_url = p_thumbnail_path,
      file_size = p_document_size_bytes,
      page_count = p_page_count,
      file_type = 'pdf',
      display_mode = 'raw',
      pages = '[]'::jsonb,
      status = 'PROCESSED',
      content_revision = v_job.source_content_revision,
       source_filename = v_job.source_filename,
       title = COALESCE(v_job.requested_deck_updates ->> 'title', title),
       description = CASE WHEN v_job.requested_deck_updates ? 'description'
         THEN v_job.requested_deck_updates ->> 'description' ELSE description END,
       require_email = CASE WHEN v_job.requested_deck_updates ? 'require_email'
         THEN (v_job.requested_deck_updates ->> 'require_email')::BOOLEAN ELSE require_email END,
       require_password = CASE WHEN v_job.requested_deck_updates ? 'require_password'
         THEN (v_job.requested_deck_updates ->> 'require_password')::BOOLEAN ELSE require_password END,
       view_password = CASE WHEN v_job.requested_deck_updates ? 'view_password'
         THEN v_job.requested_deck_updates ->> 'view_password' ELSE view_password END,
       expires_at = CASE WHEN v_job.requested_deck_updates ? 'expires_at'
         THEN NULLIF(v_job.requested_deck_updates ->> 'expires_at', '')::TIMESTAMPTZ ELSE expires_at END,
       allow_download = CASE WHEN v_job.requested_deck_updates ? 'allow_download'
         AND NOT EXISTS (
           SELECT 1 FROM public.download_access_interruptions i
           WHERE i.user_id = v_job.user_id AND i.interrupted_at >= COALESCE(
             (v_job.requested_deck_updates->>'download_setting_requested_at')::timestamptz, v_job.created_at
           )
         )
         THEN (v_job.requested_deck_updates ->> 'allow_download')::BOOLEAN ELSE allow_download END,
      watermark_enabled = v_job.requested_watermark_enabled,
      watermark_text = CASE WHEN v_job.requested_watermark_enabled THEN v_job.requested_watermark_text ELSE NULL END,
      watermark_revision = CASE WHEN v_job.requested_watermark_enabled THEN v_job.watermark_revision ELSE watermark_revision END,
      updated_at = NOW()
  WHERE id = v_deck.id
  RETURNING * INTO v_result;

  IF v_job.requested_watermark_enabled THEN
    UPDATE public.decks
    SET watermark_status = 'ready',
        watermarked_file_path = p_watermark_path,
        watermark_error = NULL,
        watermark_updated_at = NOW()
    WHERE id = v_deck.id;
    SELECT * INTO v_result FROM public.decks WHERE id = v_deck.id;
  END IF;

  INSERT INTO public.deck_links (deck_id, link_name, link_alias, is_enabled, is_primary)
  SELECT v_deck.id, 'Default Link', v_result.slug, TRUE, TRUE
  WHERE NOT EXISTS (
    SELECT 1 FROM public.deck_links link
    WHERE link.deck_id = v_deck.id AND link.is_primary
  );

  UPDATE public.document_processing_jobs
  SET status = 'completed',
      output_document_path = p_document_path,
      output_thumbnail_path = p_thumbnail_path,
      output_watermark_path = p_watermark_path,
      output_size_bytes = p_document_size_bytes,
      output_page_count = p_page_count,
      provider_engine = p_provider_engine,
      provider_engine_version = p_provider_engine_version,
      provider_task_credits = COALESCE(p_provider_task_credits, '{}'::jsonb),
      completed_at = NOW(),
      cleanup_after = NOW() + INTERVAL '1 hour'
  WHERE id = v_job.id;

  RETURN v_result;
END;
$$;

-- Carry the original request time across retries.
CREATE OR REPLACE FUNCTION public.retry_document_processing_job(
  p_user_id UUID,
  p_job_id UUID,
  p_new_job_id UUID
)
RETURNS public.document_processing_jobs
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_original public.document_processing_jobs;
  v_deck public.decks;
  v_highest_attempt INTEGER;
  v_source_path TEXT;
  v_result public.document_processing_jobs;
BEGIN
  SELECT * INTO v_original
  FROM public.document_processing_jobs
  WHERE id = p_job_id
  FOR UPDATE;

  IF NOT FOUND OR v_original.user_id <> p_user_id THEN
    RAISE EXCEPTION 'Processing job not found';
  END IF;
  IF v_original.status NOT IN ('failed', 'cancelled', 'timed_out') THEN
    RAISE EXCEPTION 'This document cannot be retried';
  END IF;
  IF v_original.updated_at > NOW() - INTERVAL '1 minute' THEN
    RAISE EXCEPTION 'Wait one minute before retrying this document';
  END IF;
  IF v_original.source_path IS NULL OR v_original.source_file_type IS NULL THEN
    RAISE EXCEPTION 'The original upload has expired. Upload the document again.';
  END IF;

  -- Serialize retirement and retry. If cleanup won, do not queue an unpublishable job.
  SELECT * INTO v_deck FROM public.decks
  WHERE id = v_original.deck_id AND user_id = p_user_id FOR UPDATE;
  IF NOT FOUND OR v_deck.status = 'DELETED' THEN
    RAISE EXCEPTION 'The draft is no longer available';
  END IF;

  SELECT COALESCE(MAX(attempt_number), 0) INTO v_highest_attempt
  FROM public.document_processing_jobs
  WHERE deck_id = v_original.deck_id
    AND operation = v_original.operation
    AND source_content_revision = v_original.source_content_revision
    AND watermark_revision IS NOT DISTINCT FROM v_original.watermark_revision;
  IF v_highest_attempt >= 3 THEN
    RAISE EXCEPTION 'This document has reached the three-attempt limit.';
  END IF;

  PERFORM public.assert_document_processing_quota(p_user_id, v_original.reserved_credits);
  v_source_path := p_user_id::TEXT || '/processing/' || p_new_job_id::TEXT || '/source.' || v_original.source_file_type;

  INSERT INTO public.document_processing_jobs (
    id, deck_id, user_id, operation, status, source_path, source_filename,
    source_file_type, source_size_bytes, source_content_revision, watermark_revision,
    requested_watermark_enabled, requested_watermark_text, requested_deck_updates,
    previous_file_url, previous_thumbnail_url, previous_watermarked_file_path,
    reserved_bytes, reserved_credits, attempt_number, deadline_at, cleanup_after
  ) VALUES (
    p_new_job_id, v_original.deck_id, p_user_id, v_original.operation, 'queued', v_source_path, v_original.source_filename,
    v_original.source_file_type, v_original.source_size_bytes, v_original.source_content_revision, v_original.watermark_revision,
    v_original.requested_watermark_enabled, v_original.requested_watermark_text,
    CASE WHEN v_original.requested_deck_updates ? 'allow_download'
      AND NOT (v_original.requested_deck_updates ? 'download_setting_requested_at')
      THEN v_original.requested_deck_updates || jsonb_build_object('download_setting_requested_at', v_original.created_at)
      ELSE v_original.requested_deck_updates END,
    v_original.previous_file_url, v_original.previous_thumbnail_url, v_original.previous_watermarked_file_path,
    v_original.reserved_bytes, v_original.reserved_credits, v_highest_attempt + 1,
    NOW() + INTERVAL '60 minutes', NOW() + INTERVAL '7 days'
  )
  RETURNING * INTO v_result;

  IF v_original.operation = 'office_publish' AND v_deck.status = 'PENDING'
     AND v_deck.content_revision = v_original.source_content_revision THEN
    -- The retry worker already copied the upload. Only a private draft follows it.
    IF v_deck.file_url IS DISTINCT FROM v_original.source_path THEN
      RAISE EXCEPTION 'Only the current draft attempt can be retried';
    END IF;
    UPDATE public.decks SET file_url = v_source_path WHERE id = v_deck.id;
  ELSIF v_original.operation = 'watermark_publish' THEN
    UPDATE public.decks
    SET watermark_status = 'pending',
        watermark_error = NULL,
        watermark_updated_at = NOW()
    WHERE id = v_original.deck_id
      AND watermark_enabled
      AND watermark_revision IS NOT DISTINCT FROM v_original.watermark_revision
      AND content_revision IS NOT DISTINCT FROM v_original.source_content_revision;
  END IF;

  RETURN v_result;
END;
$$;

NOTIFY pgrst, 'reload schema';
