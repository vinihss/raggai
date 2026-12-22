/** Thin facade over the domain text splitter. No business-logic duplication. */
export { chunkCodebase, chunkTextWithOverlap, LANGUAGE_RULES } from "../domain/services/text-splitter.ts";
export type { ChunkingRule } from "../domain/services/text-splitter.ts";
