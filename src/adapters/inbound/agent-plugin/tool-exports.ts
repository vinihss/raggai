// V2 tool definitions. The local wrapper keeps the tool-info shape plain (no SDK
// dependency at module scope) and adapts legacy `execute` payloads to the V2
// Tool.Result contract: `{ content: string }` with JSON-serialized output.
function validateArgs(schema: any, args: any, toolName: string) {
  if (!schema || schema.type !== "object") return;
  const a = (args && typeof args === "object") ? args : {};
  const required: string[] = Array.isArray(schema.required) ? schema.required : [];
  for (const k of required) {
    const v = (a as any)[k];
    if (v === undefined || v === null || (typeof v === "string" && v.trim() === "")) {
      throw new Error(`Invalid input for ${toolName}: "${k}" is required`);
    }
  }
  const props = (schema.properties && typeof schema.properties === "object") ? schema.properties : {};
  for (const [k, prop] of Object.entries(props as Record<string, any>)) {
    const v = (a as any)[k];
    if (v === undefined || v === null) continue;
    if (prop?.type === "string" && typeof v !== "string") throw new Error(`Invalid input for ${toolName}: "${k}" must be a string`);
    if (prop?.type === "boolean" && typeof v !== "boolean") throw new Error(`Invalid input for ${toolName}: "${k}" must be a boolean`);
    if (prop?.type === "number" && typeof v !== "number") throw new Error(`Invalid input for ${toolName}: "${k}" must be a number`);
    if (prop?.type === "array" && !Array.isArray(v)) throw new Error(`Invalid input for ${toolName}: "${k}" must be an array`);
    if (prop?.type === "string" && prop?.minLength === 1 && v.trim() === "") throw new Error(`Invalid input for ${toolName}: "${k}" cannot be empty`);
  }
}

export function raggaiTool(def: {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  execute: (args: any) => any | Promise<any>;
}) {
  return {
    name: def.name,
    description: def.description,
    input: def.inputSchema,
    execute: async (args: any, _context?: unknown) => {
      validateArgs(def.inputSchema, args, def.name);
      const out = await def.execute(args);
      if (out && typeof out === "object" && ("content" in out || "output" in out || "metadata" in out)) return out;
      return { content: JSON.stringify(out ?? null, null, 2) };
    },
  };
}
const tool = raggaiTool;
import * as fs from "fs";
import * as path from "path";
import * as crypto from "crypto";
import { createContainer } from "@/config/container.ts";
import { resolveContext, ensureDomain, getDomainDir } from "@/config/raggai-paths.ts";
import { DeterministicExtractionAdapter } from "@/adapters/outbound/extraction/deterministic.extraction.ts";
import { XenovaAdapter } from "@/adapters/outbound/transformers/xenova.adapter.ts";
import { LanceDBAdapter } from "@/adapters/outbound/lancedb/lancedb.adapter.ts";
import { JsonGraphAdapter } from "@/adapters/outbound/graphology/json-graph.adapter.ts";

let sharedEmbedding: XenovaAdapter | null = null;
function getEmbedding() {
  if (!sharedEmbedding) {
    const ctx = resolveContext();
    sharedEmbedding = new XenovaAdapter({ cache: ctx.embeddingCache ?? true, cacheName: "global" });
  }
  return sharedEmbedding;
}
const sharedExtraction = new DeterministicExtractionAdapter();
function getDomainContainer(domain: string) {
  const emb = getEmbedding();
  return { embeddingPort: emb, vectorPort: new LanceDBAdapter(emb, { domain }), graphPort: new JsonGraphAdapter({ domain }), extractionPort: sharedExtraction, domain };
}

export const consult_memory_personal = tool({
  name: "consult_memory_personal",
  description: "Hybrid search: vector (LanceDB) + graph (keywords) across project/global overlay",
  inputSchema: { type: "object", properties: { query: { type: "string" }, keywords: { type: "array", items: { type: "string" } }, limit: { type: "number" }, minScore: { type: "number" } }, required: ["query"] },
  execute: async ({ query, keywords, limit, minScore }: any) => {
    const ctx = resolveContext();
    const domains = ctx.overlay.length ? ctx.overlay : [ctx.activeDomain];
    const emb = getEmbedding();
    const { hybridSearchDomains } = await import("@/domain/services/hybrid-orchestrator.ts");
    const result = await hybridSearchDomains({
      query,
      keywords,
      domains,
      limit: typeof limit === "number" ? limit : (typeof ctx.searchLimit === "number" ? ctx.searchLimit : 6),
      minScore: typeof minScore === "number" ? minScore : (typeof ctx.searchMinScore === "number" ? ctx.searchMinScore : undefined),
      getPorts: (d: string) => {
        ensureDomain(d, d === "global" ? "global" : "custom");
        const c = getDomainContainer(d);
        return { domain: d, embeddingPort: emb, vectorPort: c.vectorPort, graphPort: c.graphPort };
      },
    });
    const vectorResults = result.vector.map((h: any) => `[${h.domain}|${h.type || ""}|${h.path || ""}|${h.relevance}] ${h.text}`);
    return { dados_grafo: result.graph, dados_vetor: vectorResults, domains: result.domains, timing_ms: result.timingMs };
  },
}) as any;

export const memorize_personal_fact = tool({
  name: "memorize_personal_fact",
  description: "Stores structured fact + text in active project domain",
  inputSchema: { type: "object", properties: { rawText: { type: "string" }, entity: { type: "string" }, relation: { type: "string" }, target: { type: "string" } }, required: ["rawText"] },
  execute: async ({ rawText, entity, relation, target }: any) => {
    const t0 = Date.now();
    try {
      const ctx = resolveContext();
      const d = ctx.activeDomain;
      ensureDomain(d, d === "global" ? "global" : "project");
      const c = getDomainContainer(d);
      const emb = await c.embeddingPort.generate(rawText);
      await c.vectorPort.save({ id: crypto.randomUUID(), text: rawText, embedding: emb, meta: { type: "general", path: "none" } });
      if (entity && relation && target) c.graphPort.upsertFacts([{ subject: entity, predicate: relation, object: target, confidence: 1, method: "manual", sourcePath: "none" }]);
      c.embeddingPort.flushCache?.();
      return { status: "Success", domain: d, timing_ms: Date.now()-t0, embedding_cache: c.embeddingPort.getCacheStats?.() || undefined };
    } catch (e: any) { return { status: "Error", detail: e.message }; }
  },
}) as any;

export const import_markdown_notes = tool({
  name: "import_markdown_notes",
  description: ".md ingestion with overlap + auto graph into active domain (incremental by hash)",
  inputSchema: { type: "object", properties: { targetPath: { type: "string" }, extractStructure: { type: "boolean", default: true }, emitStructure: { type: "boolean", default: true }, emitDir: { type: "string" } }, required: ["targetPath"] },
  execute: async ({ targetPath, extractStructure = true, emitStructure = true, emitDir }: any) => {
    const t0 = Date.now();
    const pResolved = path.resolve(targetPath);
    if (!fs.existsSync(pResolved)) return { error: "Path not found" };
    const ctx = resolveContext(); const d = ctx.activeDomain; ensureDomain(d, d === "global" ? "global" : "project");
    const c = getDomainContainer(d);
    const { ingestPath } = await import("@/domain/services/ingest-service.ts");
    const [res] = await ingestPath(c, { domain: d, targetPath: pResolved, mode: "notes", extractStructure, emitStructure, emitDir, projectDir: ctx.project?.dir, walkOpts: { excludeDirs: ctx.excludeDirs, excludePatterns: ctx.excludePatterns }, graphMinConfidence: typeof ctx.graphMinConfidence === "number" ? ctx.graphMinConfidence : undefined });
    c.embeddingPort.flushCache?.();
    return { status: "Success", domain: d, files_processed: res.filesProcessed, files_skipped: res.filesSkipped, blocks_indexed: res.blocksIndexed, orphans_pruned: res.orphansPruned, delete_failures: res.deleteFailures, graph: res.graph, structure: res.structurePaths, timing_ms: Date.now()-t0, embedding_cache: c.embeddingPort.getCacheStats?.() || undefined };
  },
}) as any;

export const index_local_codebase = tool({
  name: "index_local_codebase",
  description: "Indexes source code into active domain (incremental by hash)",
  inputSchema: { type: "object", properties: { repoPath: { type: "string" }, extractStructure: { type: "boolean", default: true }, emitStructure: { type: "boolean", default: true }, emitDir: { type: "string" } }, required: ["repoPath"] },
  execute: async ({ repoPath, extractStructure = true, emitStructure = true, emitDir }: any) => {
    const t0 = Date.now();
    const pAbsoluto = path.resolve(repoPath);
    if (!fs.existsSync(pAbsoluto)) return { error: "Path not found" };
    const ctx = resolveContext(); const d = ctx.activeDomain; ensureDomain(d, d === "global" ? "global" : "project");
    const c = getDomainContainer(d);
    const { ingestPath } = await import("@/domain/services/ingest-service.ts");
    const [res] = await ingestPath(c, { domain: d, targetPath: pAbsoluto, mode: "code", extractStructure, emitStructure, emitDir, projectDir: ctx.project?.dir, walkOpts: { excludeDirs: ctx.excludeDirs, excludePatterns: ctx.excludePatterns }, graphMinConfidence: typeof ctx.graphMinConfidence === "number" ? ctx.graphMinConfidence : undefined });
    c.embeddingPort.flushCache?.();
    return { status: "Success", domain: d, files_processed: res.filesProcessed, files_skipped: res.filesSkipped, blocks_indexed: res.blocksIndexed, orphans_pruned: res.orphansPruned, delete_failures: res.deleteFailures, graph: res.graph, structure: res.structurePaths, timing_ms: Date.now()-t0, embedding_cache: c.embeddingPort.getCacheStats?.() || undefined };
  },
}) as any;

export const search_semantic_codebase = tool({
  name: "search_semantic_codebase",
  description: "Semantic code search across overlay domains",
  inputSchema: { type: "object", properties: { query: { type: "string" }, limit: { type: "number", default: 4 }, minScore: { type: "number" } }, required: ["query"] },
  execute: async ({ query, limit = 4, minScore }: any) => {
    const ctx = resolveContext(); const domains = ctx.overlay.length ? ctx.overlay : [ctx.activeDomain]; const emb = getEmbedding(); const qEmb = await emb.generate(query);
    const perDomainLimit = Math.max(limit, 8);
    const all = await Promise.all(domains.map(async (d)=>{ ensureDomain(d,d==="global"?"global":"custom"); const c=getDomainContainer(d); const hits=await c.vectorPort.search(qEmb, perDomainLimit, { type: "code", minScore: typeof minScore === "number" ? minScore : undefined }); return hits.map((h:any)=>({ ...h, domain:d })); }));
    // Prefer higher score but keep per-domain diversity via stable merge
    const merged = all.flat().sort((a:any,b:any)=>(b.score||0)-(a.score||0)).slice(0, limit);
    return { context_recovered: merged.map((h: any, i: number) => ({ result_number: i + 1, file_path: h.meta?.path ?? "", relevance: `${((h.score ?? 0) * 100).toFixed(2)}%`, domain: h.domain, code_snippet: h.meta?.text ?? h.id })) };
  },
}) as any;

export const audit_and_visualize_graph = tool({
  name: "audit_and_visualize_graph",
  description: "Cleans orphan nodes + structured tree report for active domain",
  inputSchema: { type: "object", properties: {} },
  execute: async () => {
    const ctx = resolveContext(); const d = ctx.activeDomain; const c = getDomainContainer(d);
    const { relatorio, arvoreVisual } = c.graphPort.auditAndExportTree();
    const out = path.join(getDomainDir(d), "auditoria_grafo.md");
    fs.writeFileSync(out, `# Audit ${d}\n${relatorio}\n\`\`\`text\n${arvoreVisual}\n\`\`\``, "utf-8");
    return { domain: d, report: relatorio, visualization: arvoreVisual, path: out };
  },
}) as any;

export const export_visual_graph_map = tool({
  name: "export_visual_graph_map",
  description: "Exports interactive 2D HTML map for active domain",
  inputSchema: { type: "object", properties: {} },
  execute: async () => {
    const ctx = resolveContext(); const d = ctx.activeDomain; const c = getDomainContainer(d);
    const out = path.join(getDomainDir(d), "mapa_interativo.html");
    c.graphPort.exportInteractiveHtml(out);
    return { status: "Success", domain: d, path: out };
  },
}) as any;

export const reset_local_memory = tool({
  name: "reset_local_memory",
  description: "Deletes indexes for active domain (Vector + Graph) — requires confirm: true",
  inputSchema: { type: "object", properties: { confirm: { type: "boolean" } }, required: ["confirm"] },
  execute: async ({ confirm }: any) => {
    if (!confirm) return { error: "Not authorized." };
    const ctx = resolveContext(); const d = ctx.activeDomain; const c = getDomainContainer(d);
    await c.vectorPort.clear(); c.graphPort.clear();
    try { fs.unlinkSync(manifestPath(d)); } catch {}
    return { status: "Success", domain: d };
  },
}) as any;
