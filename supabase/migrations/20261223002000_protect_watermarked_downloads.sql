-- A plan change must not turn a protected download into an original-file download.
CREATE FUNCTION public.has_shared_deck_download_access(p_owner uuid, p_watermark_enabled boolean)
RETURNS boolean LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT public.has_live_feature_for_user(p_owner, 'deck_downloads')
    AND (p_watermark_enabled IS FALSE
      OR public.has_live_feature_for_user(p_owner, 'deck_watermarking'));
$$;

REVOKE ALL ON FUNCTION public.has_shared_deck_download_access(uuid, boolean) FROM PUBLIC, anon, authenticated;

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
    d.allow_download AND public.has_shared_deck_download_access(d.user_id, d.watermark_enabled)
  FROM public.resolve_public_deck_link(p_handle, p_slug_or_alias) resolved
  JOIN public.decks d ON d.id = resolved.deck_id;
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

  SELECT v_deck.allow_download AND public.has_shared_deck_download_access(v_deck.user_id, v_deck.watermark_enabled),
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
    'allow_download', (d.allow_download AND public.has_shared_deck_download_access(d.user_id, d.watermark_enabled)),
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

NOTIFY pgrst, 'reload schema';
