import * as fs from "fs";
import * as path from "path";
import { createContainer } from "../../config/container";
import { resolveContext, ensureDomain } from "../../config/raggai-paths";
import { ingestPath } from "../../domain/services/ingest-service";
import { formatGraphIngestMetrics } from "../../domain/services/graph-ingest";

function getFlag(args: string[], name: string): string | undefined { const i=args.indexOf(name); return i>=0?args[i+1]:undefined; }

export async function importCommand(sub: string | undefined, rest: string[]) {
  const args = [sub, ...rest].filter(Boolean) as string[];
  const target = args[0];
  if (!target) throw new Error("Usage: raggai import <path> [--domain <name>] [--mode notes|code|auto] [--force]");
  const ctx = resolveContext();
  const domain = getFlag(args, "--domain") || ctx.activeDomain || "global";
  const mode = (getFlag(args, "--mode") || "auto") as "notes" | "code" | "auto";
  const force = args.includes("--force");
  const noStructure = args.includes("--no-structure");
  const noGraph = args.includes("--no-graph");
  const noEmit = args.includes("--no-emit");
  const noCleanupOrphans = args.includes("--no-cleanup-orphans");
  const cleanupDryRun = args.includes("--cleanup-dry-run");
  const emitDirFlag = getFlag(args, "--emit-dir");
  ensureDomain(domain, domain === "global" ? "global" : "custom");
  const c = createContainer(domain);
  const p = path.resolve(target);
  if (!fs.existsSync(p)) throw new Error(`Path not found: ${p}`);

  const results = await ingestPath(c, {
    domain,
    targetPath: p,
    mode,
    force,
    extractStructure: !noStructure,
    emitStructure: !noEmit,
    emitDir: emitDirFlag,
    noGraph,
    projectDir: ctx.project?.dir,
    walkOpts: { excludeDirs: ctx.excludeDirs, excludePatterns: ctx.excludePatterns },
    graphMinConfidence: typeof ctx.graphMinConfidence === "number" ? ctx.graphMinConfidence : undefined,
    cleanupOrphans: !noCleanupOrphans,
    cleanupDryRun,
  });

  c.embeddingPort.flushCache?.();
  const cacheStats = c.embeddingPort.getCacheStats?.();
  const cacheInfo = cacheStats ? `, cache hits=${cacheStats.hits} misses=${cacheStats.misses}` : "";

  for (const res of results) {
    const delInfo = res.deleteFailures ? `, delete_fail=${res.deleteFailures}` : "";
    if (res.structurePaths) {
      console.log(`  structure: ${res.structurePaths.structurePath}`);
      console.log(`  architecture: ${res.structurePaths.architecturePath}`);
    }
    if (res.failedFiles > 0) console.warn(`  warn: ${res.failedFiles} file(s) failed during import (see above)`);
    const cleanupInfo = res.vectorCleanup ? `, vector_cleanup(scanned=${res.vectorCleanup.scanned},orphans=${res.vectorCleanup.orphanPaths.length},deleted=${res.vectorCleanup.deleted},failed=${res.vectorCleanup.failed}${res.vectorCleanup.dryRun ? ",dry-run" : ""})` : "";
    console.log(`Import (${res.mode}): ${res.filesSeen} files, ${res.filesProcessed} updated, ${res.filesSkipped} unchanged, ${res.orphansPruned} orphans removed, ${res.blocksIndexed} chunks${formatGraphIngestMetrics(res.graph)} [domain ${domain}] in ${res.timingMs}ms${cacheInfo}${delInfo}${cleanupInfo} (scan ${res.timings.scanMs}ms, embed ${res.timings.embedMs}ms, write ${res.timings.writeMs}ms, prune ${res.timings.pruneMs}ms)`);
    if (res.vectorCleanup?.dryRun && res.vectorCleanup.orphanPaths.length) {
      console.log(`  orphan vector paths (dry-run):`);
      for (const p of res.vectorCleanup.orphanPaths.slice(0, 20)) console.log(`   - ${p}`);
      if (res.vectorCleanup.orphanPaths.length > 20) console.log(`   ... +${res.vectorCleanup.orphanPaths.length - 20} more`);
    }
  }
}
