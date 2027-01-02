import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  presignPutUrl: vi.fn(),
}));
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    rpc: mocks.rpc,
    from: () => ({
      select: () => ({
        eq: () => ({
          eq: () => ({ in: async () => ({ data: [], error: null }) }),
        }),
      }),
    }),
  }),
}));
vi.mock("../../supabase/functions/_shared/billing.ts", () => ({
  corsPreflight: () => null,
  requireUser: async () => ({ id: "owner" }),
  json: (body: unknown, status = 200) => Response.json(body, { status }),
}));
vi.mock("../../supabase/functions/_shared/cloudconvert.ts", () => ({
  CLOUDCONVERT_IO_URL_TTL_SECONDS: 3600,
  CloudConvertError: Error,
  deleteCloudConvertJob: vi.fn(),
  findCloudConvertJobsByTag: vi.fn(),
}));
vi.mock("../../supabase/functions/_shared/r2.ts", () => ({
  copyObject: vi.fn(),
  deleteObject: vi.fn(),
  deleteObjects: vi.fn(),
  headObject: vi.fn(),
  listAllObjects: vi.fn(),
  presignPutUrl: mocks.presignPutUrl,
}));
let handleRequest: (request: Request) => Promise<Response>;
beforeAll(async () => {
  vi.stubGlobal("Deno", {
    env: { get: () => "test" },
    serve: (handler: typeof handleRequest) => { handleRequest = handler; },
  });
  const edgePath = "../../supabase/functions/document-processing/index.ts";
  await import(/* @vite-ignore */ edgePath);
});
beforeEach(() => vi.resetAllMocks());
afterAll(() => vi.unstubAllGlobals());

it.each(["PGRST202", "42883"])("asks for a retry without falling back to Off when v2 is unavailable (%s)", async (code) => {
  mocks.rpc.mockResolvedValue({ data: null, error: { code, message: "Missing internal RPC" } });
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    const response = await handleRequest(new Request("https://example.invalid/document-processing", {
      method: "POST",
      body: JSON.stringify({
        action: "prepare-office-upload", replacementDeckId: "deck-1",
        sourceFilename: "replacement.pptx", sourceFileType: "pptx", sourceSizeBytes: 100,
      }),
    }));
    expect(response.status).toBe(503);
    expect((await response.json()).error).toMatch(/try again.*download setting has not changed/i);
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith("prepare_office_processing_replacement_v2", expect.objectContaining({ p_allow_download: null }));
    expect(mocks.presignPutUrl).not.toHaveBeenCalled();
  } finally {
    log.mockRestore();
  }
});
