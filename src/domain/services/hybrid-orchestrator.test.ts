import { describe, expect, test } from "bun:test";
import { extractKeywords, hybridSearchDomains, rrfFuse } from "./hybrid-orchestrator";
import type { DomainPorts } from "./hybrid-orchestrator";

describe("extractKeywords", () => {
  test("extracts meaningful tokens and drops stopwords", () => {
    const kws = extractKeywords("How does the graph extraction pipeline work?");
    expect(kws).toContain("graph");
    expect(kws).toContain("extraction");
    expect(kws).toContain("pipeline");
    expect(kws).not.toContain("how");
    expect(kws.length).toBeLessThanOrEqual(4);
  });

  test("dedupes case-insensitively", () => {
    const kws = extractKeywords("Graph graph GRAPH pipeline");
    expect(kws.filter(k => k.toLowerCase() === "graph").length).toBe(1);
  });
});

describe("rrfFuse", () => {
  test("fuses two ranked lists preferring consensus", () => {
    const a = [
      { key: "p1", score: 0.9, payload: { path: "a.ts", score: 0.9, _source: "vector" } },
      { key: "p2", score: 0.8, payload: { path: "b.ts", score: 0.8, _source: "vector" } },
    ];
    const b = [
      { key: "p2", score: 0.5, payload: { path: "b.ts", score: 0.5, _source: "graph" } },
      { key: "p3", score: 0.4, payload: { path: "c.ts", score: 0.4, _source: "graph" } },
    ];
    const fused = rrfFuse([a, b], { limit: 3 });
    expect(fused[0].key).toBe("p2"); // appears in both
    expect(fused.map(x => x.key)).toContain("p1");
    expect(fused.length).toBe(3);
  });
});

describe("hybridSearchDomains", () => {
  test("merges vector hits across domains and includes graph facts", async () => {
    const fakeEmbed = {
      generate: async (_t: string) => [1, 0, 0],
      generateMany: async (ts: string[]) => ts.map(() => [1, 0, 0]),
    };
    const mkPorts = (domain: string): DomainPorts => ({
      domain,
      embeddingPort: fakeEmbed as any,
      vectorPort: {
        save: async () => {},
        search: async (_q: number[], _k?: number) => domain === "raggai"
          ? [{ id: "1", score: 0.9, meta: { path: "/repo/src/a.ts", type: "code", text: "graph extraction pipeline" } }]
          : [{ id: "2", score: 0.8, meta: { path: "/repo/README.md", type: "note", text: "pipeline docs" } }],
        clear: async () => {},
      } as any,
      graphPort: {
        searchConnections: (kw: string) => kw.toLowerCase() === "graph" ? ["Structured fact: [graph] -> (depends_on) -> [graph-analytics]"] : [],
        upsertFacts: () => ({ upserted: 0, created: 0, merged: 0 }),
        removeFactsBySource: () => ({ removedEdges: 0, removedNodes: 0 }),
        addFact: () => {},
        auditAndExportTree: () => ({ relatorio: "", arvoreVisual: "" }),
        exportInteractiveHtml: () => {},
        clear: () => {},
        getRaw: () => ({ nodes: [], edges: [] }),
      } as any,
    });

    const res = await hybridSearchDomains({
      query: "graph extraction pipeline",
      domains: ["raggai", "global"],
      limit: 5,
      getPorts: (d) => mkPorts(d),
    });

    expect(res.domains).toEqual(["raggai", "global"]);
    expect(res.vector.length).toBeGreaterThan(0);
    expect(res.vector[0].domain).toBe("raggai"); // higher score
    expect(res.graph.some(g => g.includes("depends_on"))).toBe(true);
    expect(res.graph.some(g => g.startsWith("[raggai]"))).toBe(true);
    expect(res.timingMs).toBeGreaterThanOrEqual(0);
  });
});
