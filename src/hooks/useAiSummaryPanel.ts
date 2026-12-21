import { analyticsId } from "../utils/analyticsId";
import { productAnalytics, type AnalyticsSourceSurface } from "../services/productAnalytics";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import {
  aiSummaryService,
  type AiSummaryChatMessage,
  type AiSummaryChatResult,
} from "../services/aiSummaryService";
import { analyticsService } from "../services/analyticsService";
import { TIER_CONFIG, type Tier } from "../constants/tiers";
import { useMyEntitlements } from "./useTierEntitlements";
import type { AiSummaryInitialResult } from "../services/aiSummaryInitialOrchestrator";
import type { AiDeckAccess, AiRoomAccess, AiScopeType } from "../services/aiScopeResolutionBuilder";

export interface AiSummaryPanelScope {
  scope_type: AiScopeType;
  scope_id: string;
  scope_label?: string | null;
  room_access?: AiRoomAccess;
  deck_access?: AiDeckAccess;
}

export interface AiSummaryPanelMetaItem {
  label: string;
  value: string;
}

export interface UseAiSummaryPanelOptions {
  sourceSurface?: AnalyticsSourceSurface;
  onRequireAuth: () => void;
  isGuest: boolean;
  tier?: Tier;
}

export interface AiSummaryPanelState {
  isOpen: boolean;
  isSummaryLoading: boolean;
  isChatLoading: boolean;
  summary: string | null;
  summaryMeta: AiSummaryPanelMetaItem[];
  summaryNotice: string | null;
  summaryNoticeTone: "default" | "success" | "warning";
  chatMessages: AiSummaryChatMessage[];
  chatInputValue: string;
  isChatLocked: boolean;
  activeScope: AiSummaryPanelScope | null;
  activeResult: AiSummaryInitialResult | null;
}

const getSummaryNotice = (result: AiSummaryInitialResult): {
  notice: string | null;
  tone: "default" | "success" | "warning";
} => {
  if (result.status === "quota_limited") {
    const quota = result.usage.quota;
    if (quota?.scope === "guest") {
      return {
        notice: "No summaries left today. Sign in to unlock more AI usage.",
        tone: "warning",
      };
    }

    return {
      notice: "No summaries left today on your current plan.",
      tone: "warning",
    };
  }

    const missingPages = result.metadata?.summary_metadata?.scan_missing_pages;
  if (Array.isArray(missingPages) && missingPages.length) {
    return {
      notice: `This summary couldn't cover pages ${missingPages.join(", ")}.`,
      tone: "warning",
    };
  }

  return {
    notice: null,
    tone: "default",
  };
};

const getEffectiveTier = (isGuest: boolean, tier?: Tier): Tier =>
  isGuest ? "FREE" : tier ?? "FREE";

const getSummariesLeft = (
  result: AiSummaryInitialResult,
): number | null => {
  const quota = result.usage.quota;
  if (!quota) return null;

  const shouldDecrementAfterFreshSummary =
    result.status === "completed" &&
    quota.allowed &&
    quota.chargeable &&
    !result.cache.cached_reopen;

  return Math.max(
    quota.remaining - (shouldDecrementAfterFreshSummary ? 1 : 0),
    0,
  );
};

const buildSummaryMeta = (
  result: AiSummaryInitialResult,
  isGuest: boolean,
  tier?: Tier,
  configuredCreditLimit?: number,
): AiSummaryPanelMetaItem[] => {
  const effectiveTier = getEffectiveTier(isGuest, tier);
  const tierConfig = TIER_CONFIG[effectiveTier];
  const summariesLeft = getSummariesLeft(result);
  const dailyCreditLimit = configuredCreditLimit ?? tierConfig.aiSummariesPerDay;

  return [
    {
      label: "AI credits left",
      value:
        summariesLeft === null
          ? `${dailyCreditLimit} / day`
          : `${summariesLeft} left today`,
    },
    {
      label: "Chats",
      value: isGuest
        ? "Sign in required"
        : "Uses your daily AI credits",
    },
  ];
};

const getSummaryText = (result: AiSummaryInitialResult | null): string | null =>
  result?.summary_text ?? null;

export function useAiSummaryPanel({
  onRequireAuth,
  sourceSurface = "saved_library",
  isGuest,
  tier,
}: UseAiSummaryPanelOptions) {
  const entitlements = useMyEntitlements(!isGuest, tier);
  const [isOpen, setIsOpen] = useState(false);
  const [isSummaryLoading, setIsSummaryLoading] = useState(false);
  const [isChatLoading, setIsChatLoading] = useState(false);
  const [summaryResult, setSummaryResult] = useState<AiSummaryInitialResult | null>(null);
  const [chatMessages, setChatMessages] = useState<AiSummaryChatMessage[]>([]);
  const [chatInputValue, setChatInputValue] = useState("");
  const [activeScope, setActiveScope] = useState<AiSummaryPanelScope | null>(null);
  const [summaryNotice, setSummaryNotice] = useState<string | null>(null);
  const [summaryNoticeTone, setSummaryNoticeTone] =
    useState<AiSummaryPanelState["summaryNoticeTone"]>("default");
  const activeRequestKeyRef = useRef<string | null>(null);
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      activeRequestKeyRef.current = null;
    };
  }, []);

  const failedSummaryScope = useRef<string | null>(null);
  const failedChatScope = useRef<string | null>(null);
  const isChatLocked = isGuest;

  const setResultState = useCallback((result: AiSummaryInitialResult) => {
    setSummaryResult(result);
    const notice = getSummaryNotice(result);
    setSummaryNotice(notice.notice);
    setSummaryNoticeTone(notice.tone);
  }, []);

  const open = useCallback(() => setIsOpen(true), []);
  const close = useCallback(() => setIsOpen(false), []);

  const requestSummary = useCallback(async (
    scope: AiSummaryPanelScope,
  ): Promise<AiSummaryInitialResult | null> => {
    const requestKey = `${scope.scope_type}:${scope.scope_id}`;
    const requestId = analyticsId();
    if (failedSummaryScope.current === requestKey) productAnalytics.capture("ai_summary_retry_clicked", { source_surface: sourceSurface, scope_type: scope.scope_type, scope_id: scope.scope_id, plan: tier, auth_state: isGuest ? "guest" : "signed_in" });
    setActiveScope(scope);
    setIsOpen(true);

    analyticsService.trackAiSummaryRequested({
      scope_type: scope.scope_type,
      scope_id: scope.scope_id,
      scope_label: scope.scope_label ?? null,
      source_surface: sourceSurface, plan: tier, request_id: requestId,
      auth_state: isGuest ? "guest" : "signed_in",
    });

    activeRequestKeyRef.current = requestId;
    setSummaryResult(null);
    setChatMessages([]);
    setChatInputValue("");
    setIsChatLoading(false);
    setIsSummaryLoading(true);
    setSummaryNotice(null);
    setSummaryNoticeTone("default");

    try {
      const result = await aiSummaryService.summarizeScope({
        scope_type: scope.scope_type,
        scope_id: scope.scope_id,
        title: scope.scope_label ?? null,
        ...(scope.room_access && { room_access: scope.room_access }),
        ...(scope.deck_access && { deck_access: scope.deck_access }),
      });
      analyticsService.trackAiSummaryResolved({
        scope_type: scope.scope_type,
        scope_id: scope.scope_id,
        scope_label: scope.scope_label ?? null,
        source_surface: sourceSurface, plan: tier, request_id: requestId,
        auth_state: isGuest ? "guest" : "signed_in",
        status: result.status,
        cache_state: result.cache.state,
        cached_reopen: result.cache.cached_reopen,
        partial_data: result.partial_data,
        no_content: result.no_content,
        usage_count: result.usage.usage_count,
        quota_limit: result.usage.quota?.limitPer24Hours ?? null,
        quota_remaining: result.usage.quota?.remaining ?? null,
        quota_scope: result.usage.quota?.scope ?? null,
      });
      if (activeRequestKeyRef.current === requestId) {
        failedSummaryScope.current = null;
        setResultState(result);
      }
      return result;
    } catch (error) {
      const status = (error as { status?: number } | null)?.status;
      analyticsService.trackAiSummaryResolved({
        scope_type: scope.scope_type,
        scope_id: scope.scope_id,
        scope_label: scope.scope_label ?? null,
        source_surface: sourceSurface, plan: tier, request_id: requestId,
        auth_state: isGuest ? "guest" : "signed_in",
        status: "error",
        failure_code: status === 403 || status === 404
          ? "summary_unavailable"
          : status === 401 ? "summary_requires_auth" : "summary_failed",
        error_message: error instanceof Error ? error.message : String(error),
      });
      if (activeRequestKeyRef.current !== requestId) return null;
      failedSummaryScope.current = requestKey;
      throw error;
    } finally {
      if (activeRequestKeyRef.current === requestId) {
        setIsSummaryLoading(false);
      }
    }
  }, [isGuest, setResultState, tier, sourceSurface]);

  const submitChat = useCallback(async () => {
    if (!activeScope || !summaryResult) return;

    const question = chatInputValue.trim();
    if (!question) return;

    if (!summaryResult.summary_text) {
      return;
    }

    const chatRequestId = analyticsId();
    const summaryRequestId = activeRequestKeyRef.current;
    const isCurrentChat = () => mounted.current && activeRequestKeyRef.current === summaryRequestId;
    const chatScopeKey = `${activeScope.scope_type}:${activeScope.scope_id}`;
    if (failedChatScope.current === chatScopeKey) productAnalytics.capture("ai_summary_chat_retry_clicked", { source_surface: sourceSurface, scope_type: activeScope.scope_type, scope_id: activeScope.scope_id, plan: tier });
    analyticsService.trackAiSummaryChatSubmitted({
      scope_type: activeScope.scope_type,
      scope_id: activeScope.scope_id,
      scope_label: activeScope.scope_label ?? null,
      source_surface: sourceSurface, plan: tier, request_id: chatRequestId,
      auth_state: isGuest ? "guest" : "signed_in",
    });

    setIsChatLoading(true);
    const userMessageId = `user-${Date.now()}`;
    const userMessage: AiSummaryChatMessage = {
      id: userMessageId,
      role: "user",
      content: question,
    };
    setChatMessages((prev) => [...prev, userMessage]);
    setChatInputValue("");

    try {
      failedChatScope.current = null;
      const result: AiSummaryChatResult = await aiSummaryService.sendChatMessage({
        scope_type: activeScope.scope_type,
        scope_id: activeScope.scope_id,
        content_hash: summaryResult.scope.content_hash,
        question,
        title: activeScope.scope_label ?? null,
        summary_text: getSummaryText(summaryResult),
        ...(activeScope.room_access && { room_access: activeScope.room_access }),
        ...(activeScope.deck_access && { deck_access: activeScope.deck_access }),
      });

      analyticsService.trackAiSummaryChatResolved({
        scope_type: activeScope.scope_type,
        scope_id: activeScope.scope_id,
        scope_label: activeScope.scope_label ?? null,
        source_surface: sourceSurface, plan: tier, request_id: chatRequestId,
        auth_state: isGuest ? "guest" : "signed_in",
        status: "completed",
        session_id: result.session_id,
        message_count: Array.isArray(result.messages) ? result.messages.length : null,
      });
      if (!isCurrentChat()) return;

      const assistantMessage = Array.isArray(result.messages) && result.messages.length > 0
        ? [...result.messages].reverse().find(message => message.role === "assistant")
        : result.assistant_message;
      if (assistantMessage) setChatMessages(prev => [...prev, assistantMessage]);
    } catch (error) {
      const status = (error as { status?: number } | null)?.status;
      analyticsService.trackAiSummaryChatResolved({
        scope_type: activeScope.scope_type,
        scope_id: activeScope.scope_id,
        scope_label: activeScope.scope_label ?? null,
        source_surface: sourceSurface, plan: tier, request_id: chatRequestId,
        auth_state: isGuest ? "guest" : "signed_in",
        status: status === 401 || status === 403 ? "auth_required" : "error",
        error_message: error instanceof Error ? error.message : String(error),
      });
      if (!isCurrentChat()) return;
      failedChatScope.current = chatScopeKey;
      setChatMessages((prev) => prev.filter((message) => message.id !== userMessageId));
      setChatInputValue(question);
      setSummaryNotice(null);
      setSummaryNoticeTone("default");
      console.error("AI summary chat failed", error);
      toast.error("Deckly AI could not answer right now. Please try again.");
      if (status === 401 || status === 403) {
        analyticsService.trackAiSummaryAuthPrompt({
          scope_type: activeScope.scope_type,
          scope_id: activeScope.scope_id,
          scope_label: activeScope.scope_label ?? null,
          source_surface: sourceSurface, plan: tier, request_id: chatRequestId,
          auth_state: isGuest ? "guest" : "signed_in",
          status: "chat_locked",
        });
        onRequireAuth();
      }
    } finally {
      if (isCurrentChat()) setIsChatLoading(false);
    }
  }, [activeScope, chatInputValue, isGuest, onRequireAuth, summaryResult, tier, sourceSurface]);

  const state: AiSummaryPanelState = {
    isOpen,
    isSummaryLoading,
    isChatLoading,
    summary: getSummaryText(summaryResult),
    summaryMeta: summaryResult
      ? buildSummaryMeta(
        summaryResult,
        isGuest,
        tier,
        entitlements.data?.limits.aiCreditsPerDay,
      )
      : [],
    summaryNotice,
    summaryNoticeTone,
    chatMessages,
    chatInputValue,
    isChatLocked,
    activeScope,
    activeResult: summaryResult,
  };

  return {
    state,
    open,
    close,
    requestSummary,
    setChatInputValue,
    submitChat,
    setIsOpen,
    setChatMessages,
    setSummaryResult,
  };
}
