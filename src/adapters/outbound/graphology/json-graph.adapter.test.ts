import { describe, expect, test } from "bun:test";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { JsonGraphAdapter } from "./json-graph.adapter";

function tmpGraph() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "raggai-graph-"));
  return { dir, file: path.join(dir, "graph.json") };
}

describe("JsonGraphAdapter", () => {
  test("searchConnections resolves case-insensitively", () => {
    const { dir, file } = tmpGraph();
    const g = new JsonGraphAdapter({ domain: "test", graphFile: file });
    g.addFact("HybridOrchestrator", "uses", "LanceDB");
    const res = g.searchConnections("hybridorchestrator");
    expect(res.length).toBe(1);
    expect(res[0]).toContain("LanceDB");
    fs.rmSync(dir, { recursive: true, force: true });
  });

  test("searchConnections finds nodes by bounded contains match", () => {
    const { dir, file } = tmpGraph();
    const g = new JsonGraphAdapter({ domain: "test", graphFile: file });
    g.addFact("graph-extraction", "depends_on", "predicate-vocab");
    const res = g.searchConnections("extraction");
    expect(res.some(l => l.includes("graph-extraction"))).toBe(true);
    expect(res.some(l => l.includes("predicate-vocab"))).toBe(true);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  test("searchConnections includes bounded 2-hop context", () => {
    const { dir, file } = tmpGraph();
    const g = new JsonGraphAdapter({ domain: "test", graphFile: file });
    g.addFact("Alpha", "uses", "Beta");
    g.addFact("Beta", "depends_on", "Gamma");
    const res = g.searchConnections("Alpha");
    expect(res.some(l => l.includes("Alpha") && l.includes("Beta"))).toBe(true);
    expect(res.some(l => l.includes("Beta") && l.includes("Gamma"))).toBe(true); // 2-hop
    fs.rmSync(dir, { recursive: true, force: true });
  });

  test("upsertFacts dedupes same source/method and keeps provenance", () => {
    const { dir, file } = tmpGraph();
    const g = new JsonGraphAdapter({ domain: "test", graphFile: file });
    g.upsertFacts([{ subject: "A", predicate: "uses", object: "B", confidence: 0.8, method: "rule", sourcePath: "/x.md", sourceHash: "h1", evidence: "e1" }]);
    g.upsertFacts([{ subject: "A", predicate: "uses", object: "B", confidence: 0.9, method: "rule", sourcePath: "/x.md", sourceHash: "h1", evidence: "e2" }]);
    const raw = g.getRaw();
    expect(raw.edges.length).toBe(1);
    const attrs: any = raw.edges[0].attributes;
    expect(attrs.occurrences).toBe(1); // same source+method => refreshed
    expect(attrs.confidence).toBe(0.9);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
