import { beforeEach, describe, expect, it, vi } from "vitest";
import { captureAccessSettings } from "./featureAnalytics";
import { trackLibraryOperation } from "./libraryAnalytics";
import { createTourAnalytics } from "./tourAnalytics";
const mocks = vi.hoisted(() => ({ capture: vi.fn() }));
vi.mock("./productAnalytics", () => ({ productAnalytics: mocks }));
beforeEach(() => vi.clearAllMocks());
const context = { source_surface: "document_editor" as const, deck_id: "deck-1" };
describe("access settings analytics", () => {
  it("captures only submitted controls and represents disabling explicitly", () => {
    captureAccessSettings("saved", { require_email: false, expires_at: null }, context);
    expect(mocks.capture.mock.calls).toEqual([
      ["access_settings_saved", { ...context, control: "email", enabled: false }],
      ["access_settings_saved", { ...context, control: "expiry", enabled: false }],
    ]);
  });
  it("ignores unrelated updates and never sends passwords or exact expiry dates", () => {
    const settings = { title: "Private title", view_password: "secret", require_password: true, expires_at: "2030-01-01" };
    captureAccessSettings("failed", settings, context);
    expect(mocks.capture.mock.calls).toHaveLength(2);
    expect(JSON.stringify(mocks.capture.mock.calls)).not.toMatch(/Private|secret|2030/);
    mocks.capture.mockClear();
    captureAccessSettings("saved", {}, context);
    expect(mocks.capture).not.toHaveBeenCalled();
  });
});
describe("library operation outcomes", () => {
  it("persists notes when the browser lacks randomUUID", async () => {
    vi.stubGlobal("crypto", {});
    try {
      await expect(trackLibraryOperation("note_save", { source_surface: "saved_library", item_type: "deck" }, async () => 42)).resolves.toBe(42);
      expect(mocks.capture.mock.calls[0][1].operation_id).toBeTruthy();
      expect(mocks.capture.mock.calls[1][1].operation_id).toBe(mocks.capture.mock.calls[0][1].operation_id);
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it("waits for persistence before success and correlates the logical operation", async () => {
    let finish!: (value: number) => void;
    const action = new Promise<number>((resolve) => { finish = resolve; });
    const result = trackLibraryOperation("library_save", { source_surface: "saved_library", item_type: "deck", deck_id: "deck-1" }, () => action);
    expect(mocks.capture).toHaveBeenCalledOnce();
    expect(mocks.capture.mock.calls[0][0]).toBe("library_save_started");
    finish(42);
    await expect(result).resolves.toBe(42);
    expect(mocks.capture.mock.calls[1][0]).toBe("library_save_completed");
    expect(mocks.capture.mock.calls[1][1].operation_id).toBe(mocks.capture.mock.calls[0][1].operation_id);
  });
  it("propagates the application failure but sends only a categorical analytics code", async () => {
    const error = new Error("secret note text");
    await expect(trackLibraryOperation("note_save", { source_surface: "saved_library", item_type: "room", room_id: "room-1" }, () => Promise.reject(error))).rejects.toBe(error);
    expect(mocks.capture.mock.calls.map(([event]) => event)).toEqual(["note_save_started", "note_save_failed"]);
    expect(JSON.stringify(mocks.capture.mock.calls)).not.toContain("secret note text");
  });
});
describe("tour lifecycle", () => {
  it("deduplicates terminal callbacks and steps, and supports restarting", () => {
    const track = createTourAnalytics("UploadTour");
    const event = { type: "tour:start", status: "running", index: 0, action: "start" };
    track(event); track(event);
    track({ ...event, type: "step:after", action: "next" });
    track({ ...event, type: "step:after", action: "next" });
    track({ ...event, type: "tour:end", status: "finished" });
    track({ ...event, type: "tour:end", status: "finished" });
    expect(mocks.capture.mock.calls.map(([name]) => name)).toEqual(["tour_started", "tour_step_completed", "tour_completed"]);
    track(event);
    track({ ...event, type: "tour:end", status: "skipped" });
    expect(mocks.capture.mock.calls.slice(-2).map(([name]) => name)).toEqual(["tour_started", "tour_skipped"]);
  });
});
