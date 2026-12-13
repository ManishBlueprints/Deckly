type ServerAnalyticsProperties = Record<string, string | number | boolean | null | undefined>;

export async function capturePostHogEvent(
  event: string,
  distinctId: string,
  properties: ServerAnalyticsProperties,
): Promise<void> {
  const apiKey = Deno.env.get("POSTHOG_PROJECT_API_KEY")?.trim();
  if (!apiKey) return;

  const configuredHost = Deno.env.get("POSTHOG_INGESTION_HOST")?.trim();
  const host = (configuredHost || "https://us.i.posthog.com").replace(/\/$/, "");
  const safeProperties = Object.fromEntries(
    Object.entries(properties).filter(([, value]) => value !== undefined),
  );

  const response = await fetch(`${host}/i/v0/e/`, {
    method: "POST",
    signal: AbortSignal.timeout(1500),
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      api_key: apiKey,
      event,
      properties: {
        distinct_id: distinctId,
        ...safeProperties,
      },
    }),
  });

  await response.body?.cancel();
  if (!response.ok) {
    throw new Error(`PostHog ingestion failed with status ${response.status}`);
  }
}

export async function captureOfficeAccessSettings(
  job: { id: string; user_id: string; deck_id: string },
  settings: { require_email: boolean | null; require_password: boolean | null; expires_at: string | null; allow_download: boolean | null },
): Promise<void> {
  const controls = Object.entries({
    email: Boolean(settings.require_email),
    password: Boolean(settings.require_password),
    expiry: Boolean(settings.expires_at),
    downloads: Boolean(settings.allow_download),
  });
  const outcomes = await Promise.allSettled(controls.map(([control, enabled]) =>
    capturePostHogEvent("access_settings_saved", job.user_id, {
      workspace_id: job.user_id, source_surface: "document_editor", deck_id: job.deck_id,
      file_type: "office", control, enabled, "$insert_id": `access-job:${job.id}:${control}:saved`,
    })
  ));
  outcomes.forEach((outcome, index) => {
    if (outcome.status === "rejected") {
      console.error("PostHog access settings capture failed", { jobId: job.id, control: controls[index][0] });
    }
  });
}
