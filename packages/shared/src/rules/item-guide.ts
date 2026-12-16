// Material search (owner request 2026-12-16): every published item can be searched, owned or not, and its detail
// lists everything about it — including what the player has not discovered yet (owner exception to the
// undiscovered-information rule, recorded in CLAUDE.md): which enemies drop it and where, chests and rewards,
// and which evolutions and recipes use it. Pure; the Worker serves it.
import { isActive, type ConditionGroup, type ContentBundle, type EnemyDef, type ItemDef } from '../types.ts';
import { ENEMY_CLASS_LABEL } from './account.ts';

export const ITEM_CATEGORY_LABELS: Record<string, string> = {
  evolution_material: '進化素材', revival: '復活', hp_recovery: 'HP回復', mp_recovery: 'MP回復', record: '記録',
  unlock_key: '鍵', respec: '再配分', escape: '脱出', skill_recipe: 'スキルレシピ', status_recovery: '状態回復', trait: '特性付与',
};
const DROP_TYPE: Record<string, string> = { guaranteed: '確定', chance: '通常', rare: 'レア', first_kill: '初回撃破', conditional: '条件付き', hidden: '隠し' };

export interface ItemSearchRow { item_id: string; display_name: string; category: string; category_label: string; rarity: string }

export function searchItems(content: ContentBundle, q: string, category: string, offset: number, limit: number): { items: ItemSearchRow[]; total: number } {
  const text = q.trim();
  const all = [...content.item.values()]
    .filter((it) => isActive(content, 'item', it.item_id) && (!category || it.category === category) && (!text || it.display_name.includes(text) || it.description.includes(text)))
    .sort((a, b) => a.display_name.localeCompare(b.display_name, 'ja'));
  return {
    total: all.length,
    items: all.slice(offset, offset + limit).map((it) => ({ item_id: it.item_id, display_name: it.display_name, category: it.category, category_label: ITEM_CATEGORY_LABELS[it.category] ?? it.category, rarity: it.rarity })),
  };
}

function enemyPlaces(e: EnemyDef, content: ContentBundle): string[] {
  const out: string[] = [];
  for (const r of content.region.values()) {
    if (!isActive(content, 'region', r.region_id)) continue;
    if (r.spawn_rules.some((s) => s.enemy_id === e.enemy_id)) out.push(r.name);
    if (r.boss_points.some((b) => b.enemy_id === e.enemy_id)) out.push(`${r.name}（ボス）`);
  }
  for (const d of content.dungeon.values()) {
    if (!isActive(content, 'dungeon', d.dungeon_id)) continue;
    const floors = d.floors.filter((f) => f.spawn_rules.some((x) => x.enemy_id === e.enemy_id)).map((f) => f.floor);
    if (floors.length) out.push(`${d.name} ${floors.length > 1 ? `${floors[0]}〜${floors.at(-1)}階` : `${floors[0]}階`}`);
    for (const f of d.floors) if (f.boss_enemy_id === e.enemy_id) out.push(`${d.name} ${f.floor}階（ボス）`);
  }
  return [...new Set(out)];
}

const needs = (g: ConditionGroup | undefined, itemId: string): number => {
  if (!g) return 0;
  let n = g.required_items?.find((x) => x.item_id === itemId)?.qty ?? 0;
  for (const c of g.conditions ?? []) n = Math.max(n, needs(c, itemId));
  return n;
};

export function itemGuide(content: ContentBundle, itemId: string) {
  const it: ItemDef | undefined = content.item.get(itemId);
  if (!it || !isActive(content, 'item', itemId)) return null;
  const sp = (id: string) => content.species.get(id)?.display_name ?? id;

  const drops = [];
  for (const e of content.enemy.values()) {
    if (!isActive(content, 'enemy', e.enemy_id)) continue;
    for (const d of e.drops) {
      if (d.item_id !== itemId) continue;
      const chance = d.type === 'guaranteed' || d.type === 'first_kill' ? 1 : d.chance ?? 0;
      drops.push({
        enemy: e.display_name, class: ENEMY_CLASS_LABEL[e.enemy_class] ?? e.enemy_class, level_min: e.level_range[0], level_max: e.level_range[1],
        type: DROP_TYPE[d.type] ?? d.type, chance_percent: Math.round(chance * 10000) / 100, min: d.min ?? 1, max: d.max ?? d.min ?? 1, places: enemyPlaces(e, content),
      });
    }
  }
  drops.sort((a, b) => b.chance_percent - a.chance_percent);

  const sources: { kind: string; where: string; qty: number }[] = [];
  for (const r of content.region.values()) {
    if (!isActive(content, 'region', r.region_id)) continue;
    for (const t of r.treasure_points ?? []) for (const x of t.items) if (x.item_id === itemId) sources.push({ kind: '宝箱', where: r.name, qty: x.qty });
    for (const t of r.hidden_points ?? []) for (const x of t.items) if (x.item_id === itemId) sources.push({ kind: '隠し地点', where: `${r.name}（${t.label}）`, qty: x.qty });
  }
  for (const d of content.dungeon.values()) {
    if (!isActive(content, 'dungeon', d.dungeon_id)) continue;
    for (const f of d.floors) {
      for (const c of f.chests ?? []) for (const x of c.items) if (x.item_id === itemId) sources.push({ kind: '宝箱', where: `${d.name} ${f.floor}階`, qty: x.qty });
      for (const x of f.first_clear_reward ?? []) if (x.item_id === itemId) sources.push({ kind: '踏破報酬（毎回）', where: `${d.name} ${f.floor}階`, qty: x.qty });
      const bonus = f.rlyeh?.bonus;
      if (bonus) for (const x of bonus.items) if (x.item_id === itemId) sources.push({ kind: '探索報酬', where: `${d.name} ${f.floor}階`, qty: x.qty });
    }
  }
  for (const ev of content.event.values()) {
    if (!isActive(content, 'event', ev.event_id)) continue;
    for (const x of ev.reward_items ?? []) if (x.item_id === itemId) sources.push({ kind: 'イベント報酬', where: ev.name, qty: x.qty });
  }

  const uses: { kind: string; text: string; qty: number }[] = [];
  for (const ev of content.evolution.values()) {
    if (ev.evolution_id.startsWith('evo_any_')) continue; // summarised below as 「すべての種族 → X」
    if (!isActive(content, 'evolution', ev.evolution_id)) continue;
    const n = needs(ev.condition_group, itemId);
    if (n) uses.push({ kind: ev.condition_group.is_hidden ? '隠し進化' : '進化', text: `${sp(ev.from_species_id)} → ${sp(ev.to_species_id)}`, qty: n });
  }
  for (const s of content.species.values()) {
    const n = needs(s.evolve_from_any, itemId);
    if (n && isActive(content, 'species', s.species_id)) uses.push({ kind: '進化', text: `すべての種族 → ${s.display_name}`, qty: n });
  }
  for (const rc of content.recipe.values()) {
    if (rc.required_recipe_item_id !== itemId || !isActive(content, 'recipe', rc.recipe_id)) continue;
    const name = (id: string) => content.skill.get(id)?.display_name ?? id;
    uses.push({ kind: 'スキル合成', text: `${name(rc.result_skill_id)}（使用スキル: ${rc.ingredient_skill_ids.map(name).join('、')}）`, qty: 1 });
  }

  return {
    item_id: it.item_id, display_name: it.display_name, description: it.description, category: it.category, category_label: ITEM_CATEGORY_LABELS[it.category] ?? it.category,
    rarity: it.rarity, stack_limit: it.stack_limit, progression_protected: it.progression_protected, event_only: it.event_only,
    evolution_target: it.evolution_target_species_id ? sp(it.evolution_target_species_id) : null,
    drops, sources, uses,
  };
}
