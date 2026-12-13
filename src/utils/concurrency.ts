export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T, index: number, signal: AbortSignal) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  const controller = new AbortController();
  let nextIndex = 0;
  let failure: { error: unknown } | undefined;
  const run = async () => {
    while (!failure && nextIndex < items.length) {
      const index = nextIndex++;
      try {
        results[index] = await worker(items[index], index, controller.signal);
      } catch (error) {
        if (!failure) {
          failure = { error };
          controller.abort();
        }
      }
    }
  };
  // Let active workers settle before the caller handles the failure.
  await Promise.all(
    Array.from({ length: Math.min(Math.max(1, concurrency), items.length) }, run),
  );
  if (failure) throw failure.error;
  return results;
}
