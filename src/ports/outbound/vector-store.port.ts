export interface VectorChunk {
  id: string;
  text: string;
  embedding: number[];
  meta?: Record<string, unknown>;
}

export interface VectorStorePort {
  save(chunk: VectorChunk | VectorChunk[]): Promise<void>;
  search(
    queryEmbedding: number[],
    k?: number,
    opts?: { type?: string; minScore?: number },
  ): Promise<{ id: string; score: number; meta?: Record<string, unknown> }[]>;
  clear(): Promise<void>;
  deleteByPath?(filePath: string): Promise<void | { deleted: boolean; method?: string; error?: string }>;
  listPaths?(): Promise<string[]>;
  count?(): Promise<number | null>;
}
