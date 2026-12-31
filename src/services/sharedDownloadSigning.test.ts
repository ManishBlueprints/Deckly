import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  publicRpc: vi.fn(),
  adminRpc: vi.fn(),
  readDeck: vi.fn(),
  presignDownloadUrl: vi.fn(),
}));

vi.mock("@supabase/supabase-js", () => ({
  createClient: (_url: string, key: string) => key === "service-key"
    ? {
      from: () => ({ select: () => ({ eq: () => ({ maybeSingle: mocks.readDeck }) }) }),
      rpc: mocks.adminRpc,
    }
    : { rpc: mocks.publicRpc },
}));
vi.mock("../../supabase/functions/_shared/r2.ts", () => ({
  createSignedUrls: vi.fn(),
  presignDownloadUrl: mocks.presignDownloadUrl,
}));

let handleRequest: (request: Request) => Promise<Response>;
let serviceKeyAvailable = true;
beforeAll(async () => {
  const env = { SUPABASE_URL: "https://example.invalid", SUPABASE_PUBLISHABLE_KEY: "public-key", PROJECT_SECRET_KEY: "service-key" };
  vi.stubGlobal("Deno", {
    env: { get: (key: keyof typeof env) => key === "PROJECT_SECRET_KEY" && !serviceKeyAvailable ? undefined : env[key] },
    serve: (handler: typeof handleRequest) => { handleRequest = handler; },
  });
  const signerPath = "../../supabase/functions/sign-deck-url/index.ts";
  await import(/* @vite-ignore */ signerPath);
});
afterAll(() => vi.unstubAllGlobals());
beforeEach(() => {
  vi.clearAllMocks();
  serviceKeyAvailable = true;
  mocks.adminRpc.mockResolvedValue({ error: null });
  mocks.presignDownloadUrl.mockResolvedValue("https://example.invalid/protected-download");
});

describe.each(["direct link", "data room"])("%s downloads", (route) => {
  const inRoom = route === "data room";
  const originalPath = "owner/deck.pdf";
  const watermarkedPath = "owner/watermarks/deck/revision.pdf";
  const protectedDeck = {
    user_id: "owner", watermark_enabled: true, watermark_status: "ready",
    watermark_revision: "revision", watermarked_file_path: watermarkedPath,
  };

  function download(effectiveWatermark: boolean, watermarkRequired?: boolean) {
    const payload = {
      id: "deck", storage_path: originalPath, file_type: "pdf", title: "Test deck",
      allow_download: true, watermark_enabled: effectiveWatermark, watermark_required: watermarkRequired,
      deck_link_id: "link", data_room_id: "room",
    };
    mocks.publicRpc.mockResolvedValue({ data: inRoom ? [payload] : payload, error: null });
    return handleRequest(new Request("https://example.invalid/sign-deck-url", {
      method: "POST",
      body: JSON.stringify({
        intent: "download", deck_id: "deck", handle: "owner", visitor_id: "visitor",
        request_id: "5a168208-1def-4e16-8558-5622fcf05534",
        ...(inRoom ? { room_slug: "test-room" } : { slug: "test-deck" }),
      }),
    }));
  }

  it("blocks the original when stored watermarking is enabled but the effective entitlement is gone", async () => {
    mocks.readDeck.mockResolvedValue({ data: protectedDeck, error: null });
    const response = await download(false);
    expect(response.status).toBe(403);
    expect(mocks.presignDownloadUrl).not.toHaveBeenCalled();
  });

  it("blocks downloads while the protected file is still processing", async () => {
    mocks.readDeck.mockResolvedValue({ data: { ...protectedDeck, watermark_status: "pending" }, error: null });
    const response = await download(true, true);
    expect(response.status).toBe(409);
    expect(mocks.presignDownloadUrl).not.toHaveBeenCalled();
  });

  it("signs only the watermarked file when the protected copy is ready", async () => {
    mocks.readDeck.mockResolvedValue({ data: protectedDeck, error: null });
    const response = await download(true, true);
    expect(response.status).toBe(200);
    expect(mocks.presignDownloadUrl).toHaveBeenCalledExactlyOnceWith("decks", watermarkedPath, "Test deck.pdf", 60);
  });

  it("allows the original when the stored preference has watermarking off", async () => {
    mocks.readDeck.mockResolvedValue({ data: { ...protectedDeck, watermark_enabled: false }, error: null });
    const response = await download(false);
    expect(response.status).toBe(200);
    expect(mocks.presignDownloadUrl).toHaveBeenCalledExactlyOnceWith("decks", originalPath, "Test deck.pdf", 60);
  });

  it("allows an explicitly unprotected download without a service key or privileged read", async () => {
    serviceKeyAvailable = false;
    const response = await download(false, false);
    expect(response.status).toBe(200);
    expect(mocks.readDeck).not.toHaveBeenCalled();
    expect(mocks.presignDownloadUrl).toHaveBeenCalledExactlyOnceWith("decks", originalPath, "Test deck.pdf", 60);
  });

  it("does not block an explicitly unprotected download if analytics fails", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.adminRpc.mockRejectedValueOnce(new Error("Analytics unavailable"));
    try {
      expect((await download(false, false)).status).toBe(200);
      expect(mocks.readDeck).not.toHaveBeenCalled();
    } finally {
      log.mockRestore();
    }
  });
});
