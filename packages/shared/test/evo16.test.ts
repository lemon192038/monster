import { describe, expect, it } from 'vitest';
import { evolve, evolutionCandidates, discoverHiddenEvolutions, expToNext, grantExperience, addItem, itemLabel, UNKNOWN_CORE_NAME, bestiaryEntry, GameError, World, mulberry32, newExplored, evolutionOverview, conditionCtx } from '../src/index.ts';
import { bundle, cfg, ctx, makeChar, emptyAccountRecords } from './helpers.ts';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { root } from './helpers.ts';

// 資料16: 360 species from the starting species, one core each, consumed on success; drop rates per route stage.
const content = bundle();
const SRC = JSON.parse(readFileSync(join(root, 'docs/spec/16_進化アイテム_ドロップデータ.json'), 'utf8'));
const code = (fn: () => unknown) => { try { fn(); } catch (e) { return (e as GameError).code; } return 'OK'; };
const levelTo = (s: ReturnType<typeof makeChar>, lv: number) => {
  let total = 0;
  for (let l = s.level; l < lv; l++) total += expToNext(l, cfg);
  grantExperience(s, total, ctx(content));
};
const sid = (id: string) => `sp_${id.toLowerCase().replace('-', '_')}`;
const core = (id: string) => `item_core_${id.toLowerCase().replace('-', '_')}`;

describe('資料16 data', () => {
  it('360 species, 360 cores, 360 evolutions; 36 branch from the starting species; every species is reachable', () => {
    const evo = [...content.evolution.values()].filter((e) => e.evolution_id.startsWith('evo16_'));
    expect(evo).toHaveLength(360);
    expect(evo.filter((e) => e.from_species_id === 'primordial_life')).toHaveLength(36);
    for (const s of SRC.species) {
      expect(content.species.get(sid(s.id))?.display_name).toBe(s.name);
      expect(content.item.get(core(s.id))?.evolution_target_species_id).toBe(sid(s.id));
    }
    const reach = new Set(['primordial_life']);
    for (let k = 0; k < 6; k++) for (const e of evo) if (reach.has(e.from_species_id)) reach.add(e.to_species_id);
    expect(SRC.species.every((s: { id: string }) => reach.has(sid(s.id)))).toBe(true);
  });
  it('each core drops from the named enemy at the rate of its stage (資料16 §2)', () => {
    const rate: Record<string, number[]> = { 通常進化: [12, 9, 6, 4, 3], 特殊進化: [4, 2.5, 1.5, 0.8, 0.35] };
    const byName = new Map([...content.enemy.values()].map((e) => [e.display_name, e]));
    for (const it of SRC.evolution_item_system.items) {
      const e = byName.get(it.drop_enemy)!;
      expect(e, it.drop_enemy).toBeDefined();
      const d = e.drops.find((x) => x.item_id === core(it.species_id))!;
      expect(d.chance).toBeCloseTo(rate[it.candidate_type]![it.stage - 1]! / 100, 6);
      // and the enemy actually spawns in the named region
      const regionName = it.drop_region.split('・')[0];
      const reg = [...content.region.values()].find((r) => r.name === regionName)!;
      expect(reg.spawn_rules.some((r) => r.enemy_id === e.enemy_id), `${it.drop_enemy} in ${regionName}`).toBe(true);
    }
  });
});

describe('資料16 evolution', () => {
  it('a branch shows only with its core at Lv.50; the core is consumed on success and only then', () => {
    const s = makeChar(content);
    const acc = emptyAccountRecords();
    levelTo(s, 50);
    const target = sid('HUM-001');
    expect(evolutionCandidates(s, acc, ctx(content)).map((c) => c.to.species_id)).not.toContain(target);
    addItem(s, core('HUM-001'), 2, ctx(content));
    expect(evolutionCandidates(s, acc, ctx(content)).map((c) => c.to.species_id)).toContain(target);
    expect(code(() => evolve(s, acc, sid('HUM-002'), ctx(content)))).toBe('EVOLUTION_REQUIREMENT_NOT_MET');
    expect(s.inventory[core('HUM-001')]).toBe(2);
    evolve(s, acc, target, ctx(content));
    expect(s.species_id).toBe(target);
    expect(s.inventory[core('HUM-001')]).toBe(1);
  });
  it('stage 2 also needs the region visited; special routes stay hidden until all their conditions are met', () => {
    const s = makeChar(content);
    const acc = emptyAccountRecords();
    s.species_id = sid('HUM-001');
    levelTo(s, 50);
    addItem(s, core('HUM-002'), 1, ctx(content));
    // the common start is always offered (owner decision 2026-12-15); the lineage route needs the region too
    const own = () => evolutionCandidates(s, acc, ctx(content)).map((c) => c.to.species_id).filter((x) => x !== 'primordial_life');
    expect(own()).toHaveLength(0);
    s.visited_regions = [...s.visited_regions, 'region_cavern'];
    expect(own()).toEqual([sid('HUM-002')]);
    // special stage 1 from the normal stage-3 species
    const sp = SRC.species.find((x: { candidate_type: string; evolution: { stage: number } }) => x.candidate_type !== 'normal' && x.evolution.stage === 1);
    s.species_id = sid(sp.evolution.predecessor_id);
    expect(evolutionCandidates(s, acc, ctx(content)).map((c) => c.to.species_id)).not.toContain(sid(sp.id));
    addItem(s, core(sp.id), 1, ctx(content));
    expect(discoverHiddenEvolutions(s, acc, ctx(content))).toContain(`evo16_${sp.id}`);
    expect(evolutionCandidates(s, acc, ctx(content)).map((c) => c.to.species_id)).toContain(sid(sp.id));
  });
});

describe('資料16 secrecy', () => {
  it('owner exception 2026-12-14: a core always shows its real name, in the inventory label and in drop notices', () => {
    const id = core('DRG-021');
    expect(itemLabel(content, id, []).name).toBe('フェニックスの進化核');
    expect(itemLabel(content, id, [sid('DRG-021')]).name).toBe('フェニックスの進化核');
    const region = { ...content.region.get('grassland')!, spawn_rules: [], boss_points: [] };
    const sent: { t: string; text?: string }[] = [];
    const w = new World({ instanceId: 'f', kind: 'field', region, content, cfg, rng: mulberry32(1), now: 0, host: { send: (_i, m) => sent.push(m as never), markDirty() {}, markAccountDirty() {}, transfer() {}, audit() {} } });
    const st = makeChar(content);
    st.pos = { x: 11.5, y: 34.5 };
    w.addPlayer(st, emptyAccountRecords(), newExplored(region.width, region.height), { id: null, members: [] });
    w.drops.set('d', { id: 'd', item_id: id, qty: 1, x: 11.5, y: 34.5, expiresAt: 1e12, claimedBy: null });
    w.tick(50);
    const txt = sent.filter((m) => m.t === 'notice').map((m) => m.text).join(' ');
    expect(txt).toContain('フェニックスの進化核');
    expect(txt).not.toContain(UNKNOWN_CORE_NAME);
  });
});

describe('bestiary details', () => {
  const acc = (discovered: string[]) => ({ ...emptyAccountRecords(), discovered_species: discovered });
  it('shows where an enemy appears and every drop with its rate and amount', () => {
    const e = bestiaryEntry('sp_e16_001', acc(['sp_e16_001']), content, null)!;
    expect(e.encounters.length).toBeGreaterThan(0);
    const places = e.encounters.flatMap((x) => x.places);
    expect(places.length).toBeGreaterThan(0);
    for (const p of places) expect(p.name).not.toBe('');
    const en = content.enemy.get('enemy_e16_001')!;
    expect(e.drops.length).toBe(en.drops.length);
    expect(e.drops.map((d) => d.chance_percent).sort()).toEqual(en.drops.map((d) => Math.round(d.chance * 10000) / 100).sort());
    // owner exception 2026-12-14: cores are named even when their species is undiscovered
    expect(e.drops.some((d) => d.display_name === UNKNOWN_CORE_NAME)).toBe(false);
    expect(e.drops.find((d) => d.item_id === 'item_core_hum_001')!.display_name).toBe(content.item.get('item_core_hum_001')!.display_name);
    const known = bestiaryEntry('sp_e16_001', acc(['sp_e16_001', 'sp_hum_001']), content, null)!;
    expect(known.drops.find((d) => d.item_id === 'item_core_hum_001')!.display_name).toBe(content.item.get('item_core_hum_001')!.display_name);
  });
  it('boss and dungeon appearances are named', () => {
    const boss = [...content.region.values()].find((r) => r.boss_points.length)!;
    const sp = content.enemy.get(boss.boss_points[0]!.enemy_id)!.species_id;
    const e = bestiaryEntry(sp, acc([sp]), content, null)!;
    expect(e.encounters.flatMap((x) => x.places)).toContainEqual({ kind: 'region', name: boss.name, note: 'ボス出現地点' });
    expect(bestiaryEntry(sp, acc([]), content, null)).toBeNull();
  });
});

describe('evolution overview (owner exception 2026-12-14)', () => {
  it('lists every route from the current species with its items and conditions, even below the unlock level', () => {
    const st = makeChar(content);
    st.level = 1;
    const c = ctx(content);
    const routes = evolutionOverview(st, emptyAccountRecords(), content, cfg, conditionCtx(st, c));
    const all = [...content.evolution.values()].filter((e) => e.from_species_id === st.species_id);
    expect(routes.length).toBe(all.length);
    expect(routes.every((r) => !r.ready)).toBe(true);
    expect(routes.every((r) => r.requirements.some((q) => q.label === `Lv.${cfg.fixed.evolution_unlock_level}以上` && !q.met))).toBe(true);
    const withCore = routes.find((r) => r.required_items.length)!;
    expect(withCore.required_items[0]!.name).not.toBe(UNKNOWN_CORE_NAME);
    expect(withCore.requirements.some((q) => q.label.startsWith(withCore.required_items[0]!.name))).toBe(true);
    st.level = 50;
    st.inventory[withCore.required_items[0]!.item_id] = 1;
    const again = evolutionOverview(st, emptyAccountRecords(), content, cfg, conditionCtx(st, ctx(content)));
    const r2 = again.find((r) => r.evolution_id === withCore.evolution_id)!;
    expect(r2.requirements.find((q) => q.label.startsWith(withCore.required_items[0]!.name))!.met).toBe(true);
  });
});

describe('資料16 spawn mix (owner request 2026-12-15: 通常種・上位種・希少種 in natural proportions)', () => {
  it('希少種 are rare and at most one per area; 上位種 occasional; ordinary carriers common', () => {
    const region = content.region.get('region_cliff')!;
    let t = Date.parse('2026-12-15T03:00:00Z');
    const w = new World({
      instanceId: 'field:region_cliff', kind: 'field', region, floor: 0, entryNonce: 0, content, cfg, rng: mulberry32(11), now: t,
      host: { send() {}, markDirty() {}, markAccountDirty() {}, transfer() {}, audit() {} },
    });
    const en = () => [...(w as unknown as { enemies: Map<string, { def: { display_name: string; enemy_id: string; description: string } }> }).enemies.values()];
    const pool = new Map(region.spawn_rules.map((r) => [r.enemy_id, r.pool?.id]));
    const kind = (e: ReturnType<typeof en>[number]) => !e.def.enemy_id.startsWith('enemy_e16') ? 'other' : pool.get(e.def.enemy_id) === 'rare16' ? 'rare' : pool.get(e.def.enemy_id) === 'upper16' ? 'upper' : 'normal';
    // the pools follow the names in 資料16: every 希少種 is in the rare pool
    for (const r of region.spawn_rules) if (content.enemy.get(r.enemy_id)!.display_name.startsWith('希少種・')) expect(r.pool?.id).toBe('rare16');
    const samples = { rare: 0, upper: 0, normal: 0, other: 0 };
    let maxRare = 0, maxUpper = 0;
    for (let k = 0; k < 20 * 60 * 30; k++) { // 30 minutes of 50 ms ticks
      t += 50; w.tick(t);
      if (k % 200 === 0) {
        const c = { rare: 0, upper: 0, normal: 0, other: 0 };
        for (const e of en()) c[kind(e)]++;
        maxRare = Math.max(maxRare, c.rare); maxUpper = Math.max(maxUpper, c.upper);
        for (const key of Object.keys(c) as (keyof typeof c)[]) samples[key] += c[key];
      }
    }
    expect(maxRare).toBe(1);
    expect(maxUpper).toBeLessThanOrEqual(3);
    expect(samples.normal).toBeGreaterThan(samples.upper * 2);
    expect(samples.upper).toBeGreaterThan(samples.rare);
  });
});

describe('universal evolution targets (owner decision 2026-12-15)', () => {
  it('原始生命体, 夢界神 and 旧神 are offered from any lineage at Lv.50; the gods need their core', () => {
    const s = makeChar(content);
    const acc = emptyAccountRecords();
    levelTo(s, 50);
    addItem(s, core('ANG-001'), 1, ctx(content));
    evolve(s, acc, sid('ANG-001'), ctx(content)); // an angel lineage, unrelated to the dream / deep-sea routes
    levelTo(s, 50);
    const ids = () => evolutionCandidates(s, acc, ctx(content)).map((c) => c.to.species_id);
    expect(ids()).toContain('primordial_life');
    expect(ids()).not.toContain('sp_hypnos_dreamgod');
    expect(ids()).not.toContain('sp_cthulhu_oldgod');
    addItem(s, 'item_core_hypnos', 1, ctx(content));
    addItem(s, 'item_core_cthulhu', 1, ctx(content));
    expect(ids()).toEqual(expect.arrayContaining(['sp_hypnos_dreamgod', 'sp_cthulhu_oldgod']));
    // shown in the evolution tab with their real names and conditions
    const ov = evolutionOverview(s, acc, content, cfg, conditionCtx(s, ctx(content)));
    expect(JSON.stringify(ov)).toContain('夢界神');
    evolve(s, acc, 'sp_cthulhu_oldgod', ctx(content));
    expect(s.species_id).toBe('sp_cthulhu_oldgod');
    expect(s.inventory.item_core_cthulhu ?? 0).toBe(0);
    // and back to the common start from a god, no item needed
    levelTo(s, 50);
    expect(ids()).toContain('primordial_life');
    expect(ids()).toContain('sp_hypnos_dreamgod');
    evolve(s, acc, 'primordial_life', ctx(content));
    expect(s.species_id).toBe('primordial_life');
    expect(s.level).toBe(1);
  });
  it('generated routes never duplicate an explicit one and never lead to the same species', () => {
    const evo = [...content.evolution.values()];
    const pairs = evo.map((e) => `${e.from_species_id}>${e.to_species_id}`);
    expect(new Set(pairs).size).toBe(pairs.length);
    expect(evo.some((e) => e.from_species_id === e.to_species_id)).toBe(false);
    expect(evo.some((e) => e.from_species_id.startsWith('sp_e16_'))).toBe(false);
  });
});

describe('隠し進化は1段上のTIER相当 (owner 2026-12-15)', () => {
  const sp = (x: { id: string }) => content.species.get(`sp_${x.id.toLowerCase().replace('-', '_')}`)!;
  const avg = (xs: { base_stats: Record<string, number> }[], k: string) => xs.reduce((a, x) => a + x.base_stats[k]!, 0) / xs.length;
  const rows = SRC.species as { id: string; tier: string; candidate_type: string; base_stats: Record<string, number> }[];
  it('hidden TIER1..3 match the next tier\'s normal average; hidden TIER4 matches TIER5 (the gods); normal species keep the material', () => {
    for (const [t, next] of [['TIER1', 'TIER2'], ['TIER2', 'TIER3'], ['TIER3', 'TIER4']] as const) {
      const hidden = rows.filter((r) => r.tier === t && r.candidate_type !== 'normal').map(sp);
      const target = rows.filter((r) => r.tier === next && r.candidate_type === 'normal').map(sp);
      for (const k of ['hp', 'attack', 'magic_attack', 'speed']) expect(Math.abs(avg(hidden, k) - avg(target, k)) / avg(target, k), `${t} ${k}`).toBeLessThan(0.02);
    }
    const t4 = rows.filter((r) => r.tier === 'TIER4' && r.candidate_type !== 'normal').map(sp);
    const gods = ['sp_hypnos_dreamgod', 'sp_cthulhu_oldgod'].map((id) => content.species.get(id)!);
    expect(Math.abs(avg(t4, 'hp') - avg(gods, 'hp')) / avg(gods, 'hp')).toBeLessThan(0.02);
    const hum = rows.find((r) => r.id === 'HUM-001')!;
    expect(sp(hum).base_stats.hp).toBe(hum.base_stats.HP);
  });
});
