# Structure — raggai

## File tree
```
.raggai/
  config.toml
AGENTS.md
Knowledges/
│ guia-go-clean-hexagonal.md
│ relatorios/
│   2026-10-31-exemplo-order-service.md
  scripts/
  │ docgen/
  │ │ main.go
  │ │ model.go
  │   render.go
  │ feature.schema.json
  │ new-feature.sh
  │ new-go-service.sh
    scaffold/
    │ emit_adapters.go
    │ emit_app.go
    │ emit_domain.go
    │ emit_http.go
    │ io.go
    │ main.go
      spec.go
README.md
biome.json
docs/
│ plotpfile.js
│ templates.md
  tests.md
import.ts
install-opencode.ts
install.ts
opencode.json
package.json
populate.ts
rag-memory.md
reset_indexes.ts
src/
│ adapters/
│ │ inbound/
│ │ │ agent-plugin/
│ │ │   tool-exports.ts
│ │   http/
│ │   │ api-server.ts
│ │     express-server.ts
│   outbound/
│   │ extraction/
│   │ │ code.extraction.ts
│   │   deterministic.extraction.ts
│   │ graphology/
│   │   json-graph.adapter.ts
│   │ lancedb/
│   │   lancedb.adapter.ts
│     transformers/
│       xenova.adapter.ts
│ cli/
│ │ commands/
│ │ │ doctor.ts
│ │ │ domain.ts
│ │ │ export.ts
│ │ │ graph.ts
│ │ │ import.ts
│ │ │ init.ts
│ │ │ opencode.ts
│ │ │ search.ts
│ │ │ service.ts
│ │   ui.ts
│   index.ts
│ config/
│ │ container.ts
│ │ embedding-cache.ts
│ │ fs-utils.ts
│ │ install-root.ts
│ │ opencode-install.ts
│ │ raggai-paths.ts
│ │ security.ts
│   versions.ts
│ domain/
│ │ models/
│ │   graph-fact.ts
│   services/
│   │ entity-utils.ts
│   │ graph-analytics.ts
│   │ graph-ingest.ts
│   │ hybrid-orchestrator.ts
│   │ ingest-embed.ts
│   │ predicate-vocab.ts
│   │ structure-docs.ts
│     text-splitter.ts
│ index.ts
│ ports/
│ │ inbound/
│ │   rag-operations.port.ts
│   outbound/
│   │ embedding.port.ts
│   │ graph-extraction.port.ts
│   │ graph-store.port.ts
│     vector-store.port.ts
│ server.bun.ts
│ snapshot.ts
  web/
  │ README.md
  │ package.json
  │ postcss.config.js
  │ src/
  │ │ App.tsx
  │ │ components/
  │ │ │ LayerToggle.tsx
  │ │ │ Notice.tsx
  │ │   SnapshotPanel.tsx
  │ │ index.css
  │ │ main.tsx
  │   pages/
  │   │ AnalyticsPage.tsx
  │   │ Dashboard.tsx
  │   │ ExplorerPage.tsx
  │   │ FilesPage.tsx
  │   │ GraphPage.tsx
  │   │ MainPage.tsx
  │   │ RecordsPage.tsx
  │   │ SearchPage.tsx
  │     StructurePage.tsx
  │ tsconfig.json
    vite.config.ts
system-prompt-rag.md
test_graph_extraction.ts
tmp/
  test-doc.md
tsconfig.json
view_memory.ts
web-server.ts
```

## Document outlines
### AGENTS.md
Path: `AGENTS.md`
- raggai — Hybrid Local RAG for Agents (OpenCode)
  - Knowledge base playbook
  - Setup & rebuild
  - OpenCode plugin registration
  - Validation & maintenance
  - Data directories
  - Architecture: Hexagonal (Ports/Adapters) in `src/`
  - Plugin tools (exported from `dist/index.js`)
  - Execution flow
  - Data & config (multi-domain)
  - Graph extraction pipeline (in progress)
    - Phase 4 — UI/CLI graph analytics (implemented)
  - Pending items (documented)

### guia-go-clean-hexagonal.md
Path: `Knowledges/guia-go-clean-hexagonal.md`
_No headings._

### 2026-10-31-exemplo-order-service.md
Path: `Knowledges/relatorios/2026-10-31-exemplo-order-service.md`
_No headings._

### README.md
Path: `README.md`
- raggai — Local Hybrid RAG (Vector + Graph) for AI Agents
  - Highlights
  - Architecture
  - Quick setup
  - CLI
  - Use cases — this repository indexed as the `raggai` domain
    - 1. Index the project docs and code
    - 2. Ask the memory — hybrid (vector + graph) search
    - 3. Inspect the knowledge graph
    - 4. Export — markdown report, JSON, interactive HTML, full bundle
    - 5. Web UI & API probes (localhost:3000/5173)
  - OpenCode integration
  - Plugin tools
  - Web UI & API
  - Current status (multi-domain / CLI / Web UI)
  - Pending items (roadmap)
  - License

### templates.md
Path: `docs/templates.md`
_No headings._

### tests.md
Path: `docs/tests.md`
- Documento Técnico: Testes Automatizados em JavaScript e TypeScript
  - 1. Conceitos Fundamentais
    - A Pirâmide de Testes
    - O Padrão AAA (Arrange, Act, Assert)
  - 2. Técnicas Avançadas e Boas Práticas
    - Tipagem Estrita em Testes (TypeScript)
    - Dublês de Teste (Test Doubles)
    - Isolamento e Ciclo de Vida
  - 3. Ecossistema e Frameworks Recomendados
  - 4. Guia de Implementação (Exemplo Prático)
  - 5. Critérios de Aceitação e Cobertura (Coverage)

### rag-memory.md
Path: `rag-memory.md`
_No headings._

### README.md
Path: `src/web/README.md`
- raggai-web

### system-prompt-rag.md
Path: `system-prompt-rag.md`
- System Prompt — Hybrid Local RAG (Vector + Graph)

### test-doc.md
Path: `/tmp/test-doc.md`
- Test Document
  - Dependencies
  - Uses
