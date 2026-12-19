import * as fs from "fs";
import * as path from "path";
import * as crypto from "crypto";
import * as lancedb from "@lancedb/lancedb";
import { listVersions, addSnapshot, resetToSnapshot } from "../../../config/versions";
import {
  resolveContext,
  getVectorDir,
  getGraphFile,
  getDomainDir,
  getRaggaiHome,
  loadDomainsRegistry,
  ensureDomain,
} from "../../../config/raggai-paths";

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".map": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
};

export interface WebServerOptions {
  port?: number;
  hostname?: string;
  /** Directory with the built UI (vite `dist`). When set, it is served on the same port. */
  uiDir?: string | null;
  /** Injected for tests: container factory. */
  containerFactory?: (domain: string) => Promise<any>;
}

export interface WebServerHandle {
  server: ReturnType<typeof Bun.serve>;
  port: number;
  url: string;
  stop: () => void;
}

function readGraphRaw(domain?: string) {
  const ctx = resolveContext();
  const d = domain || ctx.activeDomain || "global";
  const file = getGraphFile(d);
  if (!fs.existsSync(file)) return { nodes: [], edges: [] };
  try { return JSON.parse(fs.readFileSync(file, "utf-8")); } catch { return { nodes: [], edges: [] }; }
}

async function listVectorRecords(domain?: string, limit = 50, offset = 0, type?: string, q?: string) {
  try {
    const ctx = resolveContext();
    const d = domain || ctx.activeDomain || "global";
    const dir = getVectorDir(d);
    if (!fs.existsSync(dir)) return { records: [], total: 0, domain: d, limit, offset, filter: { type: type ?? null, q: q ?? null } };
    const db = await lancedb.connect(dir);
    const table = await db.openTable("memoria_vetorial");
    const esc = (s: string) => s.replace(/'/g, "''");
    const clauses: string[] = [];
    if (type) clauses.push(`type = '${esc(type)}'`);
    if (q) clauses.push(`text LIKE '%${esc(q)}%'`);
    const where = clauses.length ? clauses.join(" AND ") : undefined;
    let total: number | null = null;
    try {
      total = where ? await (table as any).countRows(where) : await (table as any).countRows();
    } catch {
      try {
        if (where) {
          // Fallback: count matching ids in JS (bounded to 100k rows).
          const ids = await (table as any).query().select(["text"]).where(where).limit(100000).toArray();
          total = ids.length;
        } else {
          total = await (table as any).countRows();
        }
      } catch { total = null; }
    }
    let query = (table as any).query().select(["text", "type", "path"]);
    if (where) query = query.where(where);
    const rows = await query.offset(offset).limit(limit).toArray();
    const records = rows.map((r: any, i: number) => ({
      idx: offset + i + 1,
      text: r.text || "",
      type: r.type || "unknown",
      path: r.path || "",
    }));
    return { records, total, limit, offset, domain: d, filter: { type: type ?? null, q: q ?? null } };
  } catch (e: any) {
    return { records: [], total: null, error: e?.message || String(e), domain, limit, offset };
  }
}

async function getDomainStats(domain: string) {
  const g = readGraphRaw(domain);
  let vectorCount: number | null = null;
  let vectorStoreExists = false;
  try {
    const dir = getVectorDir(domain);
    vectorStoreExists = fs.existsSync(dir);
    if (vectorStoreExists) {
      const db = await lancedb.connect(dir);
      const table = await db.openTable("memoria_vetorial");
      if (typeof (table as any).countRows === "function") vectorCount = await (table as any).countRows();
      else if (typeof (table as any).count_rows === "function") vectorCount = await (table as any).count_rows();
    }
  } catch {}
  return {
    domain,
    vectorStoreExists,
    vectorCount,
    graph: { nodes: (g.nodes||[]).length, edges: (g.edges||[]).length },
  };
}

function readManifest(domain: string): Record<string, string> {
  try {
    return JSON.parse(fs.readFileSync(path.join(getDomainDir(domain), "index-manifest.json"), "utf-8"));
  } catch {
    return {};
  }
}

function fileType(p: string): string {
  const ext = path.extname(p).toLowerCase();
  if (ext === ".md" || ext === ".mdx" || ext === ".markdown") return "note";
  return "code";
}

async function vectorDistinctPaths(domain: string): Promise<string[]> {
  try {
    const dir = getVectorDir(domain);
    if (!fs.existsSync(dir)) return [];
    const db = await lancedb.connect(dir);
    const table = await db.openTable("memoria_vetorial");
    const rows = await (table as any).query().select(["path"]).limit(100000).toArray();
    const set = new Set<string>();
    for (const r of rows || []) {
      const pp = r?.path;
      if (typeof pp === "string" && pp && pp !== "none") set.add(pp);
    }
    return [...set];
  } catch {
    return [];
  }
}

async function collectDomainFiles(domain: string) {
  const manifest = readManifest(domain);
  const merged = new Set<string>(Object.keys(manifest));
  const vpaths = await vectorDistinctPaths(domain);
  for (const p of vpaths) merged.add(p);
  const files = [...merged]
    .filter((p) => p && p !== "none")
    .map((p) => {
      let exists = false;
      let size: number | null = null;
      let mtime: string | null = null;
      try {
        const st = fs.statSync(p);
        exists = st.isFile();
        if (exists) { size = st.size; mtime = st.mtime.toISOString(); }
      } catch {}
      return { path: p, type: fileType(p), exists, size, mtime, hash: manifest[p] ?? null };
    });
  files.sort((a, b) => a.path.localeCompare(b.path));
  return files;
}

async function allowedFiles(domain: string): Promise<Set<string>> {
  const manifest = readManifest(domain);
  const set = new Set<string>(Object.keys(manifest));
  const vpaths = await vectorDistinctPaths(domain);
  for (const p of vpaths) set.add(p);
  return set;
}

function resolveStaticFile(uiDir: string, pathname: string): string | null {
  const root = path.resolve(uiDir);
  const rel = pathname.replace(/^\/+/, "");
  const candidate = path.resolve(root, rel || "index.html");
  if (candidate !== root && !candidate.startsWith(root + path.sep)) return null; // path traversal
  if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate;
  if (path.extname(candidate)) return null; // missing asset, do not fall back to the SPA shell
  const index = path.join(root, "index.html");
  return fs.existsSync(index) ? index : null;
}

/** UI build the CLI can serve alongside the API (first match wins). */
export function resolveUiDist(...candidates: string[]): string | null {
  for (const dir of candidates) {
    if (dir && fs.existsSync(path.join(dir, "index.html"))) return path.resolve(dir);
  }
  return null;
}

export function startWebServer(opts: WebServerOptions = {}): WebServerHandle {
  const port = opts.port ?? 3000;
  const hostname = opts.hostname ?? "127.0.0.1";
  const uiDir = opts.uiDir ? resolveUiDist(opts.uiDir) : null;

  const containerCache = new Map<string, Promise<any>>();
  // In-memory response cache (invalidated by manifest mtime or TTL).
  const CACHE_TTL = 30000;
  const MAX_CACHE = 300;
  const CACHE_FILE = path.join(getRaggaiHome(), "cache", "api-cache.json");
  const responseCache = new Map<string, { data: any; manifestMtime: number; fileMtime: number; expires: number }>();
  let persistTimer: ReturnType<typeof setTimeout> | null = null;
  // Load persisted cache from disk (survives restarts).
  try {
    const raw = fs.readFileSync(CACHE_FILE, "utf-8");
    const obj = JSON.parse(raw);
    for (const [k, v] of Object.entries(obj || {})) {
      if (v && typeof v === "object" && Date.now() <= (v as any).expires) {
        responseCache.set(k, v as any);
      }
    }
  } catch {}
  function schedulePersist() {
    if (persistTimer) return;
    persistTimer = setTimeout(() => {
      persistTimer = null;
      try {
        fs.mkdirSync(path.dirname(CACHE_FILE), { recursive: true });
        const obj: Record<string, any> = {};
        for (const [k, v] of responseCache.entries()) obj[k] = v;
        fs.writeFileSync(CACHE_FILE, JSON.stringify(obj));
      } catch {}
    }, 500);
  }
  function manifestMtime(domain: string): number {
    try { return fs.statSync(path.join(getDomainDir(domain), "index-manifest.json")).mtimeMs; } catch { return 0; }
  }
  function cacheGet(key: string, mm: number, fm = 0) {
    const e = responseCache.get(key);
    if (!e) return undefined;
    if (Date.now() > e.expires) { responseCache.delete(key); return undefined; }
    if (e.manifestMtime !== mm || e.fileMtime !== fm) { responseCache.delete(key); return undefined; }
    responseCache.delete(key); responseCache.set(key, e);
    return e.data;
  }
  function cacheSet(key: string, data: any, mm: number, fm = 0) {
    if (responseCache.size >= MAX_CACHE) {
      const first = responseCache.keys().next().value;
      if (first) responseCache.delete(first);
    }
    responseCache.set(key, { data, manifestMtime: mm, fileMtime: fm, expires: Date.now() + CACHE_TTL });
    schedulePersist();
  }
  async function getContainer(domain?: string) {
    const ctx = resolveContext();
    const d = domain || ctx.activeDomain || "global";
    if (!containerCache.has(d)) {
      const factory = opts.containerFactory ?? ((name: string) => import("../../../config/container").then(m => m.createContainer(name)));
      containerCache.set(d, factory(d));
    }
    return containerCache.get(d)!;
  }

  const server = Bun.serve({
    port,
    hostname,
    async fetch(req) {
      const url = new URL(req.url);
      const headers = { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" };
      if (req.method === "OPTIONS") {
        return new Response(null, { headers: { ...headers, "Access-Control-Allow-Methods": "GET,POST,OPTIONS", "Access-Control-Allow-Headers": "Content-Type" } });
      }
      try {
        const ctx = resolveContext();
        const domainParam = url.searchParams.get("domain") || undefined;

        if (req.method === "GET" && url.pathname === "/api/status") {
          const versions = listVersions();
          const reg = loadDomainsRegistry();
          const domainNames = Object.keys(reg.domains || {});
          const isAll = (domainParam || "").toLowerCase() === "all";
          const d = isAll ? "all" : (domainParam || ctx.activeDomain);
          const allFlag = url.searchParams.get("all") === "1";
          const mm = isAll ? 0 : manifestMtime(d);
          const cacheKey = `status|${d}|all=${allFlag || isAll}`;
          const cached = cacheGet(cacheKey, mm);
          if (cached) return Response.json(cached, { headers });
          let stats: any;
          let domainsStats: any = undefined;
          if (isAll) {
            domainsStats = await Promise.all(domainNames.map(name => getDomainStats(name)));
            stats = {
              domain: "all",
              vectorStoreExists: domainsStats.some((s: any) => s.vectorStoreExists),
              vectorCount: domainsStats.reduce((a: number, s: any) => a + (s.vectorCount ?? 0), 0),
              graph: {
                nodes: domainsStats.reduce((a: number, s: any) => a + (s.graph?.nodes ?? 0), 0),
                edges: domainsStats.reduce((a: number, s: any) => a + (s.graph?.edges ?? 0), 0),
              },
            };
          } else {
            stats = await getDomainStats(d);
            const all = url.searchParams.get("all") === "1";
            if (all) {
              domainsStats = await Promise.all(domainNames.map(name => getDomainStats(name)));
            }
          }
          const statusData = {
            activeLayer: d,
            overlay: isAll ? domainNames : ctx.overlay,
            domains: domainNames,
            project: ctx.project ? { dir: ctx.project.dir, domain: ctx.project.config?.domain ?? null } : null,
            totalVersions: versions.length,
            versions,
            graph: stats.graph,
            vectorStoreExists: stats.vectorStoreExists,
            vectorCount: stats.vectorCount,
            domainsStats,
          };
          cacheSet(cacheKey, statusData, mm);
          return Response.json(statusData, { headers });
        }

        if (req.method === "GET" && url.pathname === "/api/snapshots") return Response.json(listVersions(), { headers });

        if (req.method === "POST" && url.pathname === "/api/snapshot") {
          const body = await req.json().catch(() => ({}));
          const domains = Array.isArray(body.domains) ? body.domains.filter((d: any) => typeof d === 'string') : undefined;
          return Response.json({ versionId: addSnapshot(body.description || "Automatic snapshot", domains), success: true, domains: domains || "all" }, { headers });
        }

        if (req.method === "POST" && url.pathname === "/api/rollback") {
          const body = await req.json().catch(() => ({}));
          if (!body.versionId) return Response.json({ error: "versionId required" }, { status: 400, headers });
          if (body.confirm !== true) return Response.json({ error: "confirm:true required" }, { status: 400, headers });
          const domains = Array.isArray(body.domains) ? body.domains.filter((d: any) => typeof d === 'string') : undefined;
          const result = resetToSnapshot(body.versionId, domains);
          return Response.json({ success: result.ok, ...result }, { status: result.ok ? 200 : 400, headers });
        }

        if (req.method === "GET" && url.pathname === "/api/domains") {
          return Response.json(loadDomainsRegistry(), { headers });
        }

        if (req.method === "GET" && url.pathname === "/api/graph") {
          const isAll = (domainParam || "").toLowerCase() === "all";
          const d = isAll ? "all" : (domainParam || ctx.activeDomain || "global");
          const mm = isAll ? 0 : manifestMtime(d);
          const cacheKey = `graph|${d}`;
          const cached = cacheGet(cacheKey, mm);
          if (cached) return Response.json(cached, { headers });
          if (isAll) {
            const reg = loadDomainsRegistry();
            const names = Object.keys(reg.domains || {});
            const mergedNodes = new Map<string, any>();
            const mergedEdges = new Map<string, any>();
            for (const name of names) {
              const g = readGraphRaw(name);
              for (const n of (g.nodes || [])) {
                const node = { id: n.key, ...(n.attributes || {}), domain: name };
                if (!mergedNodes.has(n.key)) mergedNodes.set(n.key, node);
              }
              for (const e of (g.edges || [])) {
                const edge = { id: e.key, from: e.source, to: e.target, ...(e.attributes || {}), domain: name };
                if (!mergedEdges.has(e.key)) mergedEdges.set(e.key, edge);
              }
            }
            const allData = { nodes: [...mergedNodes.values()], edges: [...mergedEdges.values()], domain: "all" };
            cacheSet(cacheKey, allData, mm);
            return Response.json(allData, { headers });
          }
          const g = readGraphRaw(domainParam);
          const nodes = (g.nodes || []).map((n: any) => ({ id: n.key, ...(n.attributes||{}) }));
          const edges = (g.edges || []).map((e: any) => ({ id: e.key, from: e.source, to: e.target, ...(e.attributes||{}) }));
          const graphData = { nodes, edges, domain: domainParam || ctx.activeDomain };
          cacheSet(cacheKey, graphData, mm);
          return Response.json(graphData, { headers });
        }

        if (req.method === "GET" && url.pathname === "/api/graph/audit") {
          const c = await getContainer(domainParam);
          return Response.json(c.graphPort.auditAndExportTree(), { headers });
        }

        if (req.method === "POST" && url.pathname === "/api/graph/export") {
          const body = await req.json().catch(() => ({}));
          const safeOut = body.out ? path.resolve(body.out) : path.resolve(`./data/mapa_interativo-${domainParam || ctx.activeDomain}.html`);
          const allowed = path.resolve(".");
          if (safeOut !== allowed && !safeOut.startsWith(allowed + path.sep)) {
            return Response.json({ error: "Output path outside allowed directory" }, { status: 400, headers });
          }
          const c = await getContainer(domainParam);
          c.graphPort.exportInteractiveHtml(safeOut);
          return Response.json({ success: true, path: safeOut }, { headers });
        }

        if (req.method === "GET" && url.pathname === "/api/files") {
          const all = url.searchParams.get("all") === "1" || (domainParam || "").toLowerCase() === "all";
          const d = all ? "all" : (domainParam || ctx.activeDomain || "global");
          const mm = all ? 0 : manifestMtime(d);
          const cacheKey = `files|${d}|all=${all}`;
          const cached = cacheGet(cacheKey, mm);
          if (cached) return Response.json(cached, { headers });
          if (all) {
            const reg = loadDomainsRegistry();
            const names = Object.keys(reg.domains || {});
            const out = await Promise.all(names.map(async (name) => ({ name, files: await collectDomainFiles(name) })));
            const data = { domains: out };
            cacheSet(cacheKey, data, mm);
            return Response.json(data, { headers });
          }
          const singleD = domainParam || ctx.activeDomain || "global";
          const singleData = { domain: singleD, files: await collectDomainFiles(singleD) };
          cacheSet(cacheKey, singleData, mm);
          return Response.json(singleData, { headers });
        }

        if (req.method === "GET" && url.pathname === "/api/file") {
          const isAll = (domainParam || "").toLowerCase() === "all";
          let d = isAll ? "" : (domainParam || ctx.activeDomain || "global");
          const filePath = url.searchParams.get("path");
          if (!filePath) return Response.json({ error: "path required" }, { status: 400, headers });
          const mm = isAll ? 0 : manifestMtime(d);
          const fm = (() => { try { return fs.statSync(filePath).mtimeMs } catch { return 0 } })();
          const cacheKey = `file|${d}|${filePath}`;
          const cached = cacheGet(cacheKey, mm, fm);
          if (cached) return Response.json(cached, { headers });
          if (isAll) {
            const reg = loadDomainsRegistry();
            const names = Object.keys(reg.domains || {});
            for (const name of names) {
              const allowed = await allowedFiles(name);
              if (allowed.has(filePath)) { d = name; break; }
            }
            if (!d) return Response.json({ error: "File not indexed in any domain" }, { status: 403, headers });
          }
          const allowed = await allowedFiles(d);
          if (!allowed.has(filePath)) {
            return Response.json({ error: "File not indexed in this domain" }, { status: 403, headers });
          }
          let st: fs.Stats;
          try { st = fs.statSync(filePath); } catch {
            return Response.json({ error: "File not found" }, { status: 404, headers });
          }
          if (!st.isFile()) return Response.json({ error: "Not a file" }, { status: 404, headers });
          const MAX = 1024 * 1024;
          let buf: Buffer;
          try { buf = fs.readFileSync(filePath); } catch (e: any) {
            return Response.json({ error: e?.message || "read error" }, { status: 500, headers });
          }
          const slice = buf.length > MAX ? buf.subarray(0, MAX) : buf;
          let content = slice.toString("utf-8");
          if (content.indexOf("\u0000") !== -1) {
            return Response.json({ error: "Binary file not viewable" }, { status: 415, headers });
          }
          const fileData = {
            domain: d,
            path: filePath,
            type: fileType(filePath),
            size: st.size,
            mtime: st.mtime.toISOString(),
            truncated: st.size > MAX,
            content,
          };
          cacheSet(cacheKey, fileData, mm, fm);
          return Response.json(fileData, { headers });
        }

        if (req.method === "GET" && url.pathname === "/api/records") {
          const limit = Math.min(parseInt(url.searchParams.get("limit") || "50", 10), 200);
          const offset = parseInt(url.searchParams.get("offset") || "0", 10);
          const type = url.searchParams.get("type") || undefined;
          const q = url.searchParams.get("q") || undefined;
          return Response.json(await listVectorRecords(domainParam, limit, offset, type, q), { headers });
        }

        if (req.method === "POST" && url.pathname === "/api/search") {
          const body = await req.json().catch(() => ({}));
          const query = body.query || "";
          const keywords: string[] = body.keywords || [];
          const limit = body.limit || 8;
          const domains: string[] = body.domains || ctx.overlay || [ctx.activeDomain];
          if (!query && keywords.length === 0) return Response.json({ error: "query or keywords required" }, { status: 400, headers });

          const { hybridSearchDomains } = await import("../../../domain/services/hybrid-orchestrator");
          const byDomain: any[] = [];
          const result = await hybridSearchDomains({
            query,
            keywords: keywords.length ? keywords : undefined,
            domains,
            limit,
            getPorts: async (d: string) => {
              ensureDomain(d, d === "global" ? "global" : "custom");
              const c = await getContainer(d);
              return { domain: d, embeddingPort: c.embeddingPort, vectorPort: c.vectorPort, graphPort: c.graphPort };
            },
          });
          // per-domain breakdown (lightweight)
          for (const d of domains) {
            byDomain.push({
              domain: d,
              vector: result.vector.filter(v => v.domain === d),
              graph: result.graph.filter((g: string) => g.startsWith(`[${d}]`)),
            });
          }
          return Response.json({ vector: result.vector, graph: result.graph, byDomain, timingMs: result.timingMs }, { headers });
        }

        if (req.method === "POST" && url.pathname === "/api/memorize") {
          const body = await req.json().catch(() => ({}));
          const rawText = typeof body.rawText === "string" ? body.rawText : (typeof body.text === "string" ? body.text : "");
          if (!rawText || !rawText.trim()) return Response.json({ error: "rawText (or text) required" }, { status: 400, headers });
          const d = body.domain || domainParam || ctx.activeDomain || "global";
          ensureDomain(d, d === "global" ? "global" : "custom");
          const c = await getContainer(d);
          const id = typeof body.id === "string" && body.id.trim() ? body.id.trim() : crypto.randomUUID();
          const meta = { type: body.type || "general", path: body.path || "none", ...(typeof body.meta === "object" && body.meta ? body.meta : {}) };
          const embedding = await c.embeddingPort.generate(rawText);
          await c.vectorPort.save({ id, text: rawText, embedding, meta });
          let fact: any = null;
          if (body.entity && body.relation && body.target) {
            fact = { subject: String(body.entity), predicate: String(body.relation), object: String(body.target), confidence: 1, method: "manual", source: meta.path };
            c.graphPort.upsertFacts?.([fact]);
          }
          c.embeddingPort.flushCache?.();
          return Response.json({ success: true, domain: d, id, stored: { type: meta.type, path: meta.path }, fact }, { headers });
        }

        if (req.method === "POST" && url.pathname === "/api/cache/clear") {
          const domain = (domainParam || "").toLowerCase();
          if (domain) {
            for (const k of [...responseCache.keys()]) {
              if (k.includes("|" + domain + "|") || k.endsWith("|" + domain)) responseCache.delete(k);
            }
          } else {
            responseCache.clear();
          }
          try { fs.writeFileSync(CACHE_FILE, JSON.stringify({})); } catch {}
          return Response.json({ success: true, cleared: domain || "all" }, { headers });
        }

        if (url.pathname === "/api" || url.pathname.startsWith("/api/")) {
          return Response.json({ error: "Not Found" }, { status: 404, headers });
        }

        // Static UI (SPA) — only outside /api and only when a build was provided.
        if (uiDir && (req.method === "GET" || req.method === "HEAD")) {
          const file = resolveStaticFile(uiDir, url.pathname);
          if (file) {
            return new Response(Bun.file(file), {
              headers: { "Content-Type": MIME[path.extname(file).toLowerCase()] || "application/octet-stream" },
            });
          }
        }

        return new Response("Not Found", { status: 404, headers });
      } catch (e: any) {
        return Response.json({ error: e?.message || String(e) }, { status: 500, headers });
      }
    },
  });

  const url = `http://${hostname === "0.0.0.0" ? "localhost" : hostname}:${server.port}`;
  return {
    server,
    port: server.port,
    url,
    stop: () => server.stop(true),
  };
}
