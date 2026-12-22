import type { LazyRuntime, RuntimePorts } from "./runtime.ts";

/** Thin facade over hybrid search/orchestration services. */

export function mapScopeToType(scope?: "all" | "code" | "notes"): string | undefined {
  if (!scope || scope === "all") return undefined;
  // In vector storage: notes are stored as type "note" (ingest-service),
  // code as type "code". "general" facts (rag_save) are included in "all".
  if (scope === "notes") return "note";
  if (scope === "code") return "code";
  return undefined;
}

export async function hybridSearch(runtime: LazyRuntime, opts: {
  query: string;
  keywords?: string[];
  scope?: "all" | "code" | "notes";
  limit?: number;
  minScore?: number;
  domain?: string;
}) {
  const ctx = await runtime.getContext();
  const domains = opts.domain ? [opts.domain] : (ctx.overlay?.length ? ctx.overlay : [ctx.activeDomain]);
  return runtime.hybridSearch({
    query: opts.query,
    keywords: opts.keywords,
    domains,
    limit: typeof opts.limit === "number" ? opts.limit : (typeof ctx.searchLimit === "number" ? ctx.searchLimit : 6),
    type: mapScopeToType(opts.scope),
    minScore: typeof opts.minScore === "number" ? opts.minScore : (typeof ctx.searchMinScore === "number" ? ctx.searchMinScore : undefined),
  });
}

export async function ingest(
  runtime: LazyRuntime,
  ports: RuntimePorts,
  opts: { targetPath: string; mode?: "notes" | "code" | "auto"; force?: boolean; extractStructure?: boolean; emitStructure?: boolean; emitDir?: string; domain?: string },
) {
  const ctx = await runtime.getContext();
  const domain = opts.domain || ports.domain;
  return runtime.ingestPath(ports, {
    domain,
    targetPath: opts.targetPath,
    mode: opts.mode ?? "auto",
    force: !!opts.force,
    extractStructure: opts.extractStructure !== false,
    emitStructure: opts.emitStructure !== false,
    emitDir: opts.emitDir,
    projectDir: ctx.project?.dir,
    walkOpts: { excludeDirs: ctx.excludeDirs, excludePatterns: ctx.excludePatterns },
    graphMinConfidence: typeof ctx.graphMinConfidence === "number" ? ctx.graphMinConfidence : undefined,
  });
}
