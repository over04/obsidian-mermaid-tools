import type mermaid from 'mermaid';

type MermaidAPI = typeof mermaid.mermaidAPI;

interface FlowDb {
  getSubGraphs?: () => ReadonlyArray<{ id: string; nodes: string[] }>;
  getEdges?: () => ReadonlyArray<{ start: string; end: string }>;
}

// Dagre centers directly linked subgraphs when they can be laid out independently.
// Keep nested or cross-boundary graphs in ELK for orthogonal routing.
export async function needsCenteredSubgraphLayout(source: string, api: MermaidAPI): Promise<boolean> {
  // The prefilter avoids parsing ordinary graphs twice; the parser decides the result.
  if (source.length > 50000 || !/\bsubgraph\b/i.test(source)) return false;
  try {
    const diagram = await api.getDiagramFromText(source);
    if (diagram.type === 'flowchart-elk') return false; // Explicit legacy ELK syntax.
    const db = diagram.db as FlowDb;
    const subgraphs = db.getSubGraphs?.() ?? [];
    const groups = new Set(subgraphs.map(group => group.id));
    const parent = new Map<string, string>();
    for (const { id, nodes } of subgraphs) {
      for (const node of nodes) {
        if (groups.has(node)) return false;
        parent.set(node, id);
      }
    }
    const edges = db.getEdges?.() ?? [];
    return edges.some(({ start, end }) => groups.has(start) || groups.has(end))
      && edges.every(({ start, end }) => parent.get(start) === parent.get(end));
  } catch {
    // Leave syntax diagnostics and the existing fallback to the actual render.
    return false;
  }
}
