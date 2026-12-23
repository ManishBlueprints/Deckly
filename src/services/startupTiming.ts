import * as Sentry from "@sentry/react";

export async function timeStartupStage<T>(name: string, run: () => Promise<T>): Promise<T> {
  // Concurrent stages should share the page trace without becoming children of one another.
  const span = Sentry.startInactiveSpan({ op: "app.startup", name });
  try {
    return await run();
  } catch (error) {
    span.setStatus({ code: 2, message: "internal_error" });
    throw error;
  } finally {
    span.end();
  }
}
