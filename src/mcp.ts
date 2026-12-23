import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import * as z from "zod/v4";
import * as fs from "node:fs";
import * as path from "node:path";
import * as crypto from "node:crypto";

import { applyDataDirAlias, getEmbeddingModel, DEFAULT_EMBEDDING_MODEL, MCP_SERVER_NAME, MCP_SERVER_VERSION } from "./core/config.ts";
import { log } from "./core/logger.ts";
import { createRuntime } from "./core/runtime.ts";
import { hybridSearch, mapScopeToType } from "./core/hybrid.ts";

// Bootstrap: alias RAGGAI_DATA_DIR -> RAGGAI_HOME (only when RAGGAI_HOME unset).
applyDataDirAlias();

const runtime = createRuntime();

const server = new McpServer(
  { name: MCP_SERVER_NAME, version: MCP_SERVER_VERSION },
  {
    capabilities: { tools: {} },
    instructions: [
      "raggai local hybrid RAG (vector + graph).",
      "Tools: rag_search (hybrid search), rag_save (memorize fact/text), rag_ingest (index notes/code), rag_graph_inspect (audit or export html), rag_reset (delete domain indexes; confirm=true required).",
      "Prefer rag_search before answering questions about indexed code/notes. Keep responses compact.",
    ].join(" "),
  },
);

function textResult(data: unknown, isError = false) {
  const text = typeof data === "string" ? data : JSON.stringify(data);
  return { content: [{ type: "text" as const, text }], ...(isError ? { isError: true } : {}) };
}

function errResult(tool: string, err: unknown) {
  const message = err instanceof Error ? err.message : String(err);
  log.error(`${tool} failed:`, message);
  return textResult({ error: message, tool }, true);
}

// ---------------------------------------------------------------------------
// rag_search
// ---------------------------------------------------------------------------
server.registerTool(
  "rag_search",
  {
    description: "Hybrid search over indexed notes/code (vector + graph) with optional domain/scope filters.",
    inputSchema: {
      query: z.string().min(1).describe("Search query"),
      keywords: z.array(z.string().min(1)).optional().describe("Optional graph keywords"),
      scope: z.enum(["all", "code", "notes"]).optional().describe("Filter: all|code|notes"),
      limit: z.number().int().positive().max(50).optional().describe("Max results"),
      minScore: z.number().min(0).max(1).optional().describe("Minimum vector score"),
      domain: z.string().min(1).optional().describe("Domain to search (defaults to active/overlay context)"),
    },
  },
  async ({ query, keywords, scope, limit, minScore, domain }) => {
    try {
      const result = await hybridSearch(runtime, { query, keywords, scope, limit, minScore, domain });
      // Compact payload for token economy.
      return textResult({
        query,
        scope: scope ?? "all",
        domains: result.domains,
        timing_ms: result.timingMs,
        vector: (result.vector || []).map((h: any) => ({
          domain: h.domain,
          type: h.type || null,
          path: h.path || null,
          score: typeof h.score === "number" ? Number(h.score.toFixed(4)) : h.score,
          relevance: h.relevance,
          sources: h.sources || [],
          text: h.text,
        })),
        graph: (result.graph || []).slice(0, 40),
      });
    } catch (err) {
      return errResult("rag_search", err);
    }
  },
);

// ---------------------------------------------------------------------------
// rag_context
// ---------------------------------------------------------------------------
server.registerTool(
  "rag_context",
  {
    description: "Assembles organized context for a task from the domain knowledge base.",
    inputSchema: {
      task: z.string().min(1).describe("Description of the task/context needed"),
      project: z.string().min(1).optional().describe("Project name (optional, filters by domain)"),
      maxTokens: z.number().int().positive().describe("Maximum tokens for the context"),
      include: z.array(z.enum(["decisions", "architecture", "solutions", "code"])).optional().describe("What types to include"),
    },
  },
  async ({ task, project, maxTokens, include }) => {
    try {
      const ctx = await runtime.getContext();
      const domains = project ? [project] : (ctx.overlay?.length ? ctx.overlay : [ctx.activeDomain]);
      
      // Run hybrid search for the task
      const searchResult = await hybridSearch(runtime, {
        query: task,
        scope: "all",
        domains,
        limit: 8,
      });
      
      // Categorize results
      const decisions: any[] = [];
      const architecture: any[] = [];
      const solutions: any[] = [];
      const code: any[] = [];
      let totalTokens = 0;
      
      // Process vector results
      for (const hit of searchResult.vector || []) {
        const path = hit.path || "";
        const type = hit.type || "general";
        
        // Estimate tokens (rough: 4 chars per token)
        const tokenEst = Math.max(1, Math.ceil(hit.text.length / 4));
        totalTokens += tokenEst;
        
        if (totalTokens > (maxTokens || 9999)) break;
        
        // Categorize based on path and type
        const lowerPath = path.toLowerCase();
        if (include && !include.includes("code") && type === "code") continue;
        if (include && !include.includes("decisions") && lowerPath.includes("decision")) {
          decisions.push(hit);
          continue;
        }
        if (include && !include.includes("architecture") && (lowerPath.includes("arch") || lowerPath.includes("layer"))) {
          architecture.push(hit);
          continue;
        }
        if (include && !include.includes("solutions") && lowerPath.includes("solution")) {
          solutions.push(hit);
          continue;
        }
        if (include && !include.includes("code") && type === "code") {
          code.push(hit);
          continue;
        }
        // Default: add to appropriate category
        if (type === "code" || path.endsWith(".ts") || path.endsWith(".js")) {
          code.push(hit);
        } else if (lowerPath.includes("decision")) {
          decisions.push(hit);
        } else if (lowerPath.includes("arch")) {
          architecture.push(hit);
        } else {
          solutions.push(hit);
        }
      }
      
      // Build context string from selected results
      const contextLines: string[] = [];
      const addResult = (hit: any, category: string) => {
        const tokenEst = Math.max(1, Math.ceil(hit.text.length / 4));
        if (totalTokens + tokenEst > (maxTokens || 9999)) return;
        totalTokens += tokenEst;
        contextLines.push(`# ${category}`);
        contextLines.push(`**Path**: ${hit.path || "unknown"}`);
        contextLines.push(`**Score**: ${typeof hit.score === "number" ? hit.score.toFixed(4) : "N/A"}`);
        contextLines.push(`**Text**: ${hit.text.substring(0, 300)}${hit.text.length > 300 ? "..." : ""}`);
        contextLines.push("");
      };
      
      if (decisions.length > 0) {
        addResult(decisions[0], "Decisions");
        for (let i = 1; i < Math.min(decisions.length, 3); i++) {
          addResult(decisions[i], "Decisions (additional)");
        }
      }
      if (architecture.length > 0) {
        addResult(architecture[0], "Architecture");
        for (let i = 1; i < Math.min(architecture.length, 3); i++) {
          addResult(architecture[i], "Architecture (additional)");
        }
      }
      if (solutions.length > 0) {
        addResult(solutions[0], "Solutions");
        for (let i = 1; i < Math.min(solutions.length, 3); i++) {
          addResult(solutions[i], "Solutions (additional)");
        }
      }
      if (code.length > 0) {
        addResult(code[0], "Code");
        for (let i = 1; i < Math.min(code.length, 3); i++) {
          addResult(code[i], "Code (additional)");
        }
      }
      
      const context = contextLines.join("\n");
      
      return textResult({
        task,
        project: project || ctx.activeDomain || "global",
        context,
        sources: (searchResult.vector || []).map((h: any) => ({
          path: h.path,
          score: h.score,
        })),
        decisions: decisions.slice(0, 3),
        architecture: architecture.slice(0, 3),
        solutions: solutions.slice(0, 3),
        code: code.slice(0, 3),
        tokenUsage: {
          estimated: totalTokens,
          limit: maxTokens,
        },
        timing_ms: searchResult.timingMs,
      });
    } catch (err) {
      return errResult("rag_context", err);
    }
  },
);

// ---------------------------------------------------------------------------
// rag_save
// ---------------------------------------------------------------------------
server.registerTool(
  "rag_save",
  {
    description: "Save a fact/text into the domain memory (vector + optional graph edge).",
    inputSchema: {
      rawText: z.string().min(1).describe("Text to memorize"),
      entity: z.string().min(1).optional().describe("Graph subject/entity"),
      relation: z.string().min(1).optional().describe("Graph predicate/relation"),
      target: z.string().min(1).optional().describe("Graph object/target"),
      domain: z.string().min(1).optional().describe("Target domain (defaults to active domain)"),
    },
  },
  async ({ rawText, entity, relation, target, domain }) => {
    try {
      const t0 = Date.now();
      const ctx = await runtime.getContext();
      const d = domain || ctx.activeDomain || "global";
      const paths = await import("./config/raggai-paths.ts");
      paths.ensureDomain(d, d === "global" ? "global" : "custom");
      // Use orchestrator.memorizar (saves vector + upserts graph fact when entity/relation/target provided).
      const { orchestrator, ports } = await runtime.getOrchestrator(d);
      await orchestrator.memorizar(rawText, { entity, relation, target });
      ports.embeddingPort.flushCache?.();
      return textResult({
        status: "ok",
        domain: d,
        saved: { vector: true, graph: !!(entity && relation && target) },
        timing_ms: Date.now() - t0,
        embedding_cache: ports.embeddingPort.getCacheStats?.() || undefined,
      });
    } catch (err) {
      return errResult("rag_save", err);
    }
  },
);

// ---------------------------------------------------------------------------
// rag_ingest
// ---------------------------------------------------------------------------
server.registerTool(
  "rag_ingest",
  {
    description: "Ingest notes/code from a path into the domain (incremental by hash; respects context exclusions).",
    inputSchema: {
      targetPath: z.string().min(1).describe("File or directory to ingest"),
      mode: z.enum(["notes", "code", "auto"]).optional().describe("Ingestion mode (default: auto)"),
      force: z.boolean().optional().describe("Force re-ingest even if unchanged"),
      extractStructure: z.boolean().optional().describe("Extract graph structure (default: true)"),
      emitStructure: z.boolean().optional().describe("Emit structure docs (default: true)"),
      emitDir: z.string().min(1).optional().describe("Directory for emitted structure docs"),
      domain: z.string().min(1).optional().describe("Target domain (defaults to active domain)"),
    },
  },
  async ({ targetPath, mode, force, extractStructure, emitStructure, emitDir, domain }) => {
    try {
      const t0 = Date.now();
      const pResolved = path.resolve(targetPath);
      if (!fs.existsSync(pResolved)) {
        return textResult({ error: `Path not found: ${pResolved}`, tool: "rag_ingest" }, true);
      }
      const ctx = await runtime.getContext();
      const d = domain || ctx.activeDomain || "global";
      const paths = await import("./config/raggai-paths.ts");
      paths.ensureDomain(d, d === "global" ? "global" : "custom");
      const ports = await runtime.getPorts(d);
      const results = await runtime.ingestPath(ports, {
        domain: d,
        targetPath: pResolved,
        mode: mode ?? "auto",
        force: !!force,
        extractStructure: extractStructure !== false,
        emitStructure: emitStructure !== false,
        emitDir,
        projectDir: ctx.project?.dir,
        walkOpts: { excludeDirs: ctx.excludeDirs, excludePatterns: ctx.excludePatterns },
        graphMinConfidence: typeof ctx.graphMinConfidence === "number" ? ctx.graphMinConfidence : undefined,
      });
      ports.embeddingPort.flushCache?.();
      return textResult({
        status: "ok",
        domain: d,
        targetPath: pResolved,
        mode: mode ?? "auto",
        results: (results || []).map((r: any) => ({
          mode: r.mode,
          filesSeen: r.filesSeen,
          filesProcessed: r.filesProcessed,
          filesSkipped: r.filesSkipped,
          blocksIndexed: r.blocksIndexed,
          orphansPruned: r.orphansPruned,
          deleteFailures: r.deleteFailures,
          failedFiles: r.failedFiles,
          graph: r.graph,
          structurePaths: r.structurePaths,
          timingMs: r.timingMs,
        })),
        timing_ms: Date.now() - t0,
        embedding_cache: ports.embeddingPort.getCacheStats?.() || undefined,
      });
    } catch (err) {
      return errResult("rag_ingest", err);
    }
  },
);

// ---------------------------------------------------------------------------
// rag_graph_inspect
// ---------------------------------------------------------------------------
server.registerTool(
  "rag_graph_inspect",
  {
    description: "Inspect the knowledge graph for a domain: audit report or export interactive HTML.",
    inputSchema: {
      action: z.enum(["audit", "export_html"]).optional().describe("Action (default: audit)"),
      domain: z.string().min(1).optional().describe("Target domain (defaults to active domain)"),
    },
  },
  async ({ action, domain }) => {
    try {
      const ctx = await runtime.getContext();
      const d = domain || ctx.activeDomain || "global";
      const ports = await runtime.getPorts(d);
      const act = action ?? "audit";
      if (act === "export_html") {
        const out = path.join((await import("./config/raggai-paths.ts")).getDomainDir(d), "mapa_interativo.html");
        ports.graphPort.exportInteractiveHtml(out);
        return textResult({ status: "ok", domain: d, action: act, path: out });
      }
      const { relatorio, arvoreVisual } = ports.graphPort.auditAndExportTree();
      const paths = await import("./config/raggai-paths.ts");
      const out = path.join(paths.getDomainDir(d), "auditoria_grafo.md");
      fs.mkdirSync(path.dirname(out), { recursive: true });
      fs.writeFileSync(out, `# Audit ${d}\n${relatorio}\n\`\`\`text\n${arvoreVisual}\n\`\`\``, "utf-8");
      return textResult({ status: "ok", domain: d, action: act, report: relatorio, tree: arvoreVisual, path: out });
    } catch (err) {
      return errResult("rag_graph_inspect", err);
    }
  },
);

// ---------------------------------------------------------------------------
// rag_reset
// ---------------------------------------------------------------------------
server.registerTool(
  "rag_reset",
  {
    description: "Delete vector + graph indexes for a domain. Requires confirm=true. Scoped to the requested/active domain only.",
    inputSchema: {
      confirm: z.boolean().describe("Must be true to execute reset"),
      domain: z.string().min(1).optional().describe("Target domain (defaults to active domain)"),
    },
  },
  async ({ confirm, domain }) => {
    try {
      if (confirm !== true) {
        return textResult({ status: "refused", error: "confirm must be true to reset a domain", domain: domain ?? null }, true);
      }
      const ctx = await runtime.getContext();
      const d = domain || ctx.activeDomain || "global";
      const ports = await runtime.getPorts(d);
      await ports.vectorPort.clear();
      ports.graphPort.clear();
      // Also remove manifest for the domain (same behavior as plugin reset).
      const paths = await import("./config/raggai-paths.ts");
      const manifest = path.join(paths.getDomainDir(d), "index-manifest.json");
      try { fs.unlinkSync(manifest); } catch {}
      return textResult({ status: "ok", domain: d, reset: { vector: true, graph: true, manifestRemoved: !fs.existsSync(manifest) } });
    } catch (err) {
      return errResult("rag_reset", err);
    }
  },
);

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  log.info(`MCP server started (model=${getEmbeddingModel() || DEFAULT_EMBEDDING_MODEL})`);
}

main().catch((err) => {
  log.error("Fatal MCP startup error:", err instanceof Error ? err.message : String(err));
  process.exit(1);
});
