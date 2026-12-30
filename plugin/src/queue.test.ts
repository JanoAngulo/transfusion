import assert from "node:assert/strict";
import { test } from "node:test";
import { runQueue } from "./queue.ts";

test("jobs run one after the other, and an error does not stop the others", async () => {
  let busy = 0;
  const seen: string[] = [];
  const results = await runQueue(["a", "b", "c"], async (job, at) => {
    assert.equal(++busy, 1);
    seen.push(`${at} ${job}`);
    await new Promise((done) => setTimeout(done, 1));
    busy -= 1;
    if (job === "b") throw new Error("no answer");
    return job.toUpperCase();
  }, new AbortController().signal);
  assert.deepEqual(seen, ["0 a", "1 b", "2 c"]);
  assert.deepEqual(results.map((r) => (r.state === "done" ? r.value : r.state)), ["A", "failed", "C"]);
  assert.equal(results[1].state === "failed" && (results[1].error as Error).message, "no answer");
});

test("a stop keeps what is finished, and starts nothing new", async () => {
  const stop = new AbortController();
  const results = await runQueue(["a", "b", "c"], async (job) => {
    if (job === "b") { stop.abort(); throw stop.signal.reason; }
    return job;
  }, stop.signal);
  assert.deepEqual(results.map((r) => r.state), ["done", "stopped", "stopped"]);
});
