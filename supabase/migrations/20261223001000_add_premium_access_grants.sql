CREATE TABLE public.premium_access_grants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  tier text NOT NULL REFERENCES public.tier_limits(tier) CHECK (tier IN ('PRO', 'PRO_PLUS', 'RAISE')),
  granted_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  granted_by uuid NOT NULL,
  expires_at timestamptz CHECK (expires_at IS NULL OR expires_at > granted_at),
  ended_at timestamptz,
  ended_by uuid,
  CHECK ((ended_at IS NULL) = (ended_by IS NULL))
);

CREATE UNIQUE INDEX premium_access_one_open_grant
  ON public.premium_access_grants(user_id) WHERE ended_at IS NULL;
CREATE INDEX premium_access_grants_user_history ON public.premium_access_grants(user_id, granted_at DESC);
ALTER TABLE public.premium_access_grants ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.premium_access_grants FROM PUBLIC, anon, authenticated, service_role;

-- profiles.tier remains the baseline written by billing. Grants never write it.
CREATE FUNCTION public.effective_tier_for_user(p_user_id uuid)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT CASE WHEN grant_limit.tier_rank > base_limit.tier_rank THEN g.tier ELSE base_limit.tier END
  FROM public.profiles p
  JOIN public.tier_limits base_limit ON base_limit.tier = COALESCE(p.tier, 'FREE')
  LEFT JOIN public.premium_access_grants g
    ON g.user_id = p.id AND g.ended_at IS NULL
    AND (g.expires_at IS NULL OR g.expires_at > statement_timestamp())
  LEFT JOIN public.tier_limits grant_limit ON grant_limit.tier = g.tier
  WHERE p.id = p_user_id;
$$;

REVOKE ALL ON FUNCTION public.effective_tier_for_user(uuid) FROM PUBLIC, anon, authenticated, service_role;

-- PostgREST computed field for the signed-in profile. Always use the stored row.
CREATE FUNCTION public.premium_access(p public.profiles)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT jsonb_build_object(
    'tier', g.tier, 'expires_at', g.expires_at,
    'effective_tier', public.effective_tier_for_user(g.user_id)
  )
  FROM public.premium_access_grants g
  WHERE g.user_id = p.id AND g.user_id = auth.uid() AND g.ended_at IS NULL
    AND (g.expires_at IS NULL OR g.expires_at > statement_timestamp());
$$;

REVOKE ALL ON FUNCTION public.premium_access(public.profiles) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.premium_access(public.profiles) TO authenticated;

CREATE FUNCTION public.admin_get_premium_access(p_account text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_lookup text := btrim(p_account);
  v_matches uuid[];
BEGIN
  IF auth.uid() IS NULL OR NOT COALESCE(public.is_admin(auth.uid()), false) THEN
    RAISE EXCEPTION 'Admin access required.' USING ERRCODE = '42501';
  END IF;
  IF v_lookup IS NULL OR v_lookup = '' OR length(v_lookup) > 320 THEN
    RAISE EXCEPTION 'Enter an exact email address or user ID.' USING ERRCODE = '22023';
  END IF;

  SELECT array_agg(match.id) INTO v_matches
  FROM (
    SELECT u.id FROM auth.users u JOIN public.profiles p ON p.id = u.id
    WHERE CASE WHEN v_lookup ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
      THEN u.id = v_lookup::uuid ELSE lower(u.email) = lower(v_lookup) END
    LIMIT 2
  ) match;
  IF cardinality(v_matches) > 1 THEN
    RAISE EXCEPTION 'More than one account uses that email. Enter a user ID.' USING ERRCODE = '22023';
  END IF;

  RETURN (
    SELECT jsonb_build_object(
      'id', p.id, 'email', u.email, 'name', p.full_name,
      'base_tier', COALESCE(p.tier, 'FREE'),
      'paid_tier', (
        SELECT s.entitlement_tier FROM public.subscriptions s
        JOIN public.tier_limits tl ON tl.tier = s.entitlement_tier
        WHERE s.user_id = p.id AND s.provider_status IN ('authenticated', 'active', 'pending', 'paused')
          AND (s.current_period_end IS NULL OR s.current_period_end > statement_timestamp())
        ORDER BY tl.tier_rank DESC LIMIT 1
      ),
      'effective_tier', public.effective_tier_for_user(p.id),
      'deletion_pending', p.deletion_pending_at IS NOT NULL,
      'grant', CASE WHEN g.id IS NOT NULL THEN jsonb_build_object(
        'id', g.id, 'tier', g.tier, 'expires_at', g.expires_at,
        'active', g.expires_at IS NULL OR g.expires_at > statement_timestamp()
      ) END
    )
    FROM public.profiles p JOIN auth.users u ON u.id = p.id
    LEFT JOIN public.premium_access_grants g ON g.user_id = p.id AND g.ended_at IS NULL
    WHERE p.id = v_matches[1]
  );
END;
$$;

CREATE FUNCTION public.admin_set_premium_access(
  p_user_id uuid, p_expected_grant_id uuid, p_tier text, p_expires_at timestamptz DEFAULT NULL
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_current uuid;
BEGIN
  IF v_actor IS NULL OR NOT COALESCE(public.is_admin(v_actor), false) THEN
    RAISE EXCEPTION 'Admin access required.' USING ERRCODE = '42501';
  END IF;
  IF (p_tier IS NOT NULL AND p_tier NOT IN ('PRO', 'PRO_PLUS', 'RAISE'))
    OR (p_expires_at IS NOT NULL AND (p_tier IS NULL OR NOT isfinite(p_expires_at) OR p_expires_at <= statement_timestamp())) THEN
    RAISE EXCEPTION 'Choose a premium tier and an expiry in the future, or no expiry.' USING ERRCODE = '22023';
  END IF;
  -- Serialize edits for this account and reject updates from an outdated preview.
  PERFORM 1 FROM public.profiles WHERE id = p_user_id AND deletion_pending_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Account is unavailable or pending deletion.' USING ERRCODE = '22023';
  END IF;

  SELECT id INTO v_current FROM public.premium_access_grants WHERE user_id = p_user_id AND ended_at IS NULL;
  IF v_current IS DISTINCT FROM p_expected_grant_id THEN
    RAISE EXCEPTION 'This grant changed. Look up the account again.' USING ERRCODE = '40001';
  END IF;
  IF v_current IS NOT NULL THEN
    UPDATE public.premium_access_grants SET ended_at = statement_timestamp(), ended_by = v_actor WHERE id = v_current;
  END IF;
  IF p_tier IS NOT NULL THEN
    INSERT INTO public.premium_access_grants(user_id, tier, granted_by, expires_at)
    VALUES (p_user_id, p_tier, v_actor, p_expires_at);
  END IF;
  RETURN public.admin_get_premium_access(p_user_id::text);
END;
$$;

REVOKE ALL ON FUNCTION public.admin_get_premium_access(text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.admin_set_premium_access(uuid, uuid, text, timestamptz) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_get_premium_access(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_set_premium_access(uuid, uuid, text, timestamptz) TO authenticated;

CREATE OR REPLACE FUNCTION public.get_tier_limit_for_user(p_user_id uuid)
RETURNS public.tier_limits LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT tl.* FROM public.tier_limits tl WHERE tl.tier = public.effective_tier_for_user(p_user_id);
$$;

CREATE OR REPLACE FUNCTION public.get_current_user_tier_limit()
RETURNS public.tier_limits LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT tl.* FROM public.tier_limits tl
  WHERE tl.tier = COALESCE(public.effective_tier_for_user(auth.uid()), 'FREE');
$$;

CREATE OR REPLACE FUNCTION public.has_live_feature_for_user(p_user_id uuid, p_feature_key text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.billing_tier_features tf
    JOIN public.billing_feature_catalog f ON f.key = tf.feature_key
    WHERE tf.tier = public.effective_tier_for_user(p_user_id)
      AND f.key = p_feature_key AND tf.included AND f.availability = 'live'
  );
$$;

-- Existing deck control enforcement uses has_live_feature_for_user.
DROP TRIGGER IF EXISTS tr_enforce_deck_download_entitlement ON public.decks;

CREATE OR REPLACE FUNCTION public.disable_downloads_on_free_downgrade()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.tier = 'FREE' AND OLD.tier IS DISTINCT FROM 'FREE'
    AND NOT EXISTS (
      SELECT 1 FROM public.premium_access_grants g
      JOIN public.billing_tier_features tf ON tf.tier = g.tier
      JOIN public.billing_feature_catalog f ON f.key = tf.feature_key
      WHERE g.user_id = NEW.id AND g.ended_at IS NULL
        AND (g.expires_at IS NULL OR g.expires_at > statement_timestamp())
        AND f.key = 'deck_downloads' AND tf.included AND f.availability = 'live'
    ) THEN
    UPDATE public.decks SET allow_download = false, updated_at = now()
    WHERE user_id = NEW.id AND allow_download;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_decks_public(p_handle text, p_slug_or_alias text)
RETURNS TABLE (
  id uuid, user_id uuid, title text, slug text, description text, status text,
  file_size bigint, display_order integer, require_email boolean,
  require_password boolean, expires_at timestamptz, created_at timestamptz,
  updated_at timestamptz, file_type text, display_mode text, user_handle text,
  allow_download boolean
)
LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  SELECT d.id, d.user_id, d.title, d.slug, d.description, d.status,
    d.file_size, d.display_order, d.require_email, d.require_password,
    d.expires_at, d.created_at, d.updated_at, d.file_type, d.display_mode,
    resolved.user_handle,
    d.allow_download AND public.has_live_feature_for_user(d.user_id, 'deck_downloads')
  FROM public.resolve_public_deck_link(p_handle, p_slug_or_alias) resolved
  JOIN public.decks d ON d.id = resolved.deck_id;
$$;

-- Route the remaining plan checks through the same effective tier.
CREATE OR REPLACE FUNCTION public.get_my_entitlements()
RETURNS JSONB
LANGUAGE sql
SECURITY INVOKER
STABLE
SET search_path = public, extensions
AS $$
  WITH current_tier AS (
    SELECT tl.* FROM public.tier_limits tl
    JOIN public.profiles p ON tl.tier = (public.get_current_user_tier_limit()).tier WHERE p.id = auth.uid()
  )
  SELECT jsonb_build_object(
    'tier', ct.tier, 'label', ct.display_name,
    'limits', jsonb_build_object(
      'maxDataRooms', ct.max_data_rooms, 'maxDocuments', ct.max_decks,
      'maxDocumentsPerRoom', ct.max_decks_per_room, 'storageLimitBytes', ct.storage_limit_bytes,
      'maxFileSizeBytes', ct.max_file_size_bytes,
      'maxViewableDocumentSizeBytes', ct.max_viewable_document_size_bytes,
      'maxDocumentPages', ct.max_document_pages,
      'analyticsRetentionDays', ct.analytics_retention_days,
      'aiCreditsPerDay', ct.ai_credits_per_day, 'plannedTeamMembers', ct.planned_team_members
    ),
    'storageUsedBytes', COALESCE((SELECT SUM(d.file_size) FROM public.decks d WHERE d.user_id = auth.uid() AND d.status <> 'DELETED'), 0),
    'features', COALESCE((
      SELECT jsonb_agg(feature.key ORDER BY feature.display_order)
      FROM public.billing_tier_features tf
      JOIN public.billing_feature_catalog feature ON feature.key = tf.feature_key
      WHERE tf.tier = ct.tier AND tf.included AND feature.availability = 'live'
    ), '[]'::jsonb)
  ) FROM current_tier ct;
$$;

CREATE OR REPLACE FUNCTION public.create_data_room_folder(
    p_room_id uuid,
    p_name text,
    p_color text,
    p_tag_ids uuid[] DEFAULT '{}'::uuid[]
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
    v_room record;
    v_folder record;
    v_user_tier text;
    v_clean_name text := btrim(p_name);
    v_clean_color text := COALESCE(NULLIF(btrim(p_color), ''), 'slate');
    v_tag_ids uuid[] := ARRAY(
        SELECT DISTINCT unnest(COALESCE(p_tag_ids, '{}'::uuid[]))
    );
    v_folder_count integer := 0;
    v_next_position text;
    v_inserted_tag_count integer := 0;
BEGIN
    SELECT * INTO v_room
    FROM public.data_rooms
    WHERE id = p_room_id
    FOR UPDATE;

    IF NOT FOUND OR v_room.user_id <> auth.uid() THEN
        RAISE EXCEPTION 'Unauthorized';
    END IF;

    IF char_length(v_clean_name) = 0 THEN
        RAISE EXCEPTION 'Folder name cannot be empty.';
    ELSIF char_length(v_clean_name) > 50 THEN
        RAISE EXCEPTION 'Folder name must be 50 characters or less.';
    END IF;

    SELECT COALESCE(public.effective_tier_for_user(auth.uid()), 'FREE')
    INTO v_user_tier;

    SELECT count(*)::integer
    INTO v_folder_count
    FROM public.data_room_folders
    WHERE data_room_id = p_room_id;

    IF v_user_tier = 'FREE' AND v_folder_count >= 1 THEN
        RAISE EXCEPTION 'Free plans allow up to 1 folder per room.';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM public.data_room_folders
        WHERE data_room_id = p_room_id
          AND lower(btrim(name)) = lower(v_clean_name)
    ) THEN
        RAISE EXCEPTION 'A folder with that name already exists in this room.';
    END IF;

    SELECT lpad((COALESCE(MAX(position::bigint), 0) + 1)::text, 8, '0')
    INTO v_next_position
    FROM public.data_room_folders
    WHERE data_room_id = p_room_id;

    INSERT INTO public.data_room_folders (
        data_room_id,
        name,
        color,
        position,
        created_by,
        updated_by
    ) VALUES (
        p_room_id,
        v_clean_name,
        v_clean_color,
        v_next_position,
        auth.uid(),
        NULL
    )
    RETURNING * INTO v_folder;

    IF cardinality(v_tag_ids) > 0 THEN
        WITH inserted_tags AS (
            INSERT INTO public.data_room_folder_tags (folder_id, tag_id)
            SELECT v_folder.id, tag.id
            FROM public.global_tags tag
            WHERE tag.user_id = v_room.user_id
              AND tag.deleted_at IS NULL
              AND tag.id = ANY(v_tag_ids)
            RETURNING tag_id
        )
        SELECT count(*)::integer INTO v_inserted_tag_count FROM inserted_tags;

        IF v_inserted_tag_count <> cardinality(v_tag_ids) THEN
            RAISE EXCEPTION 'One or more tags were not found.';
        END IF;
    END IF;

    RETURN jsonb_build_object(
        'id', v_folder.id,
        'data_room_id', v_folder.data_room_id,
        'name', v_folder.name,
        'color', v_folder.color,
        'position', v_folder.position,
        'created_by', v_folder.created_by,
        'updated_by', v_folder.updated_by,
        'created_at', v_folder.created_at,
        'updated_at', v_folder.updated_at,
        'tags', COALESCE(
            (
                SELECT jsonb_agg(
                    jsonb_build_object(
                        'id', tag.id,
                        'name', tag.name,
                        'color', tag.color,
                        'created_at', tag.created_at,
                        'updated_at', tag.updated_at,
                        'deleted_at', tag.deleted_at
                    )
                    ORDER BY tag.name
                )
                FROM public.data_room_folder_tags folder_tag
                JOIN public.global_tags tag ON tag.id = folder_tag.tag_id
                WHERE folder_tag.folder_id = v_folder.id
            ),
            '[]'::jsonb
        )
    );
END;
$$;

CREATE OR REPLACE FUNCTION public.get_deck_payload(
  p_handle TEXT,
  p_slug_or_alias TEXT,
  p_password TEXT DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE v_deck RECORD; v_storage_path TEXT; v_allow_download BOOLEAN; v_watermark_enabled BOOLEAN;
BEGIN
  SELECT d.*, resolved.link_id, dl.link_name, dl.link_alias, dl.is_primary INTO v_deck
  FROM public.resolve_public_deck_link(p_handle, p_slug_or_alias) resolved
  JOIN public.decks d ON d.id = resolved.deck_id
  JOIN public.deck_links dl ON dl.id = resolved.link_id
  WHERE d.status = 'PROCESSED';
  IF NOT FOUND THEN RAISE EXCEPTION 'Unauthorized';
  ELSIF COALESCE(auth.uid(), '00000000-0000-0000-0000-000000000000'::uuid) <> v_deck.user_id
    AND v_deck.require_password
    AND NOT public.check_deck_password(p_handle, p_slug_or_alias, p_password) THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  SELECT v_deck.allow_download AND public.has_live_feature_for_user(v_deck.user_id, 'deck_downloads'),
         v_deck.watermark_enabled AND public.has_live_feature_for_user(v_deck.user_id, 'deck_watermarking')
    INTO v_allow_download, v_watermark_enabled
  FROM public.profiles p WHERE p.id = v_deck.user_id;
  v_storage_path := regexp_replace(v_deck.file_url, '^.*/storage/v1/object/(public|sign|authenticated)/decks/', '');
  RETURN jsonb_build_object(
    'id', v_deck.id, 'storage_path', v_storage_path, 'file_url', v_deck.file_url,
    'pages', v_deck.pages, 'title', v_deck.title, 'file_type', v_deck.file_type,
    'allow_download', COALESCE(v_allow_download, FALSE),
    'watermark_enabled', COALESCE(v_watermark_enabled, FALSE),
    'watermark_text', CASE WHEN v_watermark_enabled THEN v_deck.watermark_text ELSE NULL END,
    'watermark_status', CASE WHEN v_watermark_enabled THEN v_deck.watermark_status ELSE 'disabled' END,
    'deck_link_id', v_deck.link_id, 'deck_link_name', v_deck.link_name,
    'deck_link_alias', v_deck.link_alias, 'deck_link_is_primary', v_deck.is_primary
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.get_data_room_payload(
  p_handle TEXT, p_slug TEXT, p_password TEXT
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE v_room RECORD; v_documents jsonb;
BEGIN
  SELECT dr.* INTO v_room FROM public.data_rooms dr JOIN public.profiles p ON p.id = dr.user_id
  WHERE p.handle = p_handle AND dr.slug = p_slug AND (dr.expires_at IS NULL OR dr.expires_at > NOW());
  IF NOT FOUND THEN RAISE EXCEPTION 'Unauthorized'; END IF;
  IF COALESCE(auth.uid(), '00000000-0000-0000-0000-000000000000'::uuid) <> v_room.user_id AND NOT v_room.is_public THEN RAISE EXCEPTION 'Unauthorized'; END IF;
  IF COALESCE(auth.uid(), '00000000-0000-0000-0000-000000000000'::uuid) <> v_room.user_id
    AND v_room.require_password AND NOT public.check_data_room_password(p_handle, p_slug, p_password) THEN
    RAISE EXCEPTION 'Unauthorized'; END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', d.id, 'data_room_id', v_room.id, 'title', d.title, 'slug', d.slug, 'description', d.description,
    'status', d.status, 'file_type', d.file_type, 'display_mode', d.display_mode, 'file_url', d.file_url,
    'folder_id', drd.folder_id, 'folder_name', drf.name,
    'storage_path', regexp_replace(d.file_url, '^.*/storage/v1/object/(public|sign|authenticated)/decks/', ''),
    'pages', d.pages,
    'allow_download', (d.allow_download AND public.has_live_feature_for_user(d.user_id, 'deck_downloads')),
    'watermark_enabled', (d.watermark_enabled AND public.has_live_feature_for_user(d.user_id, 'deck_watermarking')),
    'watermark_text', CASE WHEN d.watermark_enabled AND public.has_live_feature_for_user(d.user_id, 'deck_watermarking') THEN d.watermark_text ELSE NULL END,
    'watermark_status', CASE WHEN d.watermark_enabled AND public.has_live_feature_for_user(d.user_id, 'deck_watermarking') THEN d.watermark_status ELSE 'disabled' END
  ) ORDER BY drd.display_order ASC), '[]'::jsonb) INTO v_documents
  FROM public.data_room_documents drd
  JOIN public.decks d ON d.id = drd.deck_id
  JOIN public.profiles owner_profile ON owner_profile.id = d.user_id
  LEFT JOIN public.data_room_folders drf ON drf.id = drd.folder_id
  WHERE drd.data_room_id = v_room.id
    AND d.status = 'PROCESSED';
  RETURN v_documents;
END;
$$;

CREATE OR REPLACE FUNCTION public.purge_expired_deck_download_events()
RETURNS BIGINT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE v_deleted BIGINT;
BEGIN
  DELETE FROM public.deck_download_events event
  WHERE EXISTS (
    SELECT 1
    FROM public.profiles profile
    JOIN public.tier_limits limits ON limits.tier = public.effective_tier_for_user(profile.id)
    WHERE profile.id = event.owner_user_id
      AND limits.analytics_retention_days <> -1
      AND event.downloaded_at < NOW() - make_interval(days => limits.analytics_retention_days)
  ) AND NOT EXISTS (
    -- Keep the retention promised for downloads recorded during a grant.
    SELECT 1
    FROM public.premium_access_grants grant_history
    JOIN public.tier_limits limits ON limits.tier = grant_history.tier
    WHERE grant_history.user_id = event.owner_user_id
      AND event.downloaded_at >= grant_history.granted_at
      AND event.downloaded_at < LEAST(
        COALESCE(grant_history.ended_at, 'infinity'::timestamptz),
        COALESCE(grant_history.expires_at, 'infinity'::timestamptz)
      )
      AND (limits.analytics_retention_days = -1
        OR event.downloaded_at >= NOW() - make_interval(days => limits.analytics_retention_days))
  ) OR (
    NOT EXISTS (SELECT 1 FROM public.profiles profile WHERE profile.id = event.owner_user_id)
    AND event.downloaded_at < NOW() - INTERVAL '30 days'
  );
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  RETURN v_deleted;
END;
$$;

-- Retained rows past the current plan's window stay hidden on every read path.
CREATE FUNCTION public.get_current_download_analytics_cutoff()
RETURNS timestamptz LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT CASE WHEN limits.analytics_retention_days = -1 THEN '-infinity'::timestamptz
    ELSE now() - make_interval(days => limits.analytics_retention_days) END
  FROM public.get_current_user_tier_limit() limits;
$$;

REVOKE ALL ON FUNCTION public.get_current_download_analytics_cutoff() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_current_download_analytics_cutoff() TO authenticated;

ALTER POLICY "Owners can view deck download events" ON public.deck_download_events
  TO authenticated USING (
    downloaded_at >= (SELECT public.get_current_download_analytics_cutoff())
    AND (
      EXISTS (SELECT 1 FROM public.decks d
        WHERE d.id = deck_download_events.deck_id AND d.user_id = auth.uid())
      OR EXISTS (SELECT 1 FROM public.data_rooms dr
        WHERE dr.id = deck_download_events.data_room_id AND dr.user_id = auth.uid())
    )
  );

CREATE OR REPLACE FUNCTION public.get_deck_download_analytics(p_deck_id UUID, p_limit INTEGER DEFAULT 100)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE v_result JSONB; v_limit INTEGER := LEAST(GREATEST(COALESCE(p_limit, 100), 1), 250);
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.decks WHERE id = p_deck_id AND user_id = auth.uid()) THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  WITH events AS (
    SELECT * FROM public.deck_download_events WHERE deck_id = p_deck_id
      AND downloaded_at >= (SELECT public.get_current_download_analytics_cutoff())
  ), summary AS (
    SELECT count(*)::int AS total_downloads,
      count(DISTINCT visitor_id)::int AS unique_downloaders,
      count(*) FILTER (WHERE source_type = 'deck_link')::int AS direct_link_downloads,
      count(*) FILTER (WHERE source_type = 'data_room')::int AS data_room_downloads
    FROM events
  ), links AS (
    SELECT e.deck_link_id AS link_id,
      COALESCE(dl.link_name, e.deck_link_name_snapshot, 'Deleted link') AS link_name,
      COALESCE(dl.link_alias, e.deck_link_alias_snapshot) AS link_alias,
      COALESCE(dl.is_primary, e.deck_link_is_primary_snapshot, FALSE) AS is_primary,
      COALESCE(dl.is_enabled, FALSE) AS is_enabled,
      count(*)::int AS total_downloads,
      count(DISTINCT e.visitor_id)::int AS unique_downloaders,
      max(e.downloaded_at) AS latest_download_at
    FROM events e
    LEFT JOIN public.deck_links dl ON dl.id = e.deck_link_id
    WHERE e.source_type = 'deck_link'
    GROUP BY e.deck_link_id, dl.link_name, dl.link_alias, dl.is_primary, dl.is_enabled,
      e.deck_link_name_snapshot, e.deck_link_alias_snapshot, e.deck_link_is_primary_snapshot
  ), rooms AS (
    SELECT e.data_room_id,
      COALESCE(
        max(dr.name),
        (array_agg(e.data_room_name_snapshot ORDER BY e.downloaded_at DESC)
          FILTER (WHERE e.data_room_name_snapshot IS NOT NULL))[1],
        'Deleted data room'
      ) AS room_name,
      count(*)::int AS total_downloads, count(DISTINCT e.visitor_id)::int AS unique_downloaders,
      max(e.downloaded_at) AS latest_download_at
    FROM events e LEFT JOIN public.data_rooms dr ON dr.id = e.data_room_id
    WHERE e.source_type = 'data_room'
    GROUP BY e.data_room_id
  ), downloaders AS (
    SELECT visitor_id, max(viewer_email) FILTER (WHERE viewer_email IS NOT NULL) AS viewer_email,
      count(*)::int AS total_downloads, max(downloaded_at) AS latest_download_at
    FROM events GROUP BY visitor_id
    ORDER BY total_downloads DESC, latest_download_at DESC
    LIMIT v_limit
  )
  SELECT jsonb_build_object(
    'total_downloads', (SELECT total_downloads FROM summary),
    'unique_downloaders', (SELECT unique_downloaders FROM summary),
    'direct_link_downloads', (SELECT direct_link_downloads FROM summary),
    'data_room_downloads', (SELECT data_room_downloads FROM summary),
    'links', COALESCE((SELECT jsonb_agg(to_jsonb(links) ORDER BY total_downloads DESC, latest_download_at DESC) FROM links), '[]'::jsonb),
    'data_rooms', COALESCE((SELECT jsonb_agg(to_jsonb(rooms) ORDER BY total_downloads DESC, latest_download_at DESC) FROM rooms), '[]'::jsonb),
    'downloaders', COALESCE((SELECT jsonb_agg(to_jsonb(downloaders) ORDER BY total_downloads DESC, latest_download_at DESC) FROM downloaders), '[]'::jsonb),
    'downloaders_truncated', (SELECT unique_downloaders > v_limit FROM summary)
  ) INTO v_result;
  RETURN v_result;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_data_room_download_analytics(
  p_data_room_id UUID,
  p_limit INTEGER DEFAULT 100,
  p_offset INTEGER DEFAULT 0
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_result JSONB;
  v_limit INTEGER := LEAST(GREATEST(COALESCE(p_limit, 100), 1), 100);
  v_offset INTEGER := GREATEST(COALESCE(p_offset, 0), 0);
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.data_rooms WHERE id = p_data_room_id AND user_id = auth.uid()) THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  WITH events AS (
    SELECT * FROM public.deck_download_events WHERE data_room_id = p_data_room_id
      AND downloaded_at >= (SELECT public.get_current_download_analytics_cutoff())
  ), room_documents AS (
    SELECT deck_id FROM public.data_room_documents WHERE data_room_id = p_data_room_id
  ), summary AS (
    SELECT count(*)::int AS total_downloads, count(DISTINCT visitor_id)::int AS unique_downloaders FROM events
  ), documents AS (
    SELECT COALESCE(rd.deck_id, e.deck_id) AS deck_id,
      COALESCE(
        max(d.title),
        (array_agg(e.deck_title_snapshot ORDER BY e.downloaded_at DESC)
          FILTER (WHERE e.deck_title_snapshot IS NOT NULL))[1],
        'Deleted deck'
      ) AS title,
      count(e.id)::int AS total_downloads,
      count(DISTINCT e.visitor_id)::int AS unique_downloaders,
      max(e.downloaded_at) AS latest_download_at
    FROM room_documents rd
    FULL OUTER JOIN events e ON e.deck_id = rd.deck_id
    LEFT JOIN public.decks d ON d.id = COALESCE(rd.deck_id, e.deck_id)
    GROUP BY COALESCE(rd.deck_id, e.deck_id)
  ), downloader_summaries AS (
    SELECT visitor_id,
      max(viewer_email) FILTER (WHERE viewer_email IS NOT NULL) AS viewer_email,
      count(*)::int AS total_downloads,
      max(downloaded_at) AS latest_download_at
    FROM events
    GROUP BY visitor_id
  ), paged_downloaders AS (
    SELECT * FROM downloader_summaries
    ORDER BY total_downloads DESC, latest_download_at DESC, visitor_id ASC
    LIMIT v_limit OFFSET v_offset
  ), downloader_document_summaries AS (
    SELECT e.visitor_id, e.deck_id,
      COALESCE(
        max(d.title),
        (array_agg(e.deck_title_snapshot ORDER BY e.downloaded_at DESC)
          FILTER (WHERE e.deck_title_snapshot IS NOT NULL))[1],
        'Deleted deck'
      ) AS title,
      count(*)::int AS total_downloads, 1::int AS unique_downloaders,
      max(e.downloaded_at) AS latest_download_at
    FROM events e
    JOIN paged_downloaders pd ON pd.visitor_id = e.visitor_id
    LEFT JOIN public.decks d ON d.id = e.deck_id
    GROUP BY e.visitor_id, e.deck_id
  ), downloader_documents AS (
    SELECT visitor_id,
      jsonb_agg(jsonb_build_object(
        'deck_id', deck_id, 'title', title, 'total_downloads', total_downloads,
        'unique_downloaders', unique_downloaders, 'latest_download_at', latest_download_at
      ) ORDER BY total_downloads DESC, latest_download_at DESC, deck_id ASC) AS downloaded_documents
    FROM downloader_document_summaries
    GROUP BY visitor_id
  ), downloaders AS (
    SELECT pd.visitor_id, pd.viewer_email, pd.total_downloads, pd.latest_download_at,
      COALESCE(dd.downloaded_documents, '[]'::jsonb) AS downloaded_documents
    FROM paged_downloaders pd
    LEFT JOIN downloader_documents dd ON dd.visitor_id = pd.visitor_id
  )
  SELECT jsonb_build_object(
    'total_downloads', (SELECT total_downloads FROM summary),
    'unique_downloaders', (SELECT unique_downloaders FROM summary),
    'documents', COALESCE((SELECT jsonb_agg(to_jsonb(documents) ORDER BY total_downloads DESC, latest_download_at DESC, deck_id ASC) FROM documents), '[]'::jsonb),
    'downloaders', COALESCE((SELECT jsonb_agg(to_jsonb(downloaders) ORDER BY total_downloads DESC, latest_download_at DESC, visitor_id ASC) FROM downloaders), '[]'::jsonb),
    'downloaders_truncated', (SELECT unique_downloaders > v_offset + v_limit FROM summary)
  ) INTO v_result;
  RETURN v_result;
END;
$$;

NOTIFY pgrst, 'reload schema';
