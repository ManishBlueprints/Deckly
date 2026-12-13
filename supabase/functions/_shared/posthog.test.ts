import { captureOfficeAccessSettings } from "./posthog.ts";

Deno.test("a stalled and a rejected PostHog request leave other controls independent", async () => {
  const previousKey = Deno.env.get("POSTHOG_PROJECT_API_KEY");
  const originalFetch = globalThis.fetch;
  const completed: string[] = [];
  let aborted = false;
  try {
    Deno.env.set("POSTHOG_PROJECT_API_KEY", "local-test");
    globalThis.fetch = async (_url, init) => {
      const { signal, body } = init as RequestInit;
      const { control } = JSON.parse(String(body)).properties;
      if (control === "email") {
        if (!signal) throw new Error("Missing timeout");
        return await new Promise<Response>((_, reject) => {
          signal.addEventListener("abort", () => {
            aborted = true;
            reject(signal.reason);
          }, { once: true });
        });
      }
      if (control === "password") return new Response(null, { status: 503 });
      completed.push(control);
      return new Response(null, { status: 200 });
    };
    const delivery = captureOfficeAccessSettings(
      { id: "job", user_id: "owner", deck_id: "deck" },
      { require_email: true, require_password: true, expires_at: null, allow_download: false },
    );
    if (completed.join(",") !== "expiry,downloads") throw new Error("Sequential delivery blocked controls");
    await delivery;
    if (!aborted) throw new Error("Stalled request was not aborted");
  } finally {
    globalThis.fetch = originalFetch;
    if (previousKey === undefined) Deno.env.delete("POSTHOG_PROJECT_API_KEY");
    else Deno.env.set("POSTHOG_PROJECT_API_KEY", previousKey);
  }
});
