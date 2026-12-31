// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, expect, it, vi } from "vitest";
import type { PremiumAccessAccount } from "../../services/adminPremiumAccess";
import { PremiumAccessPanel } from "./PremiumAccessPanel";

const mocks = vi.hoisted(() => ({
  findPremiumAccessAccount: vi.fn(),
  setPremiumAccess: vi.fn(),
}));
vi.mock("../../services/adminPremiumAccess", () => mocks);
afterEach(cleanup);

it("confirms a complimentary upgrade and revokes its exact grant without changing the displayed paid plan", async () => {
  const account: PremiumAccessAccount = {
    id: "test-owner", email: "founder@example.invalid", name: "Test founder",
    base_tier: "PRO_PLUS", effective_tier: "PRO_PLUS", paid_tier: "PRO_PLUS",
    deletion_pending: false, grant: null,
  };
  const upgraded: PremiumAccessAccount = {
    ...account, effective_tier: "RAISE",
    grant: { id: "grant-1", tier: "RAISE", expires_at: null, active: true },
  };
  mocks.findPremiumAccessAccount.mockResolvedValue(account);
  mocks.setPremiumAccess.mockResolvedValueOnce(upgraded).mockResolvedValueOnce(account);
  render(createElement(QueryClientProvider, { client: new QueryClient() },
    createElement(PremiumAccessPanel),
  ));
  fireEvent.change(screen.getByLabelText("Email address or user ID"), { target: { value: account.email } });
  fireEvent.click(screen.getByRole("button", { name: "Find account" }));
  const tier = await screen.findByLabelText("Tier");
  fireEvent.click(screen.getByRole("button", { name: "Grant access" }));
  const lowerGrant = within(await screen.findByRole("alertdialog"));
  expect(lowerGrant.getByText(/Grant Share.*access will be Founder/)).toBeTruthy();
  fireEvent.click(lowerGrant.getByRole("button", { name: "Cancel" }));
  fireEvent.change(tier, { target: { value: "RAISE" } });
  fireEvent.click(screen.getByRole("button", { name: "Grant access" }));
  expect(mocks.setPremiumAccess).not.toHaveBeenCalled();
  const higherGrant = within(await screen.findByRole("alertdialog"));
  expect(higherGrant.getByText(/Grant Raise.*access will be Raise/)).toBeTruthy();
  fireEvent.click(higherGrant.getByRole("button", { name: "Save grant" }));
  expect(await screen.findByText("Complimentary access saved.")).toBeTruthy();
  expect(mocks.setPremiumAccess).toHaveBeenNthCalledWith(1, expect.objectContaining({
    account, tier: "RAISE", expiresAt: null,
  }), expect.anything());

  fireEvent.click(screen.getByRole("button", { name: "Revoke access" }));
  const dialog = await screen.findByRole("alertdialog");
  expect(within(dialog).getByText(/return to Founder/)).toBeTruthy();
  fireEvent.click(within(dialog).getByRole("button", { name: "Revoke grant" }));
  expect(await screen.findByText("Complimentary access revoked.")).toBeTruthy();
  expect(mocks.setPremiumAccess).toHaveBeenNthCalledWith(2, expect.objectContaining({
    account: upgraded, tier: null, expiresAt: null,
  }), expect.anything());
});

it("keeps the exact stored expiry when replacing only the tier", async () => {
  const expires_at = "2099-11-01T06:30:42.321Z";
  const account: PremiumAccessAccount = {
    id: "test-owner", email: "owner@example.invalid", name: null, base_tier: "FREE",
    effective_tier: "PRO", paid_tier: null, deletion_pending: false,
    grant: { id: "grant-1", tier: "PRO", expires_at, active: true },
  };
  mocks.findPremiumAccessAccount.mockResolvedValue(account);
  mocks.setPremiumAccess.mockResolvedValue(account);
  render(createElement(QueryClientProvider, { client: new QueryClient() }, createElement(PremiumAccessPanel)));
  fireEvent.change(screen.getByLabelText("Email address or user ID"), { target: { value: account.email } });
  fireEvent.click(screen.getByRole("button", { name: "Find account" }));
  fireEvent.change(await screen.findByLabelText("Tier"), { target: { value: "RAISE" } });
  fireEvent.click(screen.getByRole("button", { name: "Replace grant" }));
  fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Save grant" }));
  expect(await screen.findByText("Complimentary access saved.")).toBeTruthy();
  expect(mocks.setPremiumAccess).toHaveBeenLastCalledWith({ account, tier: "RAISE", expiresAt: expires_at }, expect.anything());
});
