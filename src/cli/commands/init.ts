import * as fs from "fs";
import * as path from "path";
import * as os from "os";
import { bootstrapDefaults, ensureDomain, saveProjectConfig, slugifyDomainName } from "../../config/raggai-paths";
import { getRaggaiInstallRoot, resolveRaggaiAsset } from "../../config/install-root";
import { buildMcpServerEntry, getOpenCodeConfigDir, mergeMcpConfig, parseJsonc } from "../../config/opencode-install";
import { getRaggaiHome } from "../../config/raggai-paths";

function hasGlobalOpenCodeInstall(home = os.homedir()) {
  // New marker or a config that already registers the MCP server.
  const marker = path.join(getRaggaiHome(), "install.json");
  if (fs.existsSync(marker)) return true;
  const configDir = getOpenCodeConfigDir(home);
  const configJsonc = path.join(configDir, "opencode.jsonc");
  const configJson = path.join(configDir, "opencode.json");
  for (const p of [configJsonc, configJson]) {
    if (!fs.existsSync(p)) continue;
    try {
      const cfg = parseJsonc(fs.readFileSync(p, "utf-8"));
      if (cfg?.mcp?.servers?.raggai) return true;
    } catch { /* ignore */ }
  }
  // Legacy markers
  const legacy = [
    path.join(home, ".opencode", "plugin", "raggai.json"),
    path.join(getOpenCodeConfigDir(home), "plugins", "opencode-hybrid-rag"),
  ];
  return legacy.some((p) => fs.existsSync(p));
}

function globalInstallRootFromMarker(home = os.homedir()): string | null {
  for (const marker of [
    path.join(getRaggaiHome(), "install.json"),
    path.join(home, ".opencode", "plugin", "raggai.json"),
  ]) {
    try {
      if (!fs.existsSync(marker)) continue;
      const ref = JSON.parse(fs.readFileSync(marker, "utf-8"));
      const root = ref.install_root || (ref.module_path ? path.dirname(path.dirname(ref.module_path)) : null);
      if (root && fs.existsSync(path.join(root, "package.json"))) return root;
    } catch { /* ignore */ }
  }
  return null;
}

function readJsoncSafe(file: string): any {
  if (!fs.existsSync(file)) return {};
  const raw = fs.readFileSync(file, "utf-8");
  if (!raw.trim()) return {};
  try { return parseJsonc(raw); }
  catch { return {}; }
}

function writeJson(file: string, data: any): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, null, 2) + "\n");
}

export async function initCommand(sub: string | undefined, rest: string[]) {
  if (sub !== "opencode") {
    console.log("Usage: raggai init opencode [--domain <name>]");
    return;
  }
  bootstrapDefaults();
  const cwd = process.cwd();
  const domainFlagIdx = rest.indexOf("--domain");
  const domain = domainFlagIdx >= 0 ? rest[domainFlagIdx + 1] : slugifyDomainName(path.basename(cwd));
  ensureDomain(domain, "project", `Project ${path.basename(cwd)}`);
  saveProjectConfig(cwd, { domain, include: [domain, "global"], agent: "opencode" });

  const global = hasGlobalOpenCodeInstall();
  const installRoot = globalInstallRootFromMarker() ?? getRaggaiInstallRoot();
  const installSkill = resolveRaggaiAsset("skills", "rag-memory", "SKILL.md");

  const opencodeJsonPath = path.join(cwd, "opencode.json");
  const opencodeJsoncPath = path.join(cwd, "opencode.jsonc");
  const configPath = fs.existsSync(opencodeJsoncPath) ? opencodeJsoncPath : opencodeJsonPath;
  let opencodeCfg: any = readJsoncSafe(configPath);
  if (!opencodeCfg || typeof opencodeCfg !== "object" || Array.isArray(opencodeCfg)) opencodeCfg = {};

  // Do NOT inject a plugins entry pointing at the install root (old V2 plugin model).
  // Remove legacy plugin entries that pointed at this install or its dist bundle.
  if (Array.isArray(opencodeCfg.plugins)) {
    const legacyBundle = path.join(installRoot, "dist", "index.js");
    opencodeCfg.plugins = opencodeCfg.plugins.filter((p: string) => p !== legacyBundle && p !== installRoot);
    if (opencodeCfg.plugins.length === 0) delete opencodeCfg.plugins;
  }

  // Skills: never a bare markdown file path. Global install auto-discovers the skill;
  // otherwise install project-locally under .opencode/skills/rag-memory/SKILL.md.
  let skillMode = "global (auto-discovered)";
  if (!global) {
    if (fs.existsSync(installSkill)) {
      const projectSkillDest = path.join(cwd, ".opencode", "skills", "rag-memory", "SKILL.md");
      fs.mkdirSync(path.dirname(projectSkillDest), { recursive: true });
      fs.copyFileSync(installSkill, projectSkillDest);
      skillMode = ".opencode/skills/rag-memory/SKILL.md (project-local copy)";
    } else {
      skillMode = "missing (skill source not found)";
    }
  }
  // Remove invalid legacy file-path skills entries pointing at rag-memory.md.
  if (Array.isArray(opencodeCfg.skills)) {
    opencodeCfg.skills = opencodeCfg.skills.filter((p: string) => !String(p).endsWith("rag-memory.md") && !String(p).endsWith("rag-memory/SKILL.md"));
    if (opencodeCfg.skills.length === 0) delete opencodeCfg.skills;
  }

  // If no global install, register the MCP server in the project opencode.json (JSONC-safe merge).
  let mcpMode = "global (already registered)";
  if (!global) {
    try {
      const action = mergeMcpConfig(configPath, installRoot);
      mcpMode = `project ${path.basename(configPath)} (${action})`;
      // mergeMcpConfig wrote the file; reload so we can still attach raggai metadata below.
      opencodeCfg = readJsoncSafe(configPath);
      if (!opencodeCfg || typeof opencodeCfg !== "object" || Array.isArray(opencodeCfg)) opencodeCfg = {};
    } catch {
      // Fallback: set the entry directly in-memory and write below.
      if (!opencodeCfg.mcp || typeof opencodeCfg.mcp !== "object") opencodeCfg.mcp = {};
      if (!opencodeCfg.mcp.servers || typeof opencodeCfg.mcp.servers !== "object") opencodeCfg.mcp.servers = {};
      opencodeCfg.mcp.servers.raggai = buildMcpServerEntry(installRoot);
      mcpMode = `project ${path.basename(configPath)} (inline)`;
    }
  } else {
    // Ensure no stale project-level plugin config remains; we don't touch mcp here.
  }

  const desiredRaggai = { domain, include: [domain, "global"] };
  const before = JSON.stringify(opencodeCfg);
  opencodeCfg.raggai = desiredRaggai;
  const changed = JSON.stringify(opencodeCfg) !== before || !fs.existsSync(configPath);
  if (changed) writeJson(configPath, opencodeCfg);

  if (!global) console.log("Global installation not detected: configured project-local MCP + skill fallback.");
  else console.log("Global installation detected: MCP server and skill come from the global install.");

  console.log(`✓ Project configured for OpenCode`);
  console.log(`  Domain: ${domain}`);
  console.log(`  Config: ${path.join(cwd, ".raggai/config.toml")}`);
  console.log(`  MCP: ${mcpMode}`);
  console.log(`  Skill: ${skillMode}`);
  console.log(`  ${path.basename(configPath)} updated`);
}
