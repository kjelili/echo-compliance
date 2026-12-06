import assert from "node:assert/strict";
import { startHttpTestServer } from "./test-utils/http-test-server.js";

process.env.VERCEL = "1";
process.env.ECHO_API_KEY = "test-key-123";
const { default: app } = await import("./server.js");
const server = await startHttpTestServer(app);
try {
  const health = await fetch(`${server.baseUrl}/health`);
  assert.equal(health.status, 200, "health stays public");

  const anon = await fetch(`${server.baseUrl}/logs`);
  assert.equal(anon.status, 401, "API requires the key when ECHO_API_KEY is set");

  const wrong = await fetch(`${server.baseUrl}/logs`, { headers: { Authorization: "Bearer nope" } });
  assert.equal(wrong.status, 401);

  const ok = await fetch(`${server.baseUrl}/insights`, { headers: { Authorization: "Bearer test-key-123" } });
  assert.equal(ok.status, 200);

  const tooLong = await fetch(`${server.baseUrl}/logs`, {
    method: "POST",
    headers: { Authorization: "Bearer test-key-123" },
    body: (() => {
      const form = new FormData();
      form.set("siteName", "S");
      form.set("foreman", "F");
      form.set("updateText", "x".repeat(10001));
      return form;
    })()
  });
  assert.equal(tooLong.status, 400, "oversized updateText is rejected");

  const badFile = await fetch(`${server.baseUrl}/logs`, {
    method: "POST",
    headers: { Authorization: "Bearer test-key-123" },
    body: (() => {
      const form = new FormData();
      form.set("siteName", "S");
      form.set("foreman", "F");
      form.set("updateText", "ok");
      form.set("photos", new Blob(["<script>"], { type: "text/html" }), "x.html");
      return form;
    })()
  });
  assert.equal(badFile.status, 400, "non-image uploads are rejected");
} finally {
  await server.stop();
}
console.log("Auth and limits test passed.");
