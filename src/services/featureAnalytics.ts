import { productAnalytics, type AccessControl, type FeatureContext } from "./productAnalytics";

const accessFields = {
  require_email: "email", require_password: "password", expires_at: "expiry", allow_download: "downloads",
} as const;

export function captureAccessSettings(
  outcome: "saved" | "failed",
  settings: { require_email?: boolean; require_password?: boolean; expires_at?: string | null; allow_download?: boolean },
  context: FeatureContext,
): void {
  for (const [field, control] of Object.entries(accessFields)) {
    if (!Object.prototype.hasOwnProperty.call(settings, field)) continue;
    const enabled = Boolean(settings[field as keyof typeof accessFields]);
    if (outcome === "saved") productAnalytics.capture("access_settings_saved", { ...context, control, enabled });
    else productAnalytics.capture("access_settings_failed", { ...context, control, enabled, failure_code: "settings_save_failed" });
  }
}

export function captureAccessIntent(context: FeatureContext, control: AccessControl, enabled: boolean): void {
  productAnalytics.capture("access_control_selected", { ...context, control, enabled });
}
