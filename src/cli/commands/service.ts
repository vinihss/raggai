import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { getRaggaiInstallRoot } from "../../config/install-root";

const UNIT_NAME = "raggai-ui.service";

function unitPath() {
  return path.join(os.homedir(), ".config", "systemd", "user", UNIT_NAME);
}

function getFlag(args: string[], name: string): string | undefined {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}

function hasFlag(args: string[], name: string): boolean {
  return args.includes(name);
}

function usage() {
  return `Usage: raggai service <status|install|uninstall|start|stop|restart|enable|disable|logs>

Manage the raggai web UI/API as a systemd --user service (${UNIT_NAME}).

Subcommands:
  status              Show whether the unit is installed and its systemd state
  install             Create the unit, daemon-reload, enable and start it
    --port <n>        API/UI port (default 3000)
    --host <h>        Bind address (default 127.0.0.1)
    --force           Overwrite an existing unit file
  uninstall           Stop, disable and remove the unit file
  start|stop|restart  Control the service (requires the unit to be installed)
  enable|disable      Enable/disable start on login
  logs                Show recent journal logs (-f to follow)

Examples:
  raggai service status
  raggai service install
  raggai service install --port 4000
  raggai service logs -f`;
}

function run(cmd: string[], opts: { inherit?: boolean } = {}): { code: number; stdout: string; stderr: string } {
  const res = Bun.spawnSync({
    cmd,
    stdout: opts.inherit ? "inherit" : "pipe",
    stderr: opts.inherit ? "inherit" : "pipe",
  });
  return {
    code: res.exitCode ?? 1,
    stdout: opts.inherit ? "" : Buffer.from(res.stdout).toString("utf8"),
    stderr: opts.inherit ? "" : Buffer.from(res.stderr).toString("utf8"),
  };
}

function resolveRaggaiBin(): string {
  const fromWhich = Bun.spawnSync({ cmd: ["bash", "-lc", "command -v raggai"], stdout: "pipe", stderr: "pipe" });
  const p = Buffer.from(fromWhich.stdout).toString("utf8").trim();
  if (fromWhich.exitCode === 0 && p) return p;
  const fallback = path.join(os.homedir(), ".local", "bin", "raggai");
  if (fs.existsSync(fallback)) return fallback;
  throw new Error("Could not locate the 'raggai' executable on PATH. Run `bun install.ts` first to link it.");
}

function resolveBunDir(): string {
  // Prefer the bun currently running this process; fall back to PATH lookup.
  const exec = process.execPath;
  if (exec && path.basename(exec).startsWith("bun")) return path.dirname(exec);
  const w = Bun.spawnSync({ cmd: ["bash", "-lc", "command -v bun"], stdout: "pipe", stderr: "pipe" });
  const p = Buffer.from(w.stdout).toString("utf8").trim();
  if (w.exitCode === 0 && p) return path.dirname(p);
  return "";
}

function buildPathEnv(): string {
  const parts = new Set<string>();
  const bunDir = resolveBunDir();
  if (bunDir) parts.add(bunDir);
  parts.add(path.join(os.homedir(), ".local", "bin"));
  parts.add(path.join(os.homedir(), ".bun", "bin"));
  parts.add(path.join(os.homedir(), ".cargo", "bin"));
  for (const seg of (process.env.PATH || "").split(path.delimiter)) {
    if (seg) parts.add(seg);
  }
  parts.add("/usr/local/bin");
  parts.add("/usr/bin");
  parts.add("/bin");
  return Array.from(parts).join(path.delimiter);
}

function buildUnit(port: number, host: string): string {
  const raggaiBin = resolveRaggaiBin();
  const installRoot = getRaggaiInstallRoot();
  const pathEnv = buildPathEnv();
  return `[Unit]
Description=raggai web UI/API (hybrid local RAG)
Documentation=https://github.com/vinicius/raggai
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
WorkingDirectory=${installRoot}
Environment="PATH=${pathEnv}"
ExecStart=${raggaiBin} ui --host ${host} --port ${port}
Restart=on-failure
RestartSec=3
# Embeddings run on CPU; give the model time to load on first request.
TimeoutStartSec=120

[Install]
WantedBy=default.target
`;
}

function isInstalled(): boolean {
  return fs.existsSync(unitPath());
}

function isSystemdUserAvailable(): boolean {
  const r = run(["systemctl", "--user", "show-environment"]);
  return r.code === 0;
}

async function statusCommand() {
  const p = unitPath();
  const installed = isInstalled();
  console.log(`unit:      ${p}`);
  console.log(`installed: ${installed ? "yes" : "no"}`);
  if (!installed) {
    console.log(`\nRun: raggai service install`);
    return;
  }
  if (!isSystemdUserAvailable()) {
    console.log("systemd:   --user bus not available in this session");
    console.log("\nUnit file contents:");
    console.log(fs.readFileSync(p, "utf8"));
    return;
  }
  console.log("");
  run(["systemctl", "--user", "status", UNIT_NAME, "--no-pager", "-l"], { inherit: true });
}

async function installCommand(args: string[]) {
  if (!isSystemdUserAvailable()) {
    throw new Error("systemctl --user is not available in this session. Cannot install the service.");
  }
  const port = Number(getFlag(args, "--port") || 3000);
  if (!Number.isInteger(port) || port <= 0 || port > 65535) throw new Error(`Invalid --port: ${getFlag(args, "--port")}`);
  const host = getFlag(args, "--host") || "127.0.0.1";
  const force = hasFlag(args, "--force");

  const p = unitPath();
  if (fs.existsSync(p) && !force) {
    console.log(`Service already installed: ${p}`);
    console.log("Use --force to overwrite, or 'raggai service status' to inspect.");
    const active = run(["systemctl", "--user", "is-active", UNIT_NAME]);
    if (active.code !== 0) {
      console.log("Service is not active; starting it...");
      run(["systemctl", "--user", "start", UNIT_NAME], { inherit: true });
    }
    return;
  }

  const content = buildUnit(port, host);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, content, "utf8");
  console.log(`Wrote ${p}`);

  let r = run(["systemctl", "--user", "daemon-reload"], { inherit: true });
  if (r.code !== 0) throw new Error("systemctl --user daemon-reload failed");

  r = run(["systemctl", "--user", "enable", "--now", UNIT_NAME], { inherit: true });
  if (r.code !== 0) throw new Error(`systemctl --user enable --now ${UNIT_NAME} failed`);

  console.log("");
  run(["systemctl", "--user", "status", UNIT_NAME, "--no-pager", "-l"], { inherit: true });
  console.log(`\nUI/API: http://${host === "0.0.0.0" ? "localhost" : host}:${port}`);
  console.log(`Logs:  raggai service logs -f`);
}

async function uninstallCommand() {
  if (isSystemdUserAvailable()) {
    run(["systemctl", "--user", "disable", "--now", UNIT_NAME], { inherit: true });
  }
  const p = unitPath();
  if (fs.existsSync(p)) {
    fs.unlinkSync(p);
    console.log(`Removed ${p}`);
  } else {
    console.log(`Unit not found: ${p}`);
  }
  if (isSystemdUserAvailable()) {
    run(["systemctl", "--user", "daemon-reload"], { inherit: true });
    run(["systemctl", "--user", "reset-failed", UNIT_NAME]);
  }
  console.log("raggai service uninstalled.");
}

function requireInstalled() {
  if (!isInstalled()) throw new Error(`Service not installed (${unitPath()}). Run: raggai service install`);
}

export async function serviceCommand(sub: string | undefined, rest: string[]) {
  const args = rest || [];
  switch (sub) {
    case "status":
      return await statusCommand();
    case "install":
      return await installCommand(args);
    case "uninstall":
      return await uninstallCommand();
    case "start":
      requireInstalled();
      run(["systemctl", "--user", "start", UNIT_NAME], { inherit: true });
      return;
    case "stop":
      requireInstalled();
      run(["systemctl", "--user", "stop", UNIT_NAME], { inherit: true });
      return;
    case "restart":
      requireInstalled();
      run(["systemctl", "--user", "restart", UNIT_NAME], { inherit: true });
      return;
    case "enable":
      requireInstalled();
      run(["systemctl", "--user", "enable", UNIT_NAME], { inherit: true });
      return;
    case "disable":
      requireInstalled();
      run(["systemctl", "--user", "disable", UNIT_NAME], { inherit: true });
      return;
    case "logs": {
      const follow = hasFlag(args, "-f") || hasFlag(args, "--follow");
      const cmd = ["journalctl", "--user", "-u", UNIT_NAME, "--no-pager", "-n", "100"];
      if (follow) cmd.push("-f");
      run(cmd, { inherit: true });
      return;
    }
    case "-h":
    case "--help":
    case undefined:
      console.log(usage());
      return;
    default:
      console.error(`Unknown service subcommand: ${sub}`);
      console.log(usage());
      process.exitCode = 1;
  }
}
