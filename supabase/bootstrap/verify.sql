DO $$
BEGIN
  IF to_regclass('public.decks') IS NULL THEN
    RAISE EXCEPTION 'Missing table: public.decks';
  END IF;

  IF to_regclass('public.branding') IS NULL THEN
    RAISE EXCEPTION 'Missing table: public.branding';
  END IF;

  IF to_regclass('public.data_rooms') IS NULL THEN
    RAISE EXCEPTION 'Missing table: public.data_rooms';
  END IF;

  IF to_regclass('public.deck_stats') IS NULL THEN
    RAISE EXCEPTION 'Missing table: public.deck_stats';
  END IF;

  IF to_regclass('public.deck_page_views') IS NULL THEN
    RAISE EXCEPTION 'Missing table: public.deck_page_views';
  END IF;

  IF to_regclass('public.admin_emails') IS NULL THEN
    RAISE EXCEPTION 'Missing table: public.admin_emails';
  END IF;

  IF to_regclass('public.global_tags') IS NULL THEN
    RAISE EXCEPTION 'Missing table: public.global_tags';
  END IF;

  IF to_regclass('public.global_tag_aliases') IS NULL THEN
    RAISE EXCEPTION 'Missing table: public.global_tag_aliases';
  END IF;

  IF to_regclass('public.deck_links') IS NULL THEN
    RAISE EXCEPTION 'Missing table: public.deck_links';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'deck_links'
      AND column_name = 'link_name'
  ) THEN
    RAISE EXCEPTION 'Missing column: public.deck_links.link_name';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'deck_links'
      AND column_name = 'link_alias'
  ) THEN
    RAISE EXCEPTION 'Missing column: public.deck_links.link_alias';
  END IF;

  IF to_regprocedure('public.get_decks_public(text,text)') IS NULL THEN
    RAISE EXCEPTION 'Missing function: public.get_decks_public(text,text)';
  END IF;

  IF to_regprocedure('public.check_deck_password(text,text,text)') IS NULL THEN
    RAISE EXCEPTION 'Missing function: public.check_deck_password(text,text,text)';
  END IF;

  IF to_regprocedure('public.get_deck_payload(text,text,text)') IS NULL THEN
    RAISE EXCEPTION 'Missing function: public.get_deck_payload(text,text,text)';
  END IF;

  IF to_regprocedure('public.resolve_public_deck_link(text,text)') IS NULL THEN
    RAISE EXCEPTION 'Missing function: public.resolve_public_deck_link(text,text)';
  END IF;

  IF to_regprocedure('public.enforce_deck_link_alias_workspace_collision()') IS NULL THEN
    RAISE EXCEPTION 'Missing function: public.enforce_deck_link_alias_workspace_collision()';
  END IF;

  IF to_regprocedure('public.enforce_deck_slug_workspace_collision()') IS NULL THEN
    RAISE EXCEPTION 'Missing function: public.enforce_deck_slug_workspace_collision()';
  END IF;

  IF to_regprocedure('public.get_owner_thumbnails()') IS NULL THEN
    RAISE EXCEPTION 'Missing function: public.get_owner_thumbnails()';
  END IF;

  IF to_regprocedure('public.cleanup_signup_throttle()') IS NULL THEN
    RAISE EXCEPTION 'Missing function: public.cleanup_signup_throttle()';
  END IF;

  IF to_regprocedure('public.enforce_deck_creation_limit()') IS NULL THEN
    RAISE EXCEPTION 'Missing function: public.enforce_deck_creation_limit()';
  END IF;

  IF to_regprocedure('public.enforce_data_room_capacity()') IS NULL THEN
    RAISE EXCEPTION 'Missing function: public.enforce_data_room_capacity()';
  END IF;

  IF to_regprocedure('public.is_admin(uuid)') IS NULL THEN
    RAISE EXCEPTION 'Missing function: public.is_admin(uuid)';
  END IF;

  IF to_regprocedure('public.sync_deck_public_compatibility_trigger()') IS NULL THEN
    RAISE EXCEPTION 'Missing function: public.sync_deck_public_compatibility_trigger()';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_trigger t
    JOIN pg_class c ON c.oid = t.tgrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relname = 'deck_links'
      AND t.tgname = 'tr_sync_deck_public_compatibility'
      AND NOT t.tgisinternal
  ) THEN
    RAISE EXCEPTION 'Missing trigger on public.deck_links: tr_sync_deck_public_compatibility';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'global_tags'
      AND policyname = 'Users can read global tags'
  ) THEN
    RAISE EXCEPTION 'Missing policy on public.global_tags: Users can read global tags';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'global_tags'
      AND policyname = 'Users can insert global tags'
  ) THEN
    RAISE EXCEPTION 'Missing policy on public.global_tags: Users can insert global tags';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'global_tags'
      AND policyname = 'Users can update global tags'
  ) THEN
    RAISE EXCEPTION 'Missing policy on public.global_tags: Users can update global tags';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'global_tags'
      AND policyname = 'Users can delete global tags'
  ) THEN
    RAISE EXCEPTION 'Missing policy on public.global_tags: Users can delete global tags';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'global_tag_aliases'
      AND policyname = 'Users can read global tag aliases'
  ) THEN
    RAISE EXCEPTION 'Missing policy on public.global_tag_aliases: Users can read global tag aliases';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'global_tag_aliases'
      AND policyname = 'Users can insert global tag aliases'
  ) THEN
    RAISE EXCEPTION 'Missing policy on public.global_tag_aliases: Users can insert global tag aliases';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'global_tag_aliases'
      AND policyname = 'Users can update global tag aliases'
  ) THEN
    RAISE EXCEPTION 'Missing policy on public.global_tag_aliases: Users can update global tag aliases';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'global_tag_aliases'
      AND policyname = 'Users can delete global tag aliases'
  ) THEN
    RAISE EXCEPTION 'Missing policy on public.global_tag_aliases: Users can delete global tag aliases';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM storage.buckets
    WHERE id = 'decks'
      AND name = 'decks'
      AND public = false
  ) THEN
    RAISE EXCEPTION 'Missing or incorrect storage bucket: decks';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM storage.buckets
    WHERE id = 'assets'
      AND name = 'assets'
      AND public = true
  ) THEN
    RAISE EXCEPTION 'Missing or incorrect storage bucket: assets';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_policies
    WHERE schemaname = 'storage'
      AND tablename = 'objects'
      AND policyname = 'Authenticated users can upload to their own decks folder'
  ) THEN
    RAISE EXCEPTION 'Missing storage policy: Authenticated users can upload to their own decks folder';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_policies
    WHERE schemaname = 'storage'
      AND tablename = 'objects'
      AND policyname = 'Authenticated users can update their own deck files'
  ) THEN
    RAISE EXCEPTION 'Missing storage policy: Authenticated users can update their own deck files';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_policies
    WHERE schemaname = 'storage'
      AND tablename = 'objects'
      AND policyname = 'Authenticated users can delete their own deck files'
  ) THEN
    RAISE EXCEPTION 'Missing storage policy: Authenticated users can delete their own deck files';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_policies
    WHERE schemaname = 'storage'
      AND tablename = 'objects'
      AND policyname = 'Owners can read their own deck files'
  ) THEN
    RAISE EXCEPTION 'Missing storage policy: Owners can read their own deck files';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_policies
    WHERE schemaname = 'storage'
      AND tablename = 'objects'
      AND policyname = 'Authenticated users can upload to their own assets folder'
  ) THEN
    RAISE EXCEPTION 'Missing storage policy: Authenticated users can upload to their own assets folder';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_policies
    WHERE schemaname = 'storage'
      AND tablename = 'objects'
      AND policyname = 'Authenticated users can update their own asset files'
  ) THEN
    RAISE EXCEPTION 'Missing storage policy: Authenticated users can update their own asset files';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_policies
    WHERE schemaname = 'storage'
      AND tablename = 'objects'
      AND policyname = 'Authenticated users can delete their own asset files'
  ) THEN
    RAISE EXCEPTION 'Missing storage policy: Authenticated users can delete their own asset files';
  END IF;
END $$;

DO $$
DECLARE
  signature text;
BEGIN
  FOREACH signature IN ARRAY ARRAY[
    'public.get_deck_list_analytics(uuid[])',
    'public.get_user_daily_metrics(uuid,integer)',
    'public.get_user_total_stats(uuid)',
    'public.get_data_room_analytics_bundle(uuid)',
    'public.get_data_room_analytics_bundle(uuid,text)',
    'public.reorder_data_room_documents(uuid,uuid[])'
  ] LOOP
    IF to_regprocedure(signature) IS NULL THEN
      RAISE EXCEPTION 'Missing required RPC %', signature;
    END IF;
  END LOOP;
END $$;
