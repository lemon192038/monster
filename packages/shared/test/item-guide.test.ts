import { describe, expect, it } from 'vitest';
import { itemGuide, searchItems } from '../src/index.ts';
import { bundle } from './helpers.ts';

// 素材検索 (owner request 2026-12-16): every item, owned or not, with all sources and uses.
const content = bundle();

describe('item search and guide', () => {
  it('finds items by name, including ones nobody holds', () => {
    const r = searchItems(content, '忘却', '', 0, 30);
    expect(r.items.map((x) => x.item_id)).toContain('item_respec');
    expect(searchItems(content, '', '', 0, 30).total).toBeGreaterThan(30);
  });
  it('lists every region boss dropping the respec item at 10%', () => {
    const g = itemGuide(content, 'item_respec')!;
    const bossDrops = g.drops.filter((d) => d.chance_percent === 10);
    expect(bossDrops.length).toBe([...content.enemy.values()].filter((e) => e.enemy_class === 'region_boss').length);
    expect(bossDrops.every((d) => d.places.length > 0)).toBe(true);
  });
  it('shows hidden and evolve-from-any uses of god cores', () => {
    const g = itemGuide(content, 'item_core_thor')!;
    expect(g.uses.some((u) => u.text.startsWith('すべての種族 → '))).toBe(true);
    expect(g.uses.length).toBeLessThan(40);
    expect(g.sources.some((s) => s.kind === '踏破報酬（毎回）')).toBe(true);
  });
  it('returns null for unknown ids', () => {
    expect(itemGuide(content, 'nope')).toBeNull();
  });
});
