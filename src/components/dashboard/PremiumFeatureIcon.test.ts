// @vitest-environment jsdom
import { createElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, renderHook, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useTierFeatureAccess } from "../../hooks/useTierEntitlements";
import { AccessProtectionSection } from "./form-sections/AccessProtectionSection";
import { WatermarkSettingsSection } from "./form-sections/WatermarkSettingsSection";
import { ManageDeckAccessSection } from "./manage-deck/ManageDeckSections";

vi.mock("../../services/supabase", () => ({ supabase: {} }));
afterEach(cleanup);

describe("deck editor upgrade crowns", () => {
  it.each([
    ["FREE", 4, 1],
    ["PRO", 0, 1],
    ["PRO_PLUS", 0, 1],
    ["RAISE", 0, 0],
    [undefined, 0, 0],
  ] as const)("shows only locked features for %s in both editors", (tier, share, raise) => {
    const client = new QueryClient();
    if (tier) client.setQueryData(["pricing-catalog"], { tiers: [{ tier, features: [
      { key: "access_controls", requiredTier: "PRO", availability: "live", included: tier !== "FREE" },
      { key: "deck_downloads", requiredTier: "PRO", availability: "live", included: tier !== "FREE" },
      { key: "deck_watermarking", requiredTier: "RAISE", availability: "live", included: tier === "RAISE" },
    ] }] });
    const { result } = renderHook(() => ({
      access: useTierFeatureAccess(tier, "access_controls", !!tier),
      downloads: useTierFeatureAccess(tier, "deck_downloads", !!tier),
      watermark: useTierFeatureAccess(tier, "deck_watermarking", !!tier),
    }), {
      wrapper: ({ children }: { children: ReactNode }) =>
        createElement(QueryClientProvider, { client }, children),
    });
    const { access, downloads, watermark } = result.current;
    const analyticsContext = { source_surface: "document_editor" as const, plan: tier };
    const noop = vi.fn();
    const props = {
      analyticsContext, requireEmail: false, requirePassword: false, viewPassword: "", allowDownload: false,
      accessUpgradeTier: access.upgradeTier, downloadUpgradeTier: downloads.upgradeTier,
      canUseAccessControls: access.access.state === "available",
      canUseDownloadControls: downloads.access.state === "available",
      onAccessUpsell: noop, onDownloadUpsell: noop,
    };
    const watermarkControl = createElement(WatermarkSettingsSection, {
      analyticsContext, enabled: false, text: "", isPdf: true,
      canUseWatermarking: watermark.access.state === "available", watermarkUpgradeTier: watermark.upgradeTier,
      onEnabledChange: noop, onTextChange: noop, onUpsell: noop,
    });
    const editors = [
      createElement(AccessProtectionSection, {
        ...props, setRequireEmail: noop, setRequirePassword: noop, setAllowDownload: noop,
        expiryEnabled: false, setExpiryEnabled: noop, expiryDate: "", setExpiryDate: noop, setViewPassword: noop,
      }, watermarkControl),
      createElement(ManageDeckAccessSection, {
        ...props, showPasswordField: false, enableExpiry: false, expiresAt: "",
        onRequireEmailChange: noop, onRequirePasswordChange: noop, onAllowDownloadChange: noop,
        onViewPasswordChange: noop, onTogglePasswordVisibility: noop, onEnableExpiryChange: noop, onExpiresAtChange: noop,
      }, watermarkControl),
    ];
    for (const editor of editors) {
      const view = render(editor);
      expect(screen.queryAllByTitle("Premium feature available on Share")).toHaveLength(share);
      expect(screen.queryAllByTitle("Premium feature available on Raise")).toHaveLength(raise);
      view.unmount();
    }
    client.clear();
  });
});
