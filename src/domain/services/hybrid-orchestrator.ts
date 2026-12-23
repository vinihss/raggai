import type { RagOperationsPort } from "../../ports/inbound/rag-operations.port.ts";
import type { VectorStorePort } from "../../ports/outbound/vector-store.port.ts";
import type { GraphStorePort } from "../../ports/outbound/graph-store.port.ts";
import type { EmbeddingPort } from "../../ports/outbound/embedding.port.ts";

export interface HybridHit {
  id: string;
  score: number;
  relevance: string;
  path?: string;
  type?: string;
  text: string;
  domain: string;
  sources?: string[]; // e.g. ["vector","graph"]
}

export interface HybridSearchResult {
  vector: HybridHit[];
  graph: string[];
  domains: string[];
  timingMs: number;
}

export interface DomainPorts {
  domain: string;
  embeddingPort: EmbeddingPort;
  vectorPort: VectorStorePort;
  graphPort: GraphStorePort;
}

function clamp01(n: number) { return Math.max(0, Math.min(1, n)); }

/** Reciprocal Rank Fusion. k is the standard stabilizer (60). */
export function rrfFuse(
  rankedLists: Array<Array<{ key: string; score: number; payload: any }>>,
  opts?: { k?: number; limit?: number }
): Array<{ key: string; score: number; payload: any; sources: string[] }> {
  const k = opts?.k ?? 60;
  const limit = opts?.limit ?? 10;
  const map = new Map<string, { key: string; score: number; payload: any; sources: Set<string> }>();
  rankedLists.forEach((list, li) => {
    list.forEach((item, rank) => {
      const prev = map.get(item.key) || { key: item.key, score: 0, payload: item.payload, sources: new Set<string>() };
      prev.score += 1 / (k + rank + 1);
      // keep best payload (highest original score) but accumulate sources
      if ((item.payload?.score ?? 0) >= (prev.payload?.score ?? 0)) prev.payload = { ...prev.payload, ...item.payload };
      prev.sources.add(item.payload?._source || `list${li}`);
      map.set(item.key, prev);
    });
  });
  return [...map.values()]
    .map(v => ({ key: v.key, score: v.score, payload: v.payload, sources: [...v.sources] }))
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}

/** Extract lightweight keywords from a natural language query. */
export function extractKeywords(query: string, max = 4): string[] {
  const stop = new Set(["what","which","where","when","that","this","with","from","have","about","como","para","qual","quais","onde","quando","isso","isto","sobre","uma","um","the","and","for","are","was","were","does","did","how"]);
  const words = query
    .replace(/[^\p{L}\p{N}_./-]+/gu, " ")
    .split(/\s+/)
    .map(w => w.trim())
    .filter(w => w.length > 2 && !stop.has(w.toLowerCase()));
  // prefer longer/more specific tokens, keep order-stable uniqueness
  const uniq: string[] = [];
  for (const w of words) { if (!uniq.some(u => u.toLowerCase() === w.toLowerCase())) uniq.push(w); }
  return uniq.slice(0, max);
}

export class HybridOrchestrator implements RagOperationsPort {
  constructor(
    private embeddingPort: EmbeddingPort,
    private vectorPort: VectorStorePort,
    private graphPort: GraphStorePort,
    private domain: string = "global",
  ) {}

  /** Hybrid search over a single domain (this orchestrator's domain). */
  async consultar(query: string, keywords?: string[]): Promise<{ graph: string[]; vector: HybridHit[] }> {
    const t0 = Date.now();
    const qEmb = await this.embeddingPort.generate(query);
    const rawHits = await this.vectorPort.search(qEmb, 8);
    const vectorRank = rawHits.map((h: any, i: number) => {
      const score = typeof h.score === "number" ? clamp01(h.score) : 0;
      const payload: HybridHit = {
        id: h.id,
        score,
        relevance: `${(score * 100).toFixed(1)}%`,
        path: h.meta?.path,
        type: h.meta?.type,
        text: h.meta?.text || h.id,
        domain: this.domain,
        sources: ["vector"],
      };
      return { key: `${this.domain}::${h.meta?.path || ""}::${(h.meta?.text||h.id).slice(0,120)}`, score, payload: { ...payload, _source: "vector" } };
    });

    // --- Lexical keyword search ---
    // Extract keywords from query and score vector hits by term overlap.
    // This provides term-level retrieval complementary to semantic embedding search.
    const kws = (keywords && keywords.length ? keywords : extractKeywords(query, 4));
    const lexicalRank: Array<{ key: string; score: number; payload: any }> = [];
    // Build a simple inverted index from keywords to hit keys for this query
    const kwSet = new Set(kws.map(w => w.toLowerCase()));
    for (const v of vectorRank) {
      const hay = `${v.payload.path || ""} ${v.payload.text || ""}`.toLowerCase();
      const matches = [...kwSet].filter(k => hay.includes(k)).length;
      if (matches > 0) {
        // Score: base from vector + boost for keyword matches
        const kwBoost = Math.min(0.3, matches * 0.07);
        lexicalRank.push({ key: v.key, score: v.score + kwBoost, payload: { ...v.payload, _source: "lexical" } });
      }
    }
    // Also add any keyword matches that didn't make the top vector list (if any chunks have high keyword density)
    // Sort by score descending
    lexicalRank.sort((a, b) => b.score - a.score);
    // Keep only top few for RRF
    const lexicalFinal = lexicalRank.slice(0, 4);

    const kws2 = (keywords && keywords.length ? keywords : extractKeywords(query, 4));
    const graph: string[] = [];
    for (const kw of kws2) {
      for (const line of this.graphPort.searchConnections(kw)) graph.push(`[${this.domain}] ${line}`);
    }
    // Light graph->vector boost: if a graph hit mentions a path/name present in vector hits, bump via RRF second list
    const graphRank: Array<{ key: string; score: number; payload: any }> = [];
    for (const g of graph) {
      const m = g.match(/\[([^\]]+)\]\s*->\s*\(([^)]+)\)\s*->\s*\[([^\]]+)\]/);
      if (!m) continue;
      const needle = (m[3] || m[1] || "").toLowerCase();
      const match = vectorRank.find(v => (v.payload.path || "").toLowerCase().includes(needle) || (v.payload.text || "").toLowerCase().includes(needle));
      if (match) graphRank.push({ key: match.key, score: 0.5, payload: { ...match.payload, _source: "graph" } });
    }

    const fused = rrfFuse([vectorRank, graphRank, lexicalFinal], { limit: 6 });
    const vector: HybridHit[] = fused.length
      ? fused.map(f => ({ ...(f.payload as HybridHit), sources: f.sources.filter(s=>s!=="list0"&&s!=="list1"&&s!=="list2") }))
      : vectorRank.slice(0, 6).map(v => v.payload as HybridHit);

    void t0;
    return { graph, vector };
  }

  async memorizar(fato: string, meta?: Record<string, unknown>): Promise<void> {
    const embedding = await this.embeddingPort.generate(fato);
    await this.vectorPort.save({
      id: (meta?.id as string) || cryptoRandomId(),
      text: fato,
      embedding,
      meta: { type: "general", path: "none", ...(meta || {}) },
    });
    const entity = meta?.entity as string | undefined;
    const relation = meta?.relation as string | undefined;
    const target = meta?.target as string | undefined;
    if (entity && relation && target) {
      this.graphPort.upsertFacts([{ subject: entity, predicate: relation, object: target, confidence: 1, method: "manual", sourcePath: (meta?.path as string) || undefined }]);
    }
  }

  async importarCodebase(_path: string): Promise<void> {
    // Ingestion is handled by the import pipeline (CLI/plugin) which owns
    // manifest/walk/chunk/prune concerns. Kept for port compatibility.
    throw new Error("Use raggai import / index_local_codebase for ingestion");
  }
}

function cryptoRandomId(): string {
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { randomUUID } = require("crypto");
    return randomUUID();
  } catch {
    return `mem_${Date.now()}_${Math.random().toString(16).slice(2)}`;
  }
}

/**
 * Multi-domain hybrid search (overlay). This is the main entry point used by
 * plugin/CLI/API. It fuses per-domain vector rankings with RRF and aggregates
 * graph facts.
 */
export async function hybridSearchDomains(opts: {
  query: string;
  keywords?: string[];
  domains: string[];
  limit?: number;
  type?: string;
  minScore?: number;
  getPorts: (domain: string) => DomainPorts | Promise<DomainPorts>;
}): Promise<HybridSearchResult> {
  const t0 = Date.now();
  const limit = Math.max(1, opts.limit ?? 6);
  const perDomainLimit = Math.max(limit, 4);
  const kws = (opts.keywords && opts.keywords.length ? opts.keywords : extractKeywords(opts.query, 4));

  const perDomain = await Promise.all(opts.domains.map(async (domain) => {
    const ports = await opts.getPorts(domain);
    const qEmb = await ports.embeddingPort.generate(opts.query);
    const rawHits = await ports.vectorPort.search(qEmb, perDomainLimit, { type: opts.type, minScore: opts.minScore });
    const vectorRank = rawHits.map((h: any) => {
      const score = typeof h.score === "number" ? clamp01(h.score) : 0;
      const payload: HybridHit = {
        id: h.id,
        score,
        relevance: `${(score * 100).toFixed(1)}%`,
        path: h.meta?.path,
        type: h.meta?.type,
        text: h.meta?.text || h.id,
        domain,
        sources: ["vector"],
      };
      const key = `${domain}::${h.meta?.path || ""}::${(h.meta?.text || h.id).slice(0, 120)}`;
      return { key, score, payload: { ...payload, _source: "vector" } };
    });

    const graph: string[] = [];
    const graphRank: Array<{ key: string; score: number; payload: any }> = [];
    for (const kw of kws) {
      const lines = ports.graphPort.searchConnections(kw);
      for (const line of lines) {
        const tagged = `[${domain}] ${line}`;
        graph.push(tagged);
        // boost vector items that correspond to a graph entity mention
        const m = line.match(/\[([^\]]+)\]\s*->\s*\(([^)]+)\)\s*->\s*\[([^\]]+)\]/);
        if (!m) continue;
        const confMatch = line.match(/conf=([0-9.]+)/);
        const conf = confMatch ? Math.max(0, Math.min(1, parseFloat(confMatch[1]))) : 0.8;
        const entities = [m[1], m[3]].map(s => s.toLowerCase());
        for (const v of vectorRank) {
          const hay = `${v.payload.path || ""} ${v.payload.text || ""}`.toLowerCase();
          const matches = entities.filter(e => e.length > 2 && hay.includes(e)).length;
          if (matches > 0) {
            graphRank.push({ key: v.key, score: 0.25 + (0.2 * conf) + Math.min(0.15, matches * 0.05), payload: { ...v.payload, _source: "graph" } });
          }
        }
      }
    }

    return { domain, vectorRank, graph, graphRank };
  }));

  const fused = rrfFuse(
    [
      ...perDomain.map(d => d.vectorRank),
      ...perDomain.map(d => d.graphRank),
    ],
    { limit }
  );

  const vector: HybridHit[] = fused.length
    ? fused.map(f => ({ ...(f.payload as HybridHit), sources: (f.sources || []).filter((s: string) => s === "vector" || s === "graph") }))
    : perDomain.flatMap(d => d.vectorRank).sort((a, b) => b.score - a.score).slice(0, limit).map(v => v.payload as HybridHit);

  // de-dupe graph lines preserving order
  const seen = new Set<string>();
  const graph: string[] = [];
  for (const line of perDomain.flatMap(d => d.graph)) { if (!seen.has(line)) { seen.add(line); graph.push(line); } }

  return { vector, graph, domains: opts.domains, timingMs: Date.now() - t0 };
}
