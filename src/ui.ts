import { spawn } from "node:child_process";
import { readFile, realpath } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { basename, extname, resolve, sep } from "node:path";
import type { SetpointConfig } from "./config.js";
import { isImagePath, loadRunSnapshot, type RunSnapshot } from "./inspect.js";
import { DASHBOARD_HTML } from "./ui-dashboard.js";

export interface RunUiOptions {
  host: string;
  port: number;
  open: boolean;
}

export async function startRunUi(config: SetpointConfig, options: RunUiOptions): Promise<void> {
  const server = createServer(async (req, res) => {
    try {
      await route(req, res, config);
    } catch (error) {
      sendJson(res, 500, { error: error instanceof Error ? error.message : String(error) });
    }
  });

  await new Promise<void>((resolvePromise, reject) => {
    server.once("error", reject);
    server.listen(options.port, options.host, resolvePromise);
  });

  const url = `http://${options.host}:${options.port}`;
  console.log(`Setpoint UI: ${url}`);
  console.log("Read-only live view. Press Ctrl-C to stop.");
  if (options.open) openBrowser(url);

  await new Promise<void>((resolvePromise) => {
    const stop = () => server.close(() => resolvePromise());
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
  });
}

async function route(
  req: IncomingMessage,
  res: ServerResponse,
  config: SetpointConfig,
): Promise<void> {
  const url = new URL(req.url ?? "/", "http://localhost");
  if (url.pathname === "/") {
    send(res, 200, "text/html; charset=utf-8", DASHBOARD_HTML);
    return;
  }

  if (url.pathname === "/api/state") {
    const snapshot = await loadRunSnapshot(config.run_dir);
    sendJson(res, 200, snapshot ? serializeSnapshot(snapshot, config) : { run: null });
    return;
  }

  if (url.pathname === "/artifact") {
    const requested = url.searchParams.get("path");
    const snapshot = await loadRunSnapshot(config.run_dir);
    if (!requested || !snapshot) {
      sendJson(res, 404, { error: "artifact not found" });
      return;
    }
    const path = await safeArtifactPath(snapshot.runDir, requested);
    if (!path || !isImagePath(path)) {
      sendJson(res, 403, { error: "artifact outside current run" });
      return;
    }
    try {
      send(res, 200, imageMimeType(path), await readFile(path));
    } catch {
      sendJson(res, 404, { error: "artifact not found" });
    }
    return;
  }

  sendJson(res, 404, { error: "not found" });
}

function serializeSnapshot(snapshot: RunSnapshot, config: SetpointConfig): Record<string, unknown> {
  return {
    run: snapshot.record,
    northStar: snapshot.northStar,
    roles: {
      coder: {
        command: config.agent.command,
        args: config.agent.args,
        sessionId: snapshot.record.agent_session_id ?? null,
      },
      judge: config.models.judge,
      jury: config.models.jury,
    },
    maxIterations: config.autopilot.max_iterations,
    iterations: snapshot.iterations.map((entry) => ({
      ...entry,
      screenshots: (entry.observation?.artifacts ?? []).filter(isImagePath).map((path) => ({
        path,
        name: basename(path),
        url: `/artifact?path=${encodeURIComponent(path)}`,
      })),
    })),
  };
}

async function safeArtifactPath(runDir: string, requested: string): Promise<string | null> {
  try {
    const root = await realpath(resolve(runDir));
    const candidate = await realpath(resolve(requested));
    // resolve() alone is insufficient: image symlinks can point outside the
    // current run and turn the read-only dashboard into a local-file server.
    return candidate.startsWith(`${root}${sep}`) ? candidate : null;
  } catch {
    return null;
  }
}

function imageMimeType(path: string): string {
  switch (extname(path).toLowerCase()) {
    case ".jpg":
    case ".jpeg":
      return "image/jpeg";
    case ".webp":
      return "image/webp";
    default:
      return "image/png";
  }
}

function sendJson(res: ServerResponse, status: number, value: unknown): void {
  send(res, status, "application/json; charset=utf-8", `${JSON.stringify(value)}\n`);
}

function send(
  res: ServerResponse,
  status: number,
  contentType: string,
  body: string | Buffer,
): void {
  res.writeHead(status, {
    "content-type": contentType,
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  });
  res.end(body);
}

function openBrowser(url: string): void {
  const command: [string, string[]] =
    process.platform === "darwin"
      ? ["open", [url]]
      : process.platform === "win32"
        ? ["cmd", ["/c", "start", "", url]]
        : ["xdg-open", [url]];
  try {
    const child = spawn(command[0], command[1], { detached: true, stdio: "ignore" });
    child.on("error", () => {
      // Opening the browser is optional; a missing xdg-open must not crash the UI.
    });
    child.unref();
  } catch {
    // The URL is already printed; opening a browser is best-effort only.
  }
}
