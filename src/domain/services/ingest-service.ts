import * as fs from "fs";
import * as path from "path";
import * as crypto from "crypto";
import type { EmbeddingPort } from "../../ports/outbound/embedding.port.ts";
import type { VectorStorePort } from "../../ports/outbound/vector-store.port.ts";
import type { GraphStorePort } from "../../ports/outbound/graph-store.port.ts";
import type { GraphExtractionPort } from "../../ports/outbound/graph-extraction.port.ts";
import { chunkCodebase, chunkTextWithOverlap } from "./text-splitter.ts";
import { graphIngestForFile, emptyGraphIngestMetrics, addGraphIngestMetrics, type GraphIngestMetrics } from "./graph-ingest.ts";
import { embedAndSaveChunks } from "./ingest-embed.ts";
import { walkCodeFiles, walkMarkdownFiles } from "../../config/fs-utils.ts";
import { generateStructureDocs } from "./structure-docs.ts";
import { getDomainDir } from "../../config/raggai-paths.ts";

// Best-effort file lock for domain ingestion concurrency protection.
// If lock cannot be acquired (permissions, test environment, etc.), ingestion
// proceeds anyway since the manifest-level hash check provides basic deduplication
// and the transational ingest changes already protect against data loss from
// single-process races.
type LockStatus = "acquired" | "skipped" | "failed";

async function acquireLock(domain: string): Promise<{ status: LockStatus; release: () => Promise<void> }> {
  try {
    const lockFilePath = path.join(getDomainDir(domain), ".raggai-lock");
    fs.mkdirSync(path.dirname(lockFilePath), { recursive: true });
    const fd = await fs.promises.open(lockFilePath, "w+");
    try {
      await fd.flock(fs.constants.LOCK_EX | fs.constants.LOCK_NB);
      return {
        status: "acquired",
        release: async () => {
          try { await fd.flock(fs.constants.LOCK_UN); } catch {}
          try { await fd.close(); } catch {}
        },
      };
    } catch {
      // Lock is held by another process - skip but proceed
      try { await fd.close(); } catch {}
      return { status: "skipped", release: async () => {} };
    }
  } catch {
    // Could not open/create lock file - skip lock, proceed normally
    return { status: "skipped", release: async () => {} };
  }
}

export interface IngestPorts {
  embeddingPort: EmbeddingPort;
  vectorPort: VectorStorePort;
  graphPort: GraphStorePort;
  extractionPort: GraphExtractionPort;
}

export interface IngestOptions {
  domain: string;
  targetPath: string;
  mode: "notes" | "code" | "auto";
  force?: boolean;
  extractStructure?: boolean;
  emitStructure?: boolean;
  emitDir?: string;
  noGraph?: boolean;
  projectDir?: string;
  walkOpts?: { excludeDirs?: string[]; excludePatterns?: string[] };
  graphMinConfidence?: number;
  cleanupOrphans?: boolean; // default true
  cleanupDryRun?: boolean;
}

export interface IngestResult {
  domain: string;
  mode: "notes" | "code";
  filesSeen: number;
  filesProcessed: number;
  filesSkipped: number;
  blocksIndexed: number;
  orphansPruned: number;
  deleteFailures: number;
  failedFiles: number;
  graph: GraphIngestMetrics;
  structurePaths?: { structurePath: string; architecturePath: string };
  timingMs: number;
  timings: { scanMs: number; embedMs: number; writeMs: number; pruneMs: number };
  vectorCleanup?: { scanned: number; deleted: number; failed: number; dryRun: boolean; orphanPaths: string[] };
}

const hash = (s: string) => crypto.createHash("sha256").update(s).digest("hex");
const manifestPath = (d: string) => path.join(getDomainDir(d), "index-manifest.json");
const loadManifest = (d: string): Record<string, string> => { try { return JSON.parse(fs.readFileSync(manifestPath(d), "utf-8")); } catch { return {}; } };
const saveManifest = (d: string, m: Record<string, string>) => { fs.mkdirSync(getDomainDir(d), { recursive: true }); fs.writeFileSync(manifestPath(d), JSON.stringify(m, null, 2)); };

async function safeDeletePath(vectorPort: VectorStorePort, fp: string): Promise<boolean> {
  if (!vectorPort.deleteByPath) return false;
  try {
    const r: any = await vectorPort.deleteByPath(fp);
    return !!(r && r.deleted === false);
  } catch { return true; }
}

async function cleanupOrphanVectors(vectorPort: VectorStorePort, manifest: Record<string, string>, opts?: { dryRun?: boolean }): Promise<{ scanned: number; deleted: number; failed: number; dryRun: boolean; orphanPaths: string[] }> {
  if (!vectorPort.listPaths || !vectorPort.deleteByPath) return { scanned: 0, deleted: 0, failed: 0, dryRun: !!opts?.dryRun, orphanPaths: [] };
  const paths = await vectorPort.listPaths();
  const orphanPaths = paths.filter(p => !manifest[p]);
  let deleted = 0, failed = 0;
  if (!opts?.dryRun) {
    for (const p of orphanPaths) {
      const hadFailure = await safeDeletePath(vectorPort, p);
      if (hadFailure) failed++; else deleted++;
    }
  }
  return { scanned: paths.length, deleted, failed, dryRun: !!opts?.dryRun, orphanPaths };
}

export async function ingestPath(ports: IngestPorts, opts: IngestOptions): Promise<IngestResult[]> {
  const t0 = Date.now();
  const p = path.resolve(opts.targetPath);
  if (!fs.existsSync(p)) throw new Error(`Path not found: ${p}`);
  const stat = fs.statSync(p);
  const manifest = loadManifest(opts.domain);
  const walkOpts = opts.walkOpts || {};
  const results: IngestResult[] = [];

  const runNotes = opts.mode === "notes" || (opts.mode === "auto" && (stat.isFile() ? p.endsWith(".md") : true));
  const runCode = opts.mode === "code" || (opts.mode === "auto" && (stat.isDirectory() || (stat.isFile() && !p.endsWith(".md"))));

  const makeResult = (mode: "notes" | "code"): IngestResult => ({
    domain: opts.domain, mode, filesSeen: 0, filesProcessed: 0, filesSkipped: 0, blocksIndexed: 0,
    orphansPruned: 0, deleteFailures: 0, failedFiles: 0, graph: emptyGraphIngestMetrics(), timingMs: 0,
    timings: { scanMs: 0, embedMs: 0, writeMs: 0, pruneMs: 0 },
  });

  const emitStructure = (res: IngestResult) => {
    if (opts.emitStructure === false) return;
    const outDir = opts.emitDir ? path.resolve(opts.emitDir) : (opts.projectDir ? path.join(opts.projectDir, ".raggai") : getDomainDir(opts.domain));
    res.structurePaths = generateStructureDocs({ domain: opts.domain, manifest, outDir, projectDir: opts.projectDir });
  };

  if (runNotes) {
    const res = makeResult("notes");
    const s0 = Date.now();
    const files = stat.isFile() ? [p] : walkMarkdownFiles(p, walkOpts);
    res.timings.scanMs += Date.now() - s0;
    res.filesSeen = files.length;
    const seen = new Set(files);

    // Best-effort domain lock to prevent concurrent ingestion races
    const lock = await acquireLock(opts.domain);
    if (lock.status === "failed") {
      res.failedFiles++; console.warn?.(`[raggai] import warn: could not acquire domain lock for ${opts.domain}`);
      res.timingMs = Date.now() - t0;
      results.push(res);
      return results;
    }
    // If lock is "skipped" or "acquired", continue normally (lock is advisory)

    try {
      const releaseLock = async () => { await lock.release(); };

      const inner = async () => {
        for (const f of files) {
          try {
            const content = fs.readFileSync(f, "utf-8");
            const h = hash(content);
            if (!opts.force && manifest[f] === h) { res.filesSkipped++; continue; }
            // 1. Chunk the content
            const chunks = chunkTextWithOverlap(content);
            // 2. Embed and save new chunks FIRST (before touching old data)
            const items = chunks.map(chunk => ({ text: chunk, saveText: `[Note: ${path.basename(f)}] ${chunk}`, meta: { type: "note", path: f, fileHash: h } as Record<string, unknown> }));
            const r = await embedAndSaveChunks(ports, items);
            // 3. Only after successful save, update manifest and clean up old vector
            if (r.count > 0) {
              // Delete old vector for this file path AFTER new data is safely saved
              if (manifest[f] && await safeDeletePath(ports.vectorPort, f)) res.deleteFailures++;
              manifest[f] = h; res.filesProcessed++;
            } else {
              // Embedding returned 0 chunks - treat as failure, keep old data
              res.failedFiles++; console.warn?.(`[raggai] import warn: ${f}: embed returned 0 chunks`);
            }
            res.blocksIndexed += r.count; res.timings.embedMs += r.embedMs; res.timings.writeMs += r.writeMs;
            if (opts.noGraph !== true) addGraphIngestMetrics(res.graph, graphIngestForFile(ports.graphPort, ports.extractionPort, { kind: "note", path: f, text: content, hash: h, extractStructure: opts.extractStructure !== false }, { minConfidence: opts.graphMinConfidence }));
          } catch (err) {
            // On error: manifest and old vectors remain unchanged (safer failure mode)
            res.failedFiles++; console.warn?.(`[raggai] import warn: ${f}: ${(err as Error)?.message || err}`);
          }
        }
        // Deterministic safety pass: remove vector rows for paths no longer in manifest.
        const p0 = Date.now();
        for (const old of Object.keys(manifest)) {
          if (old.startsWith(p) && !seen.has(old) && !fs.existsSync(old)) {
            if (await safeDeletePath(ports.vectorPort, old)) res.deleteFailures++;
            const g = ports.graphPort.removeFactsBySource(old);
            res.graph.prunedEdges += g.removedEdges; res.graph.prunedNodes += g.removedNodes;
            delete manifest[old]; res.orphansPruned++;
          }
        }
        res.timings.pruneMs += Date.now() - p0;
        saveManifest(opts.domain, manifest);
        emitStructure(res);
        res.timingMs = Date.now() - t0;
      };

      await inner();
      releaseLock();
    } catch (err) {
      console.warn?.(`[raggai] import warn: domain error for ${opts.domain}: ${(err as Error)?.message || err}`);
      try { await lock.release(); } catch {}
      res.timingMs = Date.now() - t0;
    }
    results.push(res);
  }

  if (runCode) {
    const res = makeResult("code");
    const s0 = Date.now();
    const files = stat.isFile() ? [p] : walkCodeFiles(p, walkOpts);
    res.timings.scanMs += Date.now() - s0;
    res.filesSeen = files.length;
    const seen = new Set(files);

    // Best-effort domain lock to prevent concurrent ingestion races
    const lock = await acquireLock(opts.domain);
    if (lock.status === "failed") {
      res.failedFiles++; console.warn?.(`[raggai] import warn: could not acquire domain lock for ${opts.domain}`);
      res.timingMs = Date.now() - t0;
      results.push(res);
      return results;
    }
    // If lock is "skipped" or "acquired", continue normally (lock is advisory)

    try {
      const releaseLock = async () => { await lock.release(); };

      const inner = async () => {
        for (const f of files) {
          try {
            const content = fs.readFileSync(f, "utf-8");
            const h = hash(content);
            if (!opts.force && manifest[f] === h) { res.filesSkipped++; continue; }
            // 1. Chunk the content
            const chunks = chunkCodebase(content, f);
            // 2. Embed and save new chunks FIRST (before touching old data)
            const items = chunks.map(chunk => ({ text: chunk, saveText: chunk, meta: { type: "code", path: f, fileHash: h } as Record<string, unknown> }));
            const r = await embedAndSaveChunks(ports, items);
            // 3. Only after successful save, update manifest and clean up old vector
            if (r.count > 0) {
              // Delete old vector for this file path AFTER new data is safely saved
              if (manifest[f] && await safeDeletePath(ports.vectorPort, f)) res.deleteFailures++;
              manifest[f] = h; res.filesProcessed++;
            } else {
              // Embedding returned 0 chunks - treat as failure, keep old data
              res.failedFiles++; console.warn?.(`[raggai] import warn: ${f}: embed returned 0 chunks`);
            }
            res.blocksIndexed += r.count; res.timings.embedMs += r.embedMs; res.timings.writeMs += r.writeMs;
            if (opts.noGraph !== true) addGraphIngestMetrics(res.graph, graphIngestForFile(ports.graphPort, ports.extractionPort, { kind: "code", path: f, text: content, hash: h, language: f.split(".").pop(), extractStructure: opts.extractStructure !== false }, { minConfidence: opts.graphMinConfidence }));
          } catch (err) {
            // On error: manifest and old vectors remain unchanged (safer failure mode)
            res.failedFiles++; console.warn?.(`[raggai] import warn: ${f}: ${(err as Error)?.message || err}`);
          }
        }
        // Deterministic safety pass: remove vector rows for paths no longer in manifest.
        const p0 = Date.now();
        for (const old of Object.keys(manifest)) {
          if (old.startsWith(p) && !seen.has(old) && !fs.existsSync(old)) {
            if (await safeDeletePath(ports.vectorPort, old)) res.deleteFailures++;
            const g = ports.graphPort.removeFactsBySource(old);
            res.graph.prunedEdges += g.removedEdges; res.graph.prunedNodes += g.removedNodes;
            delete manifest[old]; res.orphansPruned++;
          }
        }
        res.timings.pruneMs += Date.now() - p0;
        saveManifest(opts.domain, manifest);
        emitStructure(res);
        res.timingMs = Date.now() - t0;
      };

      await inner();
      releaseLock();
    } catch (err) {
      console.warn?.(`[raggai] import warn: domain error for ${opts.domain}: ${(err as Error)?.message || err}`);
      try { await lock.release(); } catch {}
      res.timingMs = Date.now() - t0;
    }
    results.push(res);
  }

  // Deterministic safety pass: remove vector rows for paths no longer in manifest.
  if (opts.cleanupOrphans !== false) {
    const cleanup = await cleanupOrphanVectors(ports.vectorPort, manifest, { dryRun: opts.cleanupDryRun });
    for (const r of results) { r.vectorCleanup = cleanup; if (!cleanup.dryRun) { r.orphansPruned += cleanup.deleted; r.deleteFailures += cleanup.failed; } }
  }

  return results;
}