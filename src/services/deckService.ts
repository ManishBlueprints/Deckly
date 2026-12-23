import * as Sentry from "@sentry/react";
import { captureAccessSettings } from "./featureAnalytics";
import { supabase } from "./supabase.ts";
import { deckBrandingService } from "./deckBrandingService.ts";
import { deckLibraryService } from "./deckLibraryService.ts";
import { deckStorageService } from "./deckStorageService.ts";
import {
  getDeckSession,
  getRequiredDeckUserId,
  extractStoragePath,
} from "./deckService.shared.ts";
import {
  BrandingSettings,
  Deck,
  DeckWithAnalytics,
  LibraryTag,
  SavedDeck,
  SlidePage,
} from "../types";
import { globalTagService } from "./globalTagService.ts";
import { withRetry } from "../utils/resilience.ts";
import { storageService } from "./storageService.ts";
import { productAnalytics } from "./productAnalytics.ts";

const normalizeLibraryTag = (tag: LibraryTag | null | undefined): LibraryTag | null => {
  if (!tag) return null;

  return {
    ...tag,
    deleted_at: tag.deleted_at ?? null,
  };
};

const hydrateSignedDeckUrls = async (decks: Deck[]): Promise<Deck[]> => {
  const pathsToSign = new Set<string>();

  decks.forEach((deck) => {
    const mainPath = extractStoragePath(deck.file_url, "decks");
    if (mainPath) pathsToSign.add(mainPath);

    deck.pages?.forEach((page) => {
      const imagePath = extractStoragePath(page.image_url, "decks");
      if (imagePath) pathsToSign.add(imagePath);
    });
  });

  if (pathsToSign.size === 0) {
    return decks;
  }

  const { data: signedData, error: signError } = await storageService.createSignedUrls(
    "decks",
    Array.from(pathsToSign),
    3600,
  );

  if (signError || !signedData) {
    return decks;
  }

  const signedUrlMap = new Map<string, string>();
  signedData.forEach((item) => {
    if (item.path && item.signedUrl) {
      signedUrlMap.set(item.path, item.signedUrl);
    }
  });

  return decks.map((deck) => {
    const mainPath = extractStoragePath(deck.file_url, "decks");
    const signedFileUrl = mainPath ? signedUrlMap.get(mainPath) : null;

    return {
      ...deck,
      file_url: signedFileUrl ?? deck.file_url,
      pages: deck.pages?.map((page) => {
        const imagePath = extractStoragePath(page.image_url, "decks");
        const signedImageUrl = imagePath ? signedUrlMap.get(imagePath) : null;
        return signedImageUrl ? { ...page, image_url: signedImageUrl } : page;
      }) ?? [],
    };
  });
};

const hydrateSignedDeckThumbnails = async (decks: Deck[]): Promise<Deck[]> => {
  const thumbnailPaths = new Set<string>();

  decks.forEach((deck) => {
    const thumbnailPath = extractStoragePath(deck.thumbnail_url ?? deck.pages?.[0]?.image_url, "decks");
    if (thumbnailPath) thumbnailPaths.add(thumbnailPath);
  });

  if (thumbnailPaths.size === 0) return decks;

  const { data: signedData, error: signError } = await storageService.createSignedUrls(
    "decks",
    Array.from(thumbnailPaths),
    3600,
  );

  if (signError || !signedData) return decks;

  const signedUrlMap = new Map<string, string>();
  signedData.forEach((item) => {
    if (item.path && item.signedUrl) signedUrlMap.set(item.path, item.signedUrl);
  });

  return decks.map((deck) => {
    const firstPage = deck.pages?.[0];
    const thumbnailPath = extractStoragePath(deck.thumbnail_url ?? firstPage?.image_url, "decks");
    const signedThumbnailUrl = thumbnailPath
      ? signedUrlMap.get(thumbnailPath)
      : null;

    if (!signedThumbnailUrl) return deck;
    return { ...deck, thumbnail_url: signedThumbnailUrl };
  });
};

const deckCrudService = {
  async getAllDecks(providedUserId?: string): Promise<Deck[]> {
    return withRetry(async () => {
      const userId = providedUserId || (await getDeckSession())?.user.id;
      if (!userId) return [];

      const { data, error } = await supabase
        .from("decks")
        .select("*")
        .eq("user_id", userId)
        .neq("status", "DELETED")
        .order("display_order", { ascending: true });

      if (error) throw error;
      return hydrateSignedDeckThumbnails(data as Deck[]);
    });
  },

  async getDecksByIds(
    deckIds: string[],
    providedUserId?: string,
  ): Promise<Deck[]> {
    return withRetry(async () => {
      const userId = providedUserId || (await getDeckSession())?.user.id;
      if (!userId || deckIds.length === 0) return [];

      const { data, error } = await supabase
        .from("decks")
        .select("*")
        .eq("user_id", userId)
        .neq("status", "DELETED")
        .in("id", deckIds);

      if (error) throw error;
      return hydrateSignedDeckUrls(data as Deck[]);
    });
  },

  async getDeckById(id: string, providedUserId?: string): Promise<Deck> {
    const userId = await getRequiredDeckUserId(providedUserId);

    const { data, error } = await supabase
      .from("decks")
      .select("*")
      .eq("id", id)
      .eq("user_id", userId)
      .neq("status", "DELETED")
      .single();

    if (error) throw error;
    const [deck] = await hydrateSignedDeckUrls([data as Deck]);
    return deck;
  },

  async uploadDeck(file: File, deckData: Partial<Deck>): Promise<Deck> {
    const lastDotIndex = file.name.lastIndexOf(".");
    const baseName = lastDotIndex > 0 ? file.name.slice(0, lastDotIndex) : file.name;
    const normalizedSlug =
      deckData.slug ||
      baseName
        .toLowerCase()
        .replace(/[^a-z0-9]/g, "-")
        .replace(/-+/g, "-")
        .replace(/^-+|-+$/g, "") ||
      "untitled";
    const { userId, publicUrl } = await deckStorageService.uploadDeckFile(
      file,
      normalizedSlug,
    );

    const { data: deckRecord, error: deckError } = await supabase
      .from("decks")
      .insert([
        {
          ...deckData,
          file_url: publicUrl,
          status: "PENDING",
          user_id: userId,
        },
      ])
      .select()
      .single();

    if (deckError) throw deckError;
    return deckRecord as Deck;
  },

  async deleteDeck(
    id: string,
    _fileUrl: string,
    _slug: string,
    providedUserId?: string,
  ): Promise<{
    dbDeleted: boolean;
    assetsDeleted: boolean;
    deletionPending?: boolean;
    cleanupError?: Error;
  }> {
    const userId = await getRequiredDeckUserId(providedUserId);
    const { data: targetDeck, error: targetDeckError } = await supabase
      .from("decks")
      .select("user_id, status")
      .eq("id", id)
      .maybeSingle();

    if (targetDeckError) throw targetDeckError;
    if (!targetDeck || targetDeck.user_id !== userId) {
      throw new Error("Deck not found.");
    }

    const { error: markDeletingError } = await supabase
      .from("decks")
      .update({ status: "DELETED", updated_at: new Date().toISOString() })
      .eq("id", id)
      .eq("user_id", userId);

    if (markDeletingError) throw markDeletingError;

    try {
      const processingCancellation = await supabase.functions.invoke("document-processing", {
        body: { action: "delete-deck-artifacts", deckId: id },
      });
      if (processingCancellation?.error) throw processingCancellation.error;
      if (
        !processingCancellation?.data
        || typeof processingCancellation.data !== "object"
        || typeof processingCancellation.data.artifactsDeleted !== "number"
      ) {
        throw new Error("Deck artifact cleanup returned an invalid response.");
      }
    } catch (err) {
      if (targetDeck.status !== "DELETED") {
        const { error: restoreError } = await supabase
          .from("decks")
          .update({ status: targetDeck.status, updated_at: new Date().toISOString() })
          .eq("id", id)
          .eq("user_id", userId);
        if (restoreError) {
          console.error("Failed to restore deck status after cleanup failure.", {
            deckId: id,
            restoreError,
          });
        }
      }
      console.error("Deck storage cleanup failed; deletion can be retried.", {
        deckId: id,
        userId,
        cleanupError: err,
      });
      throw err instanceof Error
        ? err
        : new Error("Unable to remove deck storage assets. The deck was not deleted.");
    }

    try {
      await withRetry(async () => {
        const { error } = await supabase
          .from("decks")
          .delete()
          .eq("id", id)
          .eq("user_id", userId);

        if (error) throw error;
      });
    } catch (err) {
      const cleanupError =
        err instanceof Error ? err : new Error("Unable to finalize deck deletion.");
      console.error("Deck storage was removed; the deck remains hidden pending deletion retry.", {
        deckId: id,
        fileUrl: _fileUrl,
        slug: _slug,
        userId,
        cleanupError,
      });
      return {
        dbDeleted: false,
        assetsDeleted: true,
        deletionPending: true,
        cleanupError,
      };
    }

    productAnalytics.capture("deck_deleted", {
      workspace_id: userId,
      source_surface: "content_library",
      deck_id: id,
      event_id: `deck:${id}:deleted`,
    });
    return { dbDeleted: true, assetsDeleted: true };
  },

  async updateDeckPages(
    deckId: string,
    pages: SlidePage[],
    providedUserId?: string,
  ): Promise<Deck> {
    const userId = await getRequiredDeckUserId(providedUserId);

    const { data, error } = await supabase
      .from("decks")
      .update({
        pages,
        status: "PROCESSED",
        updated_at: new Date().toISOString(),
      })
      .eq("id", deckId)
      .eq("user_id", userId)
      .select()
      .single();

    if (error) throw error;
    return data as Deck;
  },

  async updateDeck(
    deckId: string,
    updates: Partial<Deck>,
    providedUserId?: string,
  ): Promise<Deck> {
    const userId = await getRequiredDeckUserId(providedUserId);

    const { data, error } = await supabase
      .from("decks")
      .update({
        ...updates,
        updated_at: new Date().toISOString(),
      })
      .eq("id", deckId)
      .eq("user_id", userId)
      .select()
      .single();

    const context = { source_surface: "document_editor" as const, workspace_id: userId, deck_id: deckId, file_type: data?.file_type, is_edit: true };
    if (error) {
      captureAccessSettings("failed", updates, context);
      throw error;
    }
    captureAccessSettings("saved", updates, context);
    return data as Deck;
  },

  async publishDeck(deckId: string, providedUserId?: string): Promise<Deck> {
    return this.updateDeck(deckId, { is_public: true }, providedUserId);
  },

  async unpublishDeck(deckId: string, providedUserId?: string): Promise<Deck> {
    return this.updateDeck(deckId, { is_public: false }, providedUserId);
  },

  async updateDeckTags(
    deckId: string,
    tagIds: string[],
    providedUserId?: string,
  ): Promise<void> {
    return withRetry(async () => {
      const userId = await getRequiredDeckUserId(providedUserId);
      const nextTagIds = Array.from(
        new Set(tagIds.map((tagId) => tagId.trim()).filter(Boolean)),
      );

      const ownedTags = await globalTagService.fetchTagsByIds(
        nextTagIds,
        userId,
        false,
      );
      if (ownedTags.length !== nextTagIds.length) {
        throw new Error("One or more tags were not found.");
      }

      const { error } = await supabase.rpc("reconcile_deck_tags", {
        p_deck_id: deckId,
        p_user_id: userId,
        p_tag_ids: nextTagIds,
      });

      if (error) throw error;
    });
  },

  async checkSlugAvailable(slug: string, excludeId?: string): Promise<boolean> {
    const session = await getDeckSession();
    if (!session) return true;

    let query = supabase
      .from("decks")
      .select("id")
      .eq("slug", slug);

    if (excludeId) {
      query = query.neq("id", excludeId);
    }

    const { data, error } = await query.maybeSingle();

    if (error) {
      console.error("Error checking slug availability:", {
        slug,
        excludeId,
        userId: session.user.id,
        error,
      });
      throw new Error(
        `Failed to verify slug availability for "${slug}". Please try again.`,
      );
    }

    return !data;
  },
};

const deckPublicService = {
  async getDeckByHandleAndSlug(
    handle: string,
    slugOrAlias: string,
  ): Promise<Deck> {
    const { data, error } = await supabase
      .rpc("get_decks_public", {
        p_handle: handle,
        p_slug_or_alias: slugOrAlias,
      })
      .single();

    if (error) throw error;
    return data as Deck;
  },

  async checkDeckPassword(
    handle: string | null,
    slugOrAlias: string,
    password: string,
  ): Promise<boolean> {
    const { data, error } = await supabase.rpc("check_deck_password", {
      p_handle: handle,
      p_slug_or_alias: slugOrAlias,
      p_password: password,
    });
    if (error) throw error;
    return !!data;
  },

  async getDeckPayload(
    slugOrAlias: string,
    password?: string,
    handle?: string | null,
  ): Promise<{
    file_url: string;
    signed_url?: string;
    expires_in?: number;
    pages: SlidePage[];
    title?: string;
    file_type?: string;
    allow_download: boolean;
    watermark_enabled?: boolean;
    watermark_text?: string | null;
    watermark_status?: "disabled" | "pending" | "processing" | "ready" | "failed";
  }> {
    const { data, error } = await supabase.rpc("get_deck_payload", {
      p_handle: handle ?? null,
      p_slug_or_alias: slugOrAlias,
      p_password: password ?? null,
    });
    if (error) throw error;
    if (!data) throw new Error("Deck not found or access denied");

    const payload = data as {
      file_url: string;
      storage_path?: string;
      pages: SlidePage[];
      title?: string;
      file_type?: string;
      allow_download?: boolean;
      watermark_enabled?: boolean;
      watermark_text?: string | null;
      watermark_status?: "disabled" | "pending" | "processing" | "ready" | "failed";
    };

    // If the bucket is private and we have a storage path, fetch short-lived signed URLs.
    // This includes both the main document and any processed slide images.
    if (payload.storage_path) {
      const imagePaths = (payload.pages || [])
        .map((p) => extractStoragePath(p.image_url, "decks"))
        .filter((path): path is string => !!path);

      const { data: fnData, error: fnError } = await supabase.functions.invoke("sign-deck-url", {
        body: { 
          handle: handle ?? null,
          slug: slugOrAlias,
          password: password ?? null, 
          storage_path: payload.storage_path,
          image_paths: imagePaths 
        },
      });

      if (fnError) throw fnError;

      if (fnData?.signed_url) {
        type SignedPageEntry = { path: string; signedUrl: string | null };
        const signedUrlMap = new Map<string, string>();
        const signedPages: unknown[] = Array.isArray(fnData.signed_pages) ? fnData.signed_pages : [];

        if (
          signedPages.length > 0 &&
          signedPages.every(
            (signed: unknown): signed is SignedPageEntry =>
              !!signed && typeof signed === "object" && "path" in signed && "signedUrl" in signed
          )
        ) {
          signedPages.forEach((signed: SignedPageEntry) => {
            if (signed.signedUrl) signedUrlMap.set(signed.path, signed.signedUrl);
          });
        } else if (signedPages.length > 0) {
          if (imagePaths.length !== signedPages.length) {
            console.error("sign-deck-url returned mismatched signed_pages length", {
              imagePaths,
              signed_pages: fnData.signed_pages,
            });
            throw new Error("Signed page URL response did not match requested image paths");
          }

          signedPages.forEach((signed: unknown, idx: number) => {
            if (typeof signed === "string") {
              signedUrlMap.set(imagePaths[idx], signed);
            } else if (
              signed &&
              typeof signed === "object" &&
              "path" in signed &&
              "signedUrl" in signed
            ) {
              const entry = signed as SignedPageEntry;
              if (entry.signedUrl) signedUrlMap.set(entry.path, entry.signedUrl);
            } else {
              console.warn(
                "[deckService] Invalid signedPages entry at index",
                idx,
                { entry: signed, imagePaths, signed_pages: fnData.signed_pages }
              );
              signedUrlMap.set(imagePaths[idx], null as unknown as string);
            }
          });
        }

        const hydratedPages = (payload.pages || []).map((page) => {
          const path = extractStoragePath(page.image_url, "decks");
          const signedUrl = path ? signedUrlMap.get(path) : null;
          return signedUrl ? { ...page, image_url: signedUrl } : page;
        });

        return {
          ...payload, 
          allow_download: payload.allow_download === true,
          signed_url: fnData.signed_url, 
          expires_in: fnData.expires_in as number | undefined,
          pages: hydratedPages
        };
      }
    }

    return { ...payload, allow_download: payload.allow_download === true };
  },

  async requestDeckDownload(
    slugOrAlias: string,
    password?: string,
    handle?: string | null,
    tracking?: { requestId: string; visitorId: string; viewerEmail?: string },
  ): Promise<{ downloadUrl: string; filename: string }> {
    const { data, error } = await supabase.functions.invoke("sign-deck-url", {
      body: {
        intent: "download",
        handle: handle ?? null,
        slug: slugOrAlias,
        password: password ?? null,
        request_id: tracking?.requestId ?? null,
        visitor_id: tracking?.visitorId ?? null,
        viewer_email: tracking?.viewerEmail ?? null,
      },
    });
    if (error) throw error;
    if (!data?.download_url || !data?.filename) {
      throw new Error("Download link was unavailable");
    }
    return { downloadUrl: data.download_url as string, filename: data.filename as string };
  },

  async generateWatermarkedDeck(deckId: string): Promise<void> {
    const { data, error } = await supabase.functions.invoke("document-processing", {
      body: { action: "retry-watermark", deckId },
    });
    if (error) throw error;
    if (!data || typeof data !== "object" || typeof data.error === "string") {
      throw new Error(
        data && typeof data === "object" && typeof data.error === "string"
          ? data.error
          : "Unable to prepare the watermarked download",
      );
    }
  },

  async cleanupWatermarkedDeck(deckId: string): Promise<void> {
    const { data, error } = await supabase.functions.invoke("document-processing", {
      body: { action: "cleanup-watermark", deckId },
    });
    if (error) throw error;
    if (!data || typeof data !== "object" || data.cleaned !== true) {
      throw new Error("Unable to remove the watermarked download");
    }
  },

  async getDeckBySlugOnly(
    slug: string,
  ): Promise<{ handle: string; slug: string } | null> {
    const { data, error } = await supabase
      .rpc("get_decks_public", {
        p_handle: null,
        p_slug_or_alias: slug,
      })
      .select("user_handle, slug")
      .maybeSingle();

    if (error) throw error;
    if (!data) return null;
    return { handle: data.user_handle, slug: data.slug };
  },
};

const deckAnalyticsService = {
  async getDecksWithAnalytics(providedUserId?: string): Promise<DeckWithAnalytics[]> {
    return withRetry(async () => {
      const userId = providedUserId || (await getDeckSession())?.user.id;
      if (!userId) return [];

      const pageSize = 250;
      const results: DeckWithAnalytics[] = [];
      let cursor: { created_at: string; id: string } | undefined;
      while (true) {
        let query = supabase
          .from("decks")
          .select("id, title, slug, file_url, status, user_id, display_order, created_at, updated_at, description, file_size, file_type, display_mode, expires_at, thumbnail_url, page_count, source_filename, unique_visitors, watermark_status")
          .eq("user_id", userId)
          .neq("status", "DELETED")
          .order("created_at", { ascending: false })
          .order("id", { ascending: false })
          .limit(pageSize);
        if (cursor) {
          query = query.or(`created_at.lt.${cursor.created_at},and(created_at.eq.${cursor.created_at},id.lt.${cursor.id})`);
        }
        const decks = await Sentry.startSpan(
          { op: "app.data", name: "decks.list" },
          async () => {
            const { data, error } = await query;
            if (error) throw error;
            return data;
          },
        );

        if (!decks?.length) break;

        const deckIds = decks.map((deck) => deck.id);
        const analyticsRows = await Sentry.startSpan(
          { op: "app.data", name: "decks.list_analytics" },
          async () => {
            const { data, error } = await supabase.rpc("get_deck_list_analytics", {
              p_deck_ids: deckIds,
            });
            if (error) throw error;
            return data;
          },
        );
        const analyticsByDeck = new Map(
          ((analyticsRows || []) as {
            deck_id: string;
            save_count: number;
            active_link_count: number;
            total_link_count: number;
            last_viewed_at: string | null;
            total_time_seconds: number;
            tags: LibraryTag[] | null;
          }[]).map((row) => [row.deck_id, row]),
        );

        results.push(...(decks as Deck[]).map((deck) => ({
          ...deck,
          pages: [],
          active_link_count: analyticsByDeck.get(deck.id)?.active_link_count || 0,
          total_views: Number(deck.unique_visitors || 0),
          save_count: analyticsByDeck.get(deck.id)?.save_count || 0,
          last_viewed_at: analyticsByDeck.get(deck.id)?.last_viewed_at || null,
          avg_attention_seconds: deck.unique_visitors
            ? Number(analyticsByDeck.get(deck.id)?.total_time_seconds || 0) / deck.unique_visitors
            : 0,
          total_link_count: analyticsByDeck.get(deck.id)?.total_link_count || 0,
          tags: (analyticsByDeck.get(deck.id)?.tags || [])
            .map((tag) => normalizeLibraryTag(tag))
            .filter((tag): tag is LibraryTag => Boolean(tag)),
        })) as DeckWithAnalytics[]);
        if (decks.length < pageSize) break;
        cursor = decks[decks.length - 1];
      }
      return results;
    });
  },
};

export const deckService = {
  ...deckCrudService,
  ...deckPublicService,
  ...deckAnalyticsService,
  uploadSlideImages: deckStorageService.uploadSlideImages,
  getStoragePath: deckStorageService.getStoragePath,
  getBrandingSettings:
    deckBrandingService.getBrandingSettings as (
      providedUserId?: string,
    ) => Promise<BrandingSettings | null>,
  updateBrandingSettings: deckBrandingService.updateBrandingSettings,
  uploadLogo: deckBrandingService.uploadLogo,
  saveToLibrary: deckLibraryService.saveToLibrary,
  removeFromLibrary: deckLibraryService.removeFromLibrary,
  isDeckSaved: deckLibraryService.isDeckSaved,
  getSavedDecks: deckLibraryService.getSavedDecks as () => Promise<SavedDeck[]>,
  updateLibraryLastViewed: deckLibraryService.updateLibraryLastViewed,

  /**
   * Batch signs the first page (thumbnail) for all decks owned by the caller.
   * Used by the dashboard to show private images securely.
   */
  async signOwnerThumbnails(): Promise<Record<string, string>> {
    const { data: rpcData, error: rpcError } = await supabase.rpc("get_owner_thumbnails");
    
    if (rpcError) {
      console.error("RPC Error fetching owner thumbnails:", rpcError);
      return {};
    }

    // Validate RPC response structure
    if (!Array.isArray(rpcData)) {
      if (rpcData) console.warn("Unexpected RPC response format for thumbnails:", rpcData);
      return {};
    }

    const validPaths = rpcData.filter(p => 
      p && 
      typeof p.deck_id === "string" && 
      typeof p.storage_path === "string" &&
      p.storage_path.trim() !== ""
    ) as { deck_id: string; storage_path: string }[];

    if (validPaths.length === 0) return {};

    const storagePaths = validPaths.map(p => p.storage_path);

    const { data: signedData, error: fnError } = await supabase.functions.invoke("sign-deck-url", {
      body: { 
        image_paths: storagePaths 
      },
    });

    if (fnError || !Array.isArray(signedData?.signed_pages)) {
      console.error("Failed to sign owner thumbnails:", fnError);
      return {};
    }

    const urlMap: Record<string, string> = {};
    const signedPages = signedData.signed_pages as { path: string; signedUrl: string | null }[];
    
    // Optimization: Use a Map for O(1) lookups instead of nested find (O(n^2))
    const signedMap = new Map<string, string>();
    signedPages.forEach(p => {
      if (p.path && p.signedUrl) {
        signedMap.set(p.path, p.signedUrl);
      }
    });
    
    validPaths.forEach(item => {
      const signedUrl = signedMap.get(item.storage_path);
      if (signedUrl) {
        urlMap[item.deck_id] = signedUrl;
      }
    });

    return urlMap;
  },
};

export { deckBrandingService, deckLibraryService, deckStorageService };
