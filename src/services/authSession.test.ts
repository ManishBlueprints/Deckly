import { expect, it, vi } from "vitest";
import { getRequiredSessionUserId, getSessionUserId } from "./authSession";

const { getSession } = vi.hoisted(() => ({ getSession: vi.fn() }));

vi.mock("./supabase.ts", () => ({ supabase: { auth: { getSession } } }));

it("accepts an expected account only when it matches the active session", async () => {
  getSession.mockResolvedValueOnce({ data: { session: null }, error: null });
  await expect(getRequiredSessionUserId("owner")).rejects.toThrow("Not authenticated");

  getSession.mockResolvedValue({ data: { session: { user: { id: "reader" } } }, error: null });
  await expect(getSessionUserId("owner")).resolves.toBeNull();
  await expect(getRequiredSessionUserId("reader")).resolves.toBe("reader");
});
