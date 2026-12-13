import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useSearchParams } from "react-router-dom";
import { useAuth } from "../../contexts/AuthContext";
import { useAiSummaryPanel } from "../../hooks/useAiSummaryPanel";
import type { Deck } from "../../types";
import type { AiRoomAccess } from "../../services/aiScopeResolutionBuilder";
import { AuthModal } from "../auth/AuthModal";
import { TierUpsellModal } from "../dashboard/TierUpsellModal";
import { AiSummarySidebar } from "./AiSummarySidebar";
import { ViewerSummaryButton } from "./DocumentViewerLayout";
import { Button } from "../ui/button";

type SummaryFailure = "unavailable" | "sign-in" | "retry";

export function RoomAiSummary({ deck, isOwner = false, roomAccess, panelHost }: {
  deck: Pick<Deck, "id" | "title" | "status">;
  isOwner?: boolean;
  roomAccess?: AiRoomAccess;
  panelHost: HTMLDivElement | null;
}) {
  const { session, profile } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const [authMessage, setAuthMessage] = useState<string | null>(null);
  const [showUpgrade, setShowUpgrade] = useState(false);
  const [failure, setFailure] = useState<SummaryFailure | null>(null);
  const mounted = useRef(false);
  const pending = useRef(false);
  const openedFromLink = useRef(false);
  const requireAuth = useCallback(() => setAuthMessage("Sign in to continue with AI Summary."), []);
  const { requestSummary, state, open, close, setChatInputValue, submitChat } = useAiSummaryPanel({
    sourceSurface: "room_viewer",
    onRequireAuth: requireAuth,
    isGuest: !session,
    tier: profile?.tier ?? "FREE",
  });
  const processing = deck.status === "PENDING" || deck.status === "CONVERTING";

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const summarize = useCallback(async () => {
    if (pending.current) return;
    setFailure(null);
    if (processing) {
      open();
      return;
    }
    pending.current = true;
    try {
      await requestSummary({ scope_type: "deck", scope_id: deck.id, scope_label: deck.title, room_access: roomAccess });
    } catch (error) {
      if (!mounted.current) return;
      const status = (error as { status?: number } | undefined)?.status;
      if (status === 401 && !session) setFailure("sign-in");
      else if (status === 401 || status === 403 || status === 404) setFailure("unavailable");
      else setFailure("retry");
    } finally {
      pending.current = false;
    }
  }, [deck.id, deck.title, open, processing, requestSummary, roomAccess, session]);

  useEffect(() => {
    if (searchParams.get("ai") !== "summary") {
      openedFromLink.current = false;
      return;
    }
    if (openedFromLink.current) return;
    openedFromLink.current = true;
    const next = new URLSearchParams(searchParams);
    next.delete("ai");
    setSearchParams(next, { replace: true });
    void summarize();
  }, [searchParams, setSearchParams, summarize]);

  const result = state.activeResult;
  let emptyMessage = "No summary is available for this document yet.";
  let summaryAction = null;
  if (processing) {
    emptyMessage = "This document is still processing. Try AI Summary again when it’s ready.";
  } else if (failure === "unavailable") {
    emptyMessage = "AI Summary is unavailable for this document with your current access.";
  } else if (failure === "sign-in") {
    emptyMessage = "Sign in to request an AI summary for this document.";
    summaryAction = <Button type="button" size="sm" onClick={requireAuth}>Sign in</Button>;
  } else if (failure === "retry" || result?.status === "generating") {
    emptyMessage = failure ? "The summary couldn’t load. You can retry from this document."
      : "A summary is still being generated. Check again in a moment.";
    summaryAction = <Button type="button" variant="outline" size="sm" onClick={() => void summarize()}>
      {failure ? "Retry summary" : "Check again"}
    </Button>;
  } else if (result?.status === "no_content") {
    emptyMessage = "There’s no readable text to summarize in this document.";
  } else if (result?.status === "quota_limited") {
    emptyMessage = "You’ve reached your daily AI summary limit.";
    if (result.usage.quota?.scope === "guest") {
      summaryAction = <Button type="button" size="sm" onClick={requireAuth}>Sign in</Button>;
    } else if (result.usage.quota?.nextAction === "upgrade") {
      summaryAction = <Button type="button" size="sm" onClick={() => setShowUpgrade(true)}>View plans</Button>;
    }
  }

  return (
    <>
      <ViewerSummaryButton disabled={state.isSummaryLoading} onClick={() => void summarize()} />
      {panelHost && createPortal(<>
      <AiSummarySidebar
        roomDocked
        isOpen={state.isOpen && !authMessage && !showUpgrade}
        onClose={close}
        onRequireAuth={requireAuth}
        title="AI Summary"
        privacyLabel={isOwner ? "Owner preview" : session ? "Signed-in view" : "Investor view"}
        documentTitle={deck.title}
        summary={processing ? null : state.summary}
        isSummaryLoading={state.isSummaryLoading}
        summaryEmptyMessage={emptyMessage}
        summaryAction={summaryAction}
        summaryMeta={state.summaryMeta}
        summaryNotice={state.summaryNotice}
        summaryNoticeTone={state.summaryNoticeTone}
        chatMessages={state.chatMessages}
        chatInputValue={state.chatInputValue}
        onChatInputChange={setChatInputValue}
        onChatSubmit={submitChat}
        isChatLoading={state.isChatLoading}
        isChatLocked={state.isChatLocked}
      />
      <AuthModal isOpen={authMessage !== null} message={authMessage ?? ""}
        onClose={() => setAuthMessage(null)} redirectTo={window.location.href} />
      <TierUpsellModal isOpen={showUpgrade} onClose={() => setShowUpgrade(false)}
        featureName="AI summaries" upgradeSource="ai_summary_limit" />
      </>, panelHost)}
    </>
  );
}
