import type mermaid from 'mermaid';

type MermaidAPI = typeof mermaid.mermaidAPI;

interface FlowDb {
  getSubGraphs?: () => ReadonlyArray<{ id: string }>;
  getEdges?: () => ReadonlyArray<{ start: string; end: string }>;
}

// Mermaid's parsed endpoints distinguish links to whole groups from links
// to nodes inside groups, even when they are nested, chained, or labeled.
export async function needsCompoundLayout(source: string, api: MermaidAPI): Promise<boolean> {
  // The prefilter avoids parsing ordinary graphs twice; the parser decides the result.
  if (source.length > 50000 || !/\bsubgraph\b/i.test(source)) return false;
  try {
    const diagram = await api.getDiagramFromText(source);
    if (diagram.type === 'flowchart-elk') return false; // Explicit legacy ELK syntax.
    const db = diagram.db as FlowDb;
    const groups = new Set(db.getSubGraphs?.().map(group => group.id));
    return groups.size > 0 && !!db.getEdges?.().some(edge => groups.has(edge.start) || groups.has(edge.end));
  } catch {
    // Leave syntax diagnostics and the existing fallback to the actual render.
    return false;
  }
}
