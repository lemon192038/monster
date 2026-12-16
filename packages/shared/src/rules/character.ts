// Pure character rules. No IO. Used by Worker HTTP routes and Durable Objects alike (§172.2).
import type { GameConfig } from '../config.ts';
import { fail } from '../errors.ts';
import {
  MOVEMENT_TRAITS, STAT_KEYS, isActive, type MovementTrait, type AccountRecords, type CharacterState, type ContentBundle, type LearnedSkill, type SkillAcquisition,
  type SkillDef, type SpeciesDef, type StatKey, type Stats,
} from '../types.ts';
import { characterStats, correctCurrent, expToNext, zeroStats } from './stats.ts';
import { evaluateGroup, recipeConditionError, worldClock, type ConditionContext } from './conditions.ts';

export interface RuleCtx {
  content: ContentBundle;
  cfg: GameConfig;
  nowMs: number;
  atBase: boolean;
  inCombat: boolean;
  rng: () => number;
}

export function isoNow(ms: number): string {
  return new Date(ms).toISOString();
}

export function emptyRecords(): CharacterState['records'] {
  return {
    defeats: {}, total_defeats: 0, boss_defeats: 0, skill_uses: {}, deaths: 0, deaths_this_form: 0, evolutions: 0,
    synthesis: 0, duel_wins: 0, duel_losses: 0, parries: 0,
  };
}

export function emptyAccountRecords(): AccountRecords {
  return {
    discovered_species: [], discovered_evolutions: [], achievements: {}, titles: [], decorations: [],
    main_title_id: null, sub_title_ids: [], equipped_decorations: {},
  };
}

function speciesOrFail(content: ContentBundle, id: string): SpeciesDef {
  const sp = content.species.get(id);
  if (!sp) fail('NOT_FOUND', '種族が見つかりません');
  return sp;
}

function speciesSkills(sp: SpeciesDef, nowMs: number): Record<string, LearnedSkill> {
  const out: Record<string, LearnedSkill> = {};
  for (const sid of sp.exclusive_skill_ids) out[sid] = { method: 'species', source_id: sp.species_id, at: isoNow(nowMs) };
  return out;
}

/** Species unique skills added to content after a character became that species are learned on the next load (資料17). */
export function grantMissingSpeciesSkills(state: CharacterState, content: ContentBundle, nowMs: number): string[] {
  const sp = content.species.get(state.species_id);
  if (!sp) return [];
  const added: string[] = [];
  for (const sid of sp.exclusive_skill_ids) {
    if (state.skills[sid] || !content.skill.has(sid)) continue;
    state.skills[sid] = { method: 'species', source_id: sp.species_id, at: isoNow(nowMs) };
    added.push(sid);
  }
  return added;
}

export function maxHpMp(state: CharacterState, ctx: Pick<RuleCtx, 'content' | 'cfg'>) {
  const s = characterStats(state, ctx.content, ctx.cfg);
  return { hp: s.hp, mp: s.mp };
}

/** Recompute derived maxima after a change and correct current values (§36 common function). */
function withCorrectedVitals(before: CharacterState, after: CharacterState, ctx: RuleCtx): CharacterState {
  const oldMax = maxHpMp(before, ctx);
  const newMax = maxHpMp(after, ctx);
  after.hp = correctCurrent(after.hp, oldMax.hp, newMax.hp);
  after.mp = correctCurrent(after.mp, oldMax.mp, newMax.mp);
  return after;
}

// §34 / §58 name rules
export const NAME_MAX = 16;
const BANNED_WORDS = ['admin', '管理者', '運営'];
export function validateName(raw: unknown): string {
  if (typeof raw !== 'string') fail('VALIDATION_ERROR', '名前を入力してください');
  const name = raw.normalize('NFC').trim();
  if (name.length === 0) fail('VALIDATION_ERROR', '名前を入力してください');
  if ([...name].length > NAME_MAX) fail('VALIDATION_ERROR', `名前は${NAME_MAX}文字以内です`);
   
  if (/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\ufeff]/.test(name)) fail('VALIDATION_ERROR', '使用できない文字が含まれています');
  if (!/^[\p{L}\p{N}\p{M}ー・_\- ]+$/u.test(name)) fail('VALIDATION_ERROR', '使用できない文字が含まれています');
  const lower = name.toLowerCase();
  if (BANNED_WORDS.some((w) => lower.includes(w))) fail('VALIDATION_ERROR', '使用できない語句が含まれています');
  return name;
}

export function newCharacter(
  p: { id: string; owner_user_id: string; name: unknown; color_id: unknown },
  ctx: Pick<RuleCtx, 'content' | 'cfg' | 'nowMs'>,
): CharacterState {
  const name = validateName(p.name);
  if (typeof p.color_id !== 'string' || !ctx.content.body_color.has(p.color_id)) fail('VALIDATION_ERROR', '体色を選択してください');
  const sp = speciesOrFail(ctx.content, ctx.cfg.fixed.start_species_id);
  const start = [...ctx.content.region.values()].find((r) => r.is_start_region);
  if (!start || start.entrances.length === 0) fail('TEMPORARY_UNAVAILABLE', '開始地域が公開されていません');
  const ent = start.entrances[0]!;
  const st: CharacterState = {
    id: p.id,
    owner_user_id: p.owner_user_id,
    name,
    color_id: p.color_id,
    species_id: sp.species_id,
    last_evolved_species_id: sp.species_id,
    level: 1,
    experience: 0,
    base_bonus: zeroStats(),
    alloc: zeroStats(),
    unspent_stat_points: 0,
    unspent_skill_points: 0,
    skills: speciesSkills(sp, ctx.nowMs),
    equipped: [null, null, null, null],
    inventory: {},
    known_recipes: [],
    records: emptyRecords(),
    evolution_history: [{ species_id: sp.species_id, at: isoNow(ctx.nowMs), kind: 'start' }],
    region_id: start.region_id,
    pos: { x: ent.x + 0.5, y: ent.y + 0.5 },
    dungeon: null,
    hp: 0,
    mp: 0,
    life_state: 'alive',
    death_snapshot: null,
    cooldowns: {},
    dungeon_progress: {},
    claimed: [],
    visited_regions: [start.region_id],
    pvp_enabled: false,
    version: 1,
    recent_commands: [],
  };
  const m = maxHpMp(st, ctx);
  st.hp = m.hp;
  st.mp = m.mp;
  return st;
}

// ---------- experience ----------
export interface ExpResult { gained: number; levelsGained: number; levels: number[] }

export function grantExperience(state: CharacterState, amount: number, ctx: Pick<RuleCtx, 'content' | 'cfg'>): ExpResult {
  const res: ExpResult = { gained: 0, levelsGained: 0, levels: [] };
  if (!Number.isFinite(amount) || amount <= 0 || state.life_state !== 'alive') return res;
  amount = Math.floor(amount);
  const max = ctx.cfg.fixed.max_level;
  if (state.level >= max) {
    if (ctx.cfg.progression.overflow_exp_policy === 'keep') state.experience = Math.min(Number.MAX_SAFE_INTEGER, state.experience + amount);
    res.gained = amount;
    return res;
  }
  const before = structuredClone(state);
  state.experience += amount;
  res.gained = amount;
  while (state.level < max) {
    const need = expToNext(state.level, ctx.cfg);
    if (state.experience < need) break;
    state.experience -= need;
    state.level += 1;
    state.unspent_stat_points += ctx.cfg.fixed.stat_points_per_level;
    state.unspent_skill_points += ctx.cfg.fixed.skill_points_per_level;
    res.levelsGained += 1;
    res.levels.push(state.level);
  }
  if (state.level >= max && ctx.cfg.progression.overflow_exp_policy === 'discard') state.experience = 0;
  if (res.levelsGained > 0) {
    const m = maxHpMp(state, ctx);
    if (ctx.cfg.progression.heal_on_level_up) {
      state.hp = m.hp;
      state.mp = m.mp;
    } else {
      const old = maxHpMp(before, ctx);
      state.hp = correctCurrent(state.hp, old.hp, m.hp);
      state.mp = correctCurrent(state.mp, old.mp, m.mp);
    }
    state.version += 1;
  }
  return res;
}

// ---------- inventory ----------
export function addItem(state: CharacterState, itemId: string, qty: number, ctx: Pick<RuleCtx, 'content'>): number {
  const def = ctx.content.item.get(itemId);
  if (!def || !Number.isInteger(qty) || qty <= 0) return 0;
  const cur = state.inventory[itemId] ?? 0;
  const limit = def.stack_limit > 0 ? def.stack_limit : Number.MAX_SAFE_INTEGER;
  const add = Math.min(qty, limit - cur);
  if (add <= 0) return 0;
  state.inventory[itemId] = cur + add;
  return add;
}

export function removeItem(state: CharacterState, itemId: string, qty: number): void {
  const cur = state.inventory[itemId] ?? 0;
  if (cur < qty) fail('INSUFFICIENT_ITEM');
  if (cur === qty) delete state.inventory[itemId];
  else state.inventory[itemId] = cur - qty;
}

// ---------- commands ----------
function requireAlive(state: CharacterState) {
  if (state.life_state !== 'alive') fail('CONFLICT', '死亡中は実行できません');
}
function requireBase(action: string, ctx: RuleCtx) {
  if (ctx.cfg.world.base_only_actions.includes(action) && !ctx.atBase) fail('CONFLICT', '拠点でのみ実行できます');
}

function parseStatMap(input: unknown): Partial<Stats> {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) fail('VALIDATION_ERROR');
  const out: Partial<Stats> = {};
  for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
    if (!(STAT_KEYS as readonly string[]).includes(k)) fail('VALIDATION_ERROR', `未知の能力名です: ${k}`);
    if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > 100000) fail('VALIDATION_ERROR', '配分値が不正です');
    out[k as StatKey] = v;
  }
  return out;
}

export function allocateStats(state: CharacterState, input: unknown, ctx: RuleCtx) {
  requireAlive(state);
  const add = parseStatMap(input);
  const total = Object.values(add).reduce((a, b) => a + (b ?? 0), 0);
  if (total <= 0) fail('VALIDATION_ERROR', '配分するポイントを指定してください');
  if (total > state.unspent_stat_points) fail('VALIDATION_ERROR', '未使用ポイントが不足しています');
  const before = structuredClone(state);
  for (const k of STAT_KEYS) state.alloc[k] += add[k] ?? 0;
  state.unspent_stat_points -= total;
  withCorrectedVitals(before, state, ctx);
  return { allocated: total };
}

export function respec(state: CharacterState, itemId: unknown, ctx: RuleCtx) {
  requireAlive(state);
  requireBase('respec', ctx);
  if (typeof itemId !== 'string') fail('VALIDATION_ERROR');
  const def = ctx.content.item.get(itemId);
  if (!def || def.effect_type !== 'respec') fail('VALIDATION_ERROR', '再配分アイテムではありません');
  removeItem(state, itemId, 1); // same transaction as refund (§36)
  const before = structuredClone(state);
  const refunded = STAT_KEYS.reduce((a, k) => a + state.alloc[k], 0);
  state.alloc = zeroStats();
  state.unspent_stat_points += refunded;
  withCorrectedVitals(before, state, ctx);
  return { refunded };
}

export function conditionCtx(state: CharacterState, ctx: RuleCtx): ConditionContext {
  const clock = worldClock(state.region_id, ctx.content, ctx.nowMs, ctx.cfg);
  return { state, stats: characterStats(state, ctx.content, ctx.cfg), period: clock.period, weather: clock.weather };
}

/**
 * §37: returns only candidates whose conditions are met and which are discoverable. Hidden candidates are returned
 * only if the account has discovered that evolution (discovery_key) — an unmet or undiscovered candidate is never returned.
 */
export function evolutionCandidates(state: CharacterState, account: AccountRecords, ctx: RuleCtx) {
  if (state.level < ctx.cfg.fixed.evolution_unlock_level || state.life_state !== 'alive') return [];
  const cc = conditionCtx(state, ctx);
  const out: { evolution_id: string; to: SpeciesDef; required_items: { item_id: string; qty: number }[] }[] = [];
  for (const ev of ctx.content.evolution.values()) {
    if (ev.from_species_id !== state.species_id) continue;
    const to = ctx.content.species.get(ev.to_species_id);
    if (!to || !isActive(ctx.content, 'evolution', ev.evolution_id) || !isActive(ctx.content, 'species', to.species_id)) continue;
    const g = ev.condition_group;
    if (!evaluateGroup(g, cc)) continue;
    if (g.is_hidden && !account.discovered_evolutions.includes(g.discovery_key ?? ev.evolution_id)) continue;
    out.push({ evolution_id: ev.evolution_id, to, required_items: g.required_items ?? [] });
  }
  return out;
}

/** Hidden evolutions become discovered once the character satisfies all conditions (§6: 発見まで表示しない). */
export function discoverHiddenEvolutions(state: CharacterState, account: AccountRecords, ctx: RuleCtx): string[] {
  if (state.level < ctx.cfg.fixed.evolution_unlock_level) return [];
  const cc = conditionCtx(state, ctx);
  const found: string[] = [];
  for (const ev of ctx.content.evolution.values()) {
    if (ev.from_species_id !== state.species_id || !ev.condition_group.is_hidden) continue;
    const key = ev.condition_group.discovery_key ?? ev.evolution_id;
    if (account.discovered_evolutions.includes(key)) continue;
    if (evaluateGroup(ev.condition_group, cc)) {
      account.discovered_evolutions.push(key);
      found.push(key);
    }
  }
  return found;
}

const KEEP_ON_EVOLVE: SkillAcquisition[] = ['sp', 'synthesis'];

export function evolve(state: CharacterState, account: AccountRecords, toSpeciesId: unknown, ctx: RuleCtx) {
  requireAlive(state);
  requireBase('evolve', ctx);
  if (typeof toSpeciesId !== 'string') fail('VALIDATION_ERROR');
  discoverHiddenEvolutions(state, account, ctx);
  const cand = evolutionCandidates(state, account, ctx).find((c) => c.to.species_id === toSpeciesId);
  if (!cand) fail('EVOLUTION_REQUIREMENT_NOT_MET');
  for (const it of cand.required_items) removeItem(state, it.item_id, it.qty);
  const to = cand.to;
  const kept: Record<string, LearnedSkill> = {};
  // SP / synthesis skills, plus species unique skills marked keep_on_evolve (資料17: 進化後も過去種族の固有スキルを保持)
  for (const [sid, ls] of Object.entries(state.skills)) if (KEEP_ON_EVOLVE.includes(ls.method) || (ls.method === 'species' && ctx.content.skill.get(sid)?.keep_on_evolve)) kept[sid] = ls;
  const fresh = speciesSkills(to, ctx.nowMs);
  for (const [sid, ls] of Object.entries(fresh)) if (!kept[sid]) kept[sid] = ls;
  state.species_id = to.species_id;
  state.last_evolved_species_id = to.species_id;
  state.level = 1;
  state.experience = 0;
  state.alloc = zeroStats();
  state.base_bonus = zeroStats();
  state.unspent_stat_points = 0;
  state.unspent_skill_points = 0;
  state.skills = kept;
  state.equipped = state.equipped.map((s) => (s && (kept[s] || isSlotItemKey(s)) ? s : null)); // keep slots (item slots too), clear invalid
  state.records.evolutions += 1;
  state.records.deaths_this_form = 0;
  state.evolution_history.push({ species_id: to.species_id, at: isoNow(ctx.nowMs), kind: 'evolve' });
  if (!account.discovered_species.includes(to.species_id)) account.discovered_species.push(to.species_id);
  const key = (ctx.content.evolution.get(cand.evolution_id)?.condition_group.discovery_key) ?? cand.evolution_id;
  if (!account.discovered_evolutions.includes(key)) account.discovered_evolutions.push(key);
  const m = maxHpMp(state, ctx);
  state.hp = m.hp;
  state.mp = m.mp;
  return { species_id: to.species_id, evolution_id: cand.evolution_id };
}

/**
 * owner decision 2026-12-16: at any level the character may go back to any species it has been before
 * (evolution history), starting again at Lv.1 like a normal evolution. No items are needed or consumed.
 */
export function pastSpecies(state: CharacterState, content: ContentBundle): SpeciesDef[] {
  const ids = [...new Set(state.evolution_history.map((h) => h.species_id))].filter((id) => id !== state.species_id);
  return ids.map((id) => content.species.get(id)).filter((s): s is SpeciesDef => !!s && isActive(content, 'species', s.species_id));
}

export function revertSpecies(state: CharacterState, account: AccountRecords, toSpeciesId: unknown, ctx: RuleCtx) {
  requireAlive(state);
  requireBase('evolve', ctx);
  if (typeof toSpeciesId !== 'string') fail('VALIDATION_ERROR');
  const to = pastSpecies(state, ctx.content).find((s) => s.species_id === toSpeciesId);
  if (!to) fail('CONFLICT', '過去に進化したことのある種族にのみ戻れます');
  const kept: Record<string, LearnedSkill> = {};
  for (const [sid, ls] of Object.entries(state.skills)) if (KEEP_ON_EVOLVE.includes(ls.method) || (ls.method === 'species' && ctx.content.skill.get(sid)?.keep_on_evolve)) kept[sid] = ls;
  for (const [sid, ls] of Object.entries(speciesSkills(to, ctx.nowMs))) if (!kept[sid]) kept[sid] = ls;
  state.species_id = to.species_id;
  state.last_evolved_species_id = to.species_id;
  state.level = 1;
  state.experience = 0;
  state.alloc = zeroStats();
  state.base_bonus = zeroStats();
  state.unspent_stat_points = 0;
  state.unspent_skill_points = 0;
  state.skills = kept;
  state.equipped = state.equipped.map((s) => (s && (kept[s] || isSlotItemKey(s)) ? s : null));
  state.records.deaths_this_form = 0;
  state.evolution_history.push({ species_id: to.species_id, at: isoNow(ctx.nowMs), kind: 'revert' });
  if (!account.discovered_species.includes(to.species_id)) account.discovered_species.push(to.species_id);
  const m = maxHpMp(state, ctx);
  state.hp = m.hp;
  state.mp = m.mp;
  return { species_id: to.species_id };
}

/** §6/§37: grade-down is independent of evolution. Lower species initial values + 10% of current values (floored). */
export function gradeDown(state: CharacterState, ctx: RuleCtx) {
  requireAlive(state);
  requireBase('grade_down', ctx);
  const cur = speciesOrFail(ctx.content, state.species_id);
  if (!cur.grade_down_species_id) fail('CONFLICT', 'これ以上グレードダウンできません');
  const lower = speciesOrFail(ctx.content, cur.grade_down_species_id);
  const now = characterStats(state, ctx.content, ctx.cfg);
  const pct = ctx.cfg.fixed.grade_down_carry_percent;
  const bonus = zeroStats();
  for (const k of STAT_KEYS) bonus[k] = Math.floor((now[k] * pct) / 100);
  const policy = ctx.cfg.grade_down.skill_retention;
  const kept: Record<string, LearnedSkill> = {};
  for (const [sid, ls] of Object.entries(state.skills)) {
    if (policy === 'all_learned' && ls.method !== 'species') kept[sid] = ls;
    else if (policy === 'sp_synthesis' && KEEP_ON_EVOLVE.includes(ls.method)) kept[sid] = ls;
  }
  for (const [sid, ls] of Object.entries(speciesSkills(lower, ctx.nowMs))) if (!kept[sid]) kept[sid] = ls;
  state.species_id = lower.species_id;
  state.last_evolved_species_id = lower.species_id;
  state.level = 1;
  state.experience = 0;
  state.alloc = zeroStats();
  state.base_bonus = bonus;
  state.unspent_stat_points = 0;
  state.unspent_skill_points = 0;
  state.skills = kept;
  state.equipped = state.equipped.map((s) => (s && (kept[s] || isSlotItemKey(s)) ? s : null));
  state.evolution_history.push({ species_id: lower.species_id, at: isoNow(ctx.nowMs), kind: 'grade_down' });
  const m = maxHpMp(state, ctx);
  state.hp = m.hp;
  state.mp = m.mp;
  return { species_id: lower.species_id, base_bonus: bonus };
}

export function canLearnSkill(state: CharacterState, s: SkillDef | undefined, ctx: Pick<RuleCtx, 'content'>): s is SkillDef {
  if (!s || s.sp_cost === null || !isActive(ctx.content, 'skill', s.skill_id) || !s.acquisition_methods.includes('sp') || state.skills[s.skill_id] || state.level < s.min_level) return false;
  if (s.species_restrictions.length && !s.species_restrictions.includes(state.species_id)) return false;
  if (s.category_restrictions.length) { const sp = ctx.content.species.get(state.species_id); if (!sp || !s.category_restrictions.includes(sp.category_id)) return false; }
  return true;
}

export function learnableSkills(state: CharacterState, ctx: Pick<RuleCtx, 'content'>) {
  return [...ctx.content.skill.values()].filter((s) => canLearnSkill(state, s, ctx));
}

export function learnSkill(state: CharacterState, skillId: unknown, ctx: RuleCtx) {
  requireAlive(state);
  requireBase('learn', ctx);
  if (typeof skillId !== 'string') fail('VALIDATION_ERROR');
  if (state.skills[skillId]) fail('CONFLICT', '習得済みです');
  const sk = ctx.content.skill.get(skillId);
  if (!canLearnSkill(state, sk, ctx) || sk.sp_cost === null) fail('VALIDATION_ERROR', 'このスキルは習得できません');
  if (state.unspent_skill_points < sk.sp_cost) fail('VALIDATION_ERROR', 'スキルポイントが不足しています');
  state.unspent_skill_points -= sk.sp_cost;
  state.skills[skillId] = { method: 'sp', source_id: null, at: isoNow(ctx.nowMs) };
  return { skill_id: skillId };
}

export function grantSkill(state: CharacterState, skillId: string, method: SkillAcquisition, sourceId: string | null, ctx: Pick<RuleCtx, 'content' | 'nowMs'>): boolean {
  if (state.skills[skillId] || !ctx.content.skill.has(skillId)) return false;
  state.skills[skillId] = { method, source_id: sourceId, at: isoNow(ctx.nowMs) };
  return true;
}

/** owner decision 2026-12-16: a skill slot may hold a recovery item ("item:<item_id>"); pressing the slot uses one */
export const SLOT_ITEM_PREFIX = 'item:';
export const isSlotItemKey = (s: string) => s.startsWith(SLOT_ITEM_PREFIX);
const SLOT_ITEM_EFFECTS = ['heal_hp', 'heal_mp', 'cleanse'];
export function slotItemAllowed(content: RuleCtx['content'], itemId: string): boolean {
  const d = content.item.get(itemId);
  return !!d && SLOT_ITEM_EFFECTS.includes(d.effect_type) && !!d.use_conditions.in_combat && isActive(content, 'item', itemId);
}

export function equipSkills(state: CharacterState, slots: unknown, ctx: RuleCtx) {
  requireAlive(state);
  requireBase('equip', ctx);
  if (!Array.isArray(slots) || slots.length !== ctx.cfg.fixed.skill_slots) fail('VALIDATION_ERROR', '装備枠は4つです');
  const seen = new Set<string>();
  const next: (string | null)[] = slots.map((s) => {
    if (s === null) return null;
    if (typeof s === 'string' && isSlotItemKey(s)) {
      // owner decision 2026-12-16: some recovery items can sit in a skill slot and are used with the skill button
      const itemId = s.slice(SLOT_ITEM_PREFIX.length);
      if (!slotItemAllowed(ctx.content, itemId)) fail('VALIDATION_ERROR', 'スキル枠に装備できないアイテムです');
      if ((state.inventory[itemId] ?? 0) < 1 && !state.equipped.includes(s)) fail('VALIDATION_ERROR', '所持していないアイテムです');
      if (seen.has(s)) fail('VALIDATION_ERROR', '同じアイテムは重複装備できません');
      seen.add(s);
      return s;
    }
    if (typeof s !== 'string' || !state.skills[s] || !ctx.content.skill.has(s)) fail('VALIDATION_ERROR', '所持していないスキルです');
    if (seen.has(s)) fail('VALIDATION_ERROR', '同じスキルは重複装備できません');
    seen.add(s);
    return s;
  });
  const before = structuredClone(state);
  state.equipped = next;
  withCorrectedVitals(before, state, ctx);
  return { equipped: next };
}

function multisetKey(ids: string[]): string {
  return [...ids].sort().join('|');
}

/** §8/§38: recipe item required; ingredients not consumed; wrong answer consumes nothing and reveals nothing. */
export function synthesize(state: CharacterState, input: { skill_ids: unknown; recipe_item_id: unknown }, ctx: RuleCtx) {
  requireAlive(state);
  requireBase('synthesize', ctx);
  const ids = input.skill_ids;
  if (!Array.isArray(ids) || ids.some((x) => typeof x !== 'string')) fail('VALIDATION_ERROR');
  const list = ids as string[];
  if (list.length < ctx.cfg.fixed.synthesis_min || list.length > ctx.cfg.fixed.synthesis_max) fail('VALIDATION_ERROR', '素材は2〜5個です');
  for (const s of new Set(list)) if (!state.skills[s]) fail('VALIDATION_ERROR', '所持していないスキルです');
  if (typeof input.recipe_item_id !== 'string') fail('VALIDATION_ERROR', 'レシピを選択してください');
  const item = ctx.content.item.get(input.recipe_item_id);
  if (!item || item.effect_type !== 'recipe' || !item.effect_value.recipe_id) fail('VALIDATION_ERROR', 'レシピを選択してください');
  if ((state.inventory[item.item_id] ?? 0) < 1) fail('INSUFFICIENT_ITEM');
  const recipe = ctx.content.recipe.get(item.effect_value.recipe_id);
  if (!recipe || !isActive(ctx.content, 'recipe', recipe.recipe_id)) fail('TEMPORARY_UNAVAILABLE');
  const condErr = recipeConditionError(recipe, state, ctx.content, ctx.nowMs, ctx.cfg);
  if (condErr) fail('CONFLICT', condErr);
  const hasDup = new Set(list).size !== list.length;
  const ok =
    (!hasDup || recipe.allow_duplicate_ingredient) &&
    multisetKey(list) === multisetKey(recipe.ingredient_skill_ids) &&
    !state.skills[recipe.result_skill_id];
  if (!ok) return { success: false as const };
  removeItem(state, item.item_id, 1);
  state.skills[recipe.result_skill_id] = { method: 'synthesis', source_id: recipe.recipe_id, at: isoNow(ctx.nowMs) };
  state.records.synthesis += 1;
  if (!state.known_recipes.includes(recipe.recipe_id)) state.known_recipes.push(recipe.recipe_id);
  return { success: true as const, skill_id: recipe.result_skill_id };
}

/** Item use outside the death flow. HP/MP effects apply to current vitals. */
export function useItem(state: CharacterState, itemId: unknown, ctx: RuleCtx, opts: { inDungeon: boolean }) {
  requireAlive(state);
  if (typeof itemId !== 'string') fail('VALIDATION_ERROR');
  const def = ctx.content.item.get(itemId);
  if (!def) fail('NOT_FOUND');
  if ((state.inventory[itemId] ?? 0) < 1) fail('INSUFFICIENT_ITEM');
  if (ctx.inCombat && !def.use_conditions.in_combat) fail('CONFLICT', '戦闘中は使用できません');
  if (def.use_conditions.at_base_only && !ctx.atBase) fail('CONFLICT', '拠点でのみ使用できます');
  const max = maxHpMp(state, ctx);
  const result: Record<string, unknown> = { item_id: itemId };
  switch (def.effect_type) {
    case 'heal_hp': {
      if (state.hp >= max.hp) fail('CONFLICT', 'HPは満タンです');
      const amt = (def.effect_value.amount ?? 0) + Math.floor((max.hp * (def.effect_value.percent ?? 0)) / 100);
      state.hp = Math.min(max.hp, state.hp + amt);
      result.hp = state.hp;
      break;
    }
    case 'heal_mp': {
      if (state.mp >= max.mp) fail('CONFLICT', 'MPは満タンです');
      const amt = (def.effect_value.amount ?? 0) + Math.floor((max.mp * (def.effect_value.percent ?? 0)) / 100);
      state.mp = Math.min(max.mp, state.mp + amt);
      result.mp = state.mp;
      break;
    }
    case 'cleanse':
      result.cleanse = def.effect_value.statuses ?? 'all';
      break;
    case 'escape_dungeon':
      if (!opts.inDungeon) fail('CONFLICT', 'ダンジョン内でのみ使用できます');
      result.escape = true;
      break;
    case 'respec':
      return respec(state, itemId, ctx);
    case 'grant_trait': {
      const trait = def.effect_value.trait as MovementTrait | undefined;
      const sec = Number(def.effect_value.duration_sec ?? 0);
      if (!trait || !(MOVEMENT_TRAITS as readonly string[]).includes(trait) || !(sec > 0)) fail('CONFLICT', 'このアイテムは直接使用できません');
      state.temp_traits = { ...(state.temp_traits ?? {}), [trait]: Math.max(state.temp_traits?.[trait] ?? 0, ctx.nowMs) + sec * 1000 };
      result.trait = trait;
      result.until = state.temp_traits[trait];
      break;
    }
    default:
      fail('CONFLICT', 'このアイテムは直接使用できません');
  }
  if (def.consumed_on_use) removeItem(state, itemId, 1);
  return result;
}

// ---------- death & revival (§12, §41, §170.2) ----------
export function die(state: CharacterState, ctx: Pick<RuleCtx, 'nowMs'>): boolean {
  if (state.life_state !== 'alive') return false; // executed once only
  const { death_snapshot: _d, recent_commands: _r, ...prior } = structuredClone(state);
  state.death_snapshot = { at: isoNow(ctx.nowMs), in_dungeon: state.dungeon?.dungeon_id ?? null, prior };
  state.life_state = 'dead';
  state.hp = 0;
  state.records.deaths += 1;
  state.records.deaths_this_form += 1;
  state.version += 1;
  return true;
}

export function revivalOptions(state: CharacterState, ctx: Pick<RuleCtx, 'content'>) {
  const out: { item_id: string; profile_id: string; priority: number; name: string }[] = [];
  for (const [itemId, qty] of Object.entries(state.inventory)) {
    if (qty <= 0) continue;
    const d = ctx.content.item.get(itemId);
    if (!d || d.effect_type !== 'revival' || !d.effect_value.revival_profile_id) continue;
    const p = ctx.content.revival_profile.get(d.effect_value.revival_profile_id);
    if (!p) continue;
    out.push({ item_id: itemId, profile_id: p.revival_profile_id, priority: p.priority, name: d.display_name });
  }
  return out.sort((a, b) => b.priority - a.priority || a.item_id.localeCompare(b.item_id));
}

/** Revive with an item according to its restore profile. Consumption and restoration happen together. */
export function reviveWithItem(state: CharacterState, itemId: unknown, ctx: RuleCtx) {
  if (state.life_state !== 'dead' || !state.death_snapshot) fail('CONFLICT', '死亡していません');
  const opts = revivalOptions(state, ctx);
  const chosen = typeof itemId === 'string' ? opts.find((o) => o.item_id === itemId) : opts[0];
  if (!chosen) fail('INSUFFICIENT_ITEM');
  const p = ctx.content.revival_profile.get(chosen.profile_id)!;
  const prior = state.death_snapshot.prior;
  const inv = { ...state.inventory };
  const records = state.records;
  const commands = state.recent_commands;
  if (p.full_restore) {
    Object.assign(state, structuredClone(prior));
  } else {
    const speciesId = p.keep_species === 'current' ? prior.species_id : prior.last_evolved_species_id;
    const sp = speciesOrFail(ctx.content, speciesId);
    const keepLevel = Math.max(1, Math.floor((prior.level * p.keep_level_percent) / 100));
    const alloc = zeroStats();
    let allocSum = 0;
    for (const k of STAT_KEYS) {
      alloc[k] = Math.floor((prior.alloc[k] * p.keep_allocation_percent) / 100);
      allocSum += alloc[k];
    }
    const earned = (keepLevel - 1) * ctx.cfg.fixed.stat_points_per_level;
    const skills = speciesSkills(sp, ctx.nowMs);
    const priorSkills = Object.entries(prior.skills);
    if (p.keep_skills === 'all') {
      for (const [sid, ls] of priorSkills) skills[sid] = ls;
    } else if (p.keep_skills === 'sp_synthesis') {
      for (const [sid, ls] of priorSkills) if (KEEP_ON_EVOLVE.includes(ls.method)) skills[sid] = ls;
    } else if (p.keep_skills === 'partial_sp_synthesis') {
      const eligible = priorSkills.filter(([, ls]) => KEEP_ON_EVOLVE.includes(ls.method)).sort((a, b) => a[1].at.localeCompare(b[1].at));
      for (const [sid, ls] of eligible.slice(0, Math.ceil(eligible.length / 2))) skills[sid] = ls;
    }
    state.species_id = sp.species_id;
    state.last_evolved_species_id = prior.last_evolved_species_id;
    state.level = keepLevel;
    state.experience = 0;
    state.alloc = alloc;
    state.base_bonus = speciesId === prior.species_id ? prior.base_bonus : zeroStats();
    state.unspent_stat_points = Math.max(0, earned - allocSum);
    state.unspent_skill_points = 0;
    state.skills = skills;
    state.equipped = prior.equipped.map((s) => (s && (skills[s] || isSlotItemKey(s)) ? s : null));
  }
  state.inventory = inv;
  state.records = records;
  state.recent_commands = commands;
  removeItem(state, chosen.item_id, 1);
  state.life_state = 'alive';
  state.death_snapshot = null;
  state.evolution_history.push({ species_id: state.species_id, at: isoNow(ctx.nowMs), kind: 'revive' });
  const m = maxHpMp(state, ctx);
  state.hp = Math.max(1, Math.floor((m.hp * p.hp_percent) / 100));
  state.mp = Math.floor((m.mp * p.mp_percent) / 100);
  state.version += 1;
  return { revived_with: chosen.item_id, profile_id: p.revival_profile_id };
}

/**
 * No revival item: respawn keeping species, level, allocation and items, but lose ONE randomly chosen
 * learned skill (species-innate skills are never lost). In a dungeon the dungeon's item-loss share also applies.
 * (Owner decision 2026-12-14: replaces the earlier "new individual of the last evolved species" rule.)
 */
export function respawnAfterDeath(state: CharacterState, ctx: RuleCtx, dungeonLossPercent: number) {
  if (state.life_state !== 'dead' || !state.death_snapshot) fail('CONFLICT', '死亡していません');
  const lost: Record<string, number> = {};
  if (state.death_snapshot.in_dungeon && dungeonLossPercent > 0) {
    for (const [itemId, qty] of Object.entries(state.inventory).sort(([a], [b]) => a.localeCompare(b))) {
      const def = ctx.content.item.get(itemId);
      if (!def || def.progression_protected || def.category === 'unlock_key') continue;
      const n = Math.floor((qty * Math.min(100, dungeonLossPercent)) / 100);
      if (n > 0) {
        removeItem(state, itemId, n);
        lost[itemId] = n;
      }
    }
  }
  const candidates = Object.entries(state.skills).filter(([, ls]) => ls.method !== 'species').map(([sid]) => sid).sort();
  let lostSkill: string | null = null;
  if (candidates.length) {
    const i = Math.min(candidates.length - 1, Math.floor(ctx.rng() * candidates.length));
    lostSkill = candidates[i]!;
    delete state.skills[lostSkill];
    state.equipped = state.equipped.map((s) => (s === lostSkill ? null : s));
    delete state.cooldowns[lostSkill];
  }
  state.cooldowns = {};
  state.life_state = 'alive';
  state.death_snapshot = null;
  const m = maxHpMp(state, ctx);
  state.hp = m.hp;
  state.mp = m.mp;
  state.version += 1;
  return { lost_skill: lostSkill, lost_items: lost };
}

// ---------- command envelope: idempotency + version (§30, §32) ----------
export const RECENT_COMMANDS_KEPT = 50;

export function validateCommandId(id: unknown): string {
  if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{8,64}$/.test(id)) fail('VALIDATION_ERROR', 'command_idが不正です');
  return id;
}

export type CommandOutcome<T> = { replayed: boolean; result: T };

/**
 * Apply `fn` to a working copy of `state` honoring command_id idempotency and expected_version.
 * Returns the new state (or the same object when replayed). Throws GameError without mutating on failure.
 */
export function runCommand<T>(
  state: CharacterState,
  commandId: unknown,
  expectedVersion: unknown,
  fn: (draft: CharacterState) => T,
): { state: CharacterState; outcome: CommandOutcome<T> } {
  const id = validateCommandId(commandId);
  const prev = state.recent_commands.find((c) => c.id === id);
  if (prev) return { state, outcome: { replayed: true, result: prev.result as T } };
  if (typeof expectedVersion !== 'number' || !Number.isInteger(expectedVersion) || expectedVersion < 0) fail('VALIDATION_ERROR', 'expected_versionが不正です');
  if (expectedVersion !== state.version) fail('VERSION_CONFLICT');
  const draft = structuredClone(state);
  const result = fn(draft);
  draft.version = state.version + 1;
  draft.recent_commands = [{ id, result: result ?? null }, ...state.recent_commands].slice(0, RECENT_COMMANDS_KEPT);
  return { state: draft, outcome: { replayed: false, result } };
}
