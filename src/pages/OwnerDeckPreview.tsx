import { useCallback, useEffect, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { motion, AnimatePresence } from "framer-motion";
import { toast } from "sonner";
import {
  ArrowLeft,
  AlertCircle,
  Check,
} from "lucide-react";
import { StandaloneDocumentViewer } from "../components/viewer/StandaloneDocumentViewer";
import { AuthModal } from "../components/auth/AuthModal";
import { NotesSidebar } from "../components/viewer/NotesSidebar";
import { AiSummarySidebar } from "../components/viewer/AiSummarySidebar";
import { TierUpsellModal } from "../components/dashboard/TierUpsellModal";
import { deckService } from "../services/deckService";
import { supabase } from "../services/supabase";
import { useAuth } from "../contexts/AuthContext";
import { useAiSummaryPanel } from "../hooks/useAiSummaryPanel";
import { Deck } from "../types";
import type { Tier } from "../constants/tiers";
import {
  useIsDeckSaved,
  useSaveToLibraryMutation,
} from "../hooks/useViewerQueries";

function OwnerDeckPreview() {
  const { deckId } = useParams<{ deckId: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const { session, profile } = useAuth();
  const [deck, setDeck] = useState<Deck | null>(null);
  const [viewerEmail, setViewerEmail] = useState<string | undefined>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isOwner, setIsOwner] = useState(true);
  const [showAuthModal, setShowAuthModal] = useState(false);
  const [showSuccessToast, setShowSuccessToast] = useState(false);
  const [isNotesOpen, setIsNotesOpen] = useState(false);
  const [showUpgradeModal, setShowUpgradeModal] = useState(false);

  useEffect(() => {
    if (session?.user?.email) {
      setViewerEmail(session.user.email);
    } else {
      setViewerEmail(undefined);
    }
  }, [session]);

  useEffect(() => {
    const controller = new AbortController();

    async function loadDeck() {
      if (!deckId) {
        setDeck(null);
        setError(null);
        setLoading(false);
        return;
      }

      setError(null);
      setDeck(null);
      setLoading(true);

      try {
        const data = await deckService.getDeckById(deckId);
        if (controller.signal.aborted) return;
        setDeck(data);

        const {
          data: { session: currentSession },
        } = await supabase.auth.getSession();
        const userIsOwner = currentSession?.user?.id === data.user_id;
        setIsOwner(userIsOwner);

        if (userIsOwner) {
          const fullDeck = await deckService.getDeckById(data.id);
          if (controller.signal.aborted) return;
          setDeck(fullDeck);
        } else if (!data.require_email && !data.require_password) {
          try {
            const payload = await deckService.getDeckPayload(data.slug);
            const resolvedPayload = payload.signed_url
              ? { ...payload, file_url: payload.signed_url, expires_in: payload.expires_in }
              : payload;
            setDeck({ ...data, ...resolvedPayload });
          } catch {
            throw new Error("Failed to load document content.");
          }
        }
      } catch (err: unknown) {
        if (err instanceof DOMException && err.name === "AbortError") return;
        if (controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : "Failed to load preview.");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }

    loadDeck();
    return () => controller.abort();
  }, [deckId]);

  const { data: isSaved = false } = useIsDeckSaved(deck?.id, session?.user?.id);
  const saveToLibraryMutation = useSaveToLibraryMutation(session?.user?.id);
  const aiSummary = useAiSummaryPanel({
    sourceSurface: "document_editor",
    onRequireAuth: () => {
      setShowAuthModal(true);
    },
    isGuest: !session,
    tier: (profile?.tier as Tier) || "FREE",
  });

  useEffect(() => {
    if (session && deck) {
      const pendingDeckId = localStorage.getItem("pending_save_deck_id");
      if (pendingDeckId === deck.id) {
        localStorage.removeItem("pending_save_deck_id");
        if (!isSaved) {
          saveToLibraryMutation.mutate({ deckId: deck.id, save: true });
          setShowSuccessToast(true);
          setTimeout(() => setShowSuccessToast(false), 3000);
        }
      }

      if (isSaved) {
        deckService.updateLibraryLastViewed(deck.id);
      }
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, deck?.id, isSaved]);

  const handleSummarize = useCallback(async () => {
    if (!deck) return;

    try {
      const result = await aiSummary.requestSummary({
        scope_type: "deck",
        scope_id: deck.id,
        scope_label: deck.title,
      });
      if (!result) return;

      if (result.status === "quota_limited" && result.usage.quota?.nextAction === "upgrade") {
        setShowUpgradeModal(true);
      }
    } catch (error) {
      const status = (error as { status?: number } | undefined)?.status;
      if (status === 401 || status === 403) {
        setShowAuthModal(true);
        return;
      }

      console.error("Failed to load AI summary", error);
      toast.error("Failed to load the AI summary. Please try again.");
    }
  }, [aiSummary, deck]);

  const requestDownload = useCallback(async (requestId: string) => {
    if (!deck) throw new Error("Deck not loaded");
    return deckService.requestDeckDownload(deck.slug, undefined, profile?.handle ?? null, {
      requestId,
      visitorId: `owner-${session?.user?.id ?? "preview"}`,
      viewerEmail,
    });
  }, [deck, profile?.handle, session?.user?.id, viewerEmail]);

  useEffect(() => {
    if (!deck) return;
    if (searchParams.get("ai") !== "summary") return;

    void handleSummarize();
    setSearchParams((current) => {
      const next = new URLSearchParams(current);
      next.delete("ai");
      return next;
    }, { replace: true });
  }, [deck, handleSummarize, searchParams, setSearchParams]);

  const handleSave = async () => {
    if (!deck) return;

    if (!session) {
      localStorage.setItem("pending_save_deck_id", deck.id);
      setShowAuthModal(true);
      return;
    }

    const nextSaveState = !isSaved;

    if (nextSaveState) {
      setShowSuccessToast(true);
      setTimeout(() => setShowSuccessToast(false), 3000);
    }

    saveToLibraryMutation.mutate({ deckId: deck.id, save: nextSaveState });
  };

  return (
    <div className="fixed inset-0 bg-ui-canvas flex flex-col items-stretch overflow-hidden">
      <AnimatePresence mode="wait">
        {loading ? (
          <motion.div
            key="loading"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="absolute inset-0 z-50 flex flex-col items-center justify-center gap-4 bg-ui-canvas"
          >
            <div className="relative">
              <div className="w-12 h-12 rounded-full border-2 border-ui-border" />
              <div className="absolute inset-0 w-12 h-12 rounded-full border-t-2 border-ui-primary animate-spin" />
            </div>
            <p className="text-ui-muted text-xs font-semibold tracking-wider">
              Loading Presentation...
            </p>
          </motion.div>
        ) : error || !deck ? (
          <motion.div
            key="error"
            initial={{ opacity: 0, scale: 0.98 }}
            animate={{ opacity: 1, scale: 1 }}
            className="absolute inset-0 z-50 flex items-center justify-center p-6 bg-ui-canvas"
          >
            <div className="max-w-md w-full bg-ui-surface border border-ui-border rounded-lg p-10 text-center shadow-xl">
              <div className="w-16 h-16 bg-red-500/10 rounded-full flex items-center justify-center text-ui-destructive mx-auto mb-6">
                <AlertCircle size={32} />
              </div>
              <h2 className="text-xl font-bold text-ui-text mb-3">
                Preview Unavailable
              </h2>
              <p className="text-ui-muted text-sm leading-relaxed mb-8">
                {error || "This preview could not be loaded."}
              </p>
              <Link to="/content">
                <button className="w-full px-6 py-3 bg-ui-primary text-ui-primary-text font-semibold rounded-md flex items-center justify-center gap-2 hover:brightness-95 transition-colors">
                  <ArrowLeft size={18} />
                  Return to Content
                </button>
              </Link>
            </div>
          </motion.div>
        ) : (
          <motion.div
            key="viewer"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            className="relative flex min-h-0 flex-1 items-stretch"
          >
            <StandaloneDocumentViewer
              deck={deck}
              isOwner={isOwner}
              viewerEmail={viewerEmail}
              exitTo="/content"
              exitLabel="Back to Content"
              isSaved={isSaved}
              isSaving={saveToLibraryMutation.isPending}
              onSave={handleSave}
              onNotes={() => setIsNotesOpen(true)}
              onSummary={() => void handleSummarize()}
              summaryLoading={aiSummary.state.isSummaryLoading}
              onDownload={requestDownload}
              navigationPaused={isNotesOpen || aiSummary.state.isOpen}
            />
          </motion.div>
        )}
      </AnimatePresence>

      <AuthModal isOpen={showAuthModal} onClose={() => setShowAuthModal(false)} redirectTo={window.location.href} />

      <AiSummarySidebar
        isOpen={aiSummary.state.isOpen && !showAuthModal && !showUpgradeModal}
        onClose={aiSummary.close}
        onRequireAuth={() => setShowAuthModal(true)}
        title="AI Summary"
        privacyLabel={isOwner ? "Owner view" : "Investor view"}
        documentTitle={aiSummary.state.activeScope?.scope_label ?? deck?.title}
        summary={aiSummary.state.summary}
        isSummaryLoading={aiSummary.state.isSummaryLoading}
        summaryEmptyMessage="Summary will appear here when available."
        summaryMeta={aiSummary.state.summaryMeta}
        summaryNotice={aiSummary.state.summaryNotice}
        summaryNoticeTone={aiSummary.state.summaryNoticeTone}
        chatMessages={aiSummary.state.chatMessages}
        chatInputValue={aiSummary.state.chatInputValue}
        onChatInputChange={aiSummary.setChatInputValue}
        onChatSubmit={aiSummary.submitChat}
        isChatLoading={aiSummary.state.isChatLoading}
        isChatLocked={aiSummary.state.isChatLocked}
      />

      <TierUpsellModal
        isOpen={showUpgradeModal}
        onClose={() => setShowUpgradeModal(false)}
        featureName="AI summaries"
        upgradeSource="ai_summary_limit"
      />

      {deck && (
        <NotesSidebar
          isOpen={isNotesOpen}
          onClose={() => setIsNotesOpen(false)}
          deckId={deck.id}
          onRequireAuth={() => {
            setIsNotesOpen(false);
            setShowAuthModal(true);
          }}
        />
      )}

      <AnimatePresence>
        {showSuccessToast && (
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 20 }}
            className="fixed bottom-12 left-1/2 -translate-x-1/2 z-[var(--ui-layer-viewer)] flex items-center gap-3 px-5 py-3 bg-ui-surface border border-ui-border text-ui-text rounded-lg shadow-2xl"
          >
            <div className="w-6 h-6 bg-ui-primary/10 border border-ui-primary/20 rounded-full flex items-center justify-center text-ui-primary">
              <Check size={14} strokeWidth={3} />
            </div>
            <span className="text-sm font-medium">Saved</span>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export default OwnerDeckPreview;
