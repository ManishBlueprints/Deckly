import type { ProductAnalyticsEventMap, ProductAnalyticsEventName } from "./productAnalytics";

type FunnelStep = {
  [E in ProductAnalyticsEventName]: {
    event: E;
    filters?: { [K in keyof ProductAnalyticsEventMap[E]]?: ProductAnalyticsEventMap[E][K] | readonly ProductAnalyticsEventMap[E][K][] };
  }
}[ProductAnalyticsEventName];

type ProductFunnel = {
  name: string;
  audience: "creator" | "recipient";
  steps: readonly [FunnelStep, FunnelStep, ...FunnelStep[]];
  holdConstant?: readonly string[];
  note?: string;
};

// Repository specification, not a PostHog API payload. Apply to live dashboards
// after deployment and schema verification. No remote changes are made here.
export const PRODUCT_FUNNEL_DEFAULTS = {
  dashboardName: "Deckly — Feature Adoption & Friction",
  aggregation: "unique_people",
  order: "ordered",
  conversionWindowDays: 14,
  dateRangeDays: 90,
  excludeTestAccounts: true,
} as const;

export const PRODUCT_FUNNELS = [
  {
    name: "Access control adoption", audience: "creator",
    steps: [{ event: "access_control_selected", filters: { enabled: true } }, { event: "access_settings_saved", filters: { enabled: true } }],
    holdConstant: ["control"],
    note: "Break down by control/plan. For existing decks also hold deck_id constant; unsaved-deck intent has no ID.",
  },
  {
    name: "Deck recipient access", audience: "recipient",
    steps: [{ event: "access_gate_viewed", filters: { source_surface: "deck_viewer" } }, { event: "access_gate_submitted" }, { event: "access_gate_granted", filters: { access_method: "submitted" } }],
    holdConstant: ["deck_id"], note: "Cached grants bypass submission; track them separately rather than interpreting them as drop-off.",
  },
  {
    name: "Room recipient access", audience: "recipient",
    steps: [{ event: "access_gate_viewed", filters: { source_surface: "room_viewer" } }, { event: "access_gate_submitted" }, { event: "access_gate_granted", filters: { access_method: "submitted" } }],
    holdConstant: ["room_id"],
  },
  {
    name: "Creator analytics engagement", audience: "creator",
    steps: [{ event: "creator_analytics_viewed" }, { event: "creator_analytics_loaded" }, { event: "creator_analytics_tab_selected" }],
    note: "Build separate deck and room variants holding deck_id or room_id constant. Loaded means the primary dataset resolved, not every secondary panel.",
  },
  {
    name: "Analytics upgrade conversion", audience: "creator",
    steps: [{ event: "upgrade_prompt_viewed", filters: { upgrade_source: "document_analytics_gate" } }, { event: "upgrade_prompt_selected", filters: { upgrade_source: "document_analytics_gate" } }, { event: "checkout_completed", filters: { upgrade_source: "document_analytics_gate" } }],
  },
  {
    name: "Download request reliability", audience: "recipient",
    steps: [{ event: "document_download_clicked" }, { event: "document_download_url_issued" }],
    holdConstant: ["request_id"], note: "URL issuance is not proof of completed file transfer. Legacy document_downloaded retains its historical meaning.",
  },
  {
    name: "Download recovery", audience: "recipient",
    steps: [{ event: "document_download_failed" }, { event: "document_download_retry_clicked" }, { event: "document_download_url_issued" }],
    holdConstant: ["deck_id"],
  },
  {
    name: "AI summary to conversation", audience: "recipient",
    steps: [{ event: "ai_summary_requested" }, { event: "ai_summary_resolved", filters: { status: ["completed", "cached"] } }, { event: "ai_summary_chat_submitted" }, { event: "ai_summary_chat_resolved", filters: { status: "completed" } }],
    holdConstant: ["scope_type", "scope_id"],
  },
  {
    name: "AI summary recovery", audience: "recipient",
    steps: [{ event: "ai_summary_resolved", filters: { status: "error" } }, { event: "ai_summary_retry_clicked" }, { event: "ai_summary_resolved", filters: { status: ["completed", "cached"] } }],
    holdConstant: ["scope_type", "scope_id"],
  },
  {
    name: "AI quota to upgrade", audience: "recipient",
    steps: [{ event: "ai_summary_resolved", filters: { status: "quota_limited", auth_state: "signed_in" } }, { event: "upgrade_prompt_selected", filters: { upgrade_source: "ai_summary_limit" } }, { event: "checkout_completed", filters: { upgrade_source: "ai_summary_limit" } }],
  },
  {
    name: "Save to library", audience: "recipient",
    steps: [{ event: "library_save_clicked" }, { event: "library_save_completed" }],
    note: "Separate deck/room variants and hold their ID constant. Automatic saves and note-related upserts emit operation outcomes, not save clicks.",
  },
  {
    name: "Library return and reopen", audience: "recipient",
    steps: [{ event: "library_save_completed" }, { event: "library_viewed" }, { event: "library_item_opened" }],
    note: "Person-level return to any saved item; library_viewed has no item ID.",
  },
  {
    name: "Note persistence", audience: "recipient",
    steps: [{ event: "note_save_started" }, { event: "note_save_completed" }],
    holdConstant: ["operation_id"], note: "Use note_edit_started → note_save_completed separately for editing adoption. Autosave may persist multiple operations.",
  },
  {
    name: "Onboarding to first upload", audience: "creator",
    steps: [{ event: "onboarding_viewed", filters: { step: "workspace" } }, { event: "onboarding_step_completed", filters: { step: "workspace" } }, { event: "onboarding_completed" }, { event: "deck_upload_completed", filters: { is_edit: false } }],
    note: "Segment completion_method=submitted/skipped on completion. Completion is captured only after the persistence RPC succeeds.",
  },
  {
    name: "Tour completion", audience: "creator",
    steps: [{ event: "tour_started" }, { event: "tour_completed" }],
    holdConstant: ["tour_id"], note: "Track tour_skipped and tour_step_completed separately; do not count skipped tours as completed.",
  },
  {
    name: "Watermark adoption", audience: "creator",
    steps: [{ event: "watermark_toggle_enabled" }, { event: "watermark_apply_clicked" }, { event: "watermark_processing_ready" }],
    note: "Person-level for unsaved decks; hold deck_id constant when examining existing decks. Apply previews settings; the user still needs to save.",
  },
  {
    name: "Watermark recovery", audience: "creator",
    steps: [{ event: "watermark_processing_failed" }, { event: "watermark_retry_clicked" }, { event: "watermark_processing_ready" }],
    holdConstant: ["deck_id"],
  },
] as const satisfies readonly ProductFunnel[];
