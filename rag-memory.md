name: rag-memory
description: "Hybrid Local RAG (vector + graph). Use when the user mentions preferences, past tasks, names, routines, ongoing projects, or when historical context is needed. Always invoke consult_memory_personal before answering with personal context; if new facts emerge, use memorize_personal_fact. Never invent data beyond tool returns. For code search, use search_semantic_codebase."
usage: "/rag-memory                                        # activate local hybrid memory; invoke consult_memory_personal for personal context
type: memory-tool
tools:
  - consult_memory_personal
  - memorize_personal_fact
  - import_markdown_notes
  - audit_and_visualize_graph
  - export_visual_graph_map
  - search_semantic_codebase
  - index_local_codebase
  - reset_local_memory
configuration:
  storage: per-domain under ~/.config/raggai/domains/<name>/ (vector_store + graph_store.json)
  embeddings_model: Xenova/all-MiniLM-L6-v2 (local, cached)

# Tool Usage Guidelines for Agents

## consult_memory_personal
- **When to use**: User asks about past tasks, routines, preferences, ongoing projects, or any personal context. Also use when identifying important names/nouns to place in the `keywords` array.
- **Input**: `query` (required, string) - the search question; `keywords` (optional, array of strings) - important terms extracted from the conversation
- **Returns**: Hybrid search results combining vector (LanceDB) + graph (keyword) search across project/global overlay
- **Example**: "What was the user's preference about code formatting?" or "Remember the React component we discussed last week?"

## memorize_personal_fact
- **When to use**: User shares new facts about themselves (preferences, restrictions, schedules, ongoing projects, acquaintance names). Also use when the agent learns important information from the conversation.
- **Input**: `rawText` (required, string) - the full text of the fact; `entity` (optional, string) - the entity name; `relation` (optional, string) - the relation/type; `target` (optional, string) - the target of the relation
- **Returns**: `status` ("Success" or "Error"), `domain`, `timing_ms`, and `embedding_cache` stats
- **Example**: User says "I prefer TypeScript over JavaScript for new projects" → call with `rawText: "I prefer TypeScript over JavaScript for new projects"`

## import_markdown_notes
- **When to use**: User wants to import markdown notes/documents into the knowledge base, or when adding new knowledge sources. Also use when updating existing documents.
- **Input**: `targetPath` (required, string) - path to the markdown file or directory; `extractStructure` (optional, boolean, default: true) - whether to extract structured facts from the markdown; `emitStructure` (optional, boolean, default: true) - whether to generate structure documentation; `emitDir` (optional, string) - directory to emit structure docs
- **Returns**: Processing stats including `files_processed`, `files_skipped`, `blocks_indexed`, `orphans_pruned`, `delete_failures`, and graph stats
- **Example**: User has new docs in `/home/user/project/notes/` → call with `targetPath: "/home/user/project/notes"`
- **Maintenance**: After code/documentation changes, re-run import to keep the graph updated. Use `raggai graph --domain raggai` to check for orphan nodes.

## audit_and_visualize_graph
- **When to use**: Periodic graph health checks, before/after major code changes, or when suspicious behavior is noticed (e.g., missing connections, orphans). Also use after `import_markdown_notes` or `index_local_codebase` to verify the graph state.
- **Input**: No required parameters
- **Returns**: Writes `auditoria_grafo.md` in the domain directory with audit report and visual tree. Returns `domain`, `report`, `visualization`, and `path`.
- **Example**: After indexing a large codebase → call to verify no orphan nodes were created.
- **Maintenance**: Run periodically (e.g., weekly) or after any significant data modification.

## export_visual_graph_map
- **When to use**: When visualizing the graph structure for debugging or presentation purposes. Exports an interactive HTML map.
- **Input**: No required parameters
- **Returns**: Writes `mapa_interativo.html` in the domain directory. Returns `status`, `domain`, and `path`.
- **Example**: Show the graph structure to a teammate or for personal review.

## search_semantic_codebase
- **When to use**: When the user asks about code architecture, function locations, bugs, or any code-related questions. Always use this before asking code-related questions to leverage the existing knowledge base.
- **Input**: `query` (required, string) - the search query; `limit` (optional, number, default: 4) - max results to return
- **Returns**: `context_recovered` array with `result_number`, `file_path`, `relevance`, `domain`, and `code_snippet`
- **Example**: "How is the embedding generated?" or "Find the graph ingestion logic"
- **Best practice**: Use `limit` to reduce noise; results are filtered by `type: "code"` in the vector store.

## index_local_codebase
- **When to use**: When setting up a new project, after adding new source files, or when refactoring code. Also use when the knowledge base needs to reflect code changes.
- **Input**: `repoPath` (required, string) - path to the repository or source code directory; `extractStructure` (optional, boolean, default: true) - whether to extract structural facts (classes, functions, etc.); `emitStructure` (optional, boolean, default: true) - whether to generate structure documentation; `emitDir` (optional, string) - directory to emit structure docs
- **Returns**: Processing stats including `files_processed`, `files_skipped`, `blocks_indexed` (code chunks), `orphans_pruned`, `delete_failures`, timing, and embedding cache stats
- **Example**: "Index the entire src directory" → call with `repoPath: "/home/user/project/src"`
- **Maintenance**: 
  - Run after adding new source files or modifying existing ones
  - Use `--force` flag (via CLI) to re-extract unchanged files after extractor upgrades
  - Run `raggai graph --domain raggai` after indexing to check for issues
  - Monitor `delete_failures` in the return value - non-zero values indicate files that could not be removed from the vector store

## reset_local_memory
- **When to use**: Only when a complete cleanup of the knowledge base is required. This deletes ALL vector and graph indexes for the active domain.
- **Input**: `confirm` (required, boolean) - must be `true` to authorize the deletion
- **Returns**: `status` ("Success" or "Error") and `domain`
- **Example**: User explicitly requests a fresh start → call with `confirm: true`
- **Warning**: This is destructive! All stored facts, embeddings, and graph edges will be lost. Use with extreme caution.

# Agent Behavior Instructions

## When Using Any Tool
1. **Always inform the user** when a tool is invoked, what it does, and the result
2. **Show relevant results** to the user - don't just return raw JSON
3. **Explain any errors** if the tool returns an error status
4. **Maintain context** across tool calls when relevant

## Tool Selection Priority
1. For personal/context questions → `consult_memory_personal` first
2. For new personal facts → `memorize_personal_fact`
3. For code architecture/bug questions → `search_semantic_codebase`
4. For importing new knowledge → `import_markdown_notes` or `index_local_codebase`
5. For graph health → `audit_and_visualize_graph`
6. For complete cleanup → `reset_local_memory` (with confirmation)

## After Code/Documentation Changes
1. Run `index_local_codebase` to update code embeddings and graph facts
2. Run `import_markdown_notes` if docs were modified
3. Run `audit_and_visualize_graph` to check for orphan nodes or graph issues
4. Inform the user of what was updated and any issues found
