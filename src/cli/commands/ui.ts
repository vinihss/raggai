import * as fs from "fs";
import * as path from "path";
import { resolveRaggaiAsset } from "../../config/install-root";

function getFlag(args: string[], name: string): string | undefined {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}

function hasFlag(args: string[], name: string): boolean {
  return args.includes(name);
}

function usage() {
  return `Usage: raggai ui [--port N] [--host H] [--dev] [--ui-port N] [--open]

Serves the web UI (dashboard, search, records, graph, snapshots).

Options:
  --port <n>      API/UI port (default 3000)
  --host <h>      Bind address (default 127.0.0.1)
  --dev           Run the Vite dev server for the UI (hot reload) instead of the build
  --ui-port <n>   Vite dev port (default 5173, only with --dev)
  --open          Open the UI in the default browser
  --build         Rebuild the UI bundle before serving

The built UI lives in src/web/dist. Without it (or with --dev) the API still runs
alone; install/build the UI with:
  cd ${path.join("src", "web")} && bun install
  cd ${path.join("src", "web")} && bun run build`;
}

function openBrowser(url: string) {
  const cmd = process.platform === "darwin" ? ["open", url]
    : process.platform === "win32" ? ["cmd", "/c", "start", "", url]
    : ["xdg-open", url];
  try {
    Bun.spawn({ cmd, stdout: "ignore", stderr: "ignore" });
  } catch {
    console.log(`Open ${url} in your browser.`);
  }
}

export async function uiCommand(sub: string | undefined, rest: string[]) {
  const args = [sub, ...rest].filter(Boolean) as string[];
  if (hasFlag(args, "-h") || hasFlag(args, "--help")) {
    console.log(usage());
    return;
  }

  const port = Number(getFlag(args, "--port") || process.env.RAGGAI_API_PORT || 3000);
  if (!Number.isInteger(port) || port <= 0 || port > 65535) throw new Error(`Invalid --port: ${getFlag(args, "--port")}`);
  const host = getFlag(args, "--host") || process.env.RAGGAI_HOST || "127.0.0.1";
  const dev = hasFlag(args, "--dev");
  const uiPort = Number(getFlag(args, "--ui-port") || 5173);
  const build = hasFlag(args, "--build");

  const webDir = resolveRaggaiAsset("src", "web");
  const uiDist = path.join(webDir, "dist");

  if (!fs.existsSync(path.join(webDir, "package.json"))) {
    throw new Error(`Web UI sources not found at ${webDir} (incomplete install)`);
  }

  const hasDeps = fs.existsSync(path.join(webDir, "node_modules"));
  const hasBuild = fs.existsSync(path.join(uiDist, "index.html"));
  const installDeps = () => {
    console.log(`Installing UI dependencies in ${webDir} ...`);
    const install = Bun.spawnSync({ cmd: ["bun", "install"], cwd: webDir, stdout: "inherit", stderr: "inherit" });
    if (install.exitCode !== 0) throw new Error("bun install failed in src/web");
  };

  // Build when asked, or when a bundle is needed and deps are already installed (never install silently).
  if (build || (!dev && !hasBuild && hasDeps)) {
    if (!hasDeps) installDeps();
    console.log("Building UI bundle ...");
    const res = Bun.spawnSync({ cmd: ["bun", "run", "build"], cwd: webDir, stdout: "inherit", stderr: "inherit" });
    if (res.exitCode !== 0) throw new Error("UI build failed");
  }

  // `--dev` needs a local Vite install.
  if (dev && !hasDeps) installDeps();

  const { startWebServer, resolveUiDist } = await import("../../adapters/inbound/http/api-server");
  const serveDir = dev ? null : resolveUiDist(uiDist);
  const handle = startWebServer({ port, hostname: host, uiDir: serveDir });

  const uiUrl = dev ? `http://localhost:${uiPort}` : serveDir ? handle.url : null;
  console.log(`raggai api  ${handle.url}`);
  if (!dev && serveDir) console.log(`raggai ui   ${handle.url}  (static build: ${serveDir})`);
  if (!dev && !serveDir) {
    console.log(`raggai ui   not built — run "raggai ui --build" or "raggai ui --dev"`);
  }

  let vite: ReturnType<typeof Bun.spawn> | null = null;
  if (dev) {
    const viteArgs = ["run", "dev", "--host", host, "--port", String(uiPort), "--strictPort"];
    console.log(`raggai ui   starting vite dev server on http://localhost:${uiPort} (proxy → ${handle.url})`);
    vite = Bun.spawn({
      cmd: ["bun", ...viteArgs],
      cwd: webDir,
      env: {
        ...process.env,
        // Keeps the Vite proxy pointed at the API port chosen with --port.
        RAGGAI_API_URL: handle.url,
      },
      stdout: "inherit",
      stderr: "inherit",
    });
    console.log(`raggai ui   ${uiUrl}`);
  }

  if (hasFlag(args, "--open") && uiUrl) openBrowser(uiUrl);

  const shutdown = () => {
    try { vite?.kill(); } catch {}
    try { handle.stop(); } catch {}
  };
  process.on("SIGINT", () => { shutdown(); process.exit(0); });
  process.on("SIGTERM", () => { shutdown(); process.exit(0); });

  if (vite) {
    const code = await vite.exited;
    handle.stop();
    if (code !== 0) throw new Error(`Vite dev server exited with code ${code}`);
    return;
  }

  // Serve until interrupted.
  await new Promise(() => {});
}
