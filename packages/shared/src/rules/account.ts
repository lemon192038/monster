// Account-level records: discoveries, achievements, titles, decorations (§12, §18, §25, §46).
import type { AccountRecords, AchievementCondition, CharacterState, ContentBundle, SpeciesDef } from '../types.ts';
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
    habitats: sp.habitat_ids.map((id) => ({ id, name: content.region.get(id)?.name ?? content.dungeon.get(id)?.name ?? '' })).filter((h) => h.name !== ''),
    drops: dropsForSpecies(sp, content),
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

function dropsForSpecies(sp: SpeciesDef, content: ContentBundle) {
  const out: { item_id: string; display_name: string }[] = [];
  const seen = new Set<string>();
  for (const e of content.enemy.values()) {
    if (e.species_id !== sp.species_id) continue;
    for (const d of e.drops) {
      if (d.type === 'hidden' || seen.has(d.item_id)) continue;
      const it = content.item.get(d.item_id);
      if (!it) continue;
      seen.add(d.item_id);
      out.push({ item_id: d.item_id, display_name: it.display_name });
    }
  }
  return out;
}
