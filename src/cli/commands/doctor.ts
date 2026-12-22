import * as fs from "fs";
import * as path from "path";
import * as os from "os";
import { getRaggaiHome, bootstrapDefaults, loadDomainsRegistry, getDomainsRegistryPath, getGlobalConfigPath, resolveContext, getDomainDir } from "../../config/raggai-paths";
import { getRaggaiInstallRoot, resolveRaggaiAsset } from "../../config/install-root";
import { getOpenCodeConfigDir, parseJsonc } from "../../config/opencode-install";

function checkMcpRegistration(home: string, projectDir: string): { ok: boolean; detail: string } {
  const configDir = getOpenCodeConfigDir(home);
  const candidates = [
    path.join(configDir, "opencode.jsonc"),
    path.join(configDir, "opencode.json"),
    path.join(projectDir, "opencode.jsonc"),
    path.join(projectDir, "opencode.json"),
  ];
  const found: string[] = [];
  for (const p of candidates) {
    if (!fs.existsSync(p)) continue;
    try {
      const cfg = parseJsonc(fs.readFileSync(p, "utf-8"));
      const entry = cfg?.mcp?.servers?.raggai;
      if (entry && entry.type === "local" && Array.isArray(entry.command)) {
        found.push(p);
      }
    } catch { /* ignore parse errors */ }
  }
  if (found.length === 0) return { ok: false, detail: "not found (checked global + project opencode config)" };
  return { ok: true, detail: found.join(", ") };
}

function checkSkill(home: string, projectDir: string): { ok: boolean; detail: string } {
  const candidates = [
    path.join(getOpenCodeConfigDir(home), "skills", "rag-memory", "SKILL.md"),
    path.join(projectDir, ".opencode", "skills", "rag-memory", "SKILL.md"),
    // legacy
    path.join(home, ".opencode", "skills", "rag-memory.md"),
  ];
  const found = candidates.filter((p) => fs.existsSync(p));
  if (found.length === 0) return { ok: false, detail: "not found" };
  return { ok: true, detail: found[0]! };
}

export async function doctorCommand(_args: string[]) {
  const { reg } = bootstrapDefaults();
  const ctx = resolveContext();
  const home = getRaggaiHome();
  const osHome = os.homedir();
  const projectDir = process.cwd();
  const checks = [
    { name: "RAGGAI_HOME", ok: fs.existsSync(home), detail: home },
    { name: "config.toml", ok: fs.existsSync(getGlobalConfigPath()), detail: getGlobalConfigPath() },
    { name: "domains.toml", ok: fs.existsSync(getDomainsRegistryPath()), detail: getDomainsRegistryPath() },
    { name: "Global domain", ok: !!reg.domains["global"], detail: reg.domains["global"]?.path || "missing" },
  ];
  console.log("raggai doctor\n");
  for (const c of checks) console.log(`${c.ok ? "✓" : "✗"} ${c.name}: ${c.detail}`);

  const mcpServer = resolveRaggaiAsset("src/mcp.ts");
  console.log(`${fs.existsSync(mcpServer) ? "✓" : "✗"} MCP server: ${mcpServer}`);

  const mcpReg = checkMcpRegistration(osHome, projectDir);
  console.log(`${mcpReg.ok ? "✓" : "✗"} MCP registration (raggai): ${mcpReg.detail}`);

  const skill = checkSkill(osHome, projectDir);
  console.log(`${skill.ok ? "✓" : "✗"} Skill (rag-memory): ${skill.detail}`);

  console.log(`Install root: ${getRaggaiInstallRoot()}`);
  console.log(`Domains: ${Object.keys(reg.domains).join(", ") || "(none)"}`);
  console.log(`Context: active=${ctx.activeDomain} overlay=[${ctx.overlay.join(", ")}] project=${ctx.project?.dir || "none"}`);
  for (const name of ctx.overlay) {
    const ddir = getDomainDir(name);
    const hasVec = fs.existsSync(path.join(ddir, "vector_store"));
    const hasGraph = fs.existsSync(path.join(ddir, "graph_store.json"));
    // A missing graph file is a valid state: the adapter treats it as an empty
    // graph and recreates it on first write.
    console.log(`  - ${name}: vector=${hasVec ? "ok" : "missing"} graph=${hasGraph ? "ok" : "empty"} (${ddir})`);
  }
}
