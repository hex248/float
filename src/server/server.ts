import { createHash, timingSafeEqual } from "node:crypto";
import { appendFile } from "node:fs/promises";
import { join } from "node:path";
import type { BunRequest, HTMLBundle, Server } from "bun";
import { z } from "zod";
import { UserError } from "../core/errors.ts";
import { ASSET_PATTERN, draftSchema, problemReportSchema } from "../core/schema.ts";
import type { Store } from "../core/store.ts";

const MEGABYTE = 1024 * 1024;
const MAX_ATTACHMENT = 25 * MEGABYTE;
const MAX_REQUEST = 256 * MEGABYTE;
const COOKIE = "float_token";
const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

export type ServerOptions = {
  store: Store;
  host: string;
  port: number;
  token: string;
  instance: string;
  page: HTMLBundle;
};

export function isLoopback(host: string): boolean {
  return LOOPBACK.has(host) || host === "::1";
}

function matches(given: string, expected: string): boolean {
  const digest = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(digest(given), digest(expected));
}

function createLimiter(limit: number, windowMs: number): (key: string) => boolean {
  let hits = new Map<string, number>();
  let resetAt = 0;
  return (key) => {
    const now = Date.now();
    if (now > resetAt) {
      hits = new Map();
      resetAt = now + windowMs;
    }
    const count = (hits.get(key) ?? 0) + 1;
    hits.set(key, count);
    return count <= limit;
  };
}

function parseRound(value: string): number {
  if (!/^[1-9]\d{0,5}$/.test(value)) throw new UserError("Not a round number", 404);
  return Number(value);
}

export function startServer(options: ServerOptions): Server<undefined> {
  const { store, token } = options;
  const local = isLoopback(options.host);
  const allowRequest = createLimiter(1200, 60_000);
  const allowSignIn = createLimiter(10, 60_000);

  function assertTrusted(request: BunRequest): void {
    const host = request.headers.get("host") ?? "";
    // stops other websites reaching a localhost server through dns rebinding
    if (local && !LOOPBACK.has(host.replace(/:\d+$/, ""))) throw new UserError("Forbidden", 403);
    const origin = request.headers.get("origin");
    if (origin && (!URL.canParse(origin) || new URL(origin).host !== host)) {
      throw new UserError("Forbidden", 403);
    }
  }

  async function run(
    request: BunRequest,
    server: Server<undefined>,
    handler: () => Promise<Response>,
    isPublic = false,
  ): Promise<Response> {
    try {
      assertTrusted(request);
      if (!allowRequest(server.requestIP(request)?.address ?? "")) {
        throw new UserError("Too many requests", 429);
      }
      if (!local && !isPublic && !matches(request.cookies.get(COOKIE) ?? "", token)) {
        throw new UserError("Open the full link that flo printed", 401);
      }
      return await handler();
    } catch (error) {
      if (error instanceof UserError)
        return Response.json({ error: error.message }, { status: error.status });
      if (error instanceof z.ZodError || error instanceof SyntaxError) {
        return Response.json({ error: "Invalid request" }, { status: 400 });
      }
      const detail = error instanceof Error ? error.stack : String(error);
      await appendFile(join(store.root, "server.log"), `${new Date().toISOString()} ${detail}\n`);
      return Response.json({ error: "Something went wrong" }, { status: 500 });
    }
  }

  async function sendAsset(id: string, round: number, folder: string, asset: string): Promise<Response> {
    if (!ASSET_PATTERN.test(asset)) throw new UserError("Not found", 404);
    const file = Bun.file(join(store.roundDir(id, round), folder, asset));
    if (!(await file.exists())) throw new UserError("Not found", 404);
    return new Response(file, {
      headers: {
        "Cache-Control": "private, max-age=31536000, immutable",
        "X-Content-Type-Options": "nosniff",
      },
    });
  }

  return Bun.serve({
    hostname: options.host,
    port: options.port,
    maxRequestBodySize: MAX_REQUEST,
    development: false,
    routes: {
      "/": options.page,
      "/r/:id": options.page,

      "/api/health": {
        GET: (request, server) =>
          run(request, server, async () => Response.json({ instance: options.instance }), true),
      },

      "/api/session": {
        POST: (request, server) =>
          run(
            request,
            server,
            async () => {
              if (!allowSignIn(server.requestIP(request)?.address ?? "")) {
                throw new UserError("Too many attempts. Try again in a minute.", 429);
              }
              const body = z.object({ token: z.string().max(200) }).parse(await request.json());
              if (!matches(body.token, token)) throw new UserError("This link is not valid", 401);
              request.cookies.set(COOKIE, token, {
                httpOnly: true,
                sameSite: "strict",
                path: "/",
                maxAge: 60 * 60 * 24 * 30,
              });
              return Response.json({ ok: true });
            },
            true,
          ),
      },

      "/api/reviews": {
        GET: (request, server) => run(request, server, async () => Response.json(await store.list())),
      },

      "/api/reviews/:id": {
        GET: (request, server) =>
          run(request, server, async () => Response.json(await store.view(request.params.id))),
      },

      "/api/reviews/:id/rounds/:round/draft": {
        PUT: (request, server) =>
          run(request, server, async () => {
            const { id, round } = request.params;
            await store.writeDraft(id, parseRound(round), draftSchema.parse(await request.json()));
            return Response.json({ ok: true });
          }),
      },

      "/api/reviews/:id/rounds/:round/problems": {
        POST: (request, server) =>
          run(request, server, async () => {
            const { id, round } = request.params;
            const report = problemReportSchema.parse(await request.json());
            await store.reportProblem(id, parseRound(round), report);
            return Response.json({ ok: true });
          }),
      },

      "/api/reviews/:id/rounds/:round/attachments": {
        POST: (request, server) =>
          run(request, server, async () => {
            const { id, round } = request.params;
            const bytes = await request.bytes();
            if (bytes.length > MAX_ATTACHMENT) throw new UserError("Attachments can be up to 25 MB", 413);
            return Response.json({ asset: await store.saveAttachment(id, parseRound(round), bytes) });
          }),
      },

      "/api/reviews/:id/rounds/:round/submit": {
        POST: (request, server) =>
          run(request, server, async () => {
            const { id, round } = request.params;
            const form = await request.formData();
            const draft = draftSchema.parse(JSON.parse(String(form.get("draft"))));
            const marked = new Map<string, Uint8Array>();
            for (const { key } of draft.comments) {
              const file = form.get(`marked:${key}`);
              if (file instanceof Blob) marked.set(key, await file.bytes());
            }
            await store.submitFeedback(id, parseRound(round), draft, marked);
            return Response.json({ ok: true });
          }),
      },

      "/files/:id/:round/:folder/:asset": {
        GET: (request, server) =>
          run(request, server, async () => {
            const { id, round, folder, asset } = request.params;
            if (folder !== "files" && folder !== "attachments") throw new UserError("Not found", 404);
            // files are cached forever, so a replaced one is asked for as "1.2" instead of "1"
            return sendAsset(id, parseRound(round.replace(/\.\d{1,6}$/, "")), folder, asset);
          }),
      },
    },
    fetch: () => new Response("Not found", { status: 404 }),
  });
}
