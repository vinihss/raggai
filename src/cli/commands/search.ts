import { resolveContext, ensureDomain } from "../../config/raggai-paths";
import { hybridSearchDomains } from "../../domain/services/hybrid-orchestrator";

function getFlag(args: string[], name: string): string | undefined {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}
function hasFlag(args: string[], name: string) { return args.includes(name); }

export async function searchCommand(sub: string | undefined, rest: string[]) {
  const args = [sub, ...rest].filter(Boolean) as string[];
  const json = hasFlag(args, "--json");
  const query = args.find(a => !a.startsWith("--") && (args.indexOf(a) === 0 || !["--domain","--domains","--limit","--keywords"].includes(args[args.indexOf(a)-1] || ""))) || args[0] || "";
  const domain = getFlag(args, "--domain");
  const domainsArg = getFlag(args, "--domains");
  const limitFlag = getFlag(args, "--limit");
  const minScoreFlag = getFlag(args, "--min-score");
  const keywordsArg = getFlag(args, "--keywords");
  if (!query) throw new Error('Usage: raggai search "query" [--domain d] [--domains a,b] [--limit N] [--min-score S] [--json]');
  const ctx = resolveContext();
  const limit = parseInt(limitFlag || String(ctx.searchLimit ?? 5), 10);
  const minScore = minScoreFlag ? parseFloat(minScoreFlag) : (typeof ctx.searchMinScore === "number" ? ctx.searchMinScore : undefined);
  const domains = domainsArg ? domainsArg.split(",").map(s=>s.trim()).filter(Boolean) : (domain ? [domain] : (ctx.overlay.length ? ctx.overlay : [ctx.activeDomain]));
  const keywords = keywordsArg ? keywordsArg.split(",").map(s=>s.trim()).filter(Boolean) : undefined;

  const { XenovaAdapter } = await import("../../adapters/outbound/transformers/xenova.adapter");
  const { LanceDBAdapter } = await import("../../adapters/outbound/lancedb/lancedb.adapter");
  const { JsonGraphAdapter } = await import("../../adapters/outbound/graphology/json-graph.adapter");
  const embPort = new XenovaAdapter({ cache: ctx.embeddingCache ?? true, cacheName: "global" });

  const result = await hybridSearchDomains({
    query,
    keywords,
    domains,
    limit,
    minScore,
    getPorts: (d: string) => {
      ensureDomain(d, d === "global" ? "global" : "custom");
      return { domain: d, embeddingPort: embPort, vectorPort: new LanceDBAdapter(embPort, { domain: d }), graphPort: new JsonGraphAdapter({ domain: d }) };
    },
  });
  embPort.flushCache?.();
  const cacheStats = embPort.getCacheStats?.() || null;
  const out = { query, domains: result.domains, vector: result.vector.map(v => ({ score: v.score, relevance: v.relevance, path: v.path, type: v.type, text: v.text, domain: v.domain })), graph: result.graph, timingMs: result.timingMs, cache: cacheStats };
  if (json) { console.log(JSON.stringify(out, null, 2)); return; }
  const cinfo = cacheStats ? `, cache hits=${cacheStats.hits} misses=${cacheStats.misses}` : "";
  console.log(`Results for: "${query}" (domains: ${out.domains.join(", ")}, ${out.timingMs}ms${cinfo})\n`);
  for (const v of out.vector) console.log(`- [${v.relevance}] (${v.domain}) ${v.path || v.type || ""}\n  ${(v.text||"").slice(0,200).replace(/\n/g," ")}\n`);
  if (out.graph.length) { console.log("Graph:"); for (const g of out.graph) console.log(`  ${g}`); }
}
