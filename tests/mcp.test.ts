import { describe, expect, test, beforeAll, afterAll } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";

type JsonRpc = { jsonrpc: "2.0"; id?: number; method?: string; params?: any; result?: any; error?: any };

function enc(msg: JsonRpc) {
  return JSON.stringify(msg) + "\n";
}

async function readLines(stream: ReadableStream<Uint8Array>, onLine: (line: string) => void) {
  const reader = stream.getReader();
  const dec = new TextDecoder();
  let buf = "";
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let idx;
    while ((idx = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, idx).replace(/\r$/, "");
      buf = buf.slice(idx + 1);
      if (line.trim()) onLine(line);
    }
  }
  if (buf.trim()) onLine(buf.trim());
}

describe("mcp server (stdio JSON-RPC)", () => {
  const tmpRoot = path.join("/tmp/opencode/mcp-core", `test-${Date.now()}-${Math.random().toString(16).slice(2)}`);
  const env = {
    ...process.env,
    RAGGAI_HOME: path.join(tmpRoot, "raggai"),
    XDG_CONFIG_HOME: path.join(tmpRoot, "xdg"),
    RAGGAI_BIN_DIR: path.join(tmpRoot, "bin"),
    // keep embedding/model resolution deterministic; no model download should happen in these tests
    RAGGAI_EMBEDDING_MODEL: "Xenova/all-MiniLM-L6-v2",
  };

  let proc: ReturnType<typeof Bun.spawn>;
  let stdoutLines: string[] = [];
  let stderrText = "";
  const responses = new Map<number, JsonRpc>();
  const notifications: JsonRpc[] = [];

  const waitForResponse = async (id: number, timeoutMs = 10000): Promise<JsonRpc> => {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const got = responses.get(id);
      if (got) return got;
      await Bun.sleep(20);
    }
    throw new Error(`timeout waiting for response id=${id}. stderr=${stderrText}`);
  };

  const send = (msg: JsonRpc) => {
    proc.stdin.write(enc(msg));
  };

  beforeAll(async () => {
    fs.mkdirSync(tmpRoot, { recursive: true });
    proc = Bun.spawn(["bun", "run", "src/mcp.ts"], {
      cwd: path.resolve(import.meta.dir, ".."),
      env,
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
    });

    // Collect stdout JSON-RPC lines.
    void readLines(proc.stdout, (line) => {
      stdoutLines.push(line);
      try {
        const msg = JSON.parse(line) as JsonRpc;
        if (typeof msg.id === "number") responses.set(msg.id, msg);
        else notifications.push(msg);
      } catch {
        // keep raw line; test will fail on non-JSON assertion
      }
    });
    // Collect stderr (logs only).
    void readLines(proc.stderr, (line) => {
      stderrText += line + "\n";
    });
  });

  afterAll(async () => {
    try {
      proc.stdin.end();
    } catch {}
    try {
      proc.kill();
    } catch {}
    await Bun.sleep(50);
  });

  test("initialize responds and advertises tool capability", async () => {
    send({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2024-11-05",
        capabilities: {},
        clientInfo: { name: "mcp-test", version: "0.0.0" },
      },
    });
    const res = await waitForResponse(1);
    expect(res.error).toBeUndefined();
    expect(res.result?.protocolVersion).toBeString();
    expect(res.result?.serverInfo?.name).toBe("raggai");
    expect(res.result?.capabilities?.tools).toBeDefined();
    // notify initialized
    send({ jsonrpc: "2.0", method: "notifications/initialized", params: {} });
  });

  test("tools/list returns the 6 MCP tools with expected schemas", async () => {
    send({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });
    const res = await waitForResponse(2);
    expect(res.error).toBeUndefined();
    const tools = res.result?.tools as any[];
    const names = tools.map((t) => t.name).sort();
    expect(names).toEqual(["rag_context", "rag_graph_inspect", "rag_ingest", "rag_reset", "rag_save", "rag_search"]);

    const byName = Object.fromEntries(tools.map((t) => [t.name, t]));

    // rag_context
    expect(byName.rag_context.inputSchema.type).toBe("object");
    expect(byName.rag_context.inputSchema.required).toContain("task");
    expect(byName.rag_context.inputSchema.required).toContain("maxTokens");
    expect(byName.rag_context.inputSchema.properties.task.type).toBe("string");
    expect(byName.rag_context.inputSchema.properties.project.type).toBe("string");
    expect(byName.rag_context.inputSchema.properties.maxTokens.type).toBe("integer");
    expect(byName.rag_context.inputSchema.properties.include.items.enum).toEqual(["decisions", "architecture", "solutions", "code"]);

    // rag_search
    expect(byName.rag_search.inputSchema.type).toBe("object");
    expect(byName.rag_search.inputSchema.required).toContain("query");
    expect(byName.rag_search.inputSchema.properties.query.type).toBe("string");
    expect(byName.rag_search.inputSchema.properties.keywords.type).toBe("array");
    expect(byName.rag_search.inputSchema.properties.scope.enum).toEqual(["all", "code", "notes"]);
    expect(byName.rag_search.inputSchema.properties.limit.type).toBe("integer");
    expect(byName.rag_search.inputSchema.properties.minScore.type).toBe("number");
    expect(byName.rag_search.inputSchema.properties.domain.type).toBe("string");

    // rag_save
    expect(byName.rag_save.inputSchema.required).toContain("rawText");
    expect(byName.rag_save.inputSchema.properties.rawText.type).toBe("string");
    expect(byName.rag_save.inputSchema.properties.entity.type).toBe("string");
    expect(byName.rag_save.inputSchema.properties.relation.type).toBe("string");
    expect(byName.rag_save.inputSchema.properties.target.type).toBe("string");
    expect(byName.rag_save.inputSchema.properties.domain.type).toBe("string");

    // rag_ingest
    expect(byName.rag_ingest.inputSchema.required).toContain("targetPath");
    expect(byName.rag_ingest.inputSchema.properties.targetPath.type).toBe("string");
    expect(byName.rag_ingest.inputSchema.properties.mode.enum).toEqual(["notes", "code", "auto"]);
    expect(byName.rag_ingest.inputSchema.properties.force.type).toBe("boolean");
    expect(byName.rag_ingest.inputSchema.properties.extractStructure.type).toBe("boolean");
    expect(byName.rag_ingest.inputSchema.properties.emitStructure.type).toBe("boolean");
    expect(byName.rag_ingest.inputSchema.properties.emitDir.type).toBe("string");
    expect(byName.rag_ingest.inputSchema.properties.domain.type).toBe("string");

    // rag_graph_inspect
    expect(byName.rag_graph_inspect.inputSchema.properties.action.enum).toEqual(["audit", "export_html"]);
    expect(byName.rag_graph_inspect.inputSchema.properties.domain.type).toBe("string");
    expect(byName.rag_graph_inspect.inputSchema.required ?? []).not.toContain("action");

    // rag_reset
    expect(byName.rag_reset.inputSchema.required).toContain("confirm");
    expect(byName.rag_reset.inputSchema.properties.confirm.type).toBe("boolean");
    expect(byName.rag_reset.inputSchema.properties.domain.type).toBe("string");
  });

  test("schema validation rejects missing required args (no heavy tool execution)", async () => {
    // missing query
    send({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "rag_search", arguments: {} } });
    const r1 = await waitForResponse(3);
    // SDK may return JSON-RPC error or tool error; either indicates validation kicked in.
    const isRpcError = !!r1.error;
    const isToolError = !!r1.result?.isError;
    expect(isRpcError || isToolError).toBe(true);

    // missing rawText
    send({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "rag_save", arguments: {} } });
    const r2 = await waitForResponse(4);
    expect(!!r2.error || !!r2.result?.isError).toBe(true);

    // missing targetPath
    send({ jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "rag_ingest", arguments: {} } });
    const r3 = await waitForResponse(5);
    expect(!!r3.error || !!r3.result?.isError).toBe(true);

    // missing confirm
    send({ jsonrpc: "2.0", id: 6, method: "tools/call", params: { name: "rag_reset", arguments: {} } });
    const r4 = await waitForResponse(6);
    expect(!!r4.error || !!r4.result?.isError).toBe(true);
  });

  test("rag_ingest returns tool error for nonexistent path without loading heavy runtime", async () => {
    send({
      jsonrpc: "2.0",
      id: 7,
      method: "tools/call",
      params: { name: "rag_ingest", arguments: { targetPath: path.join(tmpRoot, "nope", "missing") } },
    });
    const res = await waitForResponse(7);
    expect(res.error).toBeUndefined();
    expect(res.result?.isError).toBe(true);
    const payload = JSON.parse(res.result.content[0].text);
    expect(payload.error).toContain("Path not found");
  });

  test("rag_graph_inspect audit works on isolated domain (no embeddings)", async () => {
    send({
      jsonrpc: "2.0",
      id: 8,
      method: "tools/call",
      params: { name: "rag_graph_inspect", arguments: { action: "audit", domain: "test-domain" } },
    });
    const res = await waitForResponse(8, 15000);
    expect(res.error).toBeUndefined();
    expect(res.result?.isError).toBeFalsy();
    const payload = JSON.parse(res.result.content[0].text);
    expect(payload.status).toBe("ok");
    expect(payload.domain).toBe("test-domain");
    expect(payload.action).toBe("audit");
    expect(typeof payload.report).toBe("string");
    expect(fs.existsSync(payload.path)).toBe(true);
  });

  test("rag_reset refuses without confirm=true and resets when confirmed (scoped to domain)", async () => {
    send({
      jsonrpc: "2.0",
      id: 9,
      method: "tools/call",
      params: { name: "rag_reset", arguments: { confirm: false, domain: "test-domain" } },
    });
    const r1 = await waitForResponse(9);
    expect(r1.error).toBeUndefined();
    expect(r1.result?.isError).toBe(true);
    const p1 = JSON.parse(r1.result.content[0].text);
    expect(p1.status).toBe("refused");

    send({
      jsonrpc: "2.0",
      id: 10,
      method: "tools/call",
      params: { name: "rag_reset", arguments: { confirm: true, domain: "test-domain" } },
    });
    const r2 = await waitForResponse(10, 15000);
    expect(r2.error).toBeUndefined();
    expect(r2.result?.isError).toBeFalsy();
    const p2 = JSON.parse(r2.result.content[0].text);
    expect(p2.status).toBe("ok");
    expect(p2.domain).toBe("test-domain");
    expect(p2.reset.vector).toBe(true);
    expect(p2.reset.graph).toBe(true);
  });

  test("stdout contains only valid JSON-RPC messages; logs go to stderr", async () => {
    expect(stdoutLines.length).toBeGreaterThan(0);
    for (const line of stdoutLines) {
      const msg = JSON.parse(line);
      expect(msg.jsonrpc).toBe("2.0");
      // must have either id (response) or method (notification)
      expect(typeof msg.id === "number" || typeof msg.method === "string").toBe(true);
    }
    // no obvious non-protocol noise on stdout; stderr may contain logs
    expect(stderrText).toContain("[raggai]");
  });
});
