// Account-level records: discoveries, achievements, titles, decorations (§12, §18, §25, §46).
import type { AccountRecords, AchievementCondition, CharacterState, ContentBundle, DayPeriod, EnemyClass, SpeciesDef, WeatherId } from '../types.ts';
import { isActive, DAY_PERIOD_LABELS, WEATHER_LABELS } from '../types.ts';
import { itemLabel } from './views.ts';
import { fail } from '../errors.ts';

export function discoverSpecies(account: AccountRecords, speciesId: string, content: ContentBundle): boolean {
  if (!content.species.has(speciesId) || account.discovered_species.includes(speciesId)) return false;
  account.discovered_species.push(speciesId);
  return true;
}

function condMet(c: AchievementCondition, s: CharacterState, a: AccountRecords): boolean {
  switch (c.type) {
    case 'level': return s.level >= c.value;
    case 'evolutions': return s.records.evolutions >= c.value;
    case 'discovered': return a.discovered_species.length >= c.value;
    case 'defeats': return (c.target_id ? s.records.defeats[c.target_id] ?? 0 : s.records.total_defeats) >= c.value;
    case 'synthesis': return s.records.synthesis >= c.value;
    case 'dungeon_floor': return (s.dungeon_progress[c.dungeon_id]?.highest_floor ?? 0) >= c.value;
    case 'duel_wins': return s.records.duel_wins >= c.value;
    case 'boss_defeats': return s.records.boss_defeats >= c.value;
    case 'regions_visited': return s.visited_regions.length >= c.value;
  }
}

/** Unlocks achievements and grants their title/decoration rewards only (no abilities/items). Returns new ids. */
export function evaluateAchievements(s: CharacterState, a: AccountRecords, content: ContentBundle, nowIso: string): string[] {
  const out: string[] = [];
  for (const ach of content.achievement.values()) {
    if (a.achievements[ach.achievement_id]) continue;
    if (!condMet(ach.condition, s, a)) continue;
    a.achievements[ach.achievement_id] = nowIso;
    for (const t of ach.reward_title_ids) if (content.title.has(t) && !a.titles.includes(t)) a.titles.push(t);
    for (const d of ach.reward_decoration_ids) if (content.decoration.has(d) && !a.decorations.includes(d)) a.decorations.push(d);
    out.push(ach.achievement_id);
  }
  return out;
}

export const MAX_SUB_TITLES = 3;

export function setTitles(a: AccountRecords, main: unknown, subs: unknown) {
  if (main !== null && (typeof main !== 'string' || !a.titles.includes(main))) fail('VALIDATION_ERROR', '所持していない称号です');
  if (!Array.isArray(subs) || subs.length > MAX_SUB_TITLES) fail('VALIDATION_ERROR', `サブ称号は${MAX_SUB_TITLES}つまでです`);
  const uniq = [...new Set(subs)];
  for (const s of uniq) if (typeof s !== 'string' || !a.titles.includes(s) || s === main) fail('VALIDATION_ERROR', '所持していない称号です');
  a.main_title_id = main as string | null;
  a.sub_title_ids = uniq as string[];
}

export function setDecorations(a: AccountRecords, input: unknown, content: ContentBundle) {
  if (typeof input !== 'object' || input === null) fail('VALIDATION_ERROR');
  const next: AccountRecords['equipped_decorations'] = {};
  for (const slot of ['frame', 'background', 'nameplate'] as const) {
    const v = (input as Record<string, unknown>)[slot];
    if (v === undefined || v === null) continue;
    const d = typeof v === 'string' ? content.decoration.get(v) : undefined;
    if (!d || d.slot !== slot || !a.decorations.includes(d.decoration_id)) fail('VALIDATION_ERROR', '所持していない装飾です');
    next[slot] = d.decoration_id;
  }
  a.equipped_decorations = next;
}

/** Full bestiary details for a discovered species only (§25). Undiscovered => null, never partial. */
export function bestiaryEntry(speciesId: string, a: AccountRecords, content: ContentBundle, s: CharacterState | null) {
  if (!a.discovered_species.includes(speciesId)) return null;
  const sp = content.species.get(speciesId);
  if (!sp) return null;
  return {
    ...speciesPublicDetail(sp, content),
    habitats: habitatsForSpecies(sp, content),
    encounters: encountersForSpecies(sp, content),
    drops: dropsForSpecies(sp, content, a.discovered_species),
    evolutions_known: [...content.evolution.values()]
      .filter((e) => e.from_species_id === speciesId && a.discovered_species.includes(e.to_species_id) && a.discovered_evolutions.includes(e.condition_group.discovery_key ?? e.evolution_id))
      .map((e) => ({ evolution_id: e.evolution_id, to_species_id: e.to_species_id, to_name: content.species.get(e.to_species_id)?.display_name ?? '' })),
    evolves_from_known: [...content.evolution.values()]
      .filter((e) => e.to_species_id === speciesId && a.discovered_species.includes(e.from_species_id) && a.discovered_evolutions.includes(e.condition_group.discovery_key ?? e.evolution_id))
      .map((e) => ({ evolution_id: e.evolution_id, from_species_id: e.from_species_id, from_name: content.species.get(e.from_species_id)?.display_name ?? '' })),
    defeat_count: s ? s.records.defeats[speciesId] ?? 0 : 0,
  };
}

export function speciesPublicDetail(sp: SpeciesDef, content: ContentBundle) {
  return {
    species_id: sp.species_id,
    display_name: sp.display_name,
    category: content.category.get(sp.category_id)?.display_name ?? sp.category_id,
    category_id: sp.category_id,
    rarity_tier: sp.rarity_tier,
    existence_rank: sp.existence_rank,
    description: sp.description,
    base_stats: sp.base_stats,
    growth_profile: sp.growth_profile,
    body_size: sp.body_size,
    primary_attribute: sp.primary_attribute,
    secondary_attributes: sp.secondary_attributes,
    resistances: sp.resistances,
    weaknesses: sp.weaknesses,
    movement_traits: sp.movement_traits,
    asset_set_id: sp.asset_set_id,
    skills: sp.exclusive_skill_ids.map((id) => content.skill.get(id)).filter((x) => !!x).map((x) => ({ skill_id: x!.skill_id, display_name: x!.display_name, description: x!.description })),
  };
}

export const ENEMY_CLASS_LABEL: Record<EnemyClass, string> = {
  normal: '通常', strong: '強敵', rare: '希少', region_boss: '地域ボス', wandering_boss: '徘徊ボス', hidden_boss: '隠しボス', dungeon_boss: 'ダンジョンボス',
  mythic: '神話級', divine: '神域級', creation: '創造級', transcendent: '超越級', world_boss: 'ワールドボス',
};

const whenLabel = (r: { periods?: DayPeriod[]; weather?: WeatherId[] }) => [
  r.periods?.length ? `${r.periods.map((x) => DAY_PERIOD_LABELS[x] ?? x).join('・')}のみ` : '',
  r.weather?.length ? `${r.weather.map((x) => WEATHER_LABELS[x] ?? x).join('・')}のとき` : '',
].filter(Boolean).join('、');

/** where each enemy of this species appears: regions, dungeon floors, bosses (published content only) */
function encountersForSpecies(sp: SpeciesDef, content: ContentBundle) {
  const out: { enemy_id: string; name: string; class: string; level_min: number; level_max: number; places: { kind: 'region' | 'dungeon'; name: string; note: string }[] }[] = [];
  for (const e of content.enemy.values()) {
    if (e.species_id !== sp.species_id || !isActive(content, 'enemy', e.enemy_id)) continue;
    const places: { kind: 'region' | 'dungeon'; name: string; note: string }[] = [];
    const when = whenLabel;
    for (const r of content.region.values()) {
      if (!isActive(content, 'region', r.region_id)) continue;
      for (const sr of r.spawn_rules) if (sr.enemy_id === e.enemy_id) places.push({ kind: 'region', name: r.name, note: when(sr) || '常時' });
      if (r.boss_points.some((b) => b.enemy_id === e.enemy_id)) places.push({ kind: 'region', name: r.name, note: 'ボス出現地点' });
    }
    for (const d of content.dungeon.values()) {
      if (!isActive(content, 'dungeon', d.dungeon_id)) continue;
      const floors = d.floors.filter((f) => f.spawn_rules.some((x) => x.enemy_id === e.enemy_id)).map((f) => f.floor);
      if (floors.length) places.push({ kind: 'dungeon', name: d.name, note: floors.length > 1 ? `${floors[0]}〜${floors.at(-1)}階` : `${floors[0]}階` });
      for (const f of d.floors) if (f.boss_enemy_id === e.enemy_id) places.push({ kind: 'dungeon', name: d.name, note: `${f.floor}階のボス` });
    }
    out.push({ enemy_id: e.enemy_id, name: e.display_name, class: ENEMY_CLASS_LABEL[e.enemy_class] ?? e.enemy_class, level_min: e.level_range[0], level_max: e.level_range[1], places });
  }
  return out;
}

function habitatsForSpecies(sp: SpeciesDef, content: ContentBundle) {
  const names = new Map<string, string>();
  for (const id of sp.habitat_ids) { const n = content.region.get(id)?.name ?? content.dungeon.get(id)?.name; if (n) names.set(id, n); }
  for (const e of encountersForSpecies(sp, content)) for (const p of e.places) names.set(`${p.kind}:${p.name}`, p.name);
  return [...new Set(names.values())].map((name) => ({ name }));
}

const DROP_TYPE_LABEL: Record<string, string> = { guaranteed: '確定', chance: '通常', rare: 'レア', first_kill: '初回撃破', conditional: '条件付き', hidden: '隠し' };

/** every drop with its rate and amount; evolution cores to undiscovered species stay masked */
function dropsForSpecies(sp: SpeciesDef, content: ContentBundle, discovered: readonly string[]) {
  const out: { item_id: string | null; display_name: string; enemy_name: string; type: string; chance_percent: number; min: number; max: number; note: string }[] = [];
  for (const e of content.enemy.values()) {
    if (e.species_id !== sp.species_id || !isActive(content, 'enemy', e.enemy_id)) continue;
    for (const d of e.drops) {
      if (d.type === 'hidden' || !content.item.has(d.item_id)) continue;
      const label = itemLabel(content, d.item_id, discovered);
      const chance = d.type === 'guaranteed' || d.type === 'first_kill' ? 1 : d.chance ?? 0;
      out.push({
        item_id: label.masked ? null : d.item_id, display_name: label.name, enemy_name: e.display_name, type: DROP_TYPE_LABEL[d.type] ?? d.type,
        chance_percent: Math.round(chance * 10000) / 100, min: d.min ?? 1, max: d.max ?? d.min ?? 1, note: d.condition ? whenLabel(d.condition) : '',
      });
    }
  }
  return out;
}
