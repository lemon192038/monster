// World map (atlas): visited regions, the known routes between them, and route finding.
// Only regions the character has visited are included; exits towards unvisited regions are counted, never named.
import type { ContentBundle, RegionDef } from '../types.ts';
import { isActive } from '../types.ts';

export interface AtlasNode { region_id: string; name: string; gx: number; gy: number; bases: number; unknown_exits: number }
export interface AtlasEdge { from: string; to: string; hint: string | null }
export interface Atlas { current: string | null; nodes: AtlasNode[]; edges: AtlasEdge[] }

const DIRS8: [number, number][] = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];

/** direction of an exit from the region centre, snapped to 8 directions */
function exitDir(r: RegionDef, x: number, y: number): [number, number] {
  const a = Math.atan2(y / r.height - 0.5, x / r.width - 0.5);
  return DIRS8[((Math.round(a / (Math.PI / 4)) % 8) + 8) % 8]!;
}

/**
 * Deterministic grid layout of all active regions, from the start region outwards along exit directions.
 * Static for the content, so a visited region's position says nothing about unvisited ones.
 */
export function regionLayout(content: ContentBundle): Map<string, { gx: number; gy: number }> {
  const regions = [...content.region.values()].filter((r) => isActive(content, 'region', r.region_id)).sort((a, b) => a.region_id.localeCompare(b.region_id));
  const pos = new Map<string, { gx: number; gy: number }>();
  const used = new Set<string>();
  const place = (id: string, gx: number, gy: number) => {
    for (let ring = 0; ring < 50; ring++) {
      for (let dy = -ring; dy <= ring; dy++) for (let dx = -ring; dx <= ring; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
        const k = `${gx + dx},${gy + dy}`;
        if (!used.has(k)) { used.add(k); pos.set(id, { gx: gx + dx, gy: gy + dy }); return; }
      }
    }
  };
  const starts = regions.filter((r) => r.is_start_region);
  const queue: RegionDef[] = [];
  for (const s of starts.length ? starts : regions.slice(0, 1)) { place(s.region_id, pos.size * 4, 0); queue.push(s); }
  while (queue.length || pos.size < regions.length) {
    if (!queue.length) { // disconnected leftovers: park them to the right
      const r = regions.find((x) => !pos.has(x.region_id))!;
      place(r.region_id, 0, 6); queue.push(r);
    }
    const r = queue.shift()!;
    const p = pos.get(r.region_id)!;
    const exits = [...r.exits].sort((a, b) => a.to_region_id.localeCompare(b.to_region_id) || a.x - b.x || a.y - b.y);
    for (const e of exits) {
      const to = content.region.get(e.to_region_id);
      if (!to || pos.has(to.region_id) || !isActive(content, 'region', to.region_id)) continue;
      const [dx, dy] = exitDir(r, e.x, e.y);
      place(to.region_id, p.gx + dx * 2, p.gy + dy * 2);
      queue.push(to);
    }
  }
  return pos;
}

export function buildAtlas(content: ContentBundle, visited: string[], current: string | null, layout = regionLayout(content)): Atlas {
  const seen = new Set(visited.filter((id) => content.region.has(id) && isActive(content, 'region', id)));
  const nodes: AtlasNode[] = [];
  const edges: AtlasEdge[] = [];
  const edgeKeys = new Set<string>();
  for (const id of seen) {
    const r = content.region.get(id)!;
    const p = layout.get(id) ?? { gx: 0, gy: 0 };
    let unknown = 0;
    for (const e of r.exits) {
      if (!seen.has(e.to_region_id)) { if (content.region.has(e.to_region_id) && isActive(content, 'region', e.to_region_id)) unknown++; continue; }
      const k = `${id}>${e.to_region_id}`;
      const hint = e.requires ? e.requires.hint : null;
      if (edgeKeys.has(k)) { // several exits to the same region: keep the unconditional one
        if (!hint) { const ex = edges.find((x) => x.from === id && x.to === e.to_region_id)!; ex.hint = null; }
        continue;
      }
      edgeKeys.add(k);
      edges.push({ from: id, to: e.to_region_id, hint });
    }
    nodes.push({ region_id: id, name: r.name, gx: p.gx, gy: p.gy, bases: r.bases.length, unknown_exits: unknown });
  }
  nodes.sort((a, b) => a.gy - b.gy || a.gx - b.gx);
  return { current: current && seen.has(current) ? current : null, nodes, edges };
}

/** fewest regions travelled; among those, fewest conditional exits. null when no known route. */
export function findRoute(atlas: Pick<Atlas, 'edges'>, from: string, to: string): AtlasEdge[] | null {
  if (from === to) return [];
  const dist = new Map<string, number>([[from, 0]]);
  const prev = new Map<string, AtlasEdge>();
  const open = new Set([from]);
  while (open.size) {
    let cur = ''; let best = Infinity;
    for (const id of open) { const d = dist.get(id)!; if (d < best || (d === best && id < cur)) { best = d; cur = id; } }
    open.delete(cur);
    if (cur === to) break;
    for (const e of atlas.edges) {
      if (e.from !== cur) continue;
      const nd = best + 1 + (e.hint ? 0.01 : 0);
      if (nd < (dist.get(e.to) ?? Infinity)) { dist.set(e.to, nd); prev.set(e.to, e); open.add(e.to); }
    }
  }
  if (!prev.has(to)) return null;
  const path: AtlasEdge[] = [];
  for (let id = to; id !== from;) { const e = prev.get(id)!; path.unshift(e); id = e.from; }
  return path;
}
