import type { BillingInvoice, Subscription } from "../services/subscriptionService";

export function subscriptionHasPaidAccess(
  subscription: Subscription | null | undefined,
  now = Date.now(),
): subscription is Subscription {
  return !!subscription
    && ["authenticated", "active", "pending", "paused"].includes(subscription.provider_status)
    && (!subscription.current_period_end || Date.parse(subscription.current_period_end) > now);
}

export function planLabelForCode(code: string) {
  if (code.startsWith("SHARE_")) return "Share";
  if (code.startsWith("FOUNDER_")) return "Founder";
  if (code.startsWith("RAISE_")) return "Raise";
  return code.replaceAll("_", " ");
}

export function formatBillingAmount(amount: number, currency: string) {
  try {
    return new Intl.NumberFormat(undefined, {
      style: "currency",
      currency,
      minimumFractionDigits: 2,
    }).format(amount / 100);
  } catch {
    return `${currency} ${(amount / 100).toFixed(2)}`;
  }
}

export function formatBillingDate(value: string | null) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

export function invoiceDate(invoice: BillingInvoice) {
  return invoice.paid_at ?? invoice.issued_at ?? invoice.expired_at ?? invoice.cancelled_at;
}
