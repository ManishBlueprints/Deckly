// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAiSummaryPanel } from "./useAiSummaryPanel";
const mocks = vi.hoisted(() => ({ capture: vi.fn(), summarize: vi.fn(), requested: vi.fn(), resolved: vi.fn(), chatSubmitted: vi.fn(), chatResolved: vi.fn(), sendChat: vi.fn() }));
vi.mock("../services/productAnalytics", () => ({ productAnalytics: { capture: mocks.capture } }));
vi.mock("../services/analyticsService", () => ({ analyticsService: { trackAiSummaryRequested: mocks.requested, trackAiSummaryResolved: mocks.resolved, trackAiSummaryChatSubmitted: mocks.chatSubmitted, trackAiSummaryChatResolved: mocks.chatResolved } }));
vi.mock("../services/aiSummaryService", () => ({ aiSummaryService: { summarizeScope: mocks.summarize, sendChatMessage: mocks.sendChat } }));
vi.mock("./useTierEntitlements", () => ({ useMyEntitlements: () => ({ data: undefined }) }));
vi.mock("sonner", () => ({ toast: { error: vi.fn() } }));
const summary = { scope: { content_hash: "hash" }, status: "completed", summary_text: "Private summary", usage: { quota: null, usage_count: 1 }, cache: { state: "miss", cached_reopen: false }, partial_data: false, no_content: false };
beforeEach(() => vi.clearAllMocks());
afterEach(() => vi.unstubAllGlobals());
describe("AI funnel attempts", () => {
  it("correlates failed and successful attempts and only records retry for the failed scope", async () => {
    mocks.summarize.mockRejectedValueOnce(new Error("provider failed")).mockResolvedValue(summary);
    const { result } = renderHook(() => useAiSummaryPanel({ isGuest: false, tier: "PRO", sourceSurface: "deck_viewer", onRequireAuth: vi.fn() }));
    await act(async () => { await expect(result.current.requestSummary({ scope_type: "deck", scope_id: "deck-1" })).rejects.toThrow(); });
    await act(async () => { await result.current.requestSummary({ scope_type: "deck", scope_id: "deck-1" }); });
    expect(mocks.capture).toHaveBeenCalledOnce();
    expect(mocks.capture).toHaveBeenCalledWith("ai_summary_retry_clicked", expect.objectContaining({ scope_id: "deck-1", source_surface: "deck_viewer", plan: "PRO" }));
    expect(mocks.requested.mock.calls[0][0].request_id).toBe(mocks.resolved.mock.calls[0][0].request_id);
    expect(mocks.requested.mock.calls[1][0].request_id).toBe(mocks.resolved.mock.calls[1][0].request_id);
    expect(mocks.requested.mock.calls[0][0].request_id).not.toBe(mocks.requested.mock.calls[1][0].request_id);
    await act(async () => { await result.current.requestSummary({ scope_type: "deck", scope_id: "deck-2" }); });
    expect(mocks.capture).toHaveBeenCalledOnce();
  });
  it("records chat recovery without sending question or answer text as telemetry", async () => {
    vi.stubGlobal("crypto", {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.summarize.mockResolvedValue(summary);
    mocks.sendChat.mockRejectedValueOnce(new Error("failed")).mockResolvedValue({ messages: [], assistant_message: null });
    const { result } = renderHook(() => useAiSummaryPanel({ isGuest: false, tier: "PRO", sourceSurface: "room_viewer", onRequireAuth: vi.fn() }));
    await act(async () => { await result.current.requestSummary({ scope_type: "data_room", scope_id: "room-1" }); });
    act(() => result.current.setChatInputValue("Private question"));
    await act(async () => { await result.current.submitChat(); });
    await act(async () => { await result.current.submitChat(); });
    expect(mocks.capture).toHaveBeenCalledWith("ai_summary_chat_retry_clicked", expect.objectContaining({ scope_id: "room-1" }));
    expect(mocks.sendChat).toHaveBeenCalledTimes(2);
    expect(mocks.chatResolved.mock.calls[1][0].status).toBe("completed");
    expect(mocks.chatSubmitted.mock.calls[0][0].request_id).toBe(mocks.chatResolved.mock.calls[0][0].request_id);
    expect(JSON.stringify([...mocks.chatSubmitted.mock.calls, ...mocks.chatResolved.mock.calls])).not.toContain("Private question");
    vi.restoreAllMocks();
  });
});
