import type { RuntimePorts } from "./runtime.ts";
import type { EnrichedFact } from "../domain/models/graph-fact.ts";

/** Thin facade over the graph store port (JsonGraphAdapter behind the port). */
export function upsertFacts(ports: Pick<RuntimePorts, "graphPort">, facts: EnrichedFact[]) {
  return ports.graphPort.upsertFacts(facts);
}

export function addFact(ports: Pick<RuntimePorts, "graphPort">, subject: string, relation: string, target: string) {
  return ports.graphPort.addFact(subject, relation, target);
}

export function searchConnections(ports: Pick<RuntimePorts, "graphPort">, keyword: string): string[] {
  return ports.graphPort.searchConnections(keyword);
}

export function auditGraph(ports: Pick<RuntimePorts, "graphPort">) {
  return ports.graphPort.auditAndExportTree();
}

export function exportGraphHtml(ports: Pick<RuntimePorts, "graphPort">, outputPath: string) {
  return ports.graphPort.exportInteractiveHtml(outputPath);
}

export function clearGraph(ports: Pick<RuntimePorts, "graphPort">) {
  return ports.graphPort.clear();
}
