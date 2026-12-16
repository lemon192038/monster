import { describe, expect, it } from 'vitest';
import { adminGrant, GameError } from '../src/index.ts';
import { bundle, cfg, ctx, makeChar, emptyAccountRecords } from './helpers.ts';

const content = bundle();
describe('admin grants', () => {
  it('item_remove recalls up to the held amount and refuses when none is held (クトゥルフの核 → 古物神の核 exchange)', () => {
    const st = makeChar(content), acc = emptyAccountRecords(), c = ctx(content);
    st.inventory.item_core_cthulhu = 1;
    expect(adminGrant(st, acc, { type: 'item_remove', item_id: 'item_core_cthulhu', qty: 5 }, c).summary).toMatch(/×1を回収/);
    expect(st.inventory.item_core_cthulhu).toBeUndefined();
    expect(() => adminGrant(st, acc, { type: 'item_remove', item_id: 'item_core_cthulhu', qty: 1 }, c)).toThrow(/持っていません/);
    adminGrant(st, acc, { type: 'item', item_id: 'item_core_yok_023', qty: 1 }, c);
    expect(st.inventory.item_core_yok_023).toBe(1);
  });
  it('item, level (with points), experience, points, skill, title, decoration, species, heal', () => {
    const st = makeChar(content), acc = emptyAccountRecords(), c = ctx(content);
    expect(adminGrant(st, acc, { type: 'item', item_id: 'item_herb_small', qty: 3 }, c).summary).toMatch(/×3/);
    expect(st.inventory.item_herb_small).toBe(3);
    adminGrant(st, acc, { type: 'level', level: 50 }, c);
    expect(st.level).toBe(50);
    expect(st.unspent_stat_points).toBe(49 * cfg.fixed.stat_points_per_level);
    expect(st.unspent_skill_points).toBe(49 * cfg.fixed.skill_points_per_level);
    expect(() => adminGrant(st, acc, { type: 'level', level: 40 }, c)).toThrow(GameError);
    expect(() => adminGrant(st, acc, { type: 'level', level: 101 }, c)).toThrow(GameError);
    adminGrant(st, acc, { type: 'stat_points', amount: 5 }, c);
    expect(st.unspent_stat_points).toBe(495);
    adminGrant(st, acc, { type: 'skill', skill_id: 'skill_ember' }, c);
    expect(st.skills.skill_ember?.method).toBe('event');
    expect(() => adminGrant(st, acc, { type: 'skill', skill_id: 'skill_ember' }, c)).toThrow(/習得済み/);
    adminGrant(st, acc, { type: 'title', title_id: 'title_evolver' }, c);
    expect(acc.titles).toContain('title_evolver');
    adminGrant(st, acc, { type: 'decoration', decoration_id: 'deco_frame_moss' }, c);
    expect(acc.decorations).toContain('deco_frame_moss');
    adminGrant(st, acc, { type: 'discover_species', species_id: 'slime_03' }, c);
    expect(acc.discovered_species).toContain('slime_03');
    st.hp = 1;
    adminGrant(st, acc, { type: 'heal' }, c);
    expect(st.hp).toBeGreaterThan(1);
    const lv = st.level;
    adminGrant(st, acc, { type: 'experience', amount: 10_000_000 }, c);
    expect(st.level).toBeGreaterThan(lv);
  });
  it('rejects bad input', () => {
    const st = makeChar(content), acc = emptyAccountRecords(), c = ctx(content);
    for (const b of [{ type: 'money' }, { type: 'item', item_id: 'x', qty: 1 }, { type: 'item', item_id: 'item_herb_small', qty: 0 }, { type: 'item', item_id: 'item_herb_small', qty: 1e9 }, { type: 'stat_points', amount: -1 }, { type: 'title', title_id: 'nope' }])
      expect(() => adminGrant(st, acc, b, c)).toThrow(GameError);
  });
});
