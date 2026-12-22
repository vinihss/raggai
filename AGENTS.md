# raggai — Hybrid Local RAG for Agents (OpenCode)

Repo: Bun + TypeScript. MCP stdio server entrypoint: `src/mcp.ts` (run as `bun run <abs>/src/mcp.ts`; stdout reserved for JSON-RPC, logs to stderr). Legacy plugin bundle (`dist/index.js` / `src/index.ts`) may still exist in this checkout until final integration cleanup, but it is not the active integration path.

## Knowledge base playbook
- `docs/knowledge-base-playbook.md` — how to build and maintain a lean KB with this tool: what belongs in memory vs. git, note structure that feeds the graph (predicates, confidence), domain strategy, periodic hygiene (`raggai graph`), note templates (decision/invariant/gotcha/runbook) and a 15-minute weekly review checklist. Read this before curating notes or advising on memory usage — the agent's memory is only as good as the notes behind it.

## Setup & rebuild
- `bun install.ts` — Creates `data/`, runs `bun install`, (re)builds the plugin bundle when present, and links `raggai` onto the user PATH (`~/.local/bin` → `bin/raggai`; `RAGGAI_BIN_DIR`/`XDG_BIN_HOME` override; `--no-path`/`--force` flags).
- `bun run build:plugin` — Rebuilds the legacy plugin bundle after `src/` changes when that bundle is still in use (native/heavy deps such as `@xenova/transformers`, `sharp`, `onnxruntime-node`, `@lancedb/lancedb` remain external and resolve from `node_modules`).

## OpenCode MCP registration (v2)
- `raggai opencode install` — global registration (MCP server + skill), no prompt content copied.
- `raggai init opencode [--domain <name>]` — per-project setup: `.raggai/config.toml` + `opencode.json` MCP entry.
- Config shape (project or global):

```json
{
  "mcp": {
    "servers": {
      "raggai": {
        "type": "local",
        "command": ["bun", "run", "<abs>/src/mcp.ts"],
        "protocol": "legacy"
      }
    }
  }
}
```

- Use `"disabled"` (not `"enabled"`) to disable a server. Server name `raggai` => tools appear as `raggai_<tool>` (Code Mode: `tools.raggai.<tool>`).
- Skill: `skills/rag-memory/SKILL.md` (id `rag-memory`, frontmatter name+description only) documents the 5 tools.
- OpenCode global config is `$XDG_CONFIG_HOME/opencode` (or `~/.config/opencode`); `HOME` alone does NOT isolate it. For tests/installs use isolated `RAGGAI_HOME`/`XDG_CONFIG_HOME`/`RAGGAI_BIN_DIR` under `/tmp`.

## Validation & maintenance
- `bun test tests/hybrid.test.ts` — chunking (TS/JS/PY/GO/RS/MD), graph insert/query, hybrid PT search, reindex idempotency (isolated `RAGGAI_HOME`).
- `bun test src/adapters/outbound/graphology/json-graph.adapter.test.ts` — graph adapter behavior/atomic save expectations.
- `bun test_graph_extraction.ts` — extraction regression checks.
- `bun reset_indexes.ts` — clears legacy `data/` indexes (do not use against real global home during tests).

## Data directories
- `data/vector_store/` — LanceDB embeddings persistence
- `data/graph_store.json` — Graph of logical connections (JSON, Graphology adapter)
- `auditoria_grafo.md` — Generated audit report

## Architecture: Hexagonal (Ports/Adapters) in `src/`
- `domain/` — core services (HybridOrchestrator, text-splitter)
- `ports/` — inbound/outbound contracts (RagOperationsPort, VectorStorePort, GraphStorePort, EmbeddingPort)
- `adapters/` — tech-specific implementations (LanceDB, Xenova/Transformers, Graphology/JSON, plugin-handlers, Express)
- `config/container.ts` — Manual DI (Vanilla, no container); **never couple to LanceDB/Graphology directly**; go through ports

## MCP tools (stdio server, 5)

Exposed by `src/mcp.ts` (server name `raggai`, invoked as `raggai_<tool>`):

1. `rag_search({ query: string, keywords?: string[], scope?: "all"|"code"|"notes", limit?: number, minScore?: number, domain?: string })`
2. `rag_save({ rawText: string, entity?: string, relation?: string, target?: string, domain?: string })`
3. `rag_ingest({ targetPath: string, mode?: "notes"|"code"|"auto", force?: boolean, extractStructure?: boolean, emitStructure?: boolean, emitDir?: string, domain?: string })`
4. `rag_graph_inspect({ action?: "audit"|"export_html", domain?: string })`
5. `rag_reset({ confirm: boolean, domain?: string })` — `confirm=true` required, domain-scoped.

## Execution flow
- OpenCode starts the configured local MCP server (`bun run <abs>/src/mcp.ts`) over stdio; tools execute via DI container/adapters and merge vector + graph results.
- REST API: `src/adapters/inbound/http/api-server.ts` (`startWebServer`, also serves the built UI from `src/web/dist` on the same port); root `web-server.ts` is the thin API-only entry. Run with `raggai ui` (see CLI below) → `http://127.0.0.1:3000` (`/api/status`, `/api/domains`, `/api/records`, `/api/graph`, `/api/search`, `/api/snapshots`, ...); UI in `src/web` (`:5173` in `--dev`).
- CLI `raggai` (`bin/raggai`, `src/cli/`): domain management, OpenCode init/install, search/import(ingest alias)/export(export-graph alias)/graph/reset, context/overlay, graph analytics, and `ui` (serves API + built UI together).

## Data & config (multi-domain)
- Global: `~/.config/raggai/` (`config.toml`, `domains.toml`, `domains/<name>/{vector_store,graph_store.json}`, `cache/embeddings`, `versions/`).
- Project: `.raggai/config.toml` (`domain`, `include` overlay, exclusions) and `opencode.json`/plugin+skill as configured.

## Graph extraction pipeline (in progress)

Phases 1–3 (foundation, markdown rules, code rules) are implemented in `src/`:
- **Model**: `src/domain/models/graph-fact.ts` (`EnrichedFact`, `FactProvenance`, extraction/upsert/remove contracts).
- **Ports**: `src/ports/outbound/graph-store.port.ts` (`upsertFacts`, `removeFactsBySource`), `src/ports/outbound/graph-extraction.port.ts`.
- **Extraction** (`src/adapters/outbound/extraction/deterministic.extraction.ts`):
  - `rule` (0.9): legacy `- [A] rel [B]` line parity.
  - `frontmatter` (0.85): YAML frontmatter keys mapping to the canonical vocabulary (flow and block lists), e.g. `uses: [React, Bun]`.
  - `heading` (0.75): bullets under a predicate heading (e.g. `## Dependencies`) become facts (`<doc> <pred> <bullet>`).
  - `link`: Obsidian wikilinks `[[Target]]` / `[[Target|Alias]]` (0.8) and local markdown links (0.75) become `<doc> references <Target>`; percent-decoded.
  - `table` (0.8): predicate-header tables and entity/relation/target triple tables.
  - Code fences (` ``` `) are ignored; code files use `./code.extraction.ts` (Phase 3).
  - `code.extraction.ts` (Phase 3): `import` (0.8, weak relative 0.6) — ES/CommonJS/multiline imports for TS/JS (relative specifiers resolved to file doc-entities), Python `import`/`from … import` (stdlib skipped), Go `import` (single-segment stdlib skipped), Rust `use`/`extern crate` (`std|core|alloc|crate|self|super` skipped); `defines` (0.8) — TS/JS exported classes/interfaces/types/enums/functions + exported consts, Python `def`/`class`, Go `func` (incl. methods) and `type`, Rust `fn`/`struct|enum|trait|mod`; `inherit` (0.85) — TS `extends`/`implements` (generics stripped), Python class bases (`object|ABC|Generic|Protocol` skipped, `[...]`/kwargs stripped), Rust `impl Trait for Type` → `Type implements Trait`, trait supertraits → `extends`. Node builtins / Go std prefixes skipped; subject is the file doc-entity (e.g. `xenova.adapter`), inherit edges use the symbol as subject (e.g. `XenovaAdapter`).
  - Predicate normalization + alias map (`src/domain/services/predicate-vocab.ts`): canonical set `uses, depends_on, contains, defines, references, implements, calls, extends, part_of`; unknown predicates pass through as lower_snake_case.
- **Ingest**: `src/domain/services/graph-ingest.ts` (prune-stale by `sourceHash` → extract → confidence filter → upsert; aggregate CLI/plugin metrics).
- **Store**: `src/adapters/outbound/graphology/json-graph.adapter.ts` persists provenance/confidence/occurrences on edges (backward-compatible with legacy edges; first-open persists the empty graph file). Entity typo-merge requires a matching first character (avoids merging distinct entities like `delta` → `beta`).
- Import flows (`raggai import` and plugin `import_markdown_notes`/`index_local_codebase`) are idempotent w.r.t. graph facts; deleted sources prune their facts and orphan nodes. `raggai import --force` re-extracts unchanged files (needed after extractor upgrades).
- `bun test_graph_extraction.ts` — extraction regression checks (run after touching the extractor/vocab).

### Phase 4 — UI/CLI graph analytics (implemented)

- **Service**: `src/domain/services/graph-analytics.ts`
  - `GraphStats` / `GraphAnalysis` — raw snapshot-based analytics: nodes, edges, facts by method (with avg confidence), facts by predicate, orphan nodes, most-connected nodes (degree + in/out degree), confidence distribution histogram (>=0.9 / 0.7–0.9 / 0.5–0.7 / <0.5).
  - `readGraph` helper + `searchGraphByMethod` / `filterGraph` (predicate / method / minConfidence filtered `FactEdge` view).
- **Port**: `GraphStorePort.getRaw(): GraphRawSnapshot` — exposes the raw multi-graph export for analytics consumers.
- **CLI**: `raggai graph <name> [--domain <name>]` — prints the full analysis as JSON (`analyzeGraph`); warns when orphan nodes are found.
- **UI**: `GraphPage` exposes `/api/graph` (nodes/edges) and `/api/graph/audit` (audit report + tree) — unchanged; verified live: 203 nodes / 245 edges for the `raggai` domain.
- **Web API**: `web-server.ts` — `/api/graph` maps raw snapshot to `{id, from, to, …attrs}` for vis.js and `/api/graph/audit` delegates to `auditAndExportTree()`.

Roadmap: Phase 5 = opt-in model-assisted extraction (validated JSON, thresholds) · Phase 6 = optional AST adapters behind `GraphExtractionPort`.

## Pending items (documented)
1. **Embedding cache/batching in indexing** (done): all ingestion flows share `embedAndSaveChunks` (`src/domain/services/ingest-embed.ts`) — canonical batch size 16, cache-aware `generateMany` with per-text fallback, consistent embed/write timing and cache-stats reporting (CLI `import` console line; plugin tool returns). Plugin `memorize_personal_fact` now returns `timing_ms`/`embedding_cache` like the import tools. (Done 2026-11-11 — verified with a throwaway domain: first import cache misses, forced re-import `embed 0ms` on cache hit.)
2. **End-to-end validation/security and exclusions**: honor `excludeDirs/excludePatterns` and validate paths/domains/outputs across the entire surface (CLI, web, tools). Fresh global+project install was revalidated manually (`doctor`/`search`/API/UI OK), but automated coverage is missing.
3. **Incremental/orphans/vector performance**: make physical cleanup of stale/orphan **vectors** in LanceDB robust (beyond best-effort) and safe reindexing. Graph-side stale-fact pruning by source is done (`removeFactsBySource` since Phase 1); vector-side deletion and per-stage metrics are the remaining work. (Reindexing-safety part progressed 2026-11-11: `walkCodeFiles` no longer indexes `.md` — the notes/code pipelines were silently deleting each other's chunks of the same path; `deleteByPath` in LanceDB honors SQL deletes and a `countRows(predicate)` check confirms totals after plain imports. Note: one incremental `raggai import` run was observed to hang with no output for ~5 min and was SIGTERMed by timeout; the underlying delete+embed+save steps probe in ms and it did not reproduce — not yet root-caused, watch for it.)
4. **Multi-domain UI/API management** (done): `/api/records` honors server-side `type`/`q` filters (LanceDB `where()` + `countRows(predicate)` with bounded JS fallback) and reports a truthful `total` (`null` when unknown) instead of a bogus `offset+rows` estimate; `/api/status` reports `project: { dir, domain }` alongside the active domain/overlay. UI: shared `Notice` component (inline success/error/info banners, `role="status"`) replaces native `confirm()`/`alert()`; `RecordsPage` has a filter bar (type select + text-contains, Enter applies, active-filter chips, server-side filtering, `Page X of Y`, Prev/Next disabled from real totals); `App` header shows a Context strip (overlay domain pills, active highlighted, plus project/global pill); `Dashboard` shows overlay totals (Σ vector/nodes/edges across `domainsStats`) and a per-domain summary; `SearchPage` reports which domains were searched after a search; `SnapshotPanel` uses a two-step inline rollback confirm with result notices; `GraphPage` buttons have per-action loading states and an export success notice. (Done 2026-11-11 — verified live via API curl + Playwright: code filter → 218, code+LanceDB → 8, overlay totals 322/203/245, no JS errors.)
5. **Multi-domain snapshots/versioning**: domain-scoped snapshot/restore with scope/confirmations and consistent CLI/UI/API integration.
6. **Fully autonomous global distribution** (done 2026-11-12): `bun install.ts` links the CLI onto the user PATH (`~/.local/bin/raggai` → repo `bin/raggai`, `RAGGAI_BIN_DIR`/`XDG_BIN_HOME` override, `--no-path`/`--force`) and rebuilds with externals; native/heavy deps remain external. `sharp` overridden to `^0.35.5` tree-wide. `opencode install/init` now target the MCP registration + skill flow (see above); legacy plugin-bundle loading notes from earlier validation are historical. For any install test, isolate `RAGGAI_HOME`/`XDG_CONFIG_HOME`/`RAGGAI_BIN_DIR` under `/tmp`.
7. **E2E and OpenCode integration**: full external tests (`init` → `import` → `search` → plugin/OpenCode/UI) covering global vs local, project context, overlay, and write isolation.
8. **Graph extraction pipeline — remaining phases** (Phases 1–4 done, see section above):
   - Phase 5: opt-in model-assisted extraction (`rules` default; `hybrid`/`llm` behind config), schema-validated JSON output, thresholds, selective scope, budget/timeout limits.
   - Phase 6: optional AST/tree-sitter adapters behind `GraphExtractionPort` for prioritized languages; move `minConfidence` from env into TOML (`graph.extraction.*`);
     note: pure markdown yields mostly `references` facts (e.g. Knowledges doc graph); code extraction (Phase 3) populates the `raggai` domain with dependency/definition/implements edges (240 facts on `./src`).
     Also: `JsonGraphAdapter` now uses a graphology **multi** graph (distinct relations between the same collapsed node pair coexist), fuzzy entity typo-merge only applies to plain word-like names (structured module/symbol names are exact-match), and the code import path logs per-file failures instead of swallowing them.