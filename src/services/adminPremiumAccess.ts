import type { Tier } from "../constants/tiers";
import { supabase } from "./supabase";

export type PremiumTier = Exclude<Tier, "FREE">;

export interface PremiumAccessAccount {
  id: string;
  email: string | null;
  name: string | null;
  base_tier: Tier;
  paid_tier: PremiumTier | null;
  effective_tier: Tier;
  deletion_pending: boolean;
  grant: {
    id: string;
    tier: PremiumTier;
    expires_at: string | null;
    active: boolean;
  } | null;
}

export async function findPremiumAccessAccount(account: string): Promise<PremiumAccessAccount | null> {
  const { data, error } = await supabase.rpc("admin_get_premium_access", { p_account: account });
  if (error) throw new Error(error.message);
  return data;
}

export async function setPremiumAccess({
  account, tier, expiresAt,
}: {
  account: PremiumAccessAccount;
  tier: PremiumTier | null;
  expiresAt: string | null;
}): Promise<PremiumAccessAccount> {
  const { data, error } = await supabase.rpc("admin_set_premium_access", {
    p_user_id: account.id,
    p_expected_grant_id: account.grant?.id ?? null,
    p_tier: tier,
    p_expires_at: expiresAt,
  });
  if (error) throw new Error(error.message);
  return data;
}
