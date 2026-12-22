import * as fs from "fs";
import * as path from "path";
import * as os from "os";
import { spawnSync } from "child_process";
import { getRaggaiInstallRoot } from "./install-root";
import { getRaggaiHome } from "./raggai-paths";

export interface OpenCodeGlobalInstall {
  installRoot: string;
  mcpServerPath: string;
  skillSource: string;
  skillDestination: string;
  configPath: string;
  configAction: "created" | "updated" | "kept" | "command";
  legacyPluginLinkRemoved: boolean;
  legacyMarkerRemoved: boolean;
  markerFile: string;
  legacySkillRemoved: boolean;
  legacySkillKept: boolean;
}

export interface OpenCodeGlobalInstallOptions {
  /** Override the home directory (tests / clean-environment validation). */
  home?: string;
  /** Override the install root (defaults to the repo root resolved from this file). */
  installRoot?: string;
  /** Override the OpenCode config directory (defaults to <home>/.config/opencode). */
  configDir?: string;
}

function sameFileContent(a: string, b: string): boolean {
  try {
    return fs.readFileSync(a).equals(fs.readFileSync(b));
  } catch {
    return false;
  }
}

function stripJsonComments(input: string): string {
  let out = "";
  let i = 0;
  let inString = false;
  let quote: '"' | "'" = '"';
  let escaped = false;
  let inLine = false;
  let inBlock = false;
  while (i < input.length) {
    const ch = input[i]!;
    const next = input[i + 1];
    if (inLine) {
      if (ch === "\n" || ch === "\r") { inLine = false; out += ch; }
      i++;
      continue;
    }
    if (inBlock) {
      if (ch === "*" && next === "/") { inBlock = false; i += 2; continue; }
      if (ch === "\n" || ch === "\r") out += ch; // preserve newlines for line counts
      i++;
      continue;
    }
    if (inString) {
      out += ch;
      if (escaped) { escaped = false; }
      else if (ch === "\\") { escaped = true; }
      else if (ch === quote) { inString = false; }
      i++;
      continue;
    }
    if (ch === '"' || ch === "'") { inString = true; quote = ch as '"' | "'"; out += ch; i++; continue; }
    if (ch === "/" && next === "/") { inLine = true; i += 2; continue; }
    if (ch === "/" && next === "*") { inBlock = true; i += 2; continue; }
    out += ch;
    i++;
  }
  return out;
}

function stripTrailingCommas(input: string): string {
  let out = "";
  let i = 0;
  let inString = false;
  let quote: '"' | "'" = '"';
  let escaped = false;
  while (i < input.length) {
    const ch = input[i]!;
    if (inString) {
      out += ch;
      if (escaped) { escaped = false; }
      else if (ch === "\\") { escaped = true; }
      else if (ch === quote) { inString = false; }
      i++;
      continue;
    }
    if (ch === '"' || ch === "'") { inString = true; quote = ch as '"' | "'"; out += ch; i++; continue; }
    if (ch === ",") {
      // look ahead past whitespace/comments were already stripped
      let j = i + 1;
      while (j < input.length && /\s/.test(input[j]!)) j++;
      const next = input[j];
      if (next === "]" || next === "}") {
        i++; // skip the trailing comma
        continue;
      }
    }
    out += ch;
    i++;
  }
  return out;
}

function parseJsonc(text: string): any {
  const cleaned = stripTrailingCommas(stripJsonComments(text));
  // JSON.parse is fine on the cleaned result; the "never JSON.parse puro em .jsonc" rule
  // means do not parse the raw .jsonc directly.
  return JSON.parse(cleaned);
}

function readJsoncFile(file: string): any {
  if (!fs.existsSync(file)) return {};
  const raw = fs.readFileSync(file, "utf-8");
  if (!raw.trim()) return {};
  return parseJsonc(raw);
}

function writeJsoncFile(file: string, data: any): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, null, 2) + "\n");
}

/** OpenCode global config dir: honors XDG_CONFIG_HOME (matches OpenCode V2 resolution). */
export function getOpenCodeConfigDir(home = os.homedir()): string {
  const xdg = process.env.XDG_CONFIG_HOME;
  return path.resolve(xdg && xdg.trim() ? path.join(xdg, "opencode") : path.join(home, ".config", "opencode"));
}

function resolveConfigPath(configDir: string): string {
  const jsonc = path.join(configDir, "opencode.jsonc");
  const json = path.join(configDir, "opencode.json");
  if (fs.existsSync(jsonc)) return jsonc;
  if (fs.existsSync(json)) return json;
  return jsonc; // default to jsonc for new files
}

export function buildMcpServerEntry(installRoot: string): any {
  const mcpPath = path.join(installRoot, "src", "mcp.ts");
  return {
    type: "local",
    command: ["bun", "run", mcpPath],
    protocol: "legacy",
  };
}

function mcpEntriesEqual(a: any, b: any): boolean {
  try { return JSON.stringify(a) === JSON.stringify(b); } catch { return false; }
}

function tryOpencodeMcpAdd(installRoot: string, configDir: string, home: string, allowCli: boolean): boolean {
  // Prefer the official CLI when available. Only for real (non-isolated) installs to avoid
  // accidentally touching a real global config during tests/validation.
  if (!allowCli) return false;
  const mcpPath = path.join(installRoot, "src", "mcp.ts");
  const cmd = ["mcp", "add", "raggai", "--global", "--", "bun", "run", mcpPath];
  try {
    const r = spawnSync("opencode", cmd, {
      encoding: "utf-8",
      env: { ...process.env, HOME: home, XDG_CONFIG_HOME: path.dirname(configDir), OPENCODE_CONFIG_DIR: configDir },
      timeout: 15000,
    });
    return r.status === 0;
  } catch {
    return false;
  }
}

function mergeMcpConfig(configPath: string, installRoot: string): "created" | "updated" | "kept" {
  let cfg: any = {};
  let existed = fs.existsSync(configPath);
  if (existed) {
    try {
      cfg = readJsoncFile(configPath);
    } catch (e) {
      // If we can't parse, don't destroy user's config. Fall back to a sidecar merge is risky;
      // instead throw with context so caller can see it.
      throw new Error(`Could not parse existing OpenCode config (${configPath}): ${e instanceof Error ? e.message : String(e)}. Aborting to avoid overwriting.`);
    }
  }
  if (!cfg || typeof cfg !== "object" || Array.isArray(cfg)) cfg = {};

  const desired = buildMcpServerEntry(installRoot);
  const before = JSON.stringify(cfg);
  if (!cfg.mcp || typeof cfg.mcp !== "object" || Array.isArray(cfg.mcp)) cfg.mcp = {};
  if (!cfg.mcp.servers || typeof cfg.mcp.servers !== "object" || Array.isArray(cfg.mcp.servers)) cfg.mcp.servers = {};

  const existing = cfg.mcp.servers.raggai;
  if (mcpEntriesEqual(existing, desired)) {
    // Still write nothing; keep as-is.
    if (!existed) { writeJsoncFile(configPath, cfg); return "created"; }
    return "kept";
  }

  cfg.mcp.servers.raggai = desired;
  const after = JSON.stringify(cfg);
  writeJsoncFile(configPath, cfg);
  if (!existed) return "created";
  return before === after ? "kept" : "updated";
}

export function installGlobalOpenCode(options: OpenCodeGlobalInstallOptions = {}): OpenCodeGlobalInstall {
  const home = options.home ?? os.homedir();
  const installRoot = path.resolve(options.installRoot ?? getRaggaiInstallRoot());
  const configDir = path.resolve(options.configDir ?? getOpenCodeConfigDir(home));

  const mcpServerPath = path.join(installRoot, "src", "mcp.ts");
  const skillSource = path.join(installRoot, "skills", "rag-memory", "SKILL.md");

  // Accept absence of dist/index.js (MCP server is src/mcp.ts run via bun).
  if (!fs.existsSync(mcpServerPath)) {
    throw new Error(`MCP server not found: ${mcpServerPath}. Is the raggai install root correct?`);
  }
  if (!fs.existsSync(skillSource)) {
    throw new Error(`Skill not found: ${skillSource}`);
  }

  // 1) Skill: canonical global discovery location (~/.config/opencode/skills).
  const skillsDir = path.join(configDir, "skills");
  const skillDestination = path.join(skillsDir, "rag-memory", "SKILL.md");
  fs.mkdirSync(path.dirname(skillDestination), { recursive: true });
  fs.copyFileSync(skillSource, skillDestination);

  // 2) MCP registration in opencode.jsonc (prefer opencode CLI; fallback JSONC-safe merge).
  const configPath = resolveConfigPath(configDir);
  let configAction: OpenCodeGlobalInstall["configAction"] = "kept";
  const allowCli = options.home === undefined && options.configDir === undefined;
  const usedCli = tryOpencodeMcpAdd(installRoot, configDir, home, allowCli);
  if (usedCli) {
    // CLI may have written; verify/normalize by ensuring our desired entry exists.
    // If CLI wrote a different shape, enforce our exact contract via JSONC merge.
    try {
      const afterCli = mergeMcpConfig(configPath, installRoot);
      configAction = afterCli === "kept" ? "command" : afterCli;
    } catch {
      // If parsing fails after CLI, trust CLI result.
      configAction = "command";
    }
  } else {
    configAction = mergeMcpConfig(configPath, installRoot);
  }

  // 3) Remove legacy plugin symlink ~/.config/opencode/plugins/opencode-hybrid-rag
  const legacyPluginLink = path.join(configDir, "plugins", "opencode-hybrid-rag");
  let legacyPluginLinkRemoved = false;
  try {
    const st = fs.lstatSync(legacyPluginLink);
    // Only remove if it's the symlink we used to manage (or any symlink to this install root / broken).
    if (st.isSymbolicLink()) {
      fs.unlinkSync(legacyPluginLink);
      legacyPluginLinkRemoved = true;
    }
  } catch {
    // missing is fine
  }

  // 4) Remove legacy marker ~/.opencode/plugin/raggai.json — only for a real install or
  //    an explicitly overridden home, never when XDG_CONFIG_HOME isolates the test.
  const allowDotOpenCodeCleanup = options.home !== undefined || (options.configDir === undefined && !process.env.XDG_CONFIG_HOME);
  const legacyMarker = path.join(home, ".opencode", "plugin", "raggai.json");
  let legacyMarkerRemoved = false;
  try {
    if (allowDotOpenCodeCleanup && fs.existsSync(legacyMarker)) {
      fs.unlinkSync(legacyMarker);
      legacyMarkerRemoved = true;
    }
  } catch { /* ignore */ }

  // 5) New marker of install root at <RAGGAI_HOME>/install.json
  const markerDir = options.home ? path.join(home, ".config", "raggai") : getRaggaiHome();
  const markerFile = path.join(markerDir, "install.json");
  fs.mkdirSync(path.dirname(markerFile), { recursive: true });
  fs.writeFileSync(
    markerFile,
    JSON.stringify(
      {
        install_root: installRoot,
        mcp_server: mcpServerPath,
        skill: skillDestination,
        config_path: configPath,
        installed_at: new Date().toISOString(),
      },
      null,
      2,
    ) + "\n",
  );

  // 6) Retire legacy skill location (~/.opencode/skills/rag-memory.md) when identical to ours.
  const legacySkill = path.join(home, ".opencode", "skills", "rag-memory.md");
  let legacySkillRemoved = false;
  let legacySkillKept = false;
  if (allowDotOpenCodeCleanup && fs.existsSync(legacySkill)) {
    if (sameFileContent(legacySkill, skillSource)) {
      fs.unlinkSync(legacySkill);
      legacySkillRemoved = true;
    } else {
      legacySkillKept = true;
    }
  }

  return {
    installRoot,
    mcpServerPath,
    skillSource,
    skillDestination,
    configPath,
    configAction,
    legacyPluginLinkRemoved,
    legacyMarkerRemoved,
    markerFile,
    legacySkillRemoved,
    legacySkillKept,
  };
}

export function describeOpenCodeGlobalInstall(result: OpenCodeGlobalInstall): string[] {
  const lines = [
    `MCP server: ${result.mcpServerPath}`,
    `OpenCode config: ${result.configPath} (${result.configAction})`,
    `Skill: ${result.skillDestination}`,
    `Install marker: ${result.markerFile}`,
  ];
  if (result.legacyPluginLinkRemoved) lines.push("Legacy plugin symlink (~/.config/opencode/plugins/opencode-hybrid-rag) removed.");
  if (result.legacyMarkerRemoved) lines.push("Legacy marker (~/.opencode/plugin/raggai.json) removed.");
  if (result.legacySkillRemoved) lines.push("Legacy skill (~/.opencode/skills/rag-memory.md) removed — identical to current asset.");
  if (result.legacySkillKept) lines.push("Note: ~/.opencode/skills/rag-memory.md differs from the current asset; left in place.");
  return lines;
}

// Exported for init/doctor reuse.
export { readJsoncFile, writeJsoncFile, parseJsonc, resolveConfigPath, mergeMcpConfig };
