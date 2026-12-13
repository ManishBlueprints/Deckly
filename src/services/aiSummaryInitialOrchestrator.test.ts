/// <reference types="vitest/globals" />

import {
  createAiSummaryInitialOrchestrator,
  AI_SUMMARY_RECURSIVE_CHARACTER_THRESHOLD,
  type AiSummaryGenerateInput,
  type AiSummaryProviderResult,
} from "./aiSummaryInitialOrchestrator";
import { buildAiScopeResolution, type AiScopeResolution } from "./aiScopeResolutionBuilder";
import type { AiSummaryCacheLookupResult } from "./aiSummaryCacheService";
import type { AiSummaryCacheWriteInput } from "./aiSummaryCacheCore";

const createResolution = (
  overrides: Partial<AiScopeResolution> = {},
): AiScopeResolution => ({
  scope_type: "deck",
  scope_id: "deck-1",
  scope_label: "Deck One",
  content_hash: "hash-1",
  normalized_content: "Summary input",
  included_sources: [
    {
      source_id: "deck-1",
      deck_id: "deck-1",
      title: "Deck One",
      file_type: "pdf",
      folder_id: null,
      folder_name: null,
      normalized_text: "Summary input",
      text_length: "Summary input".length,
    },
  ],
  excluded_sources: [],
  metadata: {
    scope_type: "deck",
    scope_id: "deck-1",
    scope_label: "Deck One",
    partial_data: false,
    no_content: false,
    no_content_reason: null,
    total_sources: 1,
    included_sources: 1,
    excluded_sources: 0,
    unsupported_sources: 0,
    missing_text_sources: 0,
  },
  ...overrides,
});

const createCacheLookup = (
  overrides: Partial<AiSummaryCacheLookupResult> = {},
): AiSummaryCacheLookupResult => ({
  state: "miss",
  cached_reopen: false,
  should_regenerate: true,
  summary_text: null,
  summary_metadata: {},
  error_message: null,
  cache_row: null,
  ...overrides,
});

describe("aiSummaryInitialOrchestrator", () => {
  it("charges a private room deck summary to the requesting reader and keeps cached reopens free", async () => {
    const used = new Map<string, number>();
    const cached = new Map<string, AiSummaryCacheLookupResult>();
    const generateSummary = vi.fn(async () => ({ summary_text: "Fresh room summary" }));
    const writeCache = vi.fn(async (input: AiSummaryCacheWriteInput) => {
      if (input.generated_by) {
        used.set(input.generated_by, (used.get(input.generated_by) ?? 0) + 1);
      }
      const result = createCacheLookup({
        state: "cached",
        cached_reopen: true,
        summary_text: input.summary_text,
      });
      cached.set(input.scope_id, result);
      return result;
    });
    const orchestrator = createAiSummaryInitialOrchestrator({
      resolveScope: async ({ scope_id }) => createResolution({ scope_id }),
      lookupCache: async ({ scope_id }) => cached.get(scope_id) ?? createCacheLookup(),
      claimCache: async () => true,
      writeCache,
      getUsageCount: async actor => actor.type === "signed_in" ? used.get(actor.user_id) ?? 0 : 0,
      generateSummary,
    });
    const request = {
      scope_type: "deck",
      scope_id: "owners-private-deck",
      actor: { type: "signed_in", user_id: "reader", tier: "FREE", aiCreditsPerDay: 1 },
      now: new Date("2026-12-14T00:00:00Z"),
    } as const;

    expect(await orchestrator.summarize(request)).toMatchObject({
      status: "completed",
      usage: { usage_count: 1 },
      cache: { cached_reopen: false },
    });
    expect(writeCache).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      scope_id: request.scope_id,
      status: "ready",
      generated_by: "reader",
    }));
    expect(await orchestrator.summarize(request)).toMatchObject({
      status: "cached",
      usage: { usage_count: 1, quota: { chargeable: false } },
      cache: { cached_reopen: true },
    });
    expect(await orchestrator.summarize({ ...request, scope_id: "another-deck" })).toMatchObject({
      status: "quota_limited",
    });
    const owner = { ...request.actor, user_id: "owner" };
    expect(await orchestrator.summarize({ ...request, actor: owner })).toMatchObject({
      status: "cached",
      usage: { usage_count: 0, quota: { chargeable: false } },
    });
    expect(generateSummary).toHaveBeenCalledOnce();
    expect(writeCache).toHaveBeenCalledOnce();
  });

  it.each([false, true])("visits all 34 scanned pages in order and reports any lost pages (partial=%s)", async partial => {
    const resolution = await buildAiScopeResolution({ scope_type: "deck", scope_id: "scanned", scope_label: "Scanned PDF" }, [{
      id: "scanned",
      user_id: "owner",
      title: "Scanned PDF",
      file_type: "pdf",
      page_count: 34,
      pages: Array.from({ length: 34 }, (_, index) => {
        const page = 34 - index;
        return { page_number: page, image_url: `owner/deck-images/scan/page-${page}.webp` };
      }).filter(page => !partial || page.page_number !== 34),
    }]);
    expect(resolution.content_hash).toBeTruthy();
    const generateSummary = vi.fn(async (input: AiSummaryGenerateInput) => {
      if (input.mode === "aggregate") return { summary_text: "Combined scan summary" };
      if (partial && input.pages?.[0]?.page_number === 11) throw new Error("Provider failed");
      return { summary_text: `Findings from page ${input.pages?.[0]?.page_number}` };
    });
    const writeCache = vi.fn(async (_input: AiSummaryCacheWriteInput) => createCacheLookup());
    const orchestrator = createAiSummaryInitialOrchestrator({
      resolveScope: async () => resolution,
      lookupCache: async () => createCacheLookup(),
      claimCache: async () => true,
      writeCache,
      getUsageCount: async () => 0,
      generateSummary,
    });

    const result = await orchestrator.summarize({
      scope_type: "deck", scope_id: "scanned", actor: { type: "guest", ip_address: "192.0.2.1" },
    });

    const calls = generateSummary.mock.calls.map(([input]) => input);
    const batches = calls.filter(input => input.scan_batch).map(input => input.pages?.map(page => page.page_number));
    expect(batches.map(batch => batch?.length)).toEqual([10, 10, 10, partial ? 3 : 4]);
    expect(batches.flat()).toEqual(Array.from({ length: partial ? 33 : 34 }, (_, index) => index + 1));
    expect(calls.at(-1)?.mode).toBe("aggregate");
    expect(calls.at(-1)?.pages).toBeUndefined();
    expect(result.summary_text).toBe("Combined scan summary");
    expect(result.partial_data).toBe(partial);
    expect(result.metadata.summary_metadata.scan_missing_pages).toEqual(partial ? ["11–20", "34"] : []);
    expect(writeCache).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      status: "ready",
      summary_metadata: result.metadata.summary_metadata,
    }));
  });

  it("reuses an exact cache hit without generating a new summary", async () => {
    const resolveScope = vi.fn(async () => createResolution());
    const lookupCache = vi.fn(async () =>
      createCacheLookup({
        state: "cached",
        cached_reopen: true,
        should_regenerate: false,
        summary_text: "Cached summary",
        summary_metadata: { strategy: "one_shot" },
        cache_row: {
          id: "cache-1",
          scope_type: "deck",
          scope_id: "deck-1",
          content_hash: "hash-1",
          model_identifier: "gpt-4o-mini",
          model_version: "v1",
          status: "ready",
          summary_text: "Cached summary",
          summary_metadata: { strategy: "one_shot" },
          error_message: null,
          expires_at: "2026-05-03T12:00:00.000Z",
          generated_at: "2026-05-02T12:00:00.000Z",
          last_accessed_at: null,
          created_at: "2026-05-02T12:00:00.000Z",
          updated_at: "2026-05-02T12:00:00.000Z",
        },
      }),
    );
    const getUsageCount = vi.fn(async () => 2);
    const generateSummary = vi.fn();

    const orchestrator = createAiSummaryInitialOrchestrator({
      resolveScope,
      lookupCache,
      claimCache: vi.fn(),
      writeCache: vi.fn(),
      getUsageCount,
      generateSummary,
    });

    const result = await orchestrator.summarize({
      scope_type: "deck",
      scope_id: "deck-1",
      actor: {
        type: "signed_in",
        user_id: "user-1",
        tier: "PRO",
      },
      now: new Date("2026-05-02T12:00:00.000Z"),
    });

    expect(result.status).toBe("cached");
    expect(result.summary_text).toBe("Cached summary");
    expect(result.cache.cached_reopen).toBe(true);
    expect(result.usage.quota).toMatchObject({
      reason: "cached_reopen",
      chargeable: false,
    });
    expect(generateSummary).not.toHaveBeenCalled();
  });

  it("keeps cached no-content reopen free", async () => {
    const getUsageCount = vi.fn(async () => 2);
    const writeCache = vi.fn();
    const generateSummary = vi.fn();

    const orchestrator = createAiSummaryInitialOrchestrator({
      resolveScope: vi.fn(async () =>
        createResolution({
          content_hash: null,
          normalized_content: "",
          included_sources: [],
          metadata: {
            scope_type: "deck",
            scope_id: "deck-1",
            scope_label: "Deck One",
            partial_data: false,
            no_content: true,
            no_content_reason: "unsupported_files_only",
            total_sources: 1,
            included_sources: 0,
            excluded_sources: 1,
            unsupported_sources: 1,
            missing_text_sources: 0,
          },
        }),
      ),
      lookupCache: vi.fn(async () =>
        createCacheLookup({
          state: "no_content",
          cached_reopen: true,
          should_regenerate: false,
          summary_text: null,
          summary_metadata: { generation_mode: "no_content" },
          cache_row: {
            id: "cache-empty",
            scope_type: "deck",
            scope_id: "deck-1",
            content_hash: "no-content-hash",
            model_identifier: "gpt-4o-mini",
            model_version: "v1",
            status: "no_content",
            summary_text: null,
            summary_metadata: { generation_mode: "no_content" },
            error_message: null,
            expires_at: "2026-05-03T12:00:00.000Z",
            generated_at: "2026-05-02T12:00:00.000Z",
            last_accessed_at: null,
            created_at: "2026-05-02T12:00:00.000Z",
            updated_at: "2026-05-02T12:00:00.000Z",
          },
        }),
      ),
      claimCache: vi.fn(),
      writeCache,
      getUsageCount,
      generateSummary,
    });

    const result = await orchestrator.summarize({
      scope_type: "deck",
      scope_id: "deck-1",
      actor: {
        type: "signed_in",
        user_id: "user-1",
        tier: "PRO",
      },
      now: new Date("2026-05-02T12:00:00.000Z"),
    });

    expect(result.status).toBe("no_content");
    expect(result.cache.cached_reopen).toBe(true);
    expect(result.freshness.state).toBe("cached");
    expect(result.usage.quota).toMatchObject({
      reason: "cached_reopen",
      chargeable: false,
    });
    expect(writeCache).not.toHaveBeenCalled();
    expect(generateSummary).not.toHaveBeenCalled();
  });

  it("records usage for fresh chargeable no-content summaries", async () => {
    const writeCache = vi.fn().mockResolvedValue(
      createCacheLookup({
        state: "no_content",
        cached_reopen: false,
        should_regenerate: false,
        summary_text: null,
        summary_metadata: { generation_mode: "no_content" },
        cache_row: {
          id: "cache-empty",
          scope_type: "deck",
          scope_id: "deck-1",
          content_hash: "no-content-hash",
          model_identifier: "gpt-4o-mini",
          model_version: "v1",
          status: "no_content",
          summary_text: null,
          summary_metadata: { generation_mode: "no_content" },
          error_message: null,
          expires_at: "2026-05-03T12:00:00.000Z",
          generated_at: "2026-05-02T12:00:00.000Z",
          last_accessed_at: null,
          created_at: "2026-05-02T12:00:00.000Z",
          updated_at: "2026-05-02T12:00:00.000Z",
        },
      }),
    );
    const recordUsage = vi.fn().mockResolvedValue(undefined);

    const orchestrator = createAiSummaryInitialOrchestrator({
      resolveScope: vi.fn(async () =>
        createResolution({
          content_hash: null,
          normalized_content: "",
          included_sources: [],
          metadata: {
            scope_type: "deck",
            scope_id: "deck-1",
            scope_label: "Deck One",
            partial_data: false,
            no_content: true,
            no_content_reason: "unsupported_files_only",
            total_sources: 1,
            included_sources: 0,
            excluded_sources: 1,
            unsupported_sources: 1,
            missing_text_sources: 0,
          },
        }),
      ),
      lookupCache: vi.fn(async () => createCacheLookup({ state: "miss" })),
      claimCache: vi.fn(),
      writeCache,
      getUsageCount: vi.fn(async () => 0),
      generateSummary: vi.fn(),
      recordUsage,
    });

    const result = await orchestrator.summarize({
      scope_type: "deck",
      scope_id: "deck-1",
      actor: {
        type: "signed_in",
        user_id: "user-1",
        tier: "PRO",
      },
      now: new Date("2026-05-02T12:00:00.000Z"),
    });

    expect(result.status).toBe("no_content");
    expect(recordUsage).toHaveBeenCalledTimes(1);
    expect(result.usage.quota).toMatchObject({
      allowed: true,
      chargeable: true,
      reason: "allowed",
    });
    expect(result.usage.usage_count).toBe(1);
  });

  it("blocks fresh no-content results when quota is exhausted", async () => {
    const writeCache = vi.fn();
    const generateSummary = vi.fn();

    const orchestrator = createAiSummaryInitialOrchestrator({
      resolveScope: vi.fn(async () =>
        createResolution({
          content_hash: null,
          normalized_content: "",
          included_sources: [],
          metadata: {
            scope_type: "deck",
            scope_id: "deck-1",
            scope_label: "Deck One",
            partial_data: false,
            no_content: true,
            no_content_reason: "unsupported_files_only",
            total_sources: 1,
            included_sources: 0,
            excluded_sources: 1,
            unsupported_sources: 1,
            missing_text_sources: 0,
          },
        }),
      ),
      lookupCache: vi.fn(async () => createCacheLookup({ state: "miss" })),
      claimCache: vi.fn(),
      writeCache,
      getUsageCount: vi.fn(async () => 2),
      generateSummary,
    });

    const result = await orchestrator.summarize({
      scope_type: "deck",
      scope_id: "deck-1",
      actor: {
        type: "signed_in",
        user_id: "user-1",
        tier: "FREE",
      },
      now: new Date("2026-05-02T12:00:00.000Z"),
    });

    expect(result.status).toBe("quota_limited");
    expect(result.no_content).toBe(true);
    expect(result.usage.quota).toMatchObject({
      allowed: false,
      reason: "signed_in_limit_reached",
      chargeable: false,
    });
    expect(writeCache).not.toHaveBeenCalled();
    expect(generateSummary).not.toHaveBeenCalled();
  });

  it("switches large multi-file containers into the recursive summarization path", async () => {
    const longText = "A".repeat(Math.ceil(AI_SUMMARY_RECURSIVE_CHARACTER_THRESHOLD / 2) + 50);
    const resolution = createResolution({
      scope_type: "data_room",
      scope_id: "room-1",
      scope_label: "Fundraise Room",
      content_hash: "room-hash",
      included_sources: [
        {
          source_id: "doc-1",
          deck_id: "deck-1",
          title: "Deck One",
          file_type: "pdf",
          folder_id: null,
          folder_name: null,
          normalized_text: longText,
          text_length: longText.length,
        },
        {
          source_id: "doc-2",
          deck_id: "deck-2",
          title: "Deck Two",
          file_type: "pdf",
          folder_id: null,
          folder_name: null,
          normalized_text: longText,
          text_length: longText.length,
        },
      ],
      metadata: {
        scope_type: "data_room",
        scope_id: "room-1",
        scope_label: "Fundraise Room",
        partial_data: false,
        no_content: false,
        no_content_reason: null,
        total_sources: 2,
        included_sources: 2,
        excluded_sources: 0,
        unsupported_sources: 0,
        missing_text_sources: 0,
      },
    });

    const generateSummary = vi
      .fn()
      .mockResolvedValueOnce({ summary_text: "Source summary one" })
      .mockResolvedValueOnce({ summary_text: "Source summary two" })
      .mockResolvedValueOnce({ summary_text: "Combined room summary" });
    const writeCache = vi
      .fn()
      .mockResolvedValueOnce(createCacheLookup({ state: "miss" }))
      .mockResolvedValueOnce(
        createCacheLookup({
          state: "cached",
          cached_reopen: true,
          summary_text: "Combined room summary",
          summary_metadata: { strategy: "recursive" },
          cache_row: {
            id: "cache-ready",
            scope_type: "data_room",
            scope_id: "room-1",
            content_hash: "room-hash",
            model_identifier: "gpt-4o-mini",
            model_version: "v1",
            status: "ready",
            summary_text: "Combined room summary",
            summary_metadata: { strategy: "recursive" },
            error_message: null,
            expires_at: "2026-05-03T12:00:00.000Z",
            generated_at: "2026-05-02T12:00:00.000Z",
            last_accessed_at: null,
            created_at: "2026-05-02T12:00:00.000Z",
            updated_at: "2026-05-02T12:00:00.000Z",
          },
        }),
      );

    const orchestrator = createAiSummaryInitialOrchestrator({
      resolveScope: vi.fn(async () => resolution),
      lookupCache: vi.fn(async () => createCacheLookup({ state: "miss" })),
      claimCache: vi.fn(async () => true),
      writeCache,
      getUsageCount: vi.fn(async () => 0),
      generateSummary,
      recordUsage: vi.fn(),
    });

    const result = await orchestrator.summarize({
      scope_type: "data_room",
      scope_id: "room-1",
      actor: {
        type: "signed_in",
        user_id: "user-1",
        tier: "PRO",
      },
      now: new Date("2026-05-02T12:00:00.000Z"),
    });

    expect(result.status).toBe("completed");
    expect(result.strategy).toBe("recursive");
    expect(generateSummary).toHaveBeenCalledTimes(3);
    expect(generateSummary).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ mode: "source", source_title: "Deck One" }),
    );
    expect(generateSummary).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ mode: "source", source_title: "Deck Two" }),
    );
    expect(generateSummary).toHaveBeenNthCalledWith(
      3,
      expect.objectContaining({ mode: "aggregate" }),
    );
  });

  it("keeps completed guest summaries ready when usage recording fails", async () => {
    const writeCache = vi.fn().mockResolvedValue(
      createCacheLookup({
        state: "cached",
        cached_reopen: false,
        summary_text: "Fresh summary",
        summary_metadata: { strategy: "one_shot" },
        cache_row: {
          id: "cache-ready",
          scope_type: "deck",
          scope_id: "deck-1",
          content_hash: "hash-1",
          model_identifier: "gpt-4o-mini",
          model_version: "v1",
          status: "ready",
          summary_text: "Fresh summary",
          summary_metadata: { strategy: "one_shot" },
          error_message: null,
          expires_at: "2026-05-03T12:00:00.000Z",
          generated_at: "2026-05-02T12:00:00.000Z",
          last_accessed_at: null,
          created_at: "2026-05-02T12:00:00.000Z",
          updated_at: "2026-05-02T12:00:00.000Z",
        },
      }),
    );
    const recordUsage = vi.fn().mockRejectedValue(new Error("quota write failed"));
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const orchestrator = createAiSummaryInitialOrchestrator({
      resolveScope: vi.fn(async () => createResolution()),
      lookupCache: vi.fn(async () => createCacheLookup({ state: "miss" })),
      claimCache: vi.fn(async () => true),
      writeCache,
      getUsageCount: vi.fn(async () => 0),
      generateSummary: vi.fn(async () => ({ summary_text: "Fresh summary" })),
      recordUsage,
    });

    try {
      await expect(
        orchestrator.summarize({
          scope_type: "deck",
          scope_id: "deck-1",
          actor: {
            type: "guest",
            ip_address: "192.0.2.1",
          },
          now: new Date("2026-05-02T12:00:00.000Z"),
        }),
      ).resolves.toMatchObject({
        status: "completed",
        summary_text: "Fresh summary",
      });

      expect(recordUsage).toHaveBeenCalledTimes(1);
      expect(writeCache).toHaveBeenCalledTimes(1);
      expect(writeCache).toHaveBeenCalledWith(
        expect.objectContaining({
          status: "ready",
          summary_text: "Fresh summary",
        }),
      );
      expect(errorSpy).toHaveBeenCalledWith(
        "Failed to record AI summary usage.",
        expect.objectContaining({
          actorType: "guest",
          scopeType: "deck",
          scopeId: "deck-1",
        }),
      );
    } finally {
      errorSpy.mockRestore();
    }
  });

  it("preserves the original generation error when error-cache write fails", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const writeCache = vi
      .fn()
      .mockRejectedValueOnce(new Error("error cache write failed"));

    const orchestrator = createAiSummaryInitialOrchestrator({
      resolveScope: vi.fn(async () => createResolution()),
      lookupCache: vi.fn(async () => createCacheLookup({ state: "miss" })),
      claimCache: vi.fn(async () => true),
      writeCache,
      getUsageCount: vi.fn(async () => 0),
      generateSummary: vi.fn(async () => {
        throw new Error("generation failed");
      }),
    });

    try {
      await expect(
        orchestrator.summarize({
          scope_type: "deck",
          scope_id: "deck-1",
          actor: {
            type: "signed_in",
            user_id: "user-1",
            tier: "PRO",
          },
          now: new Date("2026-05-02T12:00:00.000Z"),
        }),
      ).rejects.toThrow("generation failed");

      expect(writeCache).toHaveBeenCalledTimes(1);
    } finally {
      errorSpy.mockRestore();
    }
  });

  it("cancels active sources and keeps a failed recursive attempt exclusive until they settle", async () => {
    const base = createResolution();
    const text = "A".repeat(AI_SUMMARY_RECURSIVE_CHARACTER_THRESHOLD);
    const includedSources = ["A", "B", "C", "D"].map(id => ({
      ...base.included_sources[0], source_id: id, deck_id: id, title: id,
      normalized_text: text, text_length: text.length,
    }));
    const resolution = createResolution({
      scope_type: "data_room",
      scope_id: "room-1",
      included_sources: includedSources,
      metadata: { ...base.metadata, scope_type: "data_room", scope_id: "room-1", total_sources: 4, included_sources: 4 },
    });
    const failure = new Error("Source A failed");
    const providerResult = { summary_text: "Summary" };
    const fail = vi.fn();
    const complete = [vi.fn(), vi.fn()];
    const provider = [
      new Promise<AiSummaryProviderResult>((_resolve, reject) => fail.mockImplementation(reject)),
      ...complete.map(finish => new Promise<AiSummaryProviderResult>(resolve => finish.mockImplementation(resolve))),
    ];
    const generateSummary = vi.fn(async (_input: AiSummaryGenerateInput) => providerResult);
    const canceled = vi.fn();
    provider.forEach(result => generateSummary.mockImplementationOnce(({ source_title, signal }) => {
      if (source_title !== "A") {
        signal?.addEventListener("abort", () => canceled(source_title), { once: true });
      }
      return result;
    }));

    let cacheState: AiSummaryCacheLookupResult["state"] = "miss";
    const claimCache = vi.fn(async () => {
      if (cacheState === "generating") return false;
      cacheState = "generating";
      return true;
    });
    const writeCache = vi.fn(async ({ status }: AiSummaryCacheWriteInput) => {
      cacheState = status === "error" ? "failed" : "cached";
      return createCacheLookup({ state: cacheState });
    });
    const orchestrator = createAiSummaryInitialOrchestrator({
      resolveScope: async () => resolution,
      lookupCache: async () => createCacheLookup({ state: cacheState }),
      claimCache,
      writeCache,
      getUsageCount: async () => 0,
      generateSummary,
    });
    const request = {
      scope_type: "data_room",
      scope_id: "room-1",
      actor: { type: "signed_in", user_id: "user-1", tier: "PRO" },
    } as const;

    const first = orchestrator.summarize(request).catch(error => error);
    await vi.waitFor(() => expect(generateSummary).toHaveBeenCalledTimes(3));

    fail(failure);
    await vi.waitFor(() => expect(canceled.mock.calls).toEqual([["B"], ["C"]]));
    complete[0](providerResult);
    expect((await orchestrator.summarize(request)).status).toBe("generating");
    expect(claimCache).toHaveBeenCalledTimes(1);
    expect(generateSummary.mock.calls.map(([input]) => input.source_title)).toEqual(["A", "B", "C"]);
    expect(writeCache).not.toHaveBeenCalled();

    complete[1](providerResult);
    expect(await first).toBe(failure);
    expect(writeCache).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ status: "error" }));
    expect((await orchestrator.summarize(request)).status).toBe("completed");
    expect(claimCache).toHaveBeenCalledTimes(2);
  });

  it("returns generating when another worker already claimed the cache row", async () => {
    const lookupCache = vi
      .fn()
      .mockResolvedValueOnce(createCacheLookup({ state: "miss" }))
      .mockResolvedValueOnce(
        createCacheLookup({
          state: "generating",
          should_regenerate: false,
        }),
      );
    const claimCache = vi.fn(async () => false);
    const writeCache = vi.fn();
    const generateSummary = vi.fn();

    const orchestrator = createAiSummaryInitialOrchestrator({
      resolveScope: vi.fn(async () => createResolution()),
      lookupCache,
      claimCache,
      writeCache,
      getUsageCount: vi.fn(async () => 0),
      generateSummary,
    });

    const result = await orchestrator.summarize({
      scope_type: "deck",
      scope_id: "deck-1",
      actor: {
        type: "signed_in",
        user_id: "user-1",
        tier: "PRO",
      },
      now: new Date("2026-05-02T12:00:00.000Z"),
    });

    expect(result.status).toBe("generating");
    expect(lookupCache).toHaveBeenCalledTimes(2);
    expect(claimCache).toHaveBeenCalledTimes(1);
    expect(writeCache).not.toHaveBeenCalled();
    expect(generateSummary).not.toHaveBeenCalled();
  });
});
