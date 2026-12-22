import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { chunkCodebase } from "../src/domain/services/text-splitter";
import { JsonGraphAdapter } from "../src/adapters/outbound/graphology/json-graph.adapter";
import { LanceDBAdapter } from "../src/adapters/outbound/lancedb/lancedb.adapter";
import { hybridSearchDomains } from "../src/domain/services/hybrid-orchestrator";
import type { EmbeddingPort } from "../src/ports/outbound/embedding.port";

function mkTmp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "raggai-hybrid-"));
}

class KeywordEmbedding implements EmbeddingPort {
  private readonly vocab = [
    "vector", "graph", "embedding", "busca", "hibrida", "portugues", "memoria",
    "lancedb", "codigo", "nota", "alpha", "beta", "arquivo", "projeto",
  ];

  async generate(text: string): Promise<number[]> {
    const t = text.toLowerCase();
    return this.vocab.map((k) => {
      const hits = t.split(k).length - 1;
      return hits > 0 ? 1 : 0;
    });
  }
}

async function hasXenova(): Promise<boolean> {
  try {
    // Only treat as available if the package can actually be imported.
    await import("@xenova/transformers");
    return true;
  } catch {
    return false;
  }
}

describe("hybrid RAG (isolated)", () => {
  let home = "";
  let prevHome: string | undefined;

  beforeEach(() => {
    prevHome = process.env.RAGGAI_HOME;
    home = mkTmp();
    process.env.RAGGAI_HOME = home;
  });

  afterEach(() => {
    if (prevHome === undefined) delete process.env.RAGGAI_HOME;
    else process.env.RAGGAI_HOME = prevHome;
    if (home) fs.rmSync(home, { recursive: true, force: true });
  });

  test("chunkCodebase chunks TS/JS/PY/GO/RS/MD with file/language metadata", () => {
    const cases: Array<{ ext: string; lang: string; content: string; marker: string }> = [
      {
        ext: "ts",
        lang: "ts",
        marker: "export function alpha",
        content: `export function alpha() {\n  const x = 1;\n  return x;\n}\n\n` +
          Array.from({ length: 30 }, (_, i) => `const a${i} = ${i};`).join("\n") +
          `\n\nexport class Beta {\n  run() {\n    return "ok";\n  }\n}\n`,
      },
      {
        ext: "js",
        lang: "js",
        marker: "function hello",
        content: `function hello() {\n  console.log("hi");\n}\n\n` +
          Array.from({ length: 25 }, (_, i) => `const j${i} = ${i};`).join("\n") +
          `\n\nexport const tail = () => 1;\n`,
      },
      {
        ext: "py",
        lang: "Python",
        marker: "def alpha",
        content: `def alpha():\n    return 1\n\n` +
          Array.from({ length: 70 }, (_, i) => `v${i} = ${i}`).join("\n") +
          `\n\ndef beta():\n    return 2\n`,
      },
      {
        ext: "go",
        lang: "go",
        marker: "func Alpha",
        content: `package main\n\nfunc Alpha() int {\n  return 1\n}\n\n` +
          Array.from({ length: 90 }, (_, i) => `var g${i} = ${i}`).join("\n") +
          `\nfunc Beta() int { return 2 }\n`,
      },
      {
        ext: "rs",
        lang: "rs",
        marker: "pub fn alpha",
        content: `pub fn alpha() -> i32 {\n  1\n}\n\n` +
          Array.from({ length: 90 }, (_, i) => `const R${i}: i32 = ${i};`).join("\n") +
          `\nfn beta() -> i32 { 2 }\n`,
      },
      {
        ext: "md",
        lang: "md",
        marker: "# Notes",
        content: `# Notes\n\n` + Array.from({ length: 60 }, (_, i) => `line ${i} sobre memoria`).join("\n"),
      },
    ];

    for (const c of cases) {
      const file = `/tmp/fake/sample.${c.ext}`;
      const chunks = chunkCodebase(c.content, file);
      expect(chunks.length).toBeGreaterThan(0);
      const joined = chunks.join("\n");
      expect(joined).toContain("[File: sample." + c.ext + "]");
      // language/format marker: md goes to Config/Static, python says Python, others keep ext
      if (c.ext === "md") expect(joined).toContain("[Config/Static]");
      else if (c.ext === "py") expect(joined).toContain("[Python]");
      else expect(joined).toContain(`[Language: ${c.lang}]`);
      expect(joined).toContain(c.marker);
    }
  });

  test("graph adapter inserts and queries facts (case-insensitive + 2-hop)", () => {
    const graphFile = path.join(home, "graph.json");
    const g = new JsonGraphAdapter({ domain: "test", graphFile });
    g.addFact("Alpha", "uses", "Beta");
    g.upsertFacts([{ subject: "Beta", predicate: "depends_on", object: "Gamma", confidence: 0.9, method: "rule", sourcePath: "/x.md", sourceHash: "h1" }]);

    const direct = g.searchConnections("alpha");
    expect(direct.some((l) => l.includes("Alpha") && l.includes("Beta"))).toBe(true);
    // 2-hop reaches Gamma
    expect(direct.some((l) => l.includes("Gamma") && l.toLowerCase().includes("2-hop"))).toBe(true);
    // persisted on disk
    expect(fs.existsSync(graphFile)).toBe(true);
  });

  test("hybrid search (PT) returns vector hits and graph facts across domain", async () => {
    const domain = "hybridpt";
    const emb = new KeywordEmbedding();
    const vector = new LanceDBAdapter(emb, { domain });
    const graph = new JsonGraphAdapter({ domain, graphFile: path.join(home, "domains", domain, "graph_store.json") });

    const text = "Memoria vetorial em portugues para busca hibrida com grafo.";
    const [vec] = await emb.generateMany ? await emb.generateMany([text]) : [await emb.generate(text)];
    await vector.save({
      id: "note-1",
      text,
      embedding: vec,
      meta: { type: "note", path: "/tmp/notas/memoria.md", fileHash: "h1" },
    });
    graph.addFact("memoria", "relaciona", "grafo");
    graph.addFact("grafo", "suporta", "busca hibrida");

    const runSearch = (getPorts: (d: string) => any) =>
      hybridSearchDomains({
        query: "como funciona a busca hibrida em portugues na memoria?",
        keywords: ["busca", "hibrida", "memoria"],
        domains: [domain],
        limit: 5,
        getPorts,
      });

    const result = await runSearch(() => ({ domain, embeddingPort: emb, vectorPort: vector, graphPort: graph }));

    expect(result.domains).toEqual([domain]);
    expect(result.vector.length).toBeGreaterThan(0);
    expect(result.vector[0].domain).toBe(domain);
    expect(result.vector[0].text.toLowerCase()).toContain("hibrida");
    expect(result.graph.some((l) => l.toLowerCase().includes("grafo"))).toBe(true);

    // Optional real-embedding smoke: only when explicitly requested, to avoid
    // model downloads in default/CI runs. Keeps the main path deterministic.
    if (process.env.RAGGAI_TEST_REAL_EMBEDDING === "1" && await hasXenova()) {
      const { XenovaAdapter } = await import("../src/adapters/outbound/transformers/xenova.adapter");
      const realEmb = new XenovaAdapter({ cache: false });
      const domain2 = "hybridpt-real";
      const vector2 = new LanceDBAdapter(realEmb, { domain: domain2 });
      const graph2 = new JsonGraphAdapter({ domain: domain2, graphFile: path.join(home, "domains", domain2, "graph_store.json") });
      const text2 = "Guia em portugues sobre memoria e busca semantica.";
      const e2 = await realEmb.generate(text2);
      await vector2.save({ id: "n2", text: text2, embedding: e2, meta: { type: "note", path: "/tmp/pt.md" } });
      graph2.addFact("memoria", "ajuda", "busca semantica");
      const r2 = await runSearch(() => ({ domain: domain2, embeddingPort: realEmb, vectorPort: vector2, graphPort: graph2 }));
      expect(r2.vector.length).toBeGreaterThan(0);
    }
  });

  test("reindexing same file is idempotent (no duplicate vectors)", async () => {
    const domain = "idem";
    const emb = new KeywordEmbedding();
    const vector = new LanceDBAdapter(emb, { domain });
    const graph = new JsonGraphAdapter({ domain, graphFile: path.join(home, "domains", domain, "graph_store.json") });

    const filePath = path.join(home, "notes", "alpha.md");
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const content = "Alpha beta memoria vetor. Conteudo estavel para reindexacao.";
    fs.writeFileSync(filePath, content, "utf-8");
    const fileHash = "hash-v1";

    const indexOnce = async () => {
      // Simulate the production import behavior: delete-by-path then insert.
      await vector.deleteByPath(filePath);
      const [e] = await emb.generateMany ? await emb.generateMany([content]) : [await emb.generate(content)];
      await vector.save({ id: "chunk-1", text: content, embedding: e, meta: { type: "note", path: filePath, fileHash } });
      graph.upsertFacts([{ subject: "alpha", predicate: "mentions", object: "memoria", confidence: 0.9, method: "rule", sourcePath: filePath, sourceHash: fileHash }]);
    };

    await indexOnce();
    await indexOnce(); // re-import same content

    // listPaths() is the supported inspection surface; the same file should not
    // appear as duplicated logical entries, and vector search should return only
    // one hit for this exact path.
    const paths = (await vector.listPaths?.()) || [];
    expect(paths.filter((p) => p === filePath).length).toBe(1);

    const q = await emb.generate(content);
    const hits = await vector.search(q, 10);
    const samePath = hits.filter((h: any) => h.meta?.path === filePath);
    expect(samePath.length).toBe(1);
    // Re-indexed record must remain searchable for the same logical file path.
    expect(String(samePath[0].meta?.path || "")).toBe(filePath);

    // graph fact also not duplicated for same source+method
    const raw = graph.getRaw();
    const alphaMentions = raw.edges.filter((e: any) => e.source === "alpha" && e.target === "memoria" && e.attributes?.relation === "mentions");
    expect(alphaMentions.length).toBe(1);
    expect(alphaMentions[0].attributes?.occurrences).toBe(1);
  });
});
