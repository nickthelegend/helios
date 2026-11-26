import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer, request } from "node:http";
import type { AddressInfo } from "node:net";
import { checkRequest, HeliosApp } from "../../src/app.ts";
import { loadConfig } from "../../src/env.ts";
import { Hyperliquid } from "../../src/hl.ts";
import { Whisper } from "../../src/stt.ts";

const base = { publicHosts: [] as string[], allowedOrigins: [] as string[] };

test("host guard: localhost, IP literals and named public hosts only", () => {
  assert.equal(checkRequest("GET", "localhost:8787", null, base), null);
  assert.equal(checkRequest("GET", "127.0.0.1:8787", null, base), null);
  assert.equal(checkRequest("GET", "192.168.1.20:8787", null, base), null);
  assert.equal(checkRequest("GET", "[::1]:8787", null, base), null);
  assert.match(checkRequest("GET", "evil.example:8787", null, base)!, /Host not allowed/);
  assert.equal(checkRequest("GET", "helios.example.com", null, { ...base, publicHosts: ["helios.example.com"] }), null);
});

test("origin guard: same origin and listed origins may post, other sites may not", () => {
  assert.equal(checkRequest("POST", "localhost:8787", "http://localhost:8787", base), null);
  assert.match(checkRequest("POST", "localhost:8787", "https://evil.example", base)!, /Cross-origin request refused/);
  assert.equal(checkRequest("GET", "localhost:8787", "https://evil.example", base), null, "reads are allowed but get no CORS header");
  assert.equal(checkRequest("POST", "localhost:8787", "app://helios", { ...base, allowedOrigins: ["app://helios"] }), null);
});

/** A real HeliosApp on a real local port, watch-only (no key), no network needed for these routes. */
async function withServer(fn: (port: number) => Promise<void>, env: Record<string, string> = {}) {
  const config = loadConfig({ HELIOS_ENV_FILE: "/nonexistent", ...env });
  const app = new HeliosApp({ config, hl: new Hyperliquid(null), llm: null, stt: new Whisper("whisper-cli", null), telegram: null, log: () => {} });
  const server = createServer((req, res) => void app.handle(req, res));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  try {
    await fn((server.address() as AddressInfo).port);
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
  }
}

function call(port: number, method: string, path: string, headers: Record<string, string>, body?: string) {
  return new Promise<{ status: number; headers: Record<string, unknown>; body: string }>((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, method, path, headers }, (res) => {
      let data = "";
      res.on("data", (c) => (data += c));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: data }));
    });
    req.on("error", reject);
    if (body) req.write(body);
    req.end();
  });
}

test("over HTTP: a foreign page cannot confirm, no wildcard CORS, DNS rebinding refused", async () => {
  await withServer(async (port) => {
    const host = `127.0.0.1:${port}`;
    const evil = await call(port, "POST", "/api/confirm", { host, origin: "https://evil.example", "content-type": "text/plain" }, '{"id":"x"}');
    assert.equal(evil.status, 403);
    assert.match(JSON.parse(evil.body).error, /Cross-origin/);
    const mine = await call(port, "POST", "/api/cancel", { host, origin: `http://${host}`, "content-type": "application/json" }, '{"id":"x"}');
    assert.equal(mine.status, 200);
    assert.deepEqual(JSON.parse(mine.body), { ok: false });
    const health = await call(port, "GET", "/api/health", { host, origin: "https://evil.example" });
    assert.equal(health.status, 200);
    assert.equal(health.headers["access-control-allow-origin"], undefined);
    const rebound = await call(port, "GET", "/api/health", { host: `attacker.example:${port}` });
    assert.equal(rebound.status, 403);
  });
});

test("over HTTP: an allowed packaged-app origin gets its own CORS header", async () => {
  await withServer(
    async (port) => {
      const r = await call(port, "GET", "/api/health", { host: `127.0.0.1:${port}`, origin: "app://helios" });
      assert.equal(r.status, 200);
      assert.equal(r.headers["access-control-allow-origin"], "app://helios");
    },
    { HELIOS_ALLOWED_ORIGINS: "app://helios" },
  );
});
