// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, expect, it, vi } from "vitest";
import type { Subscription } from "../services/subscriptionService";
import type { PricingCatalog } from "../services/tierEntitlementService";
import { TierSection } from "./Profile";

const mocks = vi.hoisted(() => ({ change: vi.fn() }));
vi.mock("../contexts/AuthContext", () => ({
  useAuth: () => ({ session: { user: { id: "test-owner" } } }),
}));
vi.mock("../services/subscriptionService", () => ({ subscriptionService: mocks }));
vi.mock("../services/productAnalytics", () => ({
  productAnalytics: { capture: vi.fn() },
  analyticsFailureCode: vi.fn(),
}));

afterEach(cleanup);

  const subscription: Subscription = {
    id: "sub-id", plan_code: "SHARE_YEARLY", entitlement_tier: "PRO", billing_interval: "yearly",
    razorpay_subscription_id: "test-sub", provider_status: "active",
    current_period_end: "2000-01-01T00:00:00.000Z", cancel_at_period_end: false,
    pending_plan_code: null, pending_change_at: null, checkout_expires_at: null, checkout_dismissed_at: null,
  };
  const catalog: PricingCatalog = {
    tiers: [{
      tier: "PRO_PLUS", label: "Founder", rank: 2,
      prices: { monthly: 24, yearly: 230, currency: "USD" },
      limits: {
        maxDataRooms: 5, maxDocuments: 150, maxDocumentsPerRoom: 150, storageLimitBytes: 1_000_000,
        maxFileSizeBytes: 100_000, maxViewableDocumentSizeBytes: 100_000, maxDocumentPages: 100,
        analyticsRetentionDays: -1, aiCreditsPerDay: 200, plannedTeamMembers: 2,
      },
      features: [],
    }],
  };

it("requires charge confirmation for an active subscription with a stale period end", async () => {
  mocks.change.mockResolvedValue({ applied_immediately: true });
  render(createElement(TierSection, {
    currentTier: "RAISE",
    complimentaryAccess: { tier: "RAISE", effective_tier: "RAISE", expires_at: null },
    upgradeSource: "profile_direct",
    subscription, catalog, catalogLoading: false, catalogError: null,
    refreshBilling: async () => {}, onManageBilling: () => {},
  }));

  fireEvent.click(screen.getByRole("button", { name: "Upgrade to Founder" }));
  expect(mocks.change).not.toHaveBeenCalled();
  expect(await screen.findByRole("alertdialog", { name: "Upgrade to Founder?" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Confirm and charge" }));
  expect(mocks.change).toHaveBeenCalledWith("PRO_PLUS", "yearly");
});

it("labels Share as a renewal change for an active Founder subscription with a stale date", () => {
  const shareCatalog: PricingCatalog = {
    tiers: [{ ...catalog.tiers[0], tier: "PRO", label: "Share", rank: 1 }],
  };
  render(createElement(TierSection, {
    currentTier: "RAISE",
    complimentaryAccess: { tier: "RAISE", effective_tier: "RAISE", expires_at: null },
    upgradeSource: "profile_direct",
    subscription: { ...subscription, entitlement_tier: "PRO_PLUS", plan_code: "FOUNDER_YEARLY" },
    catalog: shareCatalog, catalogLoading: false, catalogError: null,
    refreshBilling: async () => {}, onManageBilling: () => {},
  }));
  expect(screen.getByRole("button", { name: "Change at Renewal" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Upgrade to Share" })).toBeNull();
});
