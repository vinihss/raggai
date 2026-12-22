---
name: rag-memory
description: Hybrid local RAG memory (vector + graph) for personal context and codebase knowledge. Use when the user asks about past decisions, preferences, ongoing projects, names/routines, or needs code/notes context from the local raggai memory. Before answering with personal or historical context, search memory (rag_search); when new durable facts emerge, save them (rag_save).
---

# rag-memory (raggai MCP)

This skill uses the raggai MCP server. In OpenCode v2 the server is named `raggai`, so its tools appear as `raggai_rag_search`, `raggai_rag_save`, `raggai_rag_ingest`, `raggai_rag_graph_inspect`, `raggai_rag_reset` (in Code Mode: `tools.raggai.rag_search`, etc.). Prefer these tools over guessing from chat history.

## Tools

### rag_search (read memory)
- **When**: before answering questions that depend on personal context, past work, preferences, project decisions, or when you need relevant code/notes from the indexed knowledge base.
- **Input**: `{ query: string, keywords?: string[], scope?: "all"|"code"|"notes", limit?: number, minScore?: number, domain?: string }`
- **Use**: pass a clear `query`; add `keywords` for important names/terms; set `scope` to `code` or `notes` to narrow; set `domain` only when the user targets a specific domain.

### rag_save (write memory)
- **When**: the user states a durable fact worth remembering (preference, decision, constraint, routine, project context, person/thing relationship).
- **Input**: `{ rawText: string, entity?: string, relation?: string, target?: string, domain?: string }`
- **Use**: `rawText` is the canonical fact to store. Provide `entity/relation/target` when the fact is a clear relation; otherwise store `rawText` alone. Never invent facts.

### rag_ingest (index files)
- **When**: the user wants to import notes/docs/code into memory, or after code/docs changed and the index must be refreshed.
- **Input**: `{ targetPath: string, mode?: "notes"|"code"|"auto", force?: boolean, extractStructure?: boolean, emitStructure?: boolean, emitDir?: string, domain?: string }`
- **Use**: point `targetPath` at a file or directory. Use `mode: "notes"` for markdown/docs, `"code"` for source, `"auto"` to infer. Set `force: true` only when a re-extract is needed (e.g. extractor upgrade).

### rag_graph_inspect (graph health/export)
- **When**: after ingesting/indexing, or when the user asks about graph health, orphan nodes, or wants a visual map.
- **Input**: `{ action?: "audit"|"export_html", domain?: string }`
- **Use**: `action: "audit"` (default) reports orphans/health; `action: "export_html"` writes the interactive HTML map.

### rag_reset (destructive wipe)
- **When**: ONLY when the user explicitly asks to wipe/reset a domain's memory.
- **Input**: `{ confirm: boolean, domain?: string }`
- **Use**: requires `confirm: true` and is scoped to a domain. Never call without explicit user intent; warn the user it deletes vector + graph data for that domain.

## Agent behavior

1. **Search before claiming memory.** For personal/historical/codebase-context questions, call `rag_search` first and ground the answer in returned results. If nothing relevant is found, say so.
2. **Save durable facts, not noise.** Store stable preferences/decisions/constraints; do not store secrets, transient chatter, or speculative guesses.
3. **Be transparent.** When you call a tool, tell the user what you did and summarize the result (not raw JSON dumps).
4. **Keep memory fresh.** After meaningful code/doc changes, suggest or run `rag_ingest` (and optionally `rag_graph_inspect action:"audit"`).
5. **Respect scope.** Default to the active project/domain context; only target another domain when asked.
6. **Safety.** Never run `rag_reset` unless the user explicitly requested a reset and you passed `confirm: true`.
