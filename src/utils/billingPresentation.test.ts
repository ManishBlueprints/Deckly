import { describe, expect, it } from "vitest";
import type { Subscription } from "../services/subscriptionService";
import { formatBillingDate, subscriptionHasPaidAccess } from "./billingPresentation";

describe("formatBillingDate", () => {
  it("uses the billing fallback for missing and invalid timestamps", () => {
    expect(formatBillingDate(null)).toBe("—");
    expect(formatBillingDate("not-a-date")).toBe("—");
  });

  it("formats valid timestamps", () => {
    expect(formatBillingDate("2026-07-14T00:00:00.000Z")).not.toBe("—");
  });
});

it.each(["pending", "paused"] as const)("keeps paid access while %s until the paid period ends", (status) => {
  const now = Date.parse("2026-07-14T00:00:00.000Z");
  const subscription: Subscription = {
    id: "sub-id", plan_code: "FOUNDER_MONTHLY", entitlement_tier: "PRO_PLUS", billing_interval: "monthly",
    razorpay_subscription_id: "test", provider_status: status, current_period_end: "2026-07-15T00:00:00.000Z",
    cancel_at_period_end: false, pending_plan_code: null, pending_change_at: null,
    checkout_expires_at: null, checkout_dismissed_at: null,
  };
  expect(subscriptionHasPaidAccess(subscription, now)).toBe(true);
  expect(subscriptionHasPaidAccess(subscription, now + 86_400_000)).toBe(false);
});
