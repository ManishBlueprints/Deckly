import posthog from "posthog-js";
import type { Tier } from "../constants/tiers";

export type AnalyticsSourceSurface =
  | "signup"
  | "content_library"
  | "document_editor"
  | "deck_viewer"
  | "room_manager"
  | "room_viewer"
  | "profile_pricing"
  | "upgrade_prompt"
  | "billing"
  | "creator_analytics"
  | "saved_library"
  | "onboarding";

export const UPGRADE_SOURCES = [
  "profile_direct",
  "data_room_limit",
  "document_analytics_gate",
  "ai_summary_limit",
  "document_format_gate",
  "document_access_gate",
  "download_controls_gate",
  "watermark_gate",
  "data_room_access_gate",
  "unknown_feature_gate",
] as const;

export type UpgradeSource = (typeof UPGRADE_SOURCES)[number];

export function isUpgradeSource(value: unknown): value is UpgradeSource {
  return typeof value === "string" && (UPGRADE_SOURCES as readonly string[]).includes(value);
}

type CommonProperties = {
  workspace_id?: string;
  source_surface: AnalyticsSourceSurface;
  plan?: Tier;
  event_id?: string;
};

export type DocumentProperties = CommonProperties & {
  deck_id?: string;
  file_type?: string;
  conversion_mode?: string;
  is_edit?: boolean;
  document_count_after?: number;
};

export type FeatureContext = DocumentProperties & { room_id?: string; link_id?: string };
export type AccessControl = "email" | "password" | "expiry" | "downloads";
type AccessProperties = FeatureContext & { control: AccessControl; enabled: boolean };
type GateProperties = FeatureContext & { gate_type: "email" | "password" | "email_password"; step?: "email" | "password"; access_method?: "cached" | "submitted"; failure_code?: string };
type AiProperties = FeatureContext & {
  scope_type: "deck" | "data_room" | "folder";
  scope_id: string;
  auth_state?: "guest" | "signed_in";
  status?: string | null;
  cache_state?: string | null;
  cached_reopen?: boolean;
  partial_data?: boolean;
  no_content?: boolean;
  quota_scope?: string | null;
  quota_remaining?: number | null;
  usage_count?: number | null;
  quota_limit?: number | null;
  message_count?: number | null;
  request_id?: string;
  failure_code?: string;
};
type LibraryProperties = FeatureContext & { item_type: "deck" | "room"; operation_id?: string; failure_code?: string };
type OnboardingProperties = CommonProperties & { step?: "workspace" | "about-you"; completion_method?: "submitted" | "skipped"; failure_code?: string };

type LinkProperties = CommonProperties & {
  deck_id: string;
  link_id: string;
  link_count_after?: number;
  is_primary?: boolean;
};

type RoomProperties = CommonProperties & {
  room_id: string;
  deck_id?: string;
  document_count_after?: number;
};

type RevenueProperties = CommonProperties & {
  target_plan?: Exclude<Tier, "FREE">;
  billing_interval?: "monthly" | "yearly";
  checkout_id?: string;
  failure_code?: string;
  upgrade_source?: UpgradeSource;
  pricing_session_id?: string;
};

export type ProductAnalyticsEventMap = {
  access_control_selected: AccessProperties;
  access_settings_saved: AccessProperties;
  access_settings_failed: AccessProperties & { failure_code: string };
  access_gate_viewed: GateProperties;
  access_gate_submitted: GateProperties;
  access_gate_granted: GateProperties;
  access_gate_failed: GateProperties & { failure_code: string };
  creator_analytics_viewed: FeatureContext;
  creator_analytics_loaded: FeatureContext;
  creator_analytics_failed: FeatureContext & { failure_code: string };
  creator_analytics_tab_selected: FeatureContext & { tab: string };
  document_download_clicked: FeatureContext & { request_id: string; attempt: number };
  document_download_url_issued: FeatureContext & { request_id: string };
  document_download_failed: FeatureContext & { request_id: string; failure_code: string };
  document_download_retry_clicked: FeatureContext;
  ai_summary_requested: AiProperties;
  ai_summary_resolved: AiProperties;
  ai_summary_auth_prompt_shown: AiProperties;
  ai_summary_chat_submitted: AiProperties;
  ai_summary_chat_resolved: AiProperties;
  ai_summary_retry_clicked: AiProperties;
  ai_summary_chat_retry_clicked: AiProperties;
  library_save_clicked: LibraryProperties;
  library_save_started: LibraryProperties;
  library_save_completed: LibraryProperties;
  library_save_failed: LibraryProperties;
  library_viewed: CommonProperties;
  library_item_opened: LibraryProperties;
  library_item_organized: LibraryProperties & { organization_type: "folder" | "tags" };
  note_edit_started: LibraryProperties;
  note_save_started: LibraryProperties;
  note_save_completed: LibraryProperties;
  note_save_failed: LibraryProperties;
  onboarding_viewed: OnboardingProperties;
  onboarding_step_completed: OnboardingProperties;
  onboarding_completed: OnboardingProperties;
  onboarding_failed: OnboardingProperties;
  tour_started: CommonProperties & { tour_id: string };
  tour_step_completed: CommonProperties & { tour_id: string; step_index: number };
  tour_completed: CommonProperties & { tour_id: string };
  tour_skipped: CommonProperties & { tour_id: string };
  user_signup_viewed: CommonProperties;
  user_signup_submitted: CommonProperties & { method: "email" | "google" | "github" };
  user_signup_completed: CommonProperties & { method: "email" | "google" | "github" };
  user_signup_failed: CommonProperties & { method: "email" | "google" | "github"; failure_code: string };
  deck_upload_initiated: DocumentProperties;
  deck_upload_queued: DocumentProperties & { deck_id: string; job_id: string };
  deck_upload_completed: DocumentProperties & { deck_id: string };
  deck_upload_failed: DocumentProperties & { failure_code: string };
  deck_updated: DocumentProperties & { deck_id: string };
  deck_deleted: DocumentProperties & { deck_id: string };
  watermark_toggle_enabled: DocumentProperties;
  watermark_toggle_disabled: DocumentProperties;
  watermark_apply_clicked: DocumentProperties;
  watermark_retry_clicked: DocumentProperties;
  watermark_processing_ready: DocumentProperties & { deck_id: string; job_id: string };
  watermark_processing_failed: DocumentProperties & { deck_id: string; job_id: string; failure_code: string };
  deck_link_created: LinkProperties;
  deck_link_copied: LinkProperties;
  deck_link_enabled: LinkProperties;
  deck_link_disabled: LinkProperties;
  deck_link_deleted: LinkProperties;
  data_room_created: RoomProperties;
  data_room_updated: RoomProperties;
  data_room_published: RoomProperties;
  data_room_link_copied: RoomProperties;
  data_room_deleted: RoomProperties;
  data_room_document_added: RoomProperties;
  data_room_document_removed: RoomProperties;
  deck_viewed: CommonProperties & { deck_id: string; link_id?: string; room_id?: string };
  data_room_viewed: CommonProperties & { room_id: string };
  document_downloaded: CommonProperties & { deck_id: string; link_id?: string; room_id?: string };
  email_captured: CommonProperties & { deck_id?: string; room_id?: string };
  creator_first_external_view_received: CommonProperties & { deck_id: string; link_id?: string };
  upgrade_prompt_selected: DocumentProperties & { upgrade_source: UpgradeSource };
  upgrade_prompt_viewed: DocumentProperties & { upgrade_source: UpgradeSource };
  pricing_viewed: RevenueProperties & { upgrade_source: UpgradeSource; pricing_session_id: string };
  pricing_engaged: RevenueProperties & {
    upgrade_source: UpgradeSource;
    pricing_session_id: string;
    engagement_seconds: 30 | 60;
  };
  upgrade_clicked: RevenueProperties & { target_plan: Exclude<Tier, "FREE"> };
  checkout_started: RevenueProperties & { target_plan: Exclude<Tier, "FREE">; checkout_id: string };
  checkout_completed: RevenueProperties & { target_plan: Exclude<Tier, "FREE">; checkout_id: string };
  checkout_abandoned: RevenueProperties & { target_plan: Exclude<Tier, "FREE">; checkout_id: string };
  checkout_failed: RevenueProperties & { target_plan: Exclude<Tier, "FREE">; failure_code: string };
  plan_changed: RevenueProperties & { target_plan: Exclude<Tier, "FREE"> };
  subscription_cancellation_requested: RevenueProperties;
  subscription_activated: RevenueProperties;
  payment_succeeded: RevenueProperties;
  payment_failed: RevenueProperties & { failure_code: string };
  subscription_cancelled: RevenueProperties;
  subscription_completed: RevenueProperties;
  subscription_expired: RevenueProperties;
};

export type ProductAnalyticsEventName = keyof ProductAnalyticsEventMap;

const SENSITIVE_PROPERTY_KEYS = new Set([
  "email",
  "viewer_email",
  "title",
  "name",
  "room_name",
  "link_name",
  "description",
  "error",
  "error_message",
  "raw_error",
  "deck_title",
  "deck_slug",
  "scope_label",
  "password",
  "view_password",
  "content",
  "note",
  "question",
  "summary_text",
  "source_filename",
  "watermark_text",
  "requested_watermark_text",
]);

export function sanitizeAnalyticsProperties(
  properties: Record<string, unknown>,
): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(properties)
      .filter(([key, value]) => !SENSITIVE_PROPERTY_KEYS.has(key) && value !== undefined)
      .map(([key, value]) => [key === "event_id" ? "$insert_id" : key, value]),
  );
}

export function analyticsFailureCode(error: unknown, fallback: string): string {
  if (typeof error === "object" && error !== null && "code" in error) {
    const code = (error as { code?: unknown }).code;
    if (typeof code === "string" && /^[a-zA-Z0-9_-]{1,80}$/.test(code)) {
      return code.toLowerCase();
    }
  }
  return fallback;
}

export const productAnalytics = {
  capture<EventName extends ProductAnalyticsEventName>(
    event: EventName,
    properties: ProductAnalyticsEventMap[EventName],
  ): void {
    const safeProperties = sanitizeAnalyticsProperties(
      properties as Record<string, unknown>,
    );
    try {
      posthog.capture(event, safeProperties);
    } catch {
      // Product telemetry must never interrupt the user action.
    }
  },

  identifyWorkspace(userId: string, plan?: Tier): void {
    posthog.identify(userId, plan ? { plan } : undefined);
    posthog.group("workspace", userId, plan ? { plan } : undefined);
  },
};
