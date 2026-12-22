/**
 * Centralized MCP/core config helpers.
 *
 * IMPORTANT: RAGGAI_DATA_DIR is only an optional alias for RAGGAI_HOME.
 * It must NOT change the default nor the multi-domain layout.
 */

export const DEFAULT_EMBEDDING_MODEL = "Xenova/all-MiniLM-L6-v2";
export const EMBEDDING_DIM = 384;
export const MCP_SERVER_NAME = "raggai";
export const MCP_SERVER_VERSION = "1.1.0";

/**
 * Apply RAGGAI_DATA_DIR -> RAGGAI_HOME alias only when RAGGAI_HOME is not set.
 * This must be called at MCP bootstrap (before resolving paths) so the rest of
 * the engine sees a single home variable, without editing raggai-paths.ts.
 */
export function applyDataDirAlias(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const dataDir = env.RAGGAI_DATA_DIR?.trim();
  const home = env.RAGGAI_HOME?.trim();
  if (dataDir && !home) {
    env.RAGGAI_HOME = dataDir;
    return dataDir;
  }
  return env.RAGGAI_HOME?.trim() || undefined;
}

export function getEmbeddingModel(env: NodeJS.ProcessEnv = process.env): string {
  const v = env.RAGGAI_EMBEDDING_MODEL?.trim();
  return v ? v : DEFAULT_EMBEDDING_MODEL;
}
