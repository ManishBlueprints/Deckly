import { useState, type FormEvent } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { TIER_CONFIG, TIER_ORDER } from "../../constants/tiers";
import {
  findPremiumAccessAccount, setPremiumAccess, type PremiumAccessAccount, type PremiumTier,
} from "../../services/adminPremiumAccess";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "../ui/alert-dialog";

const premiumTiers: PremiumTier[] = ["PRO", "PRO_PLUS", "RAISE"];

function localDateInput(timestamp: string | null | undefined) {
  if (!timestamp) return "";
  const date = new Date(timestamp);
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
}

export function PremiumAccessPanel() {
  const queryClient = useQueryClient();
  const [lookup, setLookup] = useState("");
  const [account, setAccount] = useState<PremiumAccessAccount | null>(null);
  const [tier, setTier] = useState<PremiumTier>("PRO");
  const [expiry, setExpiry] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [confirmation, setConfirmation] = useState<{
    tier: PremiumTier | null;
    expiresAt: string | null;
  } | null>(null);

  function showAccount(result: PremiumAccessAccount | null) {
    setAccount(result);
    setTier(result?.grant?.tier ?? "PRO");
    setExpiry(result?.grant?.active ? localDateInput(result.grant.expires_at) : "");
  }

  const find = useMutation({
    mutationFn: findPremiumAccessAccount,
    onSuccess: (result) => {
      showAccount(result);
      if (!result) setError("No account found for that email or user ID.");
    },
    onError: (failure) => setError(failure.message),
  });
  const save = useMutation({
    mutationFn: setPremiumAccess,
    onSuccess: (result, request) => {
      showAccount(result);
      setMessage(request.tier ? "Complimentary access saved." : "Complimentary access revoked.");
      void queryClient.invalidateQueries({ queryKey: ["profile", result.id] });
      void queryClient.invalidateQueries({ queryKey: ["my-entitlements"] });
    },
    onError: (failure) => setError(failure.message),
  });
  const busy = find.isPending || save.isPending;
  const confirmedTier = account && confirmation?.tier
    ? TIER_ORDER[confirmation.tier] > TIER_ORDER[account.base_tier] ? confirmation.tier : account.base_tier
    : null;

  function findAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !lookup.trim()) return;
    showAccount(null);
    setError("");
    setMessage("");
    find.mutate(lookup.trim());
  }

  function previewGrant(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setMessage("");
    let expiresAt = account?.grant?.active ? account.grant.expires_at : null;
    // A local date field may lose the original UTC offset and seconds.
    if (expiry !== localDateInput(expiresAt)) {
      const date = expiry ? new Date(expiry) : null;
      if (date && (!Number.isFinite(date.getTime()) || date.getTime() <= Date.now())) {
        setError("Choose an expiry in the future, or leave it blank for no expiry.");
        return;
      }
      expiresAt = date?.toISOString() ?? null;
    }
    setConfirmation({ tier, expiresAt });
  }

  return (
    <section aria-labelledby="admin-premium-title" className="space-y-5 rounded-lg border border-ui-border bg-ui-surface p-5 sm:p-7">
      <div>
        <h2 id="admin-premium-title" className="text-lg font-semibold text-ui-text">Premium access</h2>
        <p className="mt-1 text-sm text-ui-muted">Grant complimentary access without creating a subscription or charge.</p>
      </div>
      <form onSubmit={findAccount} className="space-y-2">
        <Label htmlFor="premium-account">Email address or user ID</Label>
        <div className="flex flex-col gap-2 sm:flex-row">
          <Input id="premium-account" value={lookup} onChange={(event) => {
            setLookup(event.target.value);
            showAccount(null);
            setError("");
            setMessage("");
          }} required disabled={busy} maxLength={320} />
          <Button type="submit" disabled={busy || !lookup.trim()}>
            {find.isPending ? "Finding account…" : "Find account"}
          </Button>
        </div>
      </form>
      {account && (
        <div className="space-y-4 border-t border-ui-border pt-4">
          <div className="min-w-0 break-words">
            <p className="font-semibold text-ui-text">{account.name || account.email || "Account"}</p>
            {account.email && account.email !== account.name && <p className="text-sm text-ui-muted">{account.email}</p>}
            <p className="text-xs text-ui-muted">{account.id}</p>
          </div>
          <dl className="grid gap-3 text-sm sm:grid-cols-3">
            <div><dt className="text-ui-muted">Paid plan</dt><dd>{account.paid_tier ? TIER_CONFIG[account.paid_tier].planLabel : "None"}</dd></div>
            <div>
              <dt className="text-ui-muted">Complimentary grant</dt>
              <dd>{account.grant ? TIER_CONFIG[account.grant.tier].planLabel : "None"}</dd>
              {account.grant && <dd className="text-xs text-ui-muted">{account.grant.active
                ? account.grant.expires_at ? `Ends ${new Date(account.grant.expires_at).toLocaleString()}` : "No expiry"
                : "Expired"}</dd>}
            </div>
            <div><dt className="text-ui-muted">Current access</dt><dd>{TIER_CONFIG[account.effective_tier].planLabel}</dd></div>
          </dl>
          {account.deletion_pending ? (
            <p className="text-sm text-ui-muted">This account is pending deletion and cannot be changed.</p>
          ) : (
            <form onSubmit={previewGrant} className="grid items-end gap-3 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="premium-tier">Tier</Label>
                <select id="premium-tier" value={tier} disabled={busy} onChange={(event) => setTier(event.target.value as PremiumTier)}
                  className="h-10 w-full rounded-md border border-ui-border bg-ui-surface px-3 text-sm text-ui-text">
                  {premiumTiers.map((option) => <option key={option} value={option}>{TIER_CONFIG[option].planLabel}</option>)}
                </select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="premium-expiry">Expiry (optional, local time)</Label>
                <Input id="premium-expiry" type="datetime-local" value={expiry} disabled={busy}
                  onChange={(event) => setExpiry(event.target.value)} />
              </div>
              <div className="flex flex-wrap gap-2 sm:col-span-2">
                <Button type="submit" disabled={busy}>{account.grant?.active ? "Replace grant" : "Grant access"}</Button>
                {account.grant?.active && <Button type="button" variant="outline" disabled={busy}
                  onClick={() => {
                    setError("");
                    setMessage("");
                    setConfirmation({ tier: null, expiresAt: null });
                  }}>Revoke access</Button>}
              </div>
            </form>
          )}
        </div>
      )}
      {error && <p role="alert" className="text-sm text-ui-destructive">{error}</p>}
      {(save.isPending || message) && <p role="status" className="text-sm text-ui-muted">{save.isPending ? "Saving access…" : message}</p>}
      <AlertDialog open={confirmation !== null} onOpenChange={(open) => { if (!open) setConfirmation(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{confirmation?.tier ? "Confirm premium access" : "Revoke complimentary access?"}</AlertDialogTitle>
            <AlertDialogDescription>
              {account && confirmation && (confirmation.tier
                ? `Grant ${TIER_CONFIG[confirmation.tier].planLabel} to ${account.email || account.id}${confirmation.expiresAt
                  ? ` until ${new Date(confirmation.expiresAt).toLocaleString()}` : " with no expiry"}. Their access will be ${TIER_CONFIG[confirmedTier ?? account.base_tier].planLabel}. Billing stays the same.`
                : `Remove the grant for ${account.email || account.id}. Their access will return to ${TIER_CONFIG[account.base_tier].planLabel}.`)}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => {
              if (account && confirmation && !busy) save.mutate({ account, ...confirmation });
            }}>{confirmation?.tier ? "Save grant" : "Revoke grant"}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
