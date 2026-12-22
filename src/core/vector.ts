import type { RuntimePorts } from "./runtime.ts";

/** Thin facade over the vector store port (LanceDB adapter behind the port). */
export async function saveVector(
  ports: Pick<RuntimePorts, "vectorPort">,
  chunk: { id: string; text: string; embedding: number[]; meta?: Record<string, unknown> } | Array<{ id: string; text: string; embedding: number[]; meta?: Record<string, unknown> }>,
) {
  return ports.vectorPort.save(chunk);
}

export async function searchVector(
  ports: Pick<RuntimePorts, "vectorPort">,
  queryEmbedding: number[],
  k = 8,
  opts?: { type?: string; minScore?: number },
) {
  return ports.vectorPort.search(queryEmbedding, k, opts);
}

export async function clearVector(ports: Pick<RuntimePorts, "vectorPort">) {
  return ports.vectorPort.clear();
}
