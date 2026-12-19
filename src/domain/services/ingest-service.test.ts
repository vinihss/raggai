import { describe, expect, test } from "bun:test";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { ingestPath } from "./ingest-service";

function mkTmp() { return fs.mkdtempSync(path.join(os.tmpdir(), "raggai-ingest-")); }

describe("ingestPath (notes)", () => {
  test("indexes markdown and is incremental by hash", async () => {
    const dir = mkTmp();
    const note = path.join(dir, "note.md");
    fs.writeFileSync(note, "# Title\n\n- [A] uses [B]\n");
    const saved: any[] = [];
    const upserts: any[] = [];
    const ports: any = {
      embeddingPort: { generate: async () => [0.1, 0.2], generateMany: async (ts: string[]) => ts.map(() => [0.1, 0.2]), getCacheStats: () => ({ hits:0, misses:1, size:1 }), flushCache: () => {} },
      vectorPort: { save: async (r: any) => { saved.push(r); }, search: async () => [], clear: async () => {}, deleteByPath: async () => ({ deleted: true }) },
      graphPort: { upsertFacts: (facts: any[]) => { upserts.push(...facts); return { upserted: facts.length, created: facts.length, merged: 0 }; }, removeFactsBySource: () => ({ removedEdges: 0, removedNodes: 0 }), searchConnections: () => [], addFact: () => {}, auditAndExportTree: () => ({relatorio:"", arvoreVisual:""}), exportInteractiveHtml: () => {}, clear: () => {}, getRaw: () => ({nodes:[],edges:[]}) },
      extractionPort: { extract: () => ({ facts: [{ subject: "A", predicate: "uses", object: "B", confidence: 0.9, method: "rule", sourcePath: note, evidence: "- [A] uses [B]" }], diagnostics: { extracted: 1, rejectedLowConfidence: 0 } }) },
    };

    // point manifest into temp domain dir by faking getDomainDir via env? easier: set RAGGAI_HOME and ensure domain
    const home = mkTmp();
    process.env.RAGGAI_HOME = home;
    // ensure domain dir
    const domainDir = path.join(home, "domains", "testd");
    fs.mkdirSync(path.join(domainDir, "vector_store"), { recursive: true });
    fs.writeFileSync(path.join(home, "domains.toml"), `\n[domains.testd]\nname="testd"\ntype="custom"\npath="${domainDir}"\n`);
    fs.writeFileSync(path.join(home, "config.toml"), `defaultDomain="testd"\n`);

    const r1 = await ingestPath(ports, { domain: "testd", targetPath: dir, mode: "notes", emitStructure: false, noGraph: false, projectDir: undefined });
    expect(r1[0].filesProcessed).toBe(1);
    expect(r1[0].blocksIndexed).toBeGreaterThan(0);
    expect(saved.length).toBeGreaterThan(0);
    expect(upserts.length).toBe(1);

    const savedCount = saved.length;
    const r2 = await ingestPath(ports, { domain: "testd", targetPath: dir, mode: "notes", emitStructure: false, noGraph: false });
    expect(r2[0].filesSkipped).toBe(1);
    expect(r2[0].filesProcessed).toBe(0);
    expect(saved.length).toBe(savedCount); // no reindex

    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(home, { recursive: true, force: true });
    delete process.env.RAGGAI_HOME;
  });
});
