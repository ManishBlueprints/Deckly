// @vitest-environment jsdom
import { createElement, type ReactNode } from "react";
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TourProvider, useTourState } from "./TourContext";
const mocks = vi.hoisted(() => ({ capture: vi.fn(), rpc: vi.fn(), refresh: vi.fn() }));
vi.mock("../services/productAnalytics", () => ({ productAnalytics: { capture: mocks.capture } }));
vi.mock("../services/supabase", () => ({ supabase: { rpc: mocks.rpc } }));
vi.mock("./AuthContext", () => ({ useAuth: () => ({ profile: { tier: "PRO" }, session: { user: { id: "owner" } }, refreshProfile: mocks.refresh }) }));
vi.mock("@tanstack/react-query", () => ({ useQueryClient: () => ({ setQueryData: vi.fn() }) }));
const wrapper = ({ children }: { children: ReactNode }) => createElement(TourProvider, { children });
beforeEach(() => vi.clearAllMocks());
describe("onboarding persistence telemetry", () => {
  it("waits for the database result and distinguishes skipped completion", async () => {
    let finish!: (value: { error: null }) => void;
    mocks.rpc.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    const { result } = renderHook(() => useTourState(), { wrapper });
    let pending!: Promise<void>;
    act(() => { pending = result.current.markTourComplete("onboarding_completed", "skipped"); });
    expect(mocks.capture).not.toHaveBeenCalled();
    await act(async () => { finish({ error: null }); await pending; });
    expect(mocks.capture).toHaveBeenCalledWith("onboarding_completed", { source_surface: "onboarding", workspace_id: "owner", plan: "PRO", completion_method: "skipped", event_id: "onboarding:owner:completed" });
  });
  it("records persistence failure without emitting a success", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.rpc.mockResolvedValue({ error: new Error("private server detail") });
    const { result } = renderHook(() => useTourState(), { wrapper });
    await act(async () => { await result.current.markTourComplete("workspace_setup_completed"); });
    expect(mocks.capture).toHaveBeenCalledOnce();
    expect(mocks.capture).toHaveBeenCalledWith("onboarding_failed", expect.objectContaining({ failure_code: "onboarding_persist_failed" }));
    expect(JSON.stringify(mocks.capture.mock.calls)).not.toContain("private server detail");
    log.mockRestore();
  });
});
