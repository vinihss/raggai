#!/usr/bin/env bun
import * as fs from "fs";
import * as path from "path";
import { doctorCommand } from "./commands/doctor";
import { domainCommand } from "./commands/domain";
import { opencodeCommand } from "./commands/opencode";
import { initCommand } from "./commands/init";
import { searchCommand } from "./commands/search";
import { importCommand } from "./commands/import";
import { exportCommand } from "./commands/export";
import { graphCommand } from "./commands/graph";
import { uiCommand } from "./commands/ui";
import { serviceCommand } from "./commands/service";
import { createContainer } from "../config/container";
import { ensureDomain, getDomainDir, resolveContext } from "../config/raggai-paths";

const args = process.argv.slice(2);
const [cmd, sub, ...rest] = args;

function getFlag(argv: string[], name: string): string | undefined {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
}

function help() {
  console.log(`raggai - Universal hybrid RAG (vector + graph)\n
Usage:
  raggai doctor
  raggai opencode install
  raggai init opencode [--domain <name>]
  raggai domain list|create|use|delete <name>
  raggai search "<query>" [--domain <name>] [--domains a,b] [--limit N] [--json]
  raggai import <path> [--domain <name>] [--mode notes|code|auto] [--force]
  raggai ingest <path> [--domain <name>] [--mode notes|code|auto] [--force]   (alias de import)
  raggai export <name|all> [--format json|md|graph-html|audit|bundle] [--out <path>]
  raggai export-graph <name|all> [--out <path>]                                 (alias de export --format graph-html)
  raggai graph <name> [--domain <name>] [--json]
  raggai reset [--domain <name>] --confirm                                      (limpa domínio ativo: vetores + grafo + manifest)
  raggai ui [--port N] [--host H] [--dev] [--ui-port N] [--open] [--build]
  raggai service <status|install|uninstall|start|stop|restart|enable|disable|logs>
`);
}

async function resetCommand(sub: string | undefined, rest: string[]) {
  const argv = [sub, ...rest].filter(Boolean) as string[];
  const confirmed = argv.includes("--confirm");
  if (!confirmed) {
    throw new Error("Destructive operation: reset clears vector index + graph + manifest for the active domain. Re-run with --confirm.");
  }

  const ctx = resolveContext();
  const domain = getFlag(argv, "--domain") || ctx.activeDomain || "global";
  // Never wipe all domains silently: operate only on the resolved single domain.
  ensureDomain(domain, domain === "global" ? "global" : "custom");
  const c = createContainer(domain);

  await c.vectorPort.clear();
  c.graphPort.clear();

  const manifest = path.join(getDomainDir(domain), "index-manifest.json");
  if (fs.existsSync(manifest)) fs.rmSync(manifest, { force: true });

  c.embeddingPort.flushCache?.();
  console.log(`Reset complete for domain "${domain}" (vector + graph + manifest cleared).`);
}

async function main() {
  try {
    switch (cmd) {
      case "doctor": return await doctorCommand(rest);
      case "domain": return await domainCommand(sub, rest);
      case "opencode": return await opencodeCommand(sub, rest);
      case "init": return await initCommand(sub, rest);
      case "search": return await searchCommand(sub, rest);
      case "import":
      case "ingest":
        return await importCommand(sub, rest);
      case "export": return await exportCommand(sub, rest);
      case "export-graph": {
        // Alias to export with graph-html format, preserving existing command logic.
        const argv = [sub, ...rest].filter(Boolean) as string[];
        const target = argv[0];
        if (!target) throw new Error("Usage: raggai export-graph <name|all> [--out <path>]");
        const hasFormat = argv.includes("--format");
        const forwarded = hasFormat ? argv.slice(1) : ["--format", "graph-html", ...argv.slice(1)];
        return await exportCommand(target, forwarded);
      }
      case "graph": return await graphCommand(sub, rest);
      case "reset": return await resetCommand(sub, rest);
      case "ui":
      case "web": return await uiCommand(sub, rest);
      case "service": return await serviceCommand(sub, rest);
      case "-h":
      case "--help":
      case undefined:
        return help();
      default:
        console.error(`Unknown command: ${cmd}`);
        help();
        process.exit(1);
    }
  } catch (e: any) {
    console.error("Error:", e?.message || e);
    process.exit(1);
  }
}

main();
