import { getEmbeddingModel } from "./config.ts";
import { log } from "./logger.ts";

export type RuntimePorts = {
  embeddingPort: {
    generate(text: string): Promise<number[]>;
    generateMany?(texts: string[], opts?: { batchSize?: number }): Promise<number[][]>;
    getCacheStats?(): { hits: number; misses: number; size: number } | null;
    flushCache?(): void;
  };
  vectorPort: any;
  graphPort: any;
  extractionPort: any;
  domain: string;
  context: any;
};

export type Runtime = {
  domain: string;
  context: any;
  getPorts: () => RuntimePorts;
  getOrchestrator: () => Promise<any>;
  hybridSearch: (opts: any) => Promise<any>;
  ingestPath: (ports: RuntimePorts, opts: any) => Promise<any[]>;
};

/**
 * Lazy runtime factory.
 *
 * - No @xenova/transformers / @lancedb/lancedb imports at module top-level.
 * - Heavy adapters/services are loaded only on the first tool call.
 * - Embedding adapter is shared (model load is expensive); stores are per-domain.
 */
export function createRuntime(requestedDomain?: string) {
  let resolvedDomain: string | null = null;
  let context: any = null;
  let embeddingPort: RuntimePorts["embeddingPort"] | null = null;
  let extractionPort: any = null;
  let initPromise: Promise<void> | null = null;
  const domainPorts = new Map<string, RuntimePorts>();
  const orchestrators = new Map<string, any>();

  async function ensureInit() {
    if (initPromise) return initPromise;
    initPromise = (async () => {
      const paths = await import("../config/raggai-paths.ts");
      context = paths.resolveContext();
      resolvedDomain = requestedDomain || context.activeDomain || "global";
      const model = getEmbeddingModel();
      // Dynamic imports keep MCP initialize fast and avoid loading native/model deps at startup.
      const [{ XenovaAdapter }, { DeterministicExtractionAdapter }] = await Promise.all([
        import("../adapters/outbound/transformers/xenova.adapter.ts"),
        import("../adapters/outbound/extraction/deterministic.extraction.ts"),
      ]);
      embeddingPort = new XenovaAdapter({ cache: context.embeddingCache ?? true, cacheName: "global", model }) as any;
      extractionPort = new DeterministicExtractionAdapter();
      log.info(`runtime initialized (domain=${resolvedDomain}, model=${model})`);
    })();
    // Allow retry if initialization fails.
    initPromise.catch((err) => {
      if (initPromise) {
        log.error("runtime init failed:", (err as Error)?.message || err);
        initPromise = null;
        embeddingPort = null;
        extractionPort = null;
        context = null;
        resolvedDomain = null;
      }
    });
    return initPromise;
  }

  async function getPorts(domain?: string): Promise<RuntimePorts> {
    await ensureInit();
    const d = domain || resolvedDomain || "global";
    const cached = domainPorts.get(d);
    if (cached) return cached;
    const [{ LanceDBAdapter }, { JsonGraphAdapter }, paths] = await Promise.all([
      import("../adapters/outbound/lancedb/lancedb.adapter.ts"),
      import("../adapters/outbound/graphology/json-graph.adapter.ts"),
      import("../config/raggai-paths.ts"),
    ]);
    paths.ensureDomain(d, d === "global" ? "global" : "custom");
    const ports: RuntimePorts = {
      embeddingPort: embeddingPort!,
      vectorPort: new LanceDBAdapter(embeddingPort as any, { domain: d }),
      graphPort: new JsonGraphAdapter({ domain: d }),
      extractionPort: extractionPort,
      domain: d,
      context,
    };
    domainPorts.set(d, ports);
    return ports;
  }

  async function getOrchestrator(domain?: string) {
    const ports = await getPorts(domain);
    const key = ports.domain;
    const cached = orchestrators.get(key);
    if (cached) return { orchestrator: cached, ports };
    const { HybridOrchestrator } = await import("../domain/services/hybrid-orchestrator.ts");
    const orchestrator = new HybridOrchestrator(ports.embeddingPort as any, ports.vectorPort, ports.graphPort, ports.domain);
    orchestrators.set(key, orchestrator);
    return { orchestrator, ports };
  }

  async function hybridSearch(opts: any) {
    const { hybridSearchDomains } = await import("../domain/services/hybrid-orchestrator.ts");
    await ensureInit();
    return hybridSearchDomains({
      ...opts,
      getPorts: async (domain: string) => {
        const p = await getPorts(domain);
        return { domain: p.domain, embeddingPort: p.embeddingPort, vectorPort: p.vectorPort, graphPort: p.graphPort };
      },
    });
  }

  async function ingest(ports: RuntimePorts, opts: any) {
    const { ingestPath } = await import("../domain/services/ingest-service.ts");
    return ingestPath(ports as any, opts);
  }

  return {
    get domain() { return resolvedDomain || requestedDomain || "global"; },
    get context() { return context; },
    // sync accessor only valid after init; prefer getPorts() in tool handlers.
    getPortsUnsafe: () => {
      const d = resolvedDomain || requestedDomain || "global";
      return domainPorts.get(d) || null;
    },
    getPorts,
    getOrchestrator,
    hybridSearch,
    ingestPath: ingest,
    resolveDomain: async (explicit?: string) => {
      await ensureInit();
      return explicit || resolvedDomain || "global";
    },
    getContext: async () => { await ensureInit(); return context; },
  };
}

export type LazyRuntime = ReturnType<typeof createRuntime>;
