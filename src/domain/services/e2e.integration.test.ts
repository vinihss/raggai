import { describe, expect, test } from "bun:test";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { ingestPath } from "./ingest-service";
import { hybridSearchDomains } from "./hybrid-orchestrator";
import { LanceDBAdapter } from "../../adapters/outbound/lancedb/lancedb.adapter";
import { JsonGraphAdapter } from "../../adapters/outbound/graphology/json-graph.adapter";

function tmp() { return fs.mkdtempSync(path.join(os.tmpdir(), "raggai-e2e-")); }

// deterministic tiny embedding: hashes chars into 8 dims
function embed(text: string): number[] {
  const v = new Array(8).fill(0);
  const t = text.toLowerCase();
  for (let i = 0; i < t.length; i++) v[i % 8] += (t.charCodeAt(i) % 31) / 31;
  const norm = Math.sqrt(v.reduce((a,b)=>a+b*b,0)) || 1;
  return v.map(x=>x/norm);
}

const fakeEmbedding = {
  generate: async (t: string) => embed(t),
  generateMany: async (ts: string[]) => ts.map(embed),
  getCacheStats: () => ({ hits: 0, misses: 0, size: 0 }),
  flushCache: () => {},
};

describe("e2e (real stores, mock embedding)", () => {
  test("import -> search -> graph facts", async () => {
    const home = tmp();
    const prev = process.env.RAGGAI_HOME;
    process.env.RAGGAI_HOME = home;
    try {
      const domain = "e2e";
      const domainDir = path.join(home, "domains", domain);
      fs.mkdirSync(path.join(domainDir, "vector_store"), { recursive: true });
      fs.writeFileSync(path.join(home, "domains.toml"), `\n[domains.${domain}]\nname="${domain}"\ntype="custom"\npath="${domainDir}"\n`);
      fs.writeFileSync(path.join(home, "config.toml"), `defaultDomain="${domain}"\n`);

      const repo = tmp();
      fs.writeFileSync(path.join(repo, "alpha.md"), "# Alpha\n\n- [Alpha] uses [Beta]\n\nAlpha module handles graph extraction pipeline.\n");
      fs.writeFileSync(path.join(repo, "code.ts"), "export function buildGraph() { return 'graph extraction'; }\n");

      const vectorPort = new LanceDBAdapter(fakeEmbedding as any, { domain, vectorDir: path.join(domainDir, "vector_store") });
      const graphPort = new JsonGraphAdapter({ domain, graphFile: path.join(domainDir, "graph_store.json") });
      const extractionPort = { extract: (input: any) => {
        if (input.kind === "note") return { facts: [{ subject: "Alpha", predicate: "uses", object: "Beta", confidence: 0.9, method: "rule", sourcePath: input.path, evidence: "Alpha uses Beta" }], diagnostics: { extracted: 1, rejectedLowConfidence: 0 } };
        return { facts: [{ subject: "code", predicate: "defines", object: "buildGraph", confidence: 0.8, method: "symbol", sourcePath: input.path, evidence: "export function buildGraph" }], diagnostics: { extracted: 1, rejectedLowConfidence: 0 } };
      } } as any;

      const resNotes = await ingestPath({ embeddingPort: fakeEmbedding as any, vectorPort, graphPort, extractionPort }, { domain, targetPath: repo, mode: "notes", emitStructure: false, projectDir: undefined });
      expect(resNotes[0].filesProcessed).toBe(1);
      expect(resNotes[0].blocksIndexed).toBeGreaterThan(0);

      const resCode = await ingestPath({ embeddingPort: fakeEmbedding as any, vectorPort, graphPort, extractionPort }, { domain, targetPath: repo, mode: "code", emitStructure: false, projectDir: undefined });
      expect(resCode[0].filesProcessed).toBe(1);

      const search = await hybridSearchDomains({
        query: "Alpha graph extraction pipeline",
        domains: [domain],
        limit: 5,
        getPorts: () => ({ domain, embeddingPort: fakeEmbedding as any, vectorPort, graphPort }),
      });
      expect(search.vector.length).toBeGreaterThan(0);
      // graph should surface the fact connected to the Alpha node (keyword matches node)
      expect(search.graph.some(g => g.includes("Alpha") && g.includes("Beta"))).toBe(true);

      // graph store persisted facts
      const raw = graphPort.getRaw();
      expect(raw.edges.length).toBeGreaterThanOrEqual(2);

      fs.rmSync(repo, { recursive: true, force: true });
      fs.rmSync(home, { recursive: true, force: true });
    } finally {
      if (prev === undefined) delete process.env.RAGGAI_HOME; else process.env.RAGGAI_HOME = prev;
    }
  });
});
