// @vitest-environment jsdom
import { AccessProtectionSection } from "../components/dashboard/form-sections/AccessProtectionSection";
import { ManageDeckAccessSection } from "../components/dashboard/manage-deck/ManageDeckSections";
import { createElement, StrictMode } from "react";
import { cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DeckDownloadButton } from "../components/viewer/DeckDownloadButton";
import AccessGate from "../components/viewer/AccessGate";
import { FeatureGate } from "../components/billing/FeatureGate";
import { useProductMilestone } from "../hooks/useProductMilestone";
import type { Deck } from "../types";
const mocks = vi.hoisted(() => ({ capture: vi.fn() }));
vi.mock("./productAnalytics", () => ({ productAnalytics: mocks }));
vi.mock("./deckService", () => ({ deckService: { checkDeckPassword: vi.fn() } }));
vi.mock("sonner", () => ({ toast: { error: vi.fn() } }));
const deck: Deck = { id: "deck-1", user_id: "owner", title: "Private title", slug: "private", file_url: "secret", status: "PROCESSED", display_order: 0, pages: [], created_at: "2026-01-01", require_password: true };
afterEach(() => { cleanup(); vi.restoreAllMocks(); localStorage.clear(); });
beforeEach(() => vi.clearAllMocks());
describe("download attempts", () => {
  it("isolates a late failure from the next document", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    let fail!: (error: Error) => void;
    const request = vi.fn().mockReturnValueOnce(new Promise((_, reject) => { fail = reject; }))
      .mockResolvedValue({ downloadUrl: "https://example.com/file", filename: "file" });
    const button = (id: string) => createElement(DeckDownloadButton, {
      onRequestDownload: request, analyticsContext: { source_surface: "room_viewer", deck_id: id },
    });
    const view = render(button("first"));
    fireEvent.click(screen.getByRole("button"));
    view.rerender(button("second"));
    expect(screen.getByRole("button").hasAttribute("disabled")).toBe(false);
    fail(new Error("late failure"));
    await waitFor(() => expect(mocks.capture).toHaveBeenCalledTimes(2));
    fireEvent.click(screen.getByRole("button"));
    await waitFor(() => expect(mocks.capture).toHaveBeenCalledTimes(4));
    expect(mocks.capture.mock.calls[2]).toEqual(["document_download_clicked", expect.objectContaining({ deck_id: "second", attempt: 1 })]);
  });
  it("records failure and retry followed by URL issuance without claiming file completion", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const request = vi.fn().mockRejectedValueOnce(new Error("secret URL")).mockResolvedValue({ downloadUrl: "https://example.com/private.pdf", filename: "Private title" });
    render(createElement(DeckDownloadButton, { onRequestDownload: request, analyticsContext: { source_surface: "deck_viewer", deck_id: "deck-1" } }));
    fireEvent.click(screen.getByRole("button"));
    await waitFor(() => expect(mocks.capture).toHaveBeenCalledTimes(2));
    fireEvent.click(screen.getByRole("button"));
    await waitFor(() => expect(mocks.capture).toHaveBeenCalledTimes(5));
    expect(mocks.capture.mock.calls.map(([event]) => event)).toEqual(["document_download_clicked", "document_download_failed", "document_download_retry_clicked", "document_download_clicked", "document_download_url_issued"]);
    expect(mocks.capture.mock.calls[1][1].request_id).toBe(mocks.capture.mock.calls[0][1].request_id);
    expect(mocks.capture.mock.calls[4][1].request_id).toBe(mocks.capture.mock.calls[3][1].request_id);
    expect(JSON.stringify(mocks.capture.mock.calls)).not.toMatch(/secret|private.pdf|Private title/);
  });
  it("does not carry retry state across different documents", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const request = vi.fn().mockRejectedValueOnce(new Error("failure")).mockResolvedValue({ downloadUrl: "https://example.com/file", filename: "file" });
    const props = { onRequestDownload: request, analyticsContext: { source_surface: "room_viewer" as const, room_id: "room-1", deck_id: "deck-1" } };
    const view = render(createElement(DeckDownloadButton, props));
    fireEvent.click(screen.getByRole("button"));
    await waitFor(() => expect(mocks.capture).toHaveBeenCalledTimes(2));
    view.rerender(createElement(DeckDownloadButton, { ...props, analyticsContext: { ...props.analyticsContext, deck_id: "deck-2" } }));
    fireEvent.click(screen.getByRole("button"));
    await waitFor(() => expect(mocks.capture).toHaveBeenCalledTimes(4));
    expect(mocks.capture.mock.calls[2]).toEqual(["document_download_clicked", expect.objectContaining({ deck_id: "deck-2", attempt: 1 })]);
    expect(mocks.capture.mock.calls.some(([event]) => event === "document_download_retry_clicked")).toBe(false);
  });
  it("does not instrument owner-preview buttons without context", async () => {
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    render(createElement(DeckDownloadButton, { onRequestDownload: vi.fn().mockResolvedValue({ downloadUrl: "https://example.com", filename: "x" }) }));
    fireEvent.click(screen.getByRole("button"));
    await waitFor(() => expect(screen.getByRole("button").hasAttribute("disabled")).toBe(false));
    expect(mocks.capture).not.toHaveBeenCalled();
  });
});
describe("recipient access", () => {
  it("waits for the protected payload and allows another attempt after failure", async () => {
    let finish!: (value: boolean) => void;
    const grant = vi.fn().mockReturnValueOnce(new Promise<boolean>(resolve => { finish = resolve; })).mockResolvedValue(true);
    const view = render(createElement(AccessGate, { deck, onAccessGranted: grant, onVerifyPassword: async () => true }));
    const form = view.container.querySelector("form")!;
    fireEvent.submit(form);
    await waitFor(() => expect(grant).toHaveBeenCalledOnce());
    expect(mocks.capture).toHaveBeenCalledTimes(2);
    finish(false);
    await waitFor(() => expect(mocks.capture).toHaveBeenCalledWith("access_gate_failed", expect.objectContaining({ failure_code: "payload_failed" })));
    expect(mocks.capture.mock.calls.some(([event]) => event === "access_gate_granted")).toBe(false);
    fireEvent.submit(form);
    await waitFor(() => expect(mocks.capture).toHaveBeenCalledWith("access_gate_granted", expect.anything()));
  });
  it("captures password rejection and success without credentials", async () => {
    const grant = vi.fn().mockResolvedValue(true);
    const verify = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    const view = render(createElement(AccessGate, { deck, onAccessGranted: grant, onVerifyPassword: verify }));
    const input = view.container.querySelector('input[type="password"]')!;
    fireEvent.change(input, { target: { value: "very-secret-password" } });
    fireEvent.submit(view.container.querySelector("form")!);
    await waitFor(() => expect(mocks.capture).toHaveBeenCalledWith("access_gate_failed", expect.objectContaining({ failure_code: "incorrect_password" })));
    fireEvent.submit(view.container.querySelector("form")!);
    await waitFor(() => expect(grant).toHaveBeenCalledOnce());
    expect(mocks.capture.mock.calls.map(([event]) => event)).toEqual(["access_gate_viewed", "access_gate_submitted", "access_gate_failed", "access_gate_submitted", "access_gate_granted"]);
    expect(JSON.stringify(mocks.capture.mock.calls)).not.toMatch(/very-secret|Private title/);
  });
  it("deduplicates cached grants under StrictMode and uses room context", async () => {
    render(createElement(StrictMode, null, createElement(AccessGate, { deck: { ...deck, require_email: true, require_password: false }, sessionEmail: "secret@example.com", onAccessGranted: vi.fn().mockResolvedValue(true), analyticsContext: { source_surface: "room_viewer", room_id: "room-1" } })));
    await waitFor(() => expect(mocks.capture.mock.calls.map(([event]) => event)).toEqual(["access_gate_viewed", "access_gate_granted"]));
    expect(mocks.capture.mock.calls[1][1]).toMatchObject({ room_id: "room-1", access_method: "cached" });
  });
});
describe("analytics milestones and upsells", () => {
  it("waits for readiness, ignores polling and tracks another entity", () => {
    const { rerender } = renderHook(({ ready, id }) => useProductMilestone("creator_analytics_loaded", id, ready, { source_surface: "creator_analytics", deck_id: id }), { initialProps: { ready: false, id: "deck-1" } });
    expect(mocks.capture).not.toHaveBeenCalled();
    rerender({ ready: true, id: "deck-1" }); rerender({ ready: true, id: "deck-1" });
    expect(mocks.capture).toHaveBeenCalledOnce();
    rerender({ ready: true, id: "deck-2" });
    expect(mocks.capture).toHaveBeenCalledTimes(2);
  });
  it("records inline upsell selection and ignores coming-soon gates", () => {
    const onUpgrade = vi.fn();
    const props = { access: { state: "coming_soon" as const, feature: null }, onUpgrade, upgradeSource: "document_analytics_gate" as const };
    const view = render(createElement(FeatureGate, props));
    expect(mocks.capture).not.toHaveBeenCalled();
    view.rerender(createElement(FeatureGate, { ...props, access: { state: "locked", feature: null } }));
    fireEvent.click(screen.getByRole("button", { name: "Upgrade" }));
    expect(mocks.capture.mock.calls.map(([event]) => event)).toEqual(["upgrade_prompt_viewed", "upgrade_prompt_selected"]);
    expect(onUpgrade).toHaveBeenCalledOnce();
  });
});


describe("access control editor intent", () => {
  it("tracks gated switches in the settings editor before blocking the state change", () => {
    const change = vi.fn();
    const upsell = vi.fn();
    render(createElement(AccessProtectionSection, { analyticsContext: { source_surface: "document_editor", deck_id: "deck-1", plan: "FREE" }, requireEmail: false, requirePassword: false, expiryEnabled: false, expiryDate: "", viewPassword: "", setRequireEmail: change, setRequirePassword: change, setExpiryEnabled: change, setExpiryDate: vi.fn(), setViewPassword: vi.fn(), canUseAccessControls: false, onAccessUpsell: upsell }));
    fireEvent.click(screen.getByRole("switch", { name: "Email Required" }));
    expect(mocks.capture).toHaveBeenCalledWith("access_control_selected", expect.objectContaining({ control: "email", enabled: true, plan: "FREE" }));
    expect(change).not.toHaveBeenCalled();
    expect(upsell).toHaveBeenCalledOnce();
  });
  it("tracks gated switches in the upload editor and ignores loading controls", () => {
    const change = vi.fn();
    const upsell = vi.fn();
    const props = { analyticsContext: { source_surface: "document_editor" as const, plan: "FREE" as const }, requireEmail: false, requirePassword: false, allowDownload: false, canUseAccessControls: false, canUseDownloadControls: false, viewPassword: "", showPasswordField: false, enableExpiry: false, expiresAt: "", onRequireEmailChange: change, onRequirePasswordChange: change, onAllowDownloadChange: change, onAccessUpsell: upsell, onDownloadUpsell: upsell, onViewPasswordChange: vi.fn(), onTogglePasswordVisibility: vi.fn(), onEnableExpiryChange: change, onExpiresAtChange: vi.fn() };
    const view = render(createElement(ManageDeckAccessSection, props));
    fireEvent.click(screen.getByRole("switch", { name: "Require viewer email, available on Share" }));
    expect(mocks.capture).toHaveBeenCalledOnce();
    expect(change).not.toHaveBeenCalled();
    expect(upsell).toHaveBeenCalledOnce();
    view.rerender(createElement(ManageDeckAccessSection, { ...props, accessControlsLoading: true }));
    fireEvent.click(screen.getByRole("switch", { name: "Require viewer email, available on Share" }));
    expect(mocks.capture).toHaveBeenCalledOnce();
  });
});
