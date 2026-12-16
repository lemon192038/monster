import { describe, expect, it } from 'vitest';
import {
  allocateStats, evolve, evolutionCandidates, grantExperience, learnSkill, equipSkills, synthesize, respec, gradeDown, die,
  reviveWithItem, revivalOptions, respawnAfterDeath, runCommand, expToNext, characterStats, validateName, GameError, addItem, useItem, mergeTunables, FIXED_RULES,
  discoverHiddenEvolutions,
} from '../src/index.ts';
import { bundle, cfg, ctx, makeChar, emptyAccountRecords } from './helpers.ts';

const content = bundle();
const levelTo = (s: ReturnType<typeof makeChar>, lv: number) => {
  let total = 0;
  for (let l = s.level; l < lv; l++) total += expToNext(l, cfg);
  grantExperience(s, total, ctx(content));
};
const code = (fn: () => unknown) => { try { fn(); } catch (e) { return (e as GameError).code; } return 'OK'; };

describe('character creation', () => {
  it('starts everyone as the same primordial life with only name and color chosen', () => {
    const a = makeChar(content);
    expect(a.species_id).toBe('primordial_life');
    expect(a.level).toBe(1);
    expect(a.unspent_stat_points).toBe(0);
    expect(Object.keys(a.skills)).toEqual(['skill_pulse']);
    expect(a.hp).toBeGreaterThan(0);
  });
  it('validates names', () => {
    expect(validateName(' ミドリ ')).toBe('ミドリ');
    expect(code(() => validateName('   '))).toBe('VALIDATION_ERROR');
    expect(code(() => validateName('a\u0007b'))).toBe('VALIDATION_ERROR');
    expect(code(() => validateName('x'.repeat(17)))).toBe('VALIDATION_ERROR');
    expect(code(() => validateName('運営です'))).toBe('VALIDATION_ERROR');
  });
});

describe('levels and points', () => {
  it('grants 10 stat points and 3 skill points per level, capped at 100', () => {
    const s = makeChar(content);
    levelTo(s, 5);
    expect(s.level).toBe(5);
    expect(s.unspent_stat_points).toBe(40);
    expect(s.unspent_skill_points).toBe(12);
    grantExperience(s, Number.MAX_SAFE_INTEGER, ctx(content));
    expect(s.level).toBe(100);
    expect(s.unspent_stat_points).toBe(990);
    expect(s.experience).toBe(0);
  });
  it('rejects negative, huge, unknown and over-budget allocations', () => {
    const s = makeChar(content);
    levelTo(s, 2);
    expect(code(() => allocateStats(s, { attack: -1 }, ctx(content)))).toBe('VALIDATION_ERROR');
    expect(code(() => allocateStats(s, { attack: 1e9 }, ctx(content)))).toBe('VALIDATION_ERROR');
    expect(code(() => allocateStats(s, { strength: 1 }, ctx(content)))).toBe('VALIDATION_ERROR');
    expect(code(() => allocateStats(s, { attack: 11 }, ctx(content)))).toBe('VALIDATION_ERROR');
    allocateStats(s, { attack: 6, hp: 4 }, ctx(content));
    expect(s.alloc.attack).toBe(6);
    expect(s.unspent_stat_points).toBe(0);
  });
  it('respec consumes the item and refunds points atomically', () => {
    const s = makeChar(content);
    levelTo(s, 3);
    allocateStats(s, { attack: 20 }, ctx(content));
    expect(code(() => respec(s, 'item_respec', ctx(content)))).toBe('INSUFFICIENT_ITEM');
    expect(s.alloc.attack).toBe(20);
    addItem(s, 'item_respec', 1, ctx(content));
    respec(s, 'item_respec', ctx(content));
    expect(s.alloc.attack).toBe(0);
    expect(s.unspent_stat_points).toBe(20);
    expect(s.inventory.item_respec).toBeUndefined();
  });
});

describe('evolution', () => {
  it('Lv.49 cannot evolve; Lv.50 shows only met candidates', () => {
    const s = makeChar(content);
    const acc = emptyAccountRecords();
    levelTo(s, 49);
    addItem(s, 'item_cell_core', 1, ctx(content));
    expect(evolutionCandidates(s, acc, ctx(content))).toEqual([]);
    levelTo(s, 50);
    const c = evolutionCandidates(s, acc, ctx(content)).map((x) => x.to.species_id);
    expect(c).toEqual(['slime_03']); // 単細胞生命 (item met); 粘液生命 needs 30 defeats -> not shown
  });
  it('resets to Lv.1, clears allocation, keeps SP/synthesis skills only, keeps non-material items, keeps slots', () => {
    const s = makeChar(content);
    const acc = emptyAccountRecords();
    levelTo(s, 50);
    learnSkill(s, 'skill_tackle', ctx(content));
    s.skills.skill_dropped = { method: 'drop', source_id: 'x', at: '' };
    s.skills.skill_steam_burst = { method: 'synthesis', source_id: 'recipe_steam_burst', at: '' };
    equipSkills(s, ['skill_tackle', 'skill_pulse', 'skill_steam_burst', null], ctx(content));
    allocateStats(s, { attack: 100 }, ctx(content));
    addItem(s, 'item_cell_core', 2, ctx(content));
    addItem(s, 'item_herb_small', 5, ctx(content));
    evolve(s, acc, 'slime_03', ctx(content));
    expect(s.species_id).toBe('slime_03');
    expect(s.level).toBe(1);
    expect(s.alloc.attack).toBe(0);
    expect(s.unspent_stat_points).toBe(0);
    expect(Object.keys(s.skills).sort()).toEqual(['skill_divide_strike', 'skill_steam_burst', 'skill_tackle']);
    expect(s.equipped).toEqual(['skill_tackle', null, 'skill_steam_burst', null]);
    expect(s.inventory).toEqual({ item_cell_core: 1, item_herb_small: 5 });
    expect(acc.discovered_species).toContain('slime_03');
    expect(s.last_evolved_species_id).toBe('slime_03');
  });
  it('rejects unmet or unknown targets', () => {
    const s = makeChar(content);
    levelTo(s, 50);
    expect(code(() => evolve(s, emptyAccountRecords(), 'slime_04', ctx(content)))).toBe('EVOLUTION_REQUIREMENT_NOT_MET');
    expect(code(() => evolve(s, emptyAccountRecords(), 'nope', ctx(content)))).toBe('EVOLUTION_REQUIREMENT_NOT_MET');
  });
  it('hidden evolutions are not listed until discovered', () => {
    const c2 = bundle();
    const ev = c2.evolution.get('evo_primordial_to_cell')!;
    ev.condition_group = { ...ev.condition_group, is_hidden: true, discovery_key: 'hid_cell' };
    const s = makeChar(c2);
    const acc = emptyAccountRecords();
    levelTo(s, 50);
    addItem(s, 'item_cell_core', 1, ctx(c2));
    // conditions met => discovered at that moment (§6); before evaluation it is absent
    expect(evolutionCandidates(s, acc, ctx(c2))).toEqual([]);
    discoverHiddenEvolutions(s, acc, ctx(c2));
    expect(evolutionCandidates(s, acc, ctx(c2)).map((x) => x.to.species_id)).toEqual(['slime_03']);
  });
  it('grade-down adds 10% of current values to lower species initial values', () => {
    const s = makeChar(content);
    const acc = emptyAccountRecords();
    levelTo(s, 50);
    addItem(s, 'item_cell_core', 1, ctx(content));
    evolve(s, acc, 'slime_03', ctx(content));
    levelTo(s, 20);
    const before = characterStats(s, content, cfg);
    gradeDown(s, ctx(content));
    expect(s.species_id).toBe('primordial_life');
    expect(s.level).toBe(1);
    expect(s.base_bonus.hp).toBe(Math.floor(before.hp * 0.1));
    const after = characterStats(s, content, cfg);
    expect(after.hp).toBe(content.species.get('primordial_life')!.base_stats.hp + Math.floor(before.hp * 0.1));
  });
});

describe('skills and synthesis', () => {
  it('learns with SP, equips up to 4 unique owned skills', () => {
    const s = makeChar(content);
    levelTo(s, 3);
    learnSkill(s, 'skill_tackle', ctx(content));
    expect(s.unspent_skill_points).toBe(3);
    expect(code(() => learnSkill(s, 'skill_tackle', ctx(content)))).toBe('CONFLICT');
    expect(code(() => learnSkill(s, 'skill_regen', ctx(content)))).toBe('VALIDATION_ERROR'); // min level 5
    expect(code(() => equipSkills(s, ['skill_tackle', 'skill_tackle', null, null], ctx(content)))).toBe('VALIDATION_ERROR');
    expect(code(() => equipSkills(s, ['skill_heavy_blow', null, null, null], ctx(content)))).toBe('VALIDATION_ERROR');
    expect(code(() => equipSkills(s, [null, null, null], ctx(content)))).toBe('VALIDATION_ERROR');
  });
  it('requires recipe item, never consumes ingredients, consumes nothing on wrong answer', () => {
    const s = makeChar(content);
    s.skills.skill_water_shot = { method: 'sp', source_id: null, at: '' };
    s.skills.skill_ember = { method: 'sp', source_id: null, at: '' };
    s.skills.skill_tackle = { method: 'sp', source_id: null, at: '' };
    expect(code(() => synthesize(s, { skill_ids: ['skill_water_shot', 'skill_ember'], recipe_item_id: 'item_recipe_steam' }, ctx(content)))).toBe('INSUFFICIENT_ITEM');
    addItem(s, 'item_recipe_steam', 1, ctx(content));
    expect(synthesize(s, { skill_ids: ['skill_water_shot', 'skill_tackle'], recipe_item_id: 'item_recipe_steam' }, ctx(content))).toEqual({ success: false });
    expect(s.inventory.item_recipe_steam).toBe(1);
    expect(code(() => synthesize(s, { skill_ids: ['skill_water_shot'], recipe_item_id: 'item_recipe_steam' }, ctx(content)))).toBe('VALIDATION_ERROR');
    const r = synthesize(s, { skill_ids: ['skill_ember', 'skill_water_shot'], recipe_item_id: 'item_recipe_steam' }, ctx(content)); // order independent
    expect(r).toEqual({ success: true, skill_id: 'skill_steam_burst' });
    expect(s.skills.skill_water_shot).toBeDefined();
    expect(s.skills.skill_ember).toBeDefined();
    expect(s.skills.skill_steam_burst!.method).toBe('synthesis');
    expect(s.inventory.item_recipe_steam).toBeUndefined();
  });
  it('base-only actions are refused away from base', () => {
    const s = makeChar(content);
    levelTo(s, 3);
    expect(code(() => learnSkill(s, 'skill_tackle', ctx(content, { atBase: false })))).toBe('CONFLICT');
  });
});

describe('items', () => {
  it('heals within combat, refuses when full or missing', () => {
    const s = makeChar(content);
    expect(code(() => useItem(s, 'item_herb_small', ctx(content), { inDungeon: false }))).toBe('INSUFFICIENT_ITEM');
    addItem(s, 'item_herb_small', 2, ctx(content));
    expect(code(() => useItem(s, 'item_herb_small', ctx(content), { inDungeon: false }))).toBe('CONFLICT');
    s.hp = 1;
    useItem(s, 'item_herb_small', ctx(content, { inCombat: true }), { inDungeon: false });
    expect(s.hp).toBe(41);
    expect(s.inventory.item_herb_small).toBe(1);
    expect(code(() => useItem(s, 'item_escape', ctx(content), { inDungeon: false }))).toBe('INSUFFICIENT_ITEM');
  });
});

describe('death and revival', () => {
  const setup = () => {
    const s = makeChar(content);
    const acc = emptyAccountRecords();
    levelTo(s, 50);
    addItem(s, 'item_cell_core', 1, ctx(content));
    evolve(s, acc, 'slime_03', ctx(content));
    levelTo(s, 30);
    allocateStats(s, { attack: 100, hp: 50 }, ctx(content));
    s.skills.skill_tackle = { method: 'sp', source_id: null, at: '2026-01-01' };
    s.skills.skill_heavy_blow = { method: 'sp', source_id: null, at: '2026-01-02' };
    s.skills.skill_drop = { method: 'drop', source_id: null, at: '2026-01-03' };
    addItem(s, 'item_herb_small', 10, ctx(content));
    return { s, acc };
  };
  it('death runs once; without revival exactly one random learned skill is lost and everything else is kept', () => {
    const { s } = setup();
    s.equipped = ['skill_tackle', 'skill_heavy_blow', 'skill_drop', 'skill_divide_strike'];
    const before = { species: s.species_id, level: s.level, alloc: { ...s.alloc }, skills: Object.keys(s.skills).sort() };
    expect(die(s, ctx(content))).toBe(true);
    expect(die(s, ctx(content))).toBe(false);
    expect(s.records.deaths).toBe(1);
    const r = respawnAfterDeath(s, { ...ctx(content), rng: () => 0.99 }, 0);
    expect(r.lost_skill).toBe('skill_tackle'); // last of the sorted learned (non-species) skills
    expect(s.life_state).toBe('alive');
    expect(s.species_id).toBe(before.species);
    expect(s.level).toBe(before.level);
    expect(s.alloc).toEqual(before.alloc);
    expect(Object.keys(s.skills).sort()).toEqual(before.skills.filter((x) => x !== 'skill_tackle'));
    expect(s.skills.skill_divide_strike).toBeDefined(); // species skill is never lost
    expect(s.equipped).toEqual([null, 'skill_heavy_blow', 'skill_drop', 'skill_divide_strike']);
    expect(s.inventory.item_herb_small).toBe(10);
    expect(s.hp).toBeGreaterThan(0);
    expect(() => respawnAfterDeath(s, ctx(content), 0)).toThrow(); // not dead: no second penalty
  });
  it('the lost skill is chosen at random among learned skills; with none learned nothing is lost', () => {
    const lost = new Set<string>();
    for (const v of [0, 0.4, 0.99]) {
      const { s } = setup();
      die(s, ctx(content));
      lost.add(respawnAfterDeath(s, { ...ctx(content), rng: () => v }, 0).lost_skill!);
    }
    expect([...lost].sort()).toEqual(['skill_drop', 'skill_heavy_blow', 'skill_tackle']);
    const { s } = setup();
    for (const k of ['skill_tackle', 'skill_heavy_blow', 'skill_drop']) delete s.skills[k];
    die(s, ctx(content));
    expect(respawnAfterDeath(s, ctx(content), 0).lost_skill).toBeNull();
    expect(Object.keys(s.skills)).toEqual(['skill_divide_strike']);
  });
  it('dungeon death without revival loses a share of unprotected items', () => {
    const { s } = setup();
    addItem(s, 'item_cave_key', 1, ctx(content));
    s.dungeon = { dungeon_id: 'cave_1', floor: 2 };
    die(s, ctx(content));
    const r = respawnAfterDeath(s, ctx(content), 20);
    expect(r.lost_items).toEqual({ item_herb_small: 2 });
    expect(s.inventory.item_cave_key).toBe(1);
  });
  it('only the full revival item revives (owner decision); the other revival items are no longer usable', () => {
    const { s } = setup();
    for (const it of ['item_revive_low', 'item_revive_mid', 'item_revive_high', 'item_revive_full']) addItem(s, it, 1, ctx(content));
    die(s, ctx(content));
    expect(revivalOptions(s, ctx(content)).map((o) => o.item_id)).toEqual(['item_revive_full']);
    for (const it of ['item_revive_low', 'item_revive_mid', 'item_revive_high']) expect(() => reviveWithItem(s, it, ctx(content))).toThrow();
    expect(s.life_state).toBe('dead');
    reviveWithItem(s, 'item_revive_full', ctx(content));
    expect(s.life_state).toBe('alive');
    expect(s.level).toBe(30);
    expect(s.alloc.attack).toBe(100);
    expect(s.skills.skill_drop).toBeDefined();
    expect(s.inventory.item_revive_full).toBeUndefined();
    expect(s.inventory.item_revive_low).toBe(1); // kept, just not usable
    expect(s.inventory.item_herb_small).toBe(10);
  });
});

describe('command envelope', () => {
  it('is idempotent by command_id and rejects stale versions', () => {
    const s0 = makeChar(content);
    levelTo(s0, 2);
    const v = s0.version;
    const a = runCommand(s0, 'cmd_00000001', v, (d) => allocateStats(d, { attack: 5 }, ctx(content)));
    expect(a.state.alloc.attack).toBe(5);
    expect(a.state.version).toBe(v + 1);
    const b = runCommand(a.state, 'cmd_00000001', v, (d) => allocateStats(d, { attack: 5 }, ctx(content)));
    expect(b.outcome.replayed).toBe(true);
    expect(b.state.alloc.attack).toBe(5);
    expect(code(() => runCommand(a.state, 'cmd_00000002', v, (d) => allocateStats(d, { attack: 1 }, ctx(content))))).toBe('VERSION_CONFLICT');
    expect(code(() => runCommand(a.state, 'bad', v + 1, () => 1))).toBe('VALIDATION_ERROR');
  });
});

describe('config', () => {
  it('fixed rules cannot be overridden and bad values are rejected', () => {
    const { config, rejected } = mergeTunables({ progression: { exp_base: 30, max_level: 200 }, combat: { parry_window_ms: -5 } });
    expect(config.progression.exp_base).toBe(30);
    expect(rejected).toContain('$.progression.max_level');
    expect(rejected).toContain('$.combat.parry_window_ms');
    expect(FIXED_RULES.max_level).toBe(100);
  });
});

describe('going back to a past species (owner decision 2026-12-16)', () => {
  it('any level, back to Lv.1, only species from the history, no items', async () => {
    const { revertSpecies, pastSpecies } = await import('../src/index.ts');
    const s = makeChar(content);
    const acc = emptyAccountRecords();
    const start = s.species_id;
    expect(pastSpecies(s, content)).toEqual([]);
    levelTo(s, 50);
    addItem(s, 'item_cell_core', 1, ctx(content));
    s.inventory.item_herb_small = 2;
    equipSkills(s, ['item:item_herb_small', null, null, null], ctx(content));
    evolve(s, acc, 'slime_03', ctx(content));
    levelTo(s, 7);
    expect(pastSpecies(s, content).map((x) => x.species_id)).toEqual([start]);
    expect(code(() => revertSpecies(s, acc, 'slime_04', ctx(content)))).toBe('CONFLICT');
    revertSpecies(s, acc, start, ctx(content));
    expect(s.species_id).toBe(start);
    expect(s.level).toBe(1);
    expect(s.equipped[0]).toBe('item:item_herb_small'); // item slots survive evolution and going back
    expect(s.evolution_history.at(-1)!.kind).toBe('revert');
    expect(pastSpecies(s, content).map((x) => x.species_id)).toEqual(['slime_03']);
    revertSpecies(s, acc, 'slime_03', ctx(content));
    expect(s.species_id).toBe('slime_03');
  });
});
