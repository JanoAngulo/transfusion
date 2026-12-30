export type Result<T> = { state: "done"; value: T } | { state: "failed"; error: unknown } | { state: "stopped" };

// Runs the jobs one after the other. Heavy pages at the same time would slow each other down until
// they run into the time limit.
export async function runQueue<J, T>(jobs: J[], work: (job: J, at: number) => Promise<T>, stop: AbortSignal): Promise<Result<T>[]> {
  const results: Result<T>[] = [];
  for (const [at, job] of jobs.entries()) {
    if (stop.aborted) {
      results.push({ state: "stopped" });
      continue;
    }
    try {
      results.push({ state: "done", value: await work(job, at) });
    } catch (error) {
      results.push(stop.aborted ? { state: "stopped" } : { state: "failed", error });
    }
  }
  return results;
}
