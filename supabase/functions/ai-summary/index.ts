import { buildSummaryPrompt, chatInstructions, summaryInstructions } from "./prompts.ts";
import { buildDeckChatEvidence } from "./deckChatEvidence.ts";
import { withFreeModelFallback } from "./modelFallback.ts";
import { chatReplyFormat, parseChatReply } from "./chatReply.ts";
import { presignGetUrl } from "../_shared/r2.ts";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { DeckSummaryAccessError } from "../../../src/services/deckSummaryAccessError.ts";
import { resolveRoomDeckForAi } from "../../../src/services/aiRoomDeckAccess.ts";
import {
  AI_SUMMARY_IMAGE_BATCH_SIZE,
  type AiScopeDocumentRecord,
  type AiScopeReference,
  type AiScopeResolution,
  buildAiScopeResolution,
} from "../../../src/services/aiScopeResolutionBuilder.ts";
import {
  AI_SUMMARY_MODEL_IDENTIFIER,
  AI_SUMMARY_MODEL_VERSION,
  type AiSummaryActor,
  type AiSummaryGenerateInput,
  type AiSummaryProviderResult,
  createAiSummaryInitialOrchestrator,
} from "../../../src/services/aiSummaryInitialOrchestrator.ts";
import {
  type AiSummaryCacheDependencies,
  type AiSummaryCacheWriteInput,
  buildAiSummaryCacheRowPayload,
  createAiSummaryCacheServiceWithRetry,
} from "../../../src/services/aiSummaryCacheCore.ts";
import {
  AI_CHAT_MODEL_IDENTIFIER,
  AI_CHAT_MODEL_VERSION,
  createAiChatSessionService,
} from "../../../src/services/aiChatSessionService.ts";
import {
  AI_RETRIEVAL_MAX_CANDIDATES,
  AI_RETRIEVAL_MAX_CHARACTERS,
  AI_RETRIEVAL_MAX_RESULTS,
  type AiRetrievedSnippet,
  createAiRetrievalCore,
} from "../../../src/services/aiRetrievalCore.ts";
import {
  AI_CHAT_COMPLETIONS_URL,
  AI_EMBEDDING_MODEL_IDENTIFIER,
  AI_EMBEDDING_MODEL_VERSION,
  AI_PROVIDER_NAME,
} from "../../../src/services/aiConfig.ts";
import { deriveGuestQuotaKey } from "../../../src/services/aiGuestUsageIdentity.ts";
import { AI_SUMMARY_QUOTA_WINDOW_HOURS } from "../../../src/services/aiSummaryQuotaPolicy.ts";

type ProfileRow = {
  id: string;
  tier: "FREE" | "PRO" | "PRO_PLUS" | "RAISE";
};

type TierLimitRow = {
  ai_credits_per_day: number;
};

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
};

const INTERNAL_ERROR_MESSAGE = "An internal error occurred.";

const parseEnvNonNegativeInteger = (
  rawValue: string | undefined,
  fallback: number,
): number => {
  const parsed = Number(rawValue ?? String(fallback));
  if (!Number.isFinite(parsed) || parsed < 0) {
    return fallback;
  }

  return Math.floor(parsed);
};

const logAiTelemetry = (
  event: string,
  payload: Record<string, unknown>,
) => {
  console.log(
    JSON.stringify({
      channel: "ai_summary",
      event,
      timestamp: new Date().toISOString(),
      ...payload,
    }),
  );
};

const toErrorMessage = (error: unknown) => {
  if (error instanceof Error) {
    return error.message;
  }

  if (typeof error === "string") {
    return error;
  }

  if (error && typeof error === "object") {
    const maybeError = error as {
      message?: unknown;
      details?: unknown;
      hint?: unknown;
      code?: unknown;
      error_description?: unknown;
    };

    const parts = [
      typeof maybeError.message === "string" ? maybeError.message : null,
      typeof maybeError.details === "string" ? maybeError.details : null,
      typeof maybeError.hint === "string" ? maybeError.hint : null,
      typeof maybeError.code === "string" ? `code=${maybeError.code}` : null,
      typeof maybeError.error_description === "string"
        ? maybeError.error_description
        : null,
    ].filter(Boolean);

    if (parts.length > 0) {
      return parts.join(" | ");
    }

    try {
      return JSON.stringify(error);
    } catch {
      return "Unknown object error";
    }
  }

  return String(error);
};

const getAiProviderApiKey = () => {
  const apiKey = Deno.env.get("OPENROUTER_API_KEY") ?? "";
  if (!apiKey) {
    throw new Error("OPENROUTER_API_KEY is not configured.");
  }
  return apiKey;
};

const getAiProviderHeaders = () => {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${getAiProviderApiKey()}`,
    "Content-Type": "application/json",
  };

  const referer = Deno.env.get("OPENROUTER_HTTP_REFERER") ??
    Deno.env.get("PUBLIC_APP_URL") ??
    Deno.env.get("SITE_URL") ??
    "";
  const title = Deno.env.get("OPENROUTER_APP_TITLE") ?? "Deckly";

  if (referer) {
    headers["HTTP-Referer"] = referer;
  }
  if (title) {
    headers["X-Title"] = title;
  }

  return headers;
};

const AI_PROVIDER_REQUEST_TIMEOUT_MS = parseEnvNonNegativeInteger(
  Deno.env.get("AI_PROVIDER_REQUEST_TIMEOUT_MS"),
  30000,
);
const AI_PROVIDER_MAX_RETRIES = parseEnvNonNegativeInteger(
  Deno.env.get("AI_PROVIDER_MAX_RETRIES"),
  1,
);
const AI_PROVIDER_RETRY_DELAY_MS = parseEnvNonNegativeInteger(
  Deno.env.get("AI_PROVIDER_RETRY_DELAY_MS"),
  750,
);

type AiProviderMessageRole = "system" | "user" | "assistant";
type AiProviderMessageContent = string | Array<{
  type: "text" | "image_url";
  text?: string;
  image_url?: { url: string };
}>;
type AiProviderMessage = { role: AiProviderMessageRole; content: AiProviderMessageContent };

const sleep = (ms: number, signal?: AbortSignal) => new Promise<void>((resolve, reject) => {
  signal?.throwIfAborted();
  const timer = setTimeout(() => {
    signal?.removeEventListener("abort", abort);
    resolve();
  }, ms);
  function abort() {
    clearTimeout(timer);
    reject(signal?.reason);
  }
  signal?.addEventListener("abort", abort, { once: true });
});

const isRetryableProviderStatus = (status: number): boolean =>
  status === 408 || status === 409 || status === 429 || status >= 500;

const createProviderError = (
  message: string,
  status: number | null,
  payload: unknown,
  retryable: boolean,
) => Object.assign(new Error(message), {
  provider_status: status,
  provider_payload: payload,
  retryable,
});

const fetchJsonWithTimeout = async (
  input: string | URL | Request,
  init: RequestInit,
): Promise<{ response: Response; payload: unknown }> => {
  const parentSignal = init.signal;
  parentSignal?.throwIfAborted();
  const controller = new AbortController();
  const signal = parentSignal ? AbortSignal.any([parentSignal, controller.signal]) : controller.signal;
  const timeoutId = setTimeout(
    () => controller.abort(),
    AI_PROVIDER_REQUEST_TIMEOUT_MS,
  );

  try {
    const response = await fetch(input, { ...init, signal });
    const payload: unknown = await response.json().catch(error => {
      if (error instanceof SyntaxError) return null;
      throw error;
    });
    signal.throwIfAborted();
    return { response, payload };
  } catch (error) {
    parentSignal?.throwIfAborted();
    if (controller.signal.aborted) {
      throw createProviderError(
        `AI provider request timed out after ${AI_PROVIDER_REQUEST_TIMEOUT_MS}ms.`,
        null,
        null,
        true,
      );
    }
    if (error instanceof TypeError) {
      throw createProviderError("Could not connect to the AI provider.", null, null, true);
    }
    throw error;
  } finally {
    clearTimeout(timeoutId);
  }
};

type AiCompletionRequest = {
  model: string;
  messages: AiProviderMessage[];
  chat?: boolean;
  signal?: AbortSignal;
};

const requestAiModel = async (args: AiCompletionRequest, maxRetries: number) => {
  let lastError: unknown = null;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    args.signal?.throwIfAborted();
    try {
      const { response, payload } = await fetchJsonWithTimeout(AI_CHAT_COMPLETIONS_URL, {
        method: "POST",
        signal: args.signal,
        headers: getAiProviderHeaders(),
        body: JSON.stringify({
          model: args.model,
          messages: args.messages,
          temperature: 0.2,
          ...(args.chat ? { response_format: chatReplyFormat, provider: { require_parameters: true } } : {}),
        }),
      });

      if (!response.ok) {
        const message = payload && typeof payload === "object" && "error" in payload
          ? String(
            (payload as { error?: { message?: string } }).error?.message ??
              "OpenRouter request failed.",
          )
          : "OpenRouter request failed.";

        throw createProviderError(
          message,
          response.status,
          payload,
          isRetryableProviderStatus(response.status),
        );
      }

      const completion = payload as {
        model?: string;
        error?: { code?: number };
        choices?: Array<{ message?: { content?: string }; finish_reason?: string; error?: { code?: number } }>;
        usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
      } | null;
      const choice = completion?.choices?.[0];
      const content = choice?.message?.content;
      if (typeof content !== "string" || !content.trim()) {
        const status = choice?.finish_reason === "content_filter" ? 403 : choice?.error?.code ?? completion?.error?.code ?? null;
        throw createProviderError(
          "OpenRouter returned no summary or chat text.",
          status,
          null,
          typeof status === "number" && isRetryableProviderStatus(status),
        );
      }
      const chatReply = args.chat ? parseChatReply(content) : null;
      if (args.chat && !chatReply) {
        throw createProviderError("OpenRouter returned an invalid document chat reply.", null, null, false);
      }
      return {
        content: chatReply?.text ?? content.trim(),
        model: completion?.model || args.model,
        usage: completion?.usage,
      };
    } catch (error) {
      args.signal?.throwIfAborted();
      lastError = error;

      const maybeError = error as {
        provider_status?: unknown;
        retryable?: unknown;
      };
      const retryable = maybeError.retryable === true;

      if (!retryable || attempt === maxRetries) {
        throw error;
      }

      console.warn("AI provider request failed; retrying.", {
        attempt: attempt + 1,
        max_retries: maxRetries,
        retry_delay_ms: AI_PROVIDER_RETRY_DELAY_MS,
        provider_status:
          typeof maybeError.provider_status === "number"
            ? maybeError.provider_status
            : null,
        message: toErrorMessage(error),
      });

      await sleep(AI_PROVIDER_RETRY_DELAY_MS * (attempt + 1), args.signal);
    }
  }

  throw lastError;
};

const callAiProvider = (args: AiCompletionRequest) =>
  withFreeModelFallback(args.model, (model, isFallback) => {
    args.signal?.throwIfAborted();
    if (isFallback) {
      logAiTelemetry("provider_model_fallback", { primary_model: args.model, fallback_model: model });
    }
    return requestAiModel({ ...args, model }, isFallback ? 0 : AI_PROVIDER_MAX_RETRIES);
  });

const getServiceClient = () => {
  const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
  const serviceRoleKey = Deno.env.get("PROJECT_SECRET_KEY") ??
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ??
    "";

  if (!supabaseUrl || !serviceRoleKey) {
    throw new Error("Missing Supabase service credentials.");
  }

  return createClient(supabaseUrl, serviceRoleKey);
};

const getGuestQuotaSecret = (): string => {
  const secret = Deno.env.get("PROJECT_SECRET_KEY") ??
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ??
    "";

  if (!secret.trim()) {
    throw new Error("Missing guest quota secret.");
  }

  return secret.trim();
};

const getAuthenticatedUser = async (
  supabaseClient: SupabaseClient,
  request: Request,
): Promise<{ id: string } | null> => {
  const authHeader = request.headers.get("Authorization");
  if (!authHeader) return null;

  const token = authHeader.replace("Bearer ", "");
  if (!token) return null;

  const {
    data: { user },
    error,
  } = await supabaseClient.auth.getUser(token);

  if (error || !user) return null;
  return { id: user.id };
};

const getSignedInActor = async (
  supabaseClient: SupabaseClient,
  userId: string,
): Promise<Extract<AiSummaryActor, { type: "signed_in" }>> => {
  const { data, error } = await supabaseClient
    .from("profiles")
    .select("id, tier")
    .eq("id", userId)
    .maybeSingle();

  if (error) throw error;
  if (!data) throw new Error("Profile not found.");

  const { data: tierLimit, error: tierLimitError } = await supabaseClient
    .from("tier_limits")
    .select("ai_credits_per_day")
    .eq("tier", (data as ProfileRow).tier)
    .single();

  if (tierLimitError) throw tierLimitError;
  if (!tierLimit || typeof (tierLimit as TierLimitRow).ai_credits_per_day !== "number") {
    throw new Error("Tier entitlement not found.");
  }

  return {
    type: "signed_in",
    user_id: userId,
    tier: (data as ProfileRow).tier,
    aiCreditsPerDay: (tierLimit as TierLimitRow).ai_credits_per_day,
  };
};

const getGuestActor = (ipAddress: string): AiSummaryActor => ({
  type: "guest",
  ip_address: ipAddress,
});

const getRoomDocuments = async (
  supabaseClient: SupabaseClient,
  roomId: string,
): Promise<AiScopeDocumentRecord[]> => {
  const { data, error } = await supabaseClient
    .from("data_room_documents")
    .select(`
      id,
      deck_id,
      folder_id,
      display_order,
      deck:decks (*)
    `)
    .eq("data_room_id", roomId)
    .order("display_order", { ascending: true });

  if (error) throw error;

  return ((data ?? []) as Array<Record<string, unknown>>).flatMap((row) => {
    const rawDeck = row.deck;
    const deck =
      rawDeck && typeof rawDeck === "object" && !Array.isArray(rawDeck)
        ? (rawDeck as Record<string, unknown>)
        : null;

    if (!deck) return [];

    return [
      {
        ...(deck as AiScopeDocumentRecord),
        id: String(row.id),
        deck_id: String(row.deck_id ?? deck.id ?? row.id),
        title: String(deck.title ?? "Untitled"),
        folder_id: row.folder_id === null || row.folder_id === undefined
          ? null
          : String(row.folder_id),
        display_order: typeof row.display_order === "number"
          ? row.display_order
          : null,
      },
    ];
  });
};

const getClientIpAddress = (request: Request): string => {
  const forwardedFor = request.headers.get("x-forwarded-for");
  const realIp = request.headers.get("x-real-ip");
  const connectingIp = request.headers.get("cf-connecting-ip");
  const firstForwarded = forwardedFor?.split(",")[0]?.trim();

  return connectingIp?.trim() || realIp?.trim() || firstForwarded || "0.0.0.0";
};

const getAccessibleDeckForAi = async (
  supabaseClient: SupabaseClient,
  scopeId: string,
  userId?: string,
) => {
  if (userId) {
    const { data: ownedDeck, error: ownedDeckError } = await supabaseClient
      .from("decks")
      .select("*")
      .eq("id", scopeId)
      .eq("user_id", userId)
      .maybeSingle();

    if (ownedDeckError) throw ownedDeckError;
    if (ownedDeck) return ownedDeck;
  }

  const { data: publicDeck, error: publicDeckError } = await supabaseClient
    .from("decks")
    .select("*")
    .eq("id", scopeId)
    .eq("is_public", true)
    .eq("require_password", false)
    .maybeSingle();

  if (publicDeckError) throw publicDeckError;
  return publicDeck;
};

const getScopeResolutionFromPublicDeck = async (
  supabaseClient: SupabaseClient,
  scopeId: string,
): Promise<AiScopeResolution> => {
  const data = await getAccessibleDeckForAi(supabaseClient, scopeId);
  if (!data) {
    throw new DeckSummaryAccessError();
  }

  return buildDeckAiScope(data as AiScopeDocumentRecord);
};

const buildDeckAiScope = (deck: AiScopeDocumentRecord) => buildAiScopeResolution(
  { scope_type: "deck", scope_id: deck.id, scope_label: deck.title ?? "Untitled" },
  [{ ...deck, deck_id: deck.id, title: deck.title ?? "Untitled" }],
);

const resolveSignedInScope = async (
  supabaseClient: SupabaseClient,
  reference: AiScopeReference,
  userId: string,
) => {
  if (reference.scope_type === "deck") {
    const data = await getAccessibleDeckForAi(
      supabaseClient,
      reference.scope_id,
      userId,
    );
    if (!data) throw new DeckSummaryAccessError();

    return buildDeckAiScope(data as AiScopeDocumentRecord);
  }

  if (reference.scope_type === "folder") {
    const { data, error } = await supabaseClient
      .from("data_room_folders")
      .select("id, data_room_id, name, data_rooms!inner(id, user_id)")
      .eq("id", reference.scope_id)
      .eq("data_rooms.user_id", userId)
      .maybeSingle();

    if (error) throw error;
    if (!data) throw new Error("Folder scope not found.");

    const folder = {
      id: String(data.id),
      data_room_id: String(data.data_room_id),
      name: String(data.name),
    };
    const roomDocuments = await getRoomDocuments(
      supabaseClient,
      folder.data_room_id,
    );
    const folderDocuments = roomDocuments
      .filter((document) => document.folder_id === folder.id)
      .map((document) => ({
        ...document,
        folder_name: folder.name,
      }));

    return buildAiScopeResolution(
      {
        scope_type: "folder",
        scope_id: reference.scope_id,
        scope_label: folder.name,
      },
      folderDocuments,
    );
  }

  const { data, error } = await supabaseClient
    .from("data_rooms")
    .select("id, name")
    .eq("id", reference.scope_id)
    .eq("user_id", userId)
    .maybeSingle();

  if (error) throw error;
  if (!data) throw new Error("Data room scope not found.");

  const room = {
    id: String(data.id),
    name: String(data.name),
  };
  const roomDocuments = await getRoomDocuments(supabaseClient, room.id);

  return buildAiScopeResolution(
    {
      scope_type: "data_room",
      scope_id: reference.scope_id,
      scope_label: room.name,
    },
    roomDocuments,
  );
};

const authorizeScopeAccess = async (
  supabaseClient: SupabaseClient,
  userId: string,
  scopeType: "deck" | "folder" | "data_room",
  scopeId: string,
): Promise<boolean> => {
  if (scopeType === "deck") {
    return Boolean(await getAccessibleDeckForAi(supabaseClient, scopeId, userId));
  }

  if (scopeType === "folder") {
    const { data, error } = await supabaseClient
      .from("data_room_folders")
      .select("id, data_rooms!inner(user_id)")
      .eq("id", scopeId)
      .eq("data_rooms.user_id", userId)
      .maybeSingle();

    if (error) throw error;
    return Boolean(data);
  }

  const { data, error } = await supabaseClient
    .from("data_rooms")
    .select("id")
    .eq("id", scopeId)
    .eq("user_id", userId)
    .maybeSingle();

  if (error) throw error;
  return Boolean(data);
};

const getOwnedIds = async (
  supabaseClient: SupabaseClient,
  table: "decks" | "data_rooms" | "data_room_folders",
  userId: string,
): Promise<string[]> => {
  if (table === "decks") {
    const { data, error } = await supabaseClient
      .from("decks")
      .select("id")
      .eq("user_id", userId);
    if (error) throw error;
    return (data ?? []).map((row) => String((row as { id: string }).id));
  }

  if (table === "data_rooms") {
    const { data, error } = await supabaseClient
      .from("data_rooms")
      .select("id")
      .eq("user_id", userId);
    if (error) throw error;
    return (data ?? []).map((row) => String((row as { id: string }).id));
  }

  const { data, error } = await supabaseClient
    .from("data_room_folders")
    .select("id, data_rooms!inner(user_id)")
    .eq("data_rooms.user_id", userId);
  if (error) throw error;
  return (data ?? []).map((row) => String((row as { id: string }).id));
};

const getGuestSummaryUsageCount = async (
  supabaseClient: SupabaseClient,
  ipAddress: string,
  now: Date,
): Promise<number> => {
  const windowStart = new Date(
    now.getTime() - AI_SUMMARY_QUOTA_WINDOW_HOURS * 60 * 60 * 1000,
  );
  const ipHash = await deriveGuestQuotaKey(ipAddress, getGuestQuotaSecret());

  const { count, error } = await supabaseClient
    .from("ai_guest_usage")
    .select("id", { count: "exact", head: true })
    .eq("ip_hash", ipHash)
    .gte("consumed_at", windowStart.toISOString())
    .lte("consumed_at", now.toISOString());

  if (error) throw error;
  return count ?? 0;
};

const recordGuestSummaryUsage = async (
  supabaseClient: SupabaseClient,
  args: {
    ipAddress: string;
    scopeType: "deck" | "folder" | "data_room";
    scopeId: string;
    contentHash: string;
    now: Date;
  },
) => {
  const ipHash = await deriveGuestQuotaKey(args.ipAddress, getGuestQuotaSecret());
  const retentionExpiresAt = new Date(
    args.now.getTime() + 90 * 24 * 60 * 60 * 1000,
  ).toISOString();
  const { error } = await supabaseClient.from("ai_guest_usage").insert({
    ip_hash: ipHash,
    usage_date: args.now.toISOString().slice(0, 10),
    scope_type: args.scopeType,
    scope_id: args.scopeId,
    content_hash: args.contentHash,
    model_identifier: AI_SUMMARY_MODEL_IDENTIFIER,
    model_version: AI_SUMMARY_MODEL_VERSION,
    usage_kind: "summary",
    consumed_at: args.now.toISOString(),
    retention_expires_at: retentionExpiresAt,
  });

  if (error) throw error;
};

const createRetrievalService = (supabaseClient: SupabaseClient) =>
  createAiRetrievalCore({
    async getLatestContentHash(scope) {
      const { data, error } = await supabaseClient
        .from("ai_chunk_embeddings")
        .select("content_hash, updated_at")
        .eq("scope_type", scope.scope_type)
        .eq("scope_id", scope.scope_id)
        .eq("embedding_model", scope.embedding_model)
        .eq("model_version", scope.model_version)
        .order("updated_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (error) throw error;
      return data && typeof data === "object" && "content_hash" in data
        ? String((data as { content_hash?: unknown }).content_hash ?? "")
        : null;
    },
    async getScopeChunks(scope) {
      const { data, error } = await supabaseClient
        .from("ai_chunk_embeddings")
        .select(
          "id, scope_type, scope_id, content_hash, chunk_index, source_label, chunk_text, metadata",
        )
        .eq("scope_type", scope.scope_type)
        .eq("scope_id", scope.scope_id)
        .eq("content_hash", scope.content_hash)
        .eq("embedding_model", scope.embedding_model)
        .eq("model_version", scope.model_version)
        .order("chunk_index", { ascending: true });

      if (error) throw error;
      return (data ?? []) as never;
    },
  });

const createChatService = (supabaseClient: SupabaseClient) =>
  createAiChatSessionService({
    async getExactSession(key) {
      const { data, error } = await supabaseClient
        .from("ai_chat_sessions")
        .select("*")
        .eq("user_id", key.user_id)
        .eq("scope_type", key.scope_type)
        .eq("scope_id", key.scope_id)
        .eq("content_hash", key.content_hash)
        .eq("model_identifier", key.model_identifier)
        .eq("model_version", key.model_version)
        .eq("session_status", "active")
        .order("updated_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (error) throw error;
      return (data ?? null) as never;
    },
    async getLatestScopedSession(key) {
      const { data, error } = await supabaseClient
        .from("ai_chat_sessions")
        .select("*")
        .eq("user_id", key.user_id)
        .eq("scope_type", key.scope_type)
        .eq("scope_id", key.scope_id)
        .eq("model_identifier", key.model_identifier)
        .eq("model_version", key.model_version)
        .order("updated_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (error) throw error;
      return (data ?? null) as never;
    },
    async closeScopedSessionsForOtherHashes(key) {
      const { error } = await supabaseClient
        .from("ai_chat_sessions")
        .update({
          session_status: "closed",
          closed_at: key.closed_at,
          updated_at: key.closed_at,
        })
        .eq("user_id", key.user_id)
        .eq("scope_type", key.scope_type)
        .eq("scope_id", key.scope_id)
        .eq("model_identifier", key.model_identifier)
        .eq("model_version", key.model_version)
        .eq("session_status", "active")
        .neq("content_hash", key.content_hash);

      if (error) throw error;
    },
    async createSession(input) {
      const { data, error } = await supabaseClient
        .from("ai_chat_sessions")
        .insert({
          user_id: input.user_id,
          scope_type: input.scope_type,
          scope_id: input.scope_id,
          content_hash: input.content_hash,
          summary_cache_id: input.summary_cache_id,
          model_identifier: input.model_identifier,
          model_version: input.model_version,
          session_status: "active",
          title: input.title,
          created_at: input.now.toISOString(),
          updated_at: input.now.toISOString(),
        })
        .select("*")
        .single();

      if (error) throw error;
      return data as never;
    },
    async getMessages(session_id) {
      const { data, error } = await supabaseClient
        .from("ai_chat_messages")
        .select("*")
        .eq("session_id", session_id)
        .order("message_index", { ascending: true })
        .order("created_at", { ascending: true });

      if (error) throw error;
      return (data ?? []) as never;
    },
    async appendMessageAtomically(input) {
      const { data, error } = await supabaseClient.rpc(
        "append_ai_chat_message",
        {
          p_message_id: input.message_id,
          p_session_id: input.session_id,
          p_role: input.role,
          p_content: input.content,
          p_citations: input.citations,
          p_retrieval_context: input.retrieval_context,
          p_token_count: input.token_count,
          p_model_identifier: input.model_identifier,
          p_model_version: input.model_version,
          p_created_at: input.created_at,
        },
      );

      if (error) throw error;
      return data as never;
    },
    retrieveSnippets(request) {
      return createRetrievalService(supabaseClient).retrieveSnippets(request);
    },
  });

const countSummaryRowsForOwnedScopes = async (
  supabaseClient: SupabaseClient,
  scopeType: "deck" | "folder" | "data_room",
  scopeIds: string[],
  windowStartIso: string,
  nowIso: string,
): Promise<number> => {
  if (scopeIds.length === 0) return 0;

  const { count, error } = await supabaseClient
    .from("ai_summary_cache")
    .select("id", { count: "exact", head: true })
    .eq("scope_type", scopeType)
    .in("scope_id", scopeIds)
    .in("status", ["ready", "no_content"])
    .gte("generated_at", windowStartIso)
    .lte("generated_at", nowIso);

  if (error) throw error;
  return count ?? 0;
};

const getSignedInUsageCount = async (
  supabaseClient: SupabaseClient,
  userId: string,
  now: Date,
): Promise<number> => {
  const windowStart = new Date(
    now.getTime() - AI_SUMMARY_QUOTA_WINDOW_HOURS * 60 * 60 * 1000,
  );
  const [deckIds, folderIds, roomIds] = await Promise.all([
    getOwnedIds(supabaseClient, "decks", userId),
    getOwnedIds(supabaseClient, "data_room_folders", userId),
    getOwnedIds(supabaseClient, "data_rooms", userId),
  ]);

  const [deckCount, folderCount, roomCount] = await Promise.all([
    countSummaryRowsForOwnedScopes(
      supabaseClient,
      "deck",
      deckIds,
      windowStart.toISOString(),
      now.toISOString(),
    ),
    countSummaryRowsForOwnedScopes(
      supabaseClient,
      "folder",
      folderIds,
      windowStart.toISOString(),
      now.toISOString(),
    ),
    countSummaryRowsForOwnedScopes(
      supabaseClient,
      "data_room",
      roomIds,
      windowStart.toISOString(),
      now.toISOString(),
    ),
  ]);

  return deckCount + folderCount + roomCount;
};

const callOpenAiSummary = async (
  input: AiSummaryGenerateInput,
): Promise<AiSummaryProviderResult> => {
  const userPrompt = buildSummaryPrompt({
    mode: input.mode,
    label: input.source_title ?? input.scope.scope_label ?? input.scope.scope_id,
    content: input.content,
    scanBatch: input.scan_batch,
  });

  let userContent: AiProviderMessageContent = userPrompt;

  let validPages = (input.pages ?? []).filter(page => page.image_url &&
    (input.scan_batch || /^https?:\/\//i.test(page.image_url)));

  const MAX_IMAGES = AI_SUMMARY_IMAGE_BATCH_SIZE;
  if (input.scope.scope_type !== "deck") {
    if (validPages.length > 0) {
      console.log(`[AI-SUMMARY] Dropping ${validPages.length} images for non-deck scope '${input.scope.scope_type}'`);
    }
    validPages = [];
  } else if (!input.scan_batch && validPages.length > MAX_IMAGES) {
    const originalCount = validPages.length;
    // Strip first and last page as they are usually title/contact slides
    const middlePages = validPages.slice(1, validPages.length - 1);
    
    if (middlePages.length > MAX_IMAGES) {
      const step = (middlePages.length - 1) / (MAX_IMAGES - 1);
      const sampled = [];
      for (let i = 0; i < MAX_IMAGES; i++) {
        sampled.push(middlePages[Math.round(i * step)]);
      }
      validPages = sampled;
    } else {
      validPages = middlePages;
    }
    console.log(`[AI-SUMMARY] Truncated ${originalCount} images down to ${validPages.length} using middle-sampling.`);
  }

  if (validPages.length > 0) {
    const images = await Promise.all(validPages.map(async page => {
      const url = page.image_url!;
      return {
        type: "image_url" as const,
        image_url: { url: /^https?:\/\//i.test(url) ? url : await presignGetUrl("decks", url, 900) },
      };
    }));
    userContent = [
      { type: "text", text: userPrompt },
      ...images.flatMap((image, index) => input.scan_batch
        ? [{ type: "text" as const, text: `Page ${validPages[index].page_number}` }, image]
        : [image]),
    ];
  }

  const payload = await callAiProvider({
    model: AI_SUMMARY_MODEL_IDENTIFIER,
    signal: input.signal,
    messages: [
      { role: "system", content: summaryInstructions },
      { role: "user", content: userContent },
    ],
  });

  return {
    summary_text: payload.content,
    usage: {
      input_tokens: payload.usage?.prompt_tokens,
      output_tokens: payload.usage?.completion_tokens,
      total_tokens: payload.usage?.total_tokens,
    },
  };
};

const callOpenAiChat = async (input: {
  summary_text: string | null;
  question: string;
  recent_history: Array<{ role: "user" | "assistant"; content: string }>;
  snippets: AiRetrievedSnippet[];
  scope_type: "deck" | "folder" | "data_room";
  scope_label: string | null;
}): Promise<AiSummaryProviderResult & { model_identifier: string }> => {
  const messages: AiProviderMessage[] = [
    { role: "system", content: chatInstructions },
    {
      role: "user",
      content: JSON.stringify({
        document_evidence: {
          scope: input.scope_type,
          title: input.scope_label,
          orientation_summary: input.summary_text,
          excerpts: input.snippets.map(({ source_label, snippet_text }) => ({
            source: source_label,
            text: snippet_text,
          })),
        },
        conversation_history: input.recent_history,
        current_question: input.question,
      }),
    },
  ];

  const payload = await callAiProvider({
    model: AI_CHAT_MODEL_IDENTIFIER,
    messages,
    chat: true,
  });

  return {
    summary_text: payload.content,
    model_identifier: payload.model,
    usage: {
      input_tokens: payload.usage?.prompt_tokens,
      output_tokens: payload.usage?.completion_tokens,
      total_tokens: payload.usage?.total_tokens,
    },
  };
};

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  const requestStartedAt = Date.now();
  let telemetryContext: Record<string, unknown> = {
    method: request.method,
  };

  try {
    const supabaseClient = getServiceClient();
    const body = await request.json().catch(() => ({}));
    const action = typeof body.action === "string" ? body.action : "summarize";
    const scopeType = typeof body.scope_type === "string"
      ? body.scope_type
      : null;
    const scopeId = typeof body.scope_id === "string" ? body.scope_id : null;

    telemetryContext = {
      ...telemetryContext,
      action,
      scope_type: scopeType,
      scope_id: scopeId,
    };

    if (
      !scopeType ||
      !scopeId ||
      !["deck", "folder", "data_room"].includes(scopeType)
    ) {
      return new Response(
        JSON.stringify({
          error: true,
          code: "INVALID_REQUEST",
          message: "scope_type and scope_id are required.",
        }),
        { status: 400, headers: corsHeaders },
      );
    }

    let roomDeck: AiScopeDocumentRecord | undefined;
    if (scopeType === "deck" && body.room_access !== undefined) {
      const url = Deno.env.get("SUPABASE_URL");
      const key = Deno.env.get("SUPABASE_PUBLISHABLE_KEY") ?? Deno.env.get("SUPABASE_ANON_KEY");
      if (!url || !key) throw new Error("Missing Supabase viewer credentials.");
      const authorization = request.headers.get("Authorization");
      const viewerClient = createClient(url, key, {
        global: authorization ? { headers: { Authorization: authorization } } : undefined,
      });
      roomDeck = await resolveRoomDeckForAi(supabaseClient, viewerClient, scopeId, body.room_access);
    }

    const cacheDependencies: AiSummaryCacheDependencies = {
      async getExactCacheRow(key) {
        const { data, error } = await supabaseClient
          .from("ai_summary_cache")
          .select("*")
          .eq("scope_type", key.scope_type)
          .eq("scope_id", key.scope_id)
          .eq("content_hash", key.content_hash)
          .eq("model_identifier", key.model_identifier)
          .eq("model_version", key.model_version)
          .maybeSingle();
        if (error) throw error;
        return data as never;
      },
      async getLatestCacheRow(key) {
        const { data, error } = await supabaseClient
          .from("ai_summary_cache")
          .select("*")
          .eq("scope_type", key.scope_type)
          .eq("scope_id", key.scope_id)
          .eq("model_identifier", key.model_identifier)
          .eq("model_version", key.model_version)
          .order("updated_at", { ascending: false })
          .limit(1)
          .maybeSingle();
        if (error) throw error;
        return data as never;
      },
      async claimPendingCacheRow(input: AiSummaryCacheWriteInput) {
        const payload = buildAiSummaryCacheRowPayload({
          ...input,
          status: "pending",
        });
        const { data, error } = await supabaseClient.rpc(
          "claim_ai_summary_cache_pending",
          {
            p_scope_type: input.scope_type,
            p_scope_id: input.scope_id,
            p_content_hash: input.content_hash,
            p_model_identifier: input.model_identifier,
            p_model_version: input.model_version,
            p_summary_metadata: payload.summary_metadata ?? {},
            p_last_accessed_at: payload.last_accessed_at,
            p_updated_at: payload.updated_at,
          },
        );
        if (error) throw error;
        return Boolean(data);
      },
      async upsertCacheRow(input) {
        const { error } = await supabaseClient
          .from("ai_summary_cache")
          .upsert(
            {
              scope_type: input.scope_type,
              scope_id: input.scope_id,
              content_hash: input.content_hash,
              model_identifier: input.model_identifier,
              model_version: input.model_version,
              status: input.status,
              summary_text: input.summary_text ?? null,
              summary_metadata: input.summary_metadata ?? {},
              error_message: input.error_message ?? null,
              expires_at: input.expires_at?.toISOString() ?? null,
              generated_at: input.generated_at?.toISOString() ??
                (input.status === "pending"
                  ? null
                  : (input.now ?? new Date()).toISOString()),
              last_accessed_at:
                (input.last_accessed_at ?? input.now ?? new Date())
                  .toISOString(),
              updated_at: (input.now ?? new Date()).toISOString(),
            },
            {
              onConflict:
                "scope_type,scope_id,content_hash,model_identifier,model_version",
            },
          );
        if (error) throw error;
      },
      async markStaleRows(key) {
        const { error } = await supabaseClient
          .from("ai_summary_cache")
          .update({
            status: "stale",
            updated_at: new Date().toISOString(),
          })
          .eq("scope_type", key.scope_type)
          .eq("scope_id", key.scope_id)
          .eq("model_identifier", key.model_identifier)
          .eq("model_version", key.model_version)
          .neq("content_hash", key.content_hash);
        if (error) throw error;
      },
    };
    const cacheService = createAiSummaryCacheServiceWithRetry(
      cacheDependencies,
      (operation) => operation(),
    );

    if (action === "chat") {
      const authenticatedUser = await getAuthenticatedUser(
        supabaseClient,
        request,
      );
      if (!authenticatedUser) {
        return new Response(
          JSON.stringify({
            error: true,
            code: "UNAUTHORIZED",
            message: "Authentication required.",
          }),
          { status: 401, headers: corsHeaders },
        );
      }

      const question = typeof body.question === "string"
        ? body.question.trim()
        : "";
      const contentHash = typeof body.content_hash === "string"
        ? body.content_hash.trim()
        : "";
      if (!question || !contentHash) {
        return new Response(
          JSON.stringify({
            error: true,
            code: "INVALID_REQUEST",
            message: "question and content_hash are required.",
          }),
          { status: 400, headers: corsHeaders },
        );
      }

      const actor = await getSignedInActor(
        supabaseClient,
        authenticatedUser.id,
      );
      const hasScopeAccess = roomDeck || await authorizeScopeAccess(
        supabaseClient,
        actor.user_id,
        scopeType as "deck" | "folder" | "data_room",
        scopeId,
      );
      if (!hasScopeAccess) {
        return new Response(
          JSON.stringify({
            error: true,
            code: "FORBIDDEN",
            message: "You do not have access to this scope.",
          }),
          { status: 403, headers: corsHeaders },
        );
      }

      const chatService = createChatService(supabaseClient);
      const now = new Date();
      const summaryCacheLookup = await cacheService.lookupCache(
        {
          scope_type: scopeType as AiScopeReference["scope_type"],
          scope_id: scopeId,
          content_hash: contentHash,
          model_identifier: AI_SUMMARY_MODEL_IDENTIFIER,
          model_version: AI_SUMMARY_MODEL_VERSION,
        },
        now,
      );

      const summaryContext = {
        summary_cache_id: summaryCacheLookup.cache_row?.id ?? null,
        summary_text: summaryCacheLookup.summary_text ??
          (typeof body.summary_text === "string" ? body.summary_text : null),
      };

      logAiTelemetry("chat_requested", {
        ...telemetryContext,
        auth_state: "signed_in",
        user_id: authenticatedUser.id,
        provider: AI_PROVIDER_NAME,
        model_identifier: AI_CHAT_MODEL_IDENTIFIER,
        model_version: AI_CHAT_MODEL_VERSION,
        embedding_model: AI_EMBEDDING_MODEL_IDENTIFIER,
        embedding_model_version: AI_EMBEDDING_MODEL_VERSION,
        cache_state: summaryCacheLookup.state,
        has_summary_context: Boolean(summaryContext.summary_text),
      });

      const context = await chatService.assembleFollowUpContext({
        scope_type: scopeType as AiScopeReference["scope_type"],
        scope_id: scopeId,
        content_hash: contentHash,
        question,
        actor: {
          auth_state: "signed_in",
          user_id: actor.user_id,
        },
        title: typeof body.title === "string" ? body.title : null,
        summary_context: summaryContext,
        retrieval: {
          embedding_model: AI_EMBEDDING_MODEL_IDENTIFIER,
          model_version: AI_EMBEDDING_MODEL_VERSION,
          max_results: AI_RETRIEVAL_MAX_RESULTS,
          max_characters: AI_RETRIEVAL_MAX_CHARACTERS,
          max_candidates: AI_RETRIEVAL_MAX_CANDIDATES,
        },
        history_limit: 12,
        now,
      });

      const snippets = context.retrieval.snippets.length === 0 && scopeType === "deck"
        ? buildDeckChatEvidence(
          roomDeck ? await buildDeckAiScope(roomDeck)
            : await resolveSignedInScope(supabaseClient, { scope_type: "deck", scope_id: scopeId }, actor.user_id),
          contentHash,
          question,
          summaryCacheLookup.summary_metadata.scan_batches,
        )
        : context.retrieval.snippets;

      const answer = await callOpenAiChat({
        summary_text: context.summary_context.summary_text,
        question: context.prompt_context.question,
        recent_history: context.recent_history.map((message) => ({
          role: message.role === "assistant" ? "assistant" : "user",
          content: message.content,
        })),
        snippets,
        scope_type: context.session.scope_type,
        scope_label: context.session.title ??
          (typeof body.title === "string" ? body.title : null),
      });

      const userMessage = await chatService.appendMessage({
        session: context.session,
        message_id: crypto.randomUUID(),
        role: "user",
        content: question,
        created_at: now,
      });

      const assistantMessage = await chatService.appendMessage({
        session: context.session,
        message_id: crypto.randomUUID(),
        role: "assistant",
        content: answer.summary_text,
        retrieval_context: snippets,
        model_identifier: answer.model_identifier,
        model_version: AI_CHAT_MODEL_VERSION,
        created_at: now,
      });

      logAiTelemetry("chat_completed", {
        ...telemetryContext,
        auth_state: "signed_in",
        user_id: actor.user_id,
        provider: AI_PROVIDER_NAME,
        model_identifier: answer.model_identifier,
        model_version: AI_CHAT_MODEL_VERSION,
        embedding_model: AI_EMBEDDING_MODEL_IDENTIFIER,
        embedding_model_version: AI_EMBEDDING_MODEL_VERSION,
        session_id: context.session.id,
        content_hash: contentHash,
        cache_state: summaryCacheLookup.state,
        retrieval_count: snippets.length,
        duration_ms: Date.now() - requestStartedAt,
      });

      return new Response(
        JSON.stringify({
          scope_type: scopeType,
          scope_id: scopeId,
          content_hash: contentHash,
          summary_text: summaryContext.summary_text,
          session_id: context.session.id,
          messages: [
            { id: userMessage.id, role: "user", content: userMessage.content },
            {
              id: assistantMessage.id,
              role: "assistant",
              content: assistantMessage.content,
            },
          ],
          assistant_message: {
            id: assistantMessage.id,
            role: "assistant",
            content: assistantMessage.content,
          },
        }),
        { status: 200, headers: corsHeaders },
      );
    }

    const authenticatedUser = await getAuthenticatedUser(
      supabaseClient,
      request,
    );

    if (!authenticatedUser) {
      if (scopeType !== "deck") {
        return new Response(
          JSON.stringify({
            error: true,
            code: "FORBIDDEN",
            message: "Guest summaries are available for decks only.",
          }),
          { status: 403, headers: corsHeaders },
        );
      }

      const ipAddress = getClientIpAddress(request);
      const actor = getGuestActor(ipAddress);
      const guestCacheService = cacheService;
      const orchestrator = createAiSummaryInitialOrchestrator({
        resolveScope: (reference) =>
          roomDeck ? buildDeckAiScope(roomDeck) : reference.scope_type === "deck"
            ? getScopeResolutionFromPublicDeck(
              supabaseClient,
              reference.scope_id,
            )
            : Promise.reject(new Error("Unsupported guest scope.")),
        lookupCache: (key, currentNow) =>
          guestCacheService.lookupCache(key, currentNow),
        claimCache: (input) => guestCacheService.claimCache(input),
        writeCache: (input) => guestCacheService.writeCache(input),
        getUsageCount: (_, currentNow) =>
          getGuestSummaryUsageCount(supabaseClient, ipAddress, currentNow),
        recordUsage: (_, cacheKey, consumedAt) =>
          recordGuestSummaryUsage(supabaseClient, {
            ipAddress,
            scopeType: cacheKey.scope_type,
            scopeId: cacheKey.scope_id,
            contentHash: cacheKey.content_hash,
            now: consumedAt,
          }),
        generateSummary: callOpenAiSummary,
      });

      logAiTelemetry("summary_requested", {
        ...telemetryContext,
        auth_state: "guest",
        provider: AI_PROVIDER_NAME,
        model_identifier: AI_SUMMARY_MODEL_IDENTIFIER,
        model_version: AI_SUMMARY_MODEL_VERSION,
      });

      const result = await orchestrator.summarize({
        scope_type: "deck",
        scope_id: scopeId,
        actor,
        model_identifier: AI_SUMMARY_MODEL_IDENTIFIER,
        model_version: AI_SUMMARY_MODEL_VERSION,
      });

      logAiTelemetry("summary_resolved", {
        ...telemetryContext,
        auth_state: "guest",
        provider: AI_PROVIDER_NAME,
        model_identifier: AI_SUMMARY_MODEL_IDENTIFIER,
        model_version: AI_SUMMARY_MODEL_VERSION,
        status: result.status,
        cache_state: result.cache.state,
        cache_hit: result.cache.hit,
        cached_reopen: result.cache.cached_reopen,
        should_regenerate: result.cache.should_regenerate,
        content_hash: result.scope.content_hash,
        partial_data: result.partial_data,
        no_content: result.no_content,
        usage_count: result.usage.usage_count,
        quota_allowed: result.usage.quota?.allowed ?? null,
        quota_limit: result.usage.quota?.limitPer24Hours ?? null,
        quota_remaining: result.usage.quota?.remaining ?? null,
        duration_ms: Date.now() - requestStartedAt,
      });

      const statusCode = result.status === "quota_limited"
        ? 429
        : result.status === "generating"
        ? 202
        : 200;

      return new Response(JSON.stringify(result), {
        status: statusCode,
        headers: corsHeaders,
      });
    }

    const actor = await getSignedInActor(supabaseClient, authenticatedUser.id);
    const orchestrator = createAiSummaryInitialOrchestrator({
      resolveScope: (reference) =>
        roomDeck ? buildDeckAiScope(roomDeck)
          : resolveSignedInScope(supabaseClient, reference, authenticatedUser.id),
      lookupCache: (key, currentNow) =>
        cacheService.lookupCache(key, currentNow),
      claimCache: (input) => cacheService.claimCache(input),
      writeCache: (input) => cacheService.writeCache(input),
      getUsageCount: (_, currentNow) =>
        getSignedInUsageCount(supabaseClient, authenticatedUser.id, currentNow),
      generateSummary: callOpenAiSummary,
    });

    logAiTelemetry("summary_requested", {
      ...telemetryContext,
      auth_state: "signed_in",
      user_id: actor.user_id,
      provider: AI_PROVIDER_NAME,
      model_identifier: AI_SUMMARY_MODEL_IDENTIFIER,
      model_version: AI_SUMMARY_MODEL_VERSION,
    });

    const result = await orchestrator.summarize({
      scope_type: scopeType as AiScopeReference["scope_type"],
      scope_id: scopeId,
      actor,
      model_identifier: AI_SUMMARY_MODEL_IDENTIFIER,
      model_version: AI_SUMMARY_MODEL_VERSION,
    });

    logAiTelemetry("summary_resolved", {
      ...telemetryContext,
      auth_state: "signed_in",
      user_id: authenticatedUser.id,
      provider: AI_PROVIDER_NAME,
      model_identifier: AI_SUMMARY_MODEL_IDENTIFIER,
      model_version: AI_SUMMARY_MODEL_VERSION,
      status: result.status,
      cache_state: result.cache.state,
      cache_hit: result.cache.hit,
      cached_reopen: result.cache.cached_reopen,
      should_regenerate: result.cache.should_regenerate,
      content_hash: result.scope.content_hash,
      partial_data: result.partial_data,
      no_content: result.no_content,
      usage_count: result.usage.usage_count,
      quota_allowed: result.usage.quota?.allowed ?? null,
      quota_limit: result.usage.quota?.limitPer24Hours ?? null,
      quota_remaining: result.usage.quota?.remaining ?? null,
      duration_ms: Date.now() - requestStartedAt,
    });

    const statusCode = result.status === "quota_limited"
      ? 429
      : result.status === "generating"
      ? 202
      : 200;

    return new Response(JSON.stringify(result), {
      status: statusCode,
      headers: corsHeaders,
    });
  } catch (error) {
    if (error instanceof DeckSummaryAccessError) {
      return new Response(JSON.stringify({
        error: true,
        code: "DECK_SCOPE_UNAVAILABLE",
        message: error.message,
      }), { status: 404, headers: corsHeaders });
    }
    const message = toErrorMessage(error);
    logAiTelemetry("request_failed", {
      ...telemetryContext,
      error_message: message,
      error_type: error instanceof Error
        ? error.name
        : error && typeof error === "object"
        ? "object"
        : typeof error,
      error_payload: error && typeof error === "object"
        ? (() => {
          try {
            return JSON.parse(JSON.stringify(error));
          } catch {
            return null;
          }
        })()
        : null,
      duration_ms: Date.now() - requestStartedAt,
    });
    return new Response(
      JSON.stringify({
        error: true,
        code: "INTERNAL_ERROR",
        message: INTERNAL_ERROR_MESSAGE,
      }),
      { status: 500, headers: corsHeaders },
    );
  }
});
