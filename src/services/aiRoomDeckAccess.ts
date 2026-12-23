import type { SupabaseClient } from "@supabase/supabase-js";
import { DeckSummaryAccessError } from "./deckSummaryAccessError.ts";
import type { AiDeckAccess, AiRoomAccess, AiScopeDocumentRecord } from "./aiScopeResolutionBuilder.ts";

const hasViewerEmail = (email: unknown): boolean =>
  typeof email === "string" && email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());

export async function getAccessibleDeckForAi(
  serviceClient: SupabaseClient,
  deckId: string,
  userId?: string | null,
): Promise<AiScopeDocumentRecord | null> {
  if (userId) {
    const { data, error } = await serviceClient.from("decks").select("*")
      .eq("id", deckId).eq("user_id", userId).maybeSingle();
    if (error) throw error;
    if (data) return data as AiScopeDocumentRecord;
  }

  const { data, error } = await serviceClient.from("decks")
    .select("*, deck_links!inner(is_primary, is_enabled)")
    .eq("id", deckId)
    .eq("status", "PROCESSED")
    .eq("is_public", true)
    .not("require_email", "is", true)
    .eq("require_password", false)
    .eq("deck_links.is_primary", true)
    .eq("deck_links.is_enabled", true)
    .or(`expires_at.is.null,expires_at.gt.${new Date().toISOString()}`)
    .maybeSingle();
  if (error) throw error;
  return data as AiScopeDocumentRecord | null;
}

const readProcessedDeck = async (serviceClient: SupabaseClient, deckId: string): Promise<AiScopeDocumentRecord> => {
  const { data, error } = await serviceClient.from("decks").select("*")
    .eq("id", deckId).eq("status", "PROCESSED").maybeSingle();
  if (error) throw error;
  if (!data) throw new DeckSummaryAccessError();
  return data as AiScopeDocumentRecord;
};

export async function resolveSharedDeckForAi(
  serviceClient: SupabaseClient,
  viewerClient: SupabaseClient,
  deckId: string,
  access: unknown,
): Promise<AiScopeDocumentRecord> {
  const link = access as Partial<AiDeckAccess> | null;
  if (!link || (link.handle !== null && typeof link.handle !== "string") ||
    typeof link.slug !== "string" || !link.slug ||
    (link.password !== undefined && typeof link.password !== "string")) {
    throw new DeckSummaryAccessError();
  }
  const { data: payload, error } = await viewerClient.rpc("get_deck_payload", {
    p_handle: link.handle,
    p_slug_or_alias: link.slug,
    p_password: link.password ?? null,
  });
  if (error || payload?.id !== deckId) throw new DeckSummaryAccessError();

  const deck = await readProcessedDeck(serviceClient, deckId);
  if (deck.require_email && !hasViewerEmail(link.email)) throw new DeckSummaryAccessError();
  return deck;
}

export async function resolveRoomDeckForAi(
  serviceClient: SupabaseClient,
  viewerClient: SupabaseClient,
  deckId: string,
  access: unknown,
): Promise<AiScopeDocumentRecord> {
  const room = access as Partial<AiRoomAccess> | null;
  if (!room || typeof room.handle !== "string" || !room.handle ||
    typeof room.slug !== "string" || !room.slug ||
    (room.password !== undefined && typeof room.password !== "string")) {
    throw new DeckSummaryAccessError();
  }

  const { data: payload, error: accessError } = await viewerClient.rpc("get_data_room_payload", {
    p_handle: room.handle,
    p_slug: room.slug,
    p_password: room.password ?? null,
  });
  const roomId = Array.isArray(payload) ? payload.find(deck => deck?.id === deckId)?.data_room_id : null;
  if (accessError || typeof roomId !== "string") {
    throw new DeckSummaryAccessError();
  }

  const { data, error } = await serviceClient.from("data_rooms").select("require_email")
    .eq("id", roomId).maybeSingle();
  if (error) throw error;
  if (!data || (data.require_email && !hasViewerEmail(room.email))) throw new DeckSummaryAccessError();
  return readProcessedDeck(serviceClient, deckId);
}
