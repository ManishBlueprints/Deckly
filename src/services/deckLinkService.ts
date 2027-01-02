import type { Deck, DeckLink } from "../types";
import { getDeckLinkShareUrl } from "../utils/url.ts";
import { normalizeSlug } from "../utils/slug.ts";
import { supabase } from "./supabase.ts";
import { getRequiredDeckUserId } from "./deckService.shared.ts";
import { userService } from "./userService.ts";
import { withRetry } from "../utils/resilience.ts";

type DeckOwnerMeta = {
  deckId: string;
  slug: string;
  userId: string;
  workspaceSlug: string;
};

type DeckLinkRow = Omit<DeckLink, "share_url">;
type DeckLinkRowWithSlug = DeckLinkRow & { deck: { slug: string } };
const deckLinkColumns = "id, deck_id, link_name, link_alias, public_token, is_enabled, is_primary, created_at, updated_at";

export type DeckLinkLocation = Pick<DeckOwnerMeta, "slug" | "workspaceSlug">;

type ListDeckLinksOptions = {
  location?: DeckLinkLocation;
  signal?: AbortSignal;
};

type CreateDeckLinkInput = {
  linkName?: string;
  linkAlias?: string;
};

const DECK_LINK_CREATE_CONFLICT_RETRIES = 3;
const DECK_LINK_LIST_TIMEOUT_MS = 8_000;

function isUniqueConstraintError(error: unknown): error is { code: string } {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    typeof (error as { code?: unknown }).code === "string" &&
    (error as { code: string }).code === "23505"
  );
}

async function getOwnedDeck(
  deckId: string,
  providedUserId?: string,
  signal?: AbortSignal,
): Promise<Pick<Deck, "id" | "slug" | "user_id">> {
  const userId = await getRequiredDeckUserId(providedUserId);
  signal?.throwIfAborted();

  const deckQuery = supabase
    .from("decks")
    .select("id, slug, user_id")
    .eq("id", deckId)
    .eq("user_id", userId);
  if (signal) deckQuery.abortSignal(signal);
  const { data: deck, error: deckError } = await deckQuery.single();

  if (deckError) throw deckError;
  signal?.throwIfAborted();
  return deck;
}

async function getDeckOwnerMeta(
  deckId: string,
  providedUserId?: string,
  signal?: AbortSignal,
): Promise<DeckOwnerMeta> {
  const deck = await getOwnedDeck(deckId, providedUserId, signal);

  const profile = await userService.getProfile(deck.user_id);
  if (!profile?.handle) {
    throw new Error("A workspace slug is required before generating deck link URLs.");
  }

  return {
    deckId: deck.id,
    slug: deck.slug,
    userId: deck.user_id,
    workspaceSlug: profile.handle,
  };
}

function hydrateDeckLinks(
  links: DeckLinkRow[],
  ownerMeta: DeckOwnerMeta,
): DeckLink[] {
  return links.map((link) => ({
    ...link,
    share_url: getDeckLinkShareUrl(
      ownerMeta.workspaceSlug,
      link.link_alias || ownerMeta.slug,
    ),
  }));
}

export const deckLinkService = {
  async listDeckLinks(
    deckId: string,
    providedUserId?: string,
    { location, signal: callerSignal }: ListDeckLinksOptions = {},
  ): Promise<DeckLink[]> {
    const controller = new AbortController();
    const signal = controller.signal;
    const cancel = () => controller.abort(callerSignal?.reason);
    if (callerSignal?.aborted) cancel();
    else callerSignal?.addEventListener("abort", cancel, { once: true });
    const timer = setTimeout(() => {
      controller.abort(new Error("Loading sharing links timed out."));
    }, DECK_LINK_LIST_TIMEOUT_MS);
    let onAbort: () => void = () => {};
    const aborted = new Promise<never>((_, reject) => {
      onAbort = () => reject(signal.reason);
      if (signal.aborted) onAbort();
      else signal.addEventListener("abort", onAbort, { once: true });
    });

    const load = async () => {
      signal.throwIfAborted();
      // The active session and database RLS still authorize the read.
      const ownerMeta = location
        ? { ...location, deckId, userId: await getRequiredDeckUserId(providedUserId) }
        : await getDeckOwnerMeta(deckId, providedUserId, signal);
      signal.throwIfAborted();

      const table = supabase.from("deck_links");
      const query = location
        ? table.select(`${deckLinkColumns}, deck:decks!inner(slug)` as const)
        : table.select(deckLinkColumns);
      const { data, error } = await query
        .eq("deck_id", ownerMeta.deckId)
        .order("created_at", { ascending: true })
        .abortSignal(signal);

      if (error) throw error;

      if (location) {
        return ((data ?? []) as unknown as DeckLinkRowWithSlug[]).map(({ deck, ...link }) => ({
          ...link,
          share_url: getDeckLinkShareUrl(ownerMeta.workspaceSlug, link.link_alias || deck.slug),
        }));
      }
      return hydrateDeckLinks((data ?? []) as DeckLinkRow[], ownerMeta);
    };

    try {
      // Bound the whole operation, including session lookup.
      return await Promise.race([load(), aborted]);
    } finally {
      clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
      callerSignal?.removeEventListener("abort", cancel);
    }
  },

  async createDeckLink(
    deckId: string,
    input: CreateDeckLinkInput,
    providedUserId?: string,
  ): Promise<DeckLink> {
    const hasExplicitAlias = Boolean(input?.linkAlias && input.linkAlias.trim().length > 0);

    const prepareInsert = async () => {
      const ownerMeta = await getDeckOwnerMeta(deckId, providedUserId);
      const existingLinks = await this.listDeckLinks(deckId, ownerMeta.userId, { location: ownerMeta });
      const existingAliases = new Set(
        existingLinks
          .map((link) => link.link_alias)
          .filter((alias): alias is string => Boolean(alias)),
      );

      let normalizedAlias = hasExplicitAlias ? normalizeSlug(input.linkAlias!) : null;
      if (hasExplicitAlias && !normalizedAlias) {
        throw new Error("Link alias must contain at least one letter or number.");
      }
      const trimmedName = input?.linkName?.trim();
      const linkName =
        trimmedName && trimmedName.length > 0
          ? trimmedName
          : existingLinks.length === 0
            ? "Default Link"
            : `Link ${existingLinks.length + 1}`;

      // Primary link can safely omit alias (it resolves to the deck slug).
      // Non-primary links must have a unique public path to avoid share URL collisions.
      if (existingLinks.length > 0 && !normalizedAlias) {
        const baseAlias = normalizeSlug(ownerMeta.slug) || "deck-link";
        let idx = existingLinks.length + 1;
        let candidate = `${baseAlias}-link${idx}`;
        while (existingAliases.has(candidate)) {
          idx += 1;
          candidate = `${baseAlias}-link${idx}`;
        }
        normalizedAlias = candidate;
      }

      return {
        ownerMeta,
        existingAliases,
        linkName,
        normalizedAlias,
        isPrimary: existingLinks.length === 0,
      };
    };

    for (let attempt = 0; attempt <= DECK_LINK_CREATE_CONFLICT_RETRIES; attempt += 1) {
      const prepared = await withRetry(prepareInsert);

      const { data, error } = await supabase
        .from("deck_links")
        .insert({
          deck_id: prepared.ownerMeta.deckId,
          link_name: prepared.linkName,
          link_alias: prepared.normalizedAlias,
          is_enabled: false,
          is_primary: prepared.isPrimary,
        })
        .select("id, deck_id, link_name, link_alias, public_token, is_enabled, is_primary, created_at, updated_at")
        .single();

      if (!error) {
        return hydrateDeckLinks([data as DeckLinkRow], prepared.ownerMeta)[0];
      }

      if (!isUniqueConstraintError(error)) {
        throw error;
      }

      if (hasExplicitAlias) {
        const refreshed = await withRetry(prepareInsert);
        if (
          refreshed.normalizedAlias &&
          refreshed.existingAliases.has(refreshed.normalizedAlias)
        ) {
          throw new Error("Link alias is already in use.");
        }
      }

      if (attempt === DECK_LINK_CREATE_CONFLICT_RETRIES) {
        throw error;
      }
    }

    throw new Error("Failed to create deck link.");
  },

  async createDefaultDeckLink(
    deckId: string,
    providedUserId?: string,
  ): Promise<DeckLink> {
    return this.createDeckLink(deckId, {}, providedUserId);
  },

  async enableDeckLink(
    deckId: string,
    linkId: string,
    providedUserId?: string,
  ): Promise<DeckLink> {
    return withRetry(async () => {
      const ownerMeta = await getDeckOwnerMeta(deckId, providedUserId);

      const { data, error } = await supabase
        .from("deck_links")
        .update({
          is_enabled: true,
          updated_at: new Date().toISOString(),
        })
        .eq("id", linkId)
        .eq("deck_id", ownerMeta.deckId)
        .select("id, deck_id, link_name, link_alias, public_token, is_enabled, is_primary, created_at, updated_at")
        .single();

      if (error) throw error;

      return hydrateDeckLinks([data as DeckLinkRow], ownerMeta)[0];
    });
  },

  async disableDeckLink(
    deckId: string,
    linkId: string,
    providedUserId?: string,
  ): Promise<DeckLink> {
    return withRetry(async () => {
      const ownerMeta = await getDeckOwnerMeta(deckId, providedUserId);

      const { data, error } = await supabase
        .from("deck_links")
        .update({
          is_enabled: false,
          updated_at: new Date().toISOString(),
        })
        .eq("id", linkId)
        .eq("deck_id", ownerMeta.deckId)
        .select("id, deck_id, link_name, link_alias, public_token, is_enabled, is_primary, created_at, updated_at")
        .single();

      if (error) throw error;

      return hydrateDeckLinks([data as DeckLinkRow], ownerMeta)[0];
    });
  },

  async deleteDeckLink(
    deckId: string,
    linkId: string,
    providedUserId?: string,
  ): Promise<void> {
    return withRetry(async () => {
      const deck = await getOwnedDeck(deckId, providedUserId);

      const { error } = await supabase
        .from("deck_links")
        .delete()
        .eq("id", linkId)
        .eq("deck_id", deck.id);

      if (error) throw error;
    });
  },

  async getDeckLinkShareUrl(
    deckId: string,
    linkAlias?: string | null,
    providedUserId?: string,
  ): Promise<string> {
    const ownerMeta = await withRetry(() => getDeckOwnerMeta(deckId, providedUserId));

    return getDeckLinkShareUrl(
      ownerMeta.workspaceSlug,
      linkAlias || ownerMeta.slug,
    );
  },
};
