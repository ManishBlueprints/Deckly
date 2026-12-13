// @vitest-environment jsdom
import { createElement, StrictMode } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WatermarkSettingsSection } from "../components/dashboard/form-sections/WatermarkSettingsSection";
import { TierUpsellModal } from "../components/dashboard/TierUpsellModal";

const mocks = vi.hoisted(() => ({ capture: vi.fn() }));
vi.mock("./productAnalytics", () => ({ productAnalytics: mocks }));
vi.mock("../contexts/AuthContext", () => ({ useAuth: () => ({ profile: { tier: "FREE" }, session: { user: { id: "owner" } } }) }));
const context = { source_surface: "document_editor" as const, deck_id: "deck-1", workspace_id: "owner", plan: "RAISE" as const, file_type: "pdf", is_edit: true };
const defaults = {
  analyticsContext: context, enabled: false, text: "private@example.com", isPdf: true,
  canUseWatermarking: true, onEnabledChange: vi.fn(), onTextChange: vi.fn(), onUpsell: vi.fn(),
};
afterEach(cleanup);
beforeEach(() => vi.clearAllMocks());

describe("watermark intent analytics", () => {
  it("captures one toggle intent per switch click and no apply event", () => {
    const view = render(createElement(WatermarkSettingsSection, defaults));
    fireEvent.click(screen.getByRole("switch"));
    expect(mocks.capture.mock.calls).toEqual([["watermark_toggle_enabled", context]]);
    view.rerender(createElement(WatermarkSettingsSection, { ...defaults, enabled: true }));
    fireEvent.click(screen.getByRole("switch"));
    expect(mocks.capture.mock.calls[1]).toEqual(["watermark_toggle_disabled", context]);
    expect(mocks.capture).toHaveBeenCalledTimes(2);
  });
  it("records gated intent without enabling the watermark", () => {
    render(createElement(WatermarkSettingsSection, { ...defaults, canUseWatermarking: false }));
    fireEvent.click(screen.getByRole("switch"));
    expect(defaults.onUpsell).toHaveBeenCalledOnce();
    expect(defaults.onEnabledChange).not.toHaveBeenCalled();
    expect(mocks.capture).toHaveBeenCalledWith("watermark_toggle_enabled", context);
  });
  it("records apply before validation without fabricating a toggle or processing outcome", () => {
    const view = render(createElement(WatermarkSettingsSection, { ...defaults, enabled: true, text: "" }));
    fireEvent.click(screen.getByRole("button", { name: "Apply watermark" }));
    expect(defaults.onEnabledChange).not.toHaveBeenCalled();
    view.rerender(createElement(WatermarkSettingsSection, { ...defaults, enabled: true }));
    fireEvent.click(screen.getByRole("button", { name: "Apply watermark" }));
    expect(mocks.capture.mock.calls).toEqual([["watermark_apply_clicked", context], ["watermark_apply_clicked", context]]);
    expect(JSON.stringify(mocks.capture.mock.calls)).not.toContain(defaults.text);
  });
  it("captures retry clicks, ignores disabled retries and never emits outcomes on render", () => {
    const onRetry = vi.fn().mockResolvedValue(undefined);
    const view = render(createElement(WatermarkSettingsSection, { ...defaults, enabled: true, status: "failed", onRetry }));
    expect(mocks.capture).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Retry watermark" }));
    expect(mocks.capture).toHaveBeenCalledWith("watermark_retry_clicked", context);
    expect(onRetry).toHaveBeenCalledOnce();
    view.rerender(createElement(WatermarkSettingsSection, { ...defaults, enabled: true, status: "failed", onRetry, isRetrying: true }));
    fireEvent.click(screen.getByRole("button", { name: "Retrying watermark..." }));
    expect(mocks.capture).toHaveBeenCalledOnce();
  });
  it("records an upsell view once per opening and selection before pricing navigation", () => {
    const props = { isOpen: true, onClose: vi.fn(), upgradeSource: "watermark_gate" as const, documentContext: { deck_id: "deck-1", file_type: "pdf" } };
    const modal = (isOpen: boolean) => createElement(StrictMode, null, createElement(TierUpsellModal, { ...props, isOpen }));
    const view = render(modal(true));
    view.rerender(modal(true));
    expect(mocks.capture).toHaveBeenCalledOnce();
    expect(mocks.capture).toHaveBeenCalledWith("upgrade_prompt_viewed", expect.objectContaining({ upgrade_source: "watermark_gate", plan: "FREE", deck_id: "deck-1" }));
    fireEvent.click(screen.getByRole("button", { name: "View plans" }));
    expect(mocks.capture).toHaveBeenLastCalledWith("upgrade_prompt_selected", expect.objectContaining({ upgrade_source: "watermark_gate", file_type: "pdf" }));
    view.rerender(modal(false));
    view.rerender(modal(true));
    expect(mocks.capture).toHaveBeenCalledTimes(3);
  });
});
