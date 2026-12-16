// Run: node --test ops/keep-awake/worker.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import worker, { SERVERS } from "./worker.js";

const answer = (t, fn) => {
  const asked = [];
  t.mock.method(globalThis, "fetch", async (url) => {
    asked.push(url);
    return fn(url);
  });
  t.mock.method(console, "log", () => {});
  return asked;
};

test("pings every server", async (t) => {
  const asked = answer(t, () => new Response("{}"));
  await worker.scheduled();
  assert.deepEqual(asked, Object.values(SERVERS));
});

test("one server down doesn't stop the other, and the run is marked failed", async (t) => {
  const asked = answer(t, (url) => {
    if (url === SERVERS.rally) throw new TypeError("no answer");
    return new Response("{}");
  });
  await assert.rejects(worker.scheduled(), /^Error: Not answering: rally$/);
  assert.equal(asked.length, 2);
});

test("an error page counts as not answering", async (t) => {
  answer(t, (url) => new Response("", { status: url === SERVERS.taskflow ? 503 : 200 }));
  await assert.rejects(worker.scheduled(), /Not answering: taskflow/);
});
