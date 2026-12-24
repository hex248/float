import { spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, open, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { UserError } from "../core/errors.ts";
import type { Store } from "../core/store.ts";
import page from "../web/index.html";
import { isLoopback, startServer } from "./server.ts";

const DEFAULT_PORT = 4848;
const START_TIMEOUT_MS = 10_000;

const stateSchema = z.object({
  pid: z.number(),
  host: z.string(),
  port: z.number(),
  instance: z.string(),
});
type ServerState = z.infer<typeof stateSchema>;

const statePath = (store: Store) => join(store.root, "server.json");

async function readState(store: Store): Promise<ServerState | null> {
  try {
    return stateSchema.parse(JSON.parse(await readFile(statePath(store), "utf8")));
  } catch {
    return null;
  }
}

function localUrl({ host, port }: Pick<ServerState, "host" | "port">): string {
  if (host === "::1" || host === "[::1]") return `http://[::1]:${port}`;
  const wildcard = host === "0.0.0.0" || host === "::";
  return `http://${isLoopback(host) || wildcard ? "localhost" : host}:${port}`;
}

// the instance id proves the recorded process is still our server, not another one that reused its pid or port
export async function runningServer(store: Store): Promise<ServerState | null> {
  const state = await readState(store);
  if (!state) return null;
  try {
    const response = await fetch(`${localUrl(state)}/api/health`, { signal: AbortSignal.timeout(2000) });
    const body = z.object({ instance: z.string() }).parse(await response.json());
    return body.instance === state.instance ? state : null;
  } catch {
    return null;
  }
}

async function readToken(store: Store): Promise<string> {
  const path = join(store.root, "token");
  await mkdir(store.root, { recursive: true, mode: 0o700 });
  try {
    await writeFile(path, randomBytes(32).toString("hex"), { mode: 0o600, flag: "wx" });
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "EEXIST")) throw error;
  }
  return readFile(path, "utf8");
}

export async function serve(store: Store, host: string): Promise<void> {
  const token = await readToken(store);
  const instance = randomUUID();
  const preferred = Number(process.env.FLOAT_PORT ?? DEFAULT_PORT);
  if (!Number.isInteger(preferred) || preferred < 0 || preferred > 65535) {
    throw new UserError("FLOAT_PORT must be a port number");
  }

  const start = (port: number) => startServer({ store, host, port, token, instance, page });
  let server: ReturnType<typeof start>;
  try {
    server = start(preferred);
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "EADDRINUSE")) throw error;
    // another flo command may have started the server at the same moment
    if (await runningServer(store)) return;
    server = start(0);
  }

  const state: ServerState = { pid: process.pid, host, port: server.port ?? preferred, instance };
  const temporary = `${statePath(store)}.${instance}.tmp`;
  await writeFile(temporary, JSON.stringify(state));
  await rename(temporary, statePath(store));

  const stop = () => {
    server.stop(true);
    process.exit(0);
  };
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
}

export async function stopServer(store: Store): Promise<boolean> {
  const state = await runningServer(store);
  if (!state) return false;
  process.kill(state.pid, "SIGTERM");
  const deadline = Date.now() + START_TIMEOUT_MS;
  while (await runningServer(store)) {
    if (Date.now() > deadline) throw new UserError("The float server did not stop");
    await Bun.sleep(50);
  }
  await rm(statePath(store), { force: true });
  return true;
}

// host is only given when the user asked for a specific one, otherwise whatever is running is kept
export async function ensureServer(store: Store, host?: string): Promise<ServerState> {
  const running = await runningServer(store);
  if (running && (!host || host === running.host)) return running;
  if (running) await stopServer(store);

  await mkdir(store.root, { recursive: true, mode: 0o700 });
  const log = await open(join(store.root, "server.log"), "a", 0o600);
  const compiled = import.meta.url.includes("/$bunfs/") || import.meta.url.includes("~BUN");
  const child = spawn(
    process.execPath,
    [...(compiled ? [] : [Bun.main]), "serve", "--host", host ?? "localhost"],
    {
      // from source, bun only finds bunfig.toml and its tailwind plugin in the working directory
      cwd: compiled ? store.root : join(import.meta.dir, "../.."),
      detached: true,
      stdio: ["ignore", log.fd, log.fd],
      env: { ...process.env, FLOAT_DATA_DIR: store.root },
    },
  );
  child.unref();
  await log.close();

  const deadline = Date.now() + START_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const state = await runningServer(store);
    if (state) return state;
    await Bun.sleep(50);
  }
  throw new UserError(`The float server did not start. See ${join(store.root, "server.log")}`);
}

export async function reviewUrl(store: Store, state: ServerState, id?: string): Promise<string> {
  const url = `${localUrl(state)}${id ? `/r/${id}` : "/"}`;
  return isLoopback(state.host) ? url : `${url}#token=${await readToken(store)}`;
}
