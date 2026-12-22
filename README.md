# raggai — Local Hybrid RAG (Vector + Graph) for AI Agents

`raggai` is a local-first hybrid memory system for coding agents. It combines **vector search** (LanceDB + local embeddings) with a **knowledge graph** (Graphology/JSON) and supports **multi-domain** storage, project-level context/overlay, a CLI, a web UI, and an MCP server for OpenCode v2.

## Highlights

- **Hybrid retrieval** — semantic vector search + graph connections/keywords
- **Multi-domain architecture** — isolated stores per domain with overlay search across domains (e.g. project + global), writing to the active domain
- **Hexagonal structure** (`src/`): `domain/`, `ports/`, `adapters/`, `config/`
- **Local embeddings** — Transformers.js (`Xenova/all-MiniLM-L6-v2`, ONNX/CPU) with persistent cache and batching
- **CLI** — domain management, OpenCode install/init, search/import/reset/export-graph, diagnostics
- **MCP server** — 5 `raggai_*` tools via stdio (OpenCode v2 compatible)
- **Web UI + REST API** — dashboard, search, records browser, graph view/audit/export, snapshots

## Installation

Requires **Bun ≥ 1.2**.

```bash
git clone https://github.com/vinicius/raggai
cd raggai
bun install.ts
```

The installer:
- Installs dependencies (`bun install`)
- Links the `raggai` CLI to your PATH (`~/.local/bin/raggai` → `bin/raggai`; override with `RAGGAI_BIN_DIR` / `XDG_BIN_HOME`, `--no-path` to skip, `--force` to replace)
- Registers the MCP server + skill globally in OpenCode (`--no-opencode` to skip; honors `XDG_CONFIG_HOME` and `RAGGAI_HOME`)

Works from any directory after installation; no build step required (Bun runs TypeScript directly).

## Quick Start

```bash
# 1. Install & register globally in OpenCode
bun install.ts

# 2. In your project, configure per-project context
cd your-project
raggai init opencode --domain my-project

# 3. Index your codebase & docs
raggai import . --mode code --force
raggai import ./docs --mode notes --force

# 4. Search the hybrid memory
raggai search "how does the graph extractor work"

# 5. Start the web UI (optional)
raggai ui
```

## Architecture Overview

```
[Agent / CLI / Web UI / MCP]
         │
         ▼
[Orchestrator & Ports/Adapters]
         │
    ┌────┴────┐
    ▼         ▼
[Vector]   [Graph]
LanceDB    Graphology/JSON
(per domain, overlay on reads)
```

- **Embeddings**: local `Xenova/all-MiniLM-L6-v2` (384d, ONNX/CPU) with persistent cache
- **Storage**: `~/.config/raggai/domains/<name>/{vector_store,graph_store.json}` (global) and `.raggai/config.toml` (project)
- **Overlay**: reads search across configured domains; writes target the active domain

## CLI Reference

The `raggai` command is available after `bun install.ts` (linked to `~/.local/bin/raggai`).

| Command | Description |
|---------|-------------|
| `raggai doctor` | Health check (domains, stores, MCP registration, skill) |
| `raggai domain list\|create\|use\|delete <name>` | Domain management |
| `raggai opencode install` | Global OpenCode MCP + skill registration |
| `raggai init opencode [--domain <name>]` | Per-project `.raggai/config.toml` + `opencode.json` MCP entry |
| `raggai search "<query>" [--domain <n>] [--domains a,b] [--limit N] [--json]` | Hybrid search over overlay |
| `raggai import <path> [--mode notes\|code\|auto] [--force] [--domain <n>]` | Incremental ingestion (hash manifest) |
| `raggai ingest ...` | Alias of `import` |
| `raggai export <name\|all> [--format json\|md\|graph-html\|audit\|bundle] [--out <path>]` | Export graph/records/audit |
| `raggai export-graph <name\|all> [--out <path>]` | Alias for `--format graph-html` |
| `raggai graph <name> [--domain <n>] [--json]` | Graph analytics (nodes, edges, confidence, orphans) |
| `raggai reset [--domain <n>] --confirm` | **Destructive**: clears active domain (vectors + graph + manifest) |
| `raggai ui [--port N] [--host H] [--dev] [--ui-port N] [--open] [--build]` | Web UI + API server |

**Notes:**
- `import`/`ingest` support incremental indexing, configurable exclusions, batched embeddings, and orphan pruning
- `search` reports timing and embedding cache stats; `--json` exposes full payload
- `reset` is domain-scoped, requires `--confirm`, never wipes all domains silently

## OpenCode (MCP) Integration

Requires **OpenCode v2**. The integration is a local MCP stdio server started by OpenCode.

```json
{
  "mcp": {
    "servers": {
      "raggai": {
        "type": "local",
        "command": ["bun", "run", "/absolute/path/to/raggai/src/mcp.ts"],
        "protocol": "legacy"
      }
    }
  }
}
```

- Server name `raggai` → tools exposed as `raggai_<tool>` (Code Mode: `tools.raggai.<tool>`)
- Use `"disabled": true` (not `enabled`) to disable a server
- stdout reserved for JSON-RPC; logs go to stderr

```bash
raggai opencode install                    # global: MCP + skill (isolated by XDG_CONFIG_HOME)
raggai init opencode --domain my-project   # per-project config
```

**Isolation note:** OpenCode's global config resolves via `$XDG_CONFIG_HOME/opencode` (or `~/.config/opencode`); `HOME` alone does **not** isolate it. For tests, use `RAGGAI_HOME` / `XDG_CONFIG_HOME` / `RAGGAI_BIN_DIR` under `/tmp`.

## MCP Tools (5)

| Tool | Parameters | Purpose |
|------|------------|---------|
| `rag_search` | `{ query, keywords?, scope?: "all"\|"code"\|"notes", limit?, minScore?, domain? }` | Hybrid search over overlay domains |
| `rag_save` | `{ rawText, entity?, relation?, target?, domain? }` | Store text + optional structured fact |
| `rag_ingest` | `{ targetPath, mode?: "notes"\|"code"\|"auto", force?, extractStructure?, emitStructure?, emitDir?, domain? }` | Incremental ingestion with graph extraction |
| `rag_graph_inspect` | `{ action?: "audit"\|"export_html", domain? }` | Audit report or export interactive HTML map |
| `rag_reset` | `{ confirm: true, domain? }` | Clear domain indexes (requires `confirm: true`) |

## Web UI & REST API

```bash
raggai ui                      # API + built UI on http://127.0.0.1:3000
raggai ui --port 4000 --open   # custom port, opens browser
raggai ui --dev                # Vite dev server on :5173 (hot reload)
raggai ui --build              # (re)build UI bundle, then serve
```

**Main endpoints:**
- `/api/status`, `/api/domains`, `/api/records`, `/api/search`, `/api/graph`, `/api/graph/audit`, `/api/graph/export`, `/api/snapshots`, `/api/snapshot`, `/api/rollback`

**UI features:**
- **Dashboard** — per-domain counts + overlay totals
- **Records** — type/text filters, pagination with truthful totals
- **Graph** — vis-network interactive map with relation/node details, audit, export
- **Search** — overlay toggle, domains searched
- **Context strip** — overlay pills + project pill
- **Snapshots** — inline two-step rollback confirm

## Configuration

### Global (`~/.config/raggai/`)
```
config.toml          # defaultDomain, overlay, embeddingModel, exclusions, cache
domains.toml         # registered domains (name, type, path)
domains/<name>/      # vector_store/ + graph_store.json
cache/embeddings/    # persistent embedding cache
versions/            # snapshots
```

### Project (`.raggai/config.toml`)
```toml
domain = "my-project"
include = ["my-project", "global"]
excludeDirs = [".git", "node_modules", "dist"]
excludePatterns = [".*\\.lock$"]
embeddingCache = true
```

## Graph Extraction Pipeline

Implemented phases:
- **Phase 1–2**: enriched fact model (`confidence`, `method`, `sourcePath`, `sourceHash`, `evidence`), idempotent upsert/prune, deterministic markdown rules (frontmatter, predicate headings, wikilinks, tables), canonical predicate vocabulary
- **Phase 3**: code extraction (TS/JS, Python, Go, Rust) — imports, symbol definitions, extends/implements
- **Phase 4**: graph analytics via `raggai graph <name>` + `/api/graph` (facts by method/predicate/confidence, orphans, degree ranking, confidence histogram)

Roadmap: Phase 5 (opt-in model-assisted), Phase 6 (AST/tree-sitter adapters, TOML config).

## License

Open-source project focused on data privacy, local infrastructure optimization, and advanced AI agent engineering.