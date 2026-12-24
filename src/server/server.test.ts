import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store } from "../core/store.ts";
import page from "../web/index.html";
import { startServer } from "./server.ts";

let dir: string;
let server: ReturnType<typeof startServer>;

const start = (host: string) => {
  const store = new Store(dir);
  server = startServer({ store, host, port: 0, token: "secret", instance: "test", page });
};
const get = (path: string, headers: Record<string, string> = {}) =>
  fetch(`http://127.0.0.1:${server.port}${path}`, { headers });
const signIn = (token: string) =>
  fetch(`http://127.0.0.1:${server.port}/api/session`, { method: "POST", body: JSON.stringify({ token }) });

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "float-test-"));
});
afterEach(async () => {
  await server.stop(true);
  await rm(dir, { recursive: true });
});

describe("on localhost", () => {
  beforeEach(() => start("127.0.0.1"));

  test("needs no token", async () => {
    expect((await get("/api/reviews")).status).toBe(200);
  });

  test("rejects other hostnames and other origins", async () => {
    expect((await get("/api/reviews", { Host: "evil.example" })).status).toBe(403);
    expect((await get("/api/reviews", { Origin: "http://evil.example" })).status).toBe(403);
    expect((await get("/api/reviews", { Origin: "null" })).status).toBe(403);
  });

  test("only serves known folders and file names", async () => {
    expect((await get("/files/x/1/..%2F..%2Freview.json/a.png")).status).toBe(404);
    expect((await get("/files/x/1/files/..%2Fround.json")).status).toBe(404);
  });
});

describe("on all interfaces", () => {
  beforeEach(() => start("0.0.0.0"));

  test("needs the token for reviews and files", async () => {
    expect((await get("/api/reviews")).status).toBe(401);
    expect((await get("/files/x/1/files/a.png")).status).toBe(401);
    expect((await get("/api/reviews", { Cookie: "float_token=wrong" })).status).toBe(401);
  });

  test("the token signs the browser in", async () => {
    expect((await signIn("wrong")).status).toBe(401);
    const response = await signIn("secret");
    const cookie = response.headers.get("set-cookie") ?? "";
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("SameSite=Strict");
    expect((await get("/api/reviews", { Cookie: cookie.split(";")[0] ?? "" })).status).toBe(200);
  });

  test("limits token guesses", async () => {
    for (let attempt = 0; attempt < 10; attempt++) await signIn("wrong");
    expect((await signIn("secret")).status).toBe(429);
  });
});
