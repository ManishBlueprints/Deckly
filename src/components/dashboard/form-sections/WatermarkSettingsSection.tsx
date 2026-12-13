import type { Tier } from "../../../constants/tiers";
import { useId, useRef, useState } from "react";
import { Droplets } from "lucide-react";
import { Switch } from "../../ui/switch";
import { Input } from "../../ui/input";
import { Label } from "../../ui/label";
import { cn } from "@/lib/utils";
import { PremiumFeatureIcon } from "../PremiumFeatureIcon";

import { productAnalytics, type DocumentProperties } from "../../../services/productAnalytics";

interface WatermarkSettingsSectionProps {
  analyticsContext: DocumentProperties;
  enabled: boolean;
  text: string;
  status?: "disabled" | "pending" | "processing" | "ready" | "failed";
  isPdf: boolean;
  watermarkUpgradeTier?: Tier;
  canUseWatermarking: boolean;
  controlsLoading?: boolean;
  onEnabledChange: (enabled: boolean) => void;
  onTextChange: (text: string) => void;
  onUpsell: () => void;
  onRetry?: () => Promise<void>;
  isRetrying?: boolean;
  embedded?: boolean;
}

export function WatermarkSettingsSection({
  analyticsContext,
  enabled,
  text,
  status = "disabled",
  isPdf,
  watermarkUpgradeTier,
  canUseWatermarking,
  controlsLoading = false,
  onEnabledChange,
  onTextChange,
  onUpsell,
  onRetry,
  isRetrying = false,
  embedded = false,
}: WatermarkSettingsSectionProps) {
  const [applied, setApplied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const switchId = useId();
  const inputId = useId();
  const textInputRef = useRef<HTMLInputElement>(null);
  const disabled = controlsLoading || (!isPdf && !enabled);

  const toggleWatermark = (next: boolean) => {
    if (disabled) return;
    productAnalytics.capture(next ? "watermark_toggle_enabled" : "watermark_toggle_disabled", analyticsContext);
    if (next && !canUseWatermarking) {
      onUpsell();
      return;
    }
    setApplied(false);
    setError(null);
    onEnabledChange(next);
    if (next && !text.trim()) requestAnimationFrame(() => textInputRef.current?.focus());
  };

  const applyPreview = () => {
    productAnalytics.capture("watermark_apply_clicked", analyticsContext);
    const normalized = text.trim();
    if (!normalized) {
      setError("Enter the watermark text before applying it.");
      textInputRef.current?.focus();
      return;
    }
    if (!canUseWatermarking) return onUpsell();
    onTextChange(normalized);
    setError(null);
    setApplied(true);
  };

  const statusLabel = status === "ready"
    ? "Watermarked download ready"
    : status === "pending" || status === "processing"
      ? "Preparing watermarked download"
      : status === "failed"
        ? "Watermarked download needs retry"
        : null;

  return (
    <section className={cn("space-y-4", !embedded && "pt-6 border-t border-white/5")}>
      {!embedded && (
        <div className="flex items-center gap-2">
          <Droplets size={16} className="text-deckly-primary" />
          <h3 className="text-sm font-medium text-white">Watermark</h3>
        </div>
      )}

      <label
        htmlFor={switchId}
        className={cn(
          "flex items-center justify-between gap-4 p-4 rounded-lg border transition-colors",
          enabled ? "bg-ui-primary/10 border-ui-primary/50" : "bg-ui-surface border-ui-border",
          disabled ? "cursor-not-allowed opacity-75" : "cursor-pointer hover:border-ui-primary/40",
        )}
      >
        <span>
          <span className="flex items-center gap-1.5 text-sm font-semibold text-ui-text">
            <PremiumFeatureIcon tier={watermarkUpgradeTier} />
            Watermark
          </span>
          <span className="mt-0.5 block text-xs text-ui-muted">
            {isPdf ? "Show text on shared PDF pages and protected downloads." : "Choose a PDF or interactive document to add a watermark."}
          </span>
        </span>
        <Switch
          id={switchId}
          checked={enabled}
          disabled={disabled}
          onCheckedChange={toggleWatermark}
          aria-label={canUseWatermarking ? "Enable deck watermark" : "Enable deck watermark, available on Raise"}
        />
      </label>

      {enabled && (
        <div className="space-y-3 rounded-lg border border-ui-border bg-ui-subtle p-4">
          <div className="space-y-2">
            <Label htmlFor={inputId} className="text-xs font-semibold text-ui-text">Watermark text (required)</Label>
            <Input
              id={inputId}
              required
              pattern={String.raw`.*\S.*`}
              title="Enter watermark text before saving."
              aria-invalid={!!error}
              ref={textInputRef}
              value={text}
              maxLength={80}
              onChange={(event) => { setApplied(false); setError(null); onTextChange(event.target.value); }}
              placeholder="Confidential — Your Company"
              className="h-11 rounded-md border-ui-border bg-ui-surface text-ui-text placeholder:text-ui-muted"
            />
            <p className="text-right text-[11px] text-slate-500">{text.length}/80</p>
          </div>
          <div className="flex items-center justify-between gap-3">
            <button type="button" disabled={controlsLoading || !isPdf} onClick={applyPreview} className="px-3 py-2 text-xs font-semibold text-ui-primary border border-ui-primary/30 hover:bg-ui-primary/10 transition-colors rounded-md">
              Apply watermark
            </button>
            <span className="text-xs text-ui-muted">{applied ? "Ready to save" : "Save the deck to publish changes."}</span>
          </div>
          {status === "failed" && onRetry && (
            <button
              type="button"
              onClick={() => {
                productAnalytics.capture("watermark_retry_clicked", analyticsContext);
                void onRetry();
              }}
              disabled={isRetrying}
              className="px-3 py-2 text-xs font-semibold text-white border border-white/20 hover:bg-white/5 transition-colors rounded-md disabled:opacity-50"
            >
              {isRetrying ? "Retrying watermark..." : "Retry watermark"}
            </button>
          )}
          {statusLabel && <p className="text-xs text-slate-400">{statusLabel}</p>}
          {error && <p role="alert" className="text-xs text-ui-destructive">{error}</p>}
        </div>
      )}
    </section>
  );
}
