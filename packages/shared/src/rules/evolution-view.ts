// Evolution overview (owner exception 2026-12-14): every evolution from the current species is listed with each
// condition and whether it is met, including hidden evolutions and undiscovered target species.
import { DAY_PERIOD_LABELS, STAT_LABELS, WEATHER_LABELS, isActive, type AccountRecords, type CharacterState, type ConditionGroup, type ContentBundle, type SpeciesDef } from '../types.ts';
import type { GameConfig } from '../config.ts';
import { evaluateGroup, type ConditionContext } from './conditions.ts';

export interface EvoRequirement { label: string; met: boolean; current?: string }
export interface EvoRoute {
  evolution_id: string; to: SpeciesDef; hidden: boolean; ready: boolean;
  required_items: { item_id: string; name: string; qty: number; held: number }[];
  requirements: EvoRequirement[];
}

const COMBAT: Record<string, string> = { max_deaths_this_form: 'この姿での死亡が{v}回以下', min_duel_wins: '決闘の勝利{v}回以上', min_boss_defeats: 'ボス撃破{v}体以上', min_parries: 'パリィ成功{v}回以上', min_skill_uses: 'スキル使用{v}回以上' };
const OPS: Record<string, string> = { '>=': '以上', '>': 'より大きい', '<=': '以下', '<': '未満', '==': 'ちょうど' };

function only(g: Partial<ConditionGroup>): ConditionGroup { return { condition_group_id: 'v', condition_mode: 'AND', conditions: [], ...g }; }

function describe(g: ConditionGroup, cc: ConditionContext, content: ContentBundle): EvoRequirement[] {
  const s = cc.state;
  const out: EvoRequirement[] = [];
  const add = (label: string, part: Partial<ConditionGroup>, current?: string) => out.push({ label, met: evaluateGroup(only(part), cc), ...(current !== undefined ? { current } : {}) });
  const regionName = (id: string) => content.region.get(id)?.name ?? id;
  const targetName = (id: string) => content.enemy.get(id)?.display_name ?? content.species.get(id)?.display_name ?? id;
  if (g.minimum_level !== undefined) add(`Lv.${g.minimum_level}以上`, { minimum_level: g.minimum_level }, `Lv.${s.level}`);
  if (g.allowed_region_ids?.length) add(`${g.allowed_region_ids.map(regionName).join('・')}にいる`, { allowed_region_ids: g.allowed_region_ids }, regionName(s.region_id));
  if (g.visited_region_ids?.length) add(`${g.visited_region_ids.map(regionName).join('・')}に到達したことがある`, { visited_region_ids: g.visited_region_ids });
  if (g.time_windows?.length) add(`時間帯が${g.time_windows.map((x) => DAY_PERIOD_LABELS[x] ?? x).join('・')}`, { time_windows: g.time_windows });
  if (g.weather_ids?.length) add(`天候が${g.weather_ids.map((x) => WEATHER_LABELS[x] ?? x).join('・')}`, { weather_ids: g.weather_ids });
  for (const d of g.defeat_records ?? []) add(`${targetName(d.target_id)}を${d.count}体撃破`, { defeat_records: [d] }, `${s.records.defeats[d.target_id] ?? 0}体`);
  for (const u of g.skill_usage_records ?? []) add(`${content.skill.get(u.skill_id)?.display_name ?? u.skill_id}を${u.count}回使用`, { skill_usage_records: [u] }, `${s.records.skill_uses[u.skill_id] ?? 0}回`);
  for (const a of g.attribute_constraints ?? []) add(`${STAT_LABELS[a.stat] ?? a.stat}が${a.value}${OPS[a.op] ?? a.op}`, { attribute_constraints: [a] }, String(cc.stats[a.stat] ?? 0));
  for (const c of g.combat_constraints ?? []) add((COMBAT[c.type] ?? c.type).replace('{v}', String(c.value)), { combat_constraints: [c] });
  if (g.custom_predicate_id) add('特別な条件', { custom_predicate_id: g.custom_predicate_id });
  if (g.conditions.length) {
    const subs = g.conditions.map((c) => ({ reqs: describe(c, cc, content), met: evaluateGroup(c, cc) }));
    if (g.condition_mode === 'AND') for (const x of subs) out.push(...x.reqs);
    else out.push({ label: `次のいずれか: ${subs.map((x) => x.reqs.map((r) => r.label).join('、') || '条件なし').join(' / ')}`, met: subs.some((x) => x.met) });
  }
  return out;
}

export function evolutionOverview(state: CharacterState, account: AccountRecords, content: ContentBundle, cfg: GameConfig, cc: ConditionContext): EvoRoute[] {
  void account;
  const out: EvoRoute[] = [];
  for (const ev of content.evolution.values()) {
    if (ev.from_species_id !== state.species_id) continue;
    const to = content.species.get(ev.to_species_id);
    if (!to || !isActive(content, 'evolution', ev.evolution_id) || !isActive(content, 'species', to.species_id)) continue;
    const g = ev.condition_group;
    const requirements: EvoRequirement[] = [];
    const unlock = cfg.fixed.evolution_unlock_level;
    if ((g.minimum_level ?? 0) < unlock) requirements.push({ label: `Lv.${unlock}以上`, met: state.level >= unlock, current: `Lv.${state.level}` });
    requirements.push(...describe(g, cc, content));
    const required_items = (g.required_items ?? []).map((ri) => ({ item_id: ri.item_id, name: content.item.get(ri.item_id)?.display_name ?? ri.item_id, qty: ri.qty, held: state.inventory[ri.item_id] ?? 0 }));
    for (const ri of required_items) requirements.push({ label: `${ri.name}×${ri.qty}`, met: ri.held >= ri.qty, current: `所持${ri.held}` });
    const ready = state.life_state === 'alive' && state.level >= unlock && evaluateGroup(g, cc);
    out.push({ evolution_id: ev.evolution_id, to, hidden: !!g.is_hidden, ready, required_items, requirements });
  }
  return out.sort((a, b) => Number(b.ready) - Number(a.ready) || a.requirements.filter((r) => !r.met).length - b.requirements.filter((r) => !r.met).length);
}
