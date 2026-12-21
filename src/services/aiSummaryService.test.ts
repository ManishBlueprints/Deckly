/// <reference types="vitest/globals" />

import { vi } from "vitest";

const mockGetSession = vi.fn(async () => ({ data: { session: null } }));

vi.mock("./supabase.ts", () => ({
  supabase: {
    auth: {
      getSession: mockGetSession,
    },
  },
}));

describe("aiSummaryService", () => {
  beforeEach(() => {
    mockGetSession.mockClear();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("rejects empty extraction payloads instead of casting them", async () => {
    vi.stubEnv("VITE_SUPABASE_URL", "http://localhost");
    vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "anon-key");

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);

      if (url.includes("/api/extract-document-text")) {
        return {
          ok: true,
          status: 200,
          json: async () => null,
        } as Response;
      }

      return {
        ok: true,
        status: 200,
        json: async () => ({}),
      } as Response;
    });

    vi.stubGlobal("fetch", fetchMock);

    const { aiSummaryService } = await import("./aiSummaryService.ts");

    await expect(
      aiSummaryService.summarizeScope({
        scope_type: "deck",
        scope_id: "deck-1",
      }),
    ).rejects.toThrow("Expected AI extraction response body to be a JSON object");
  });

  it("validates shared room access on both extraction and summary requests", async () => {
    vi.stubEnv("VITE_SUPABASE_URL", "http://localhost");
    vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "anon-key");
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => Response.json({}));
    vi.stubGlobal("fetch", fetchMock);
    const { aiSummaryService } = await import("./aiSummaryService.ts");
    const access = { handle: "owner", slug: "investors", password: "test-room-password", email: "reader@example.invalid" };
    await aiSummaryService.summarizeScope({ scope_type: "deck", scope_id: "deck-1", room_access: access });
    expect(fetchMock.mock.calls.map(([url, init]) => [url, JSON.parse(String(init.body)).room_access])).toEqual([
      ["/api/extract-document-text", access],
      ["http://localhost/functions/v1/ai-summary", access],
    ]);
  });

  it("forwards a completed deck gate to extraction and AI Summary", async () => {
    vi.stubEnv("VITE_SUPABASE_URL", "http://localhost");
    vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "anon-key");
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => Response.json({}));
    vi.stubGlobal("fetch", fetchMock);
    const { aiSummaryService } = await import("./aiSummaryService.ts");
    const access = { handle: "owner", slug: "pitch", email: "reader@example.invalid" };
    await aiSummaryService.summarizeScope({ scope_type: "deck", scope_id: "deck-1", deck_access: access });
    expect(fetchMock.mock.calls.map(([, init]) => JSON.parse(String(init.body)).deck_access)).toEqual([access, access]);
  });
});
