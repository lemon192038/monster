// Content schema + reference validation (§47, §86, §173.8). Publishing requires zero errors.
import { getFx } from '../fx/catalog.ts';
import { expandPacks } from './packs.ts';
import {
  BUILD_KINDS, CONTENT_KINDS, ELEMENTS, EXISTENCE_RANKS, ID_FIELD, MOVEMENT_TRAITS, RARITIES, STAT_KEYS, STATUS_EFFECTS, TILE_NAMES,
  WEATHERS, DAY_PERIODS, type ContentBundle, type ContentKind, type ContentRecord, type ShapeDef, type SkillPackDef,
} from '../types.ts';

export interface Issue { kind: ContentKind; id: string; path: string; message: string }
export interface ValidationReport { ok: boolean; errors: Issue[]; warnings: Issue[] }

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const ID_RE = /^[a-z0-9][a-z0-9_]{1,63}$/;

class Checker {
  errors: Issue[] = [];
  warnings: Issue[] = [];
  constructor(public kind: ContentKind, public id: string) {}
  err(path: string, message: string) { this.errors.push({ kind: this.kind, id: this.id, path, message }); }
  warn(path: string, message: string) { this.warnings.push({ kind: this.kind, id: this.id, path, message }); }
  str(o: Obj, k: string, opt = false) {
    const v = o[k];
    if (v === undefined || v === null) { if (!opt) this.err(k, '必須項目です'); return; }
    if (typeof v !== 'string' || (!opt && v.trim() === '')) this.err(k, '文字列が必要です');
  }
  num(o: Obj, k: string, min: number, max: number, integer = false) {
    const v = o[k];
    if (typeof v !== 'number' || !Number.isFinite(v)) return this.err(k, '数値が必要です');
    if (v < min || v > max) this.err(k, `範囲外です (${min}〜${max})`);
    if (integer && !Number.isInteger(v)) this.err(k, '整数が必要です');
  }
  bool(o: Obj, k: string) { if (typeof o[k] !== 'boolean') this.err(k, '真偽値が必要です'); }
  enumv(o: Obj, k: string, allowed: readonly string[]) {
    if (typeof o[k] !== 'string' || !allowed.includes(o[k] as string)) this.err(k, `許可されていない値です: ${String(o[k])}`);
  }
  arr(o: Obj, k: string): unknown[] {
    const v = o[k];
    if (!Array.isArray(v)) { this.err(k, '配列が必要です'); return []; }
    return v;
  }
  stats(o: Obj, k: string, max: number) {
    const v = o[k];
    if (!isObj(v)) return this.err(k, '8能力の定義が必要です');
    for (const s of STAT_KEYS) {
      const n = v[s];
      if (typeof n !== 'number' || !Number.isFinite(n) || n < 0 || n > max) this.err(`${k}.${s}`, `0〜${max}の数値が必要です`);
    }
    for (const extra of Object.keys(v)) if (!(STAT_KEYS as readonly string[]).includes(extra)) this.err(`${k}.${extra}`, '未知の能力名です');
  }
  shape(v: unknown, path: string) {
    if (!isObj(v)) return this.err(path, '範囲形状が必要です');
    const s = v as ShapeDef;
    if (s.kind === 'circle') { if (!(s.radius > 0 && s.radius <= 30)) this.err(`${path}.radius`, '範囲外です'); }
    else if (s.kind === 'cone') { if (!(s.radius > 0 && s.radius <= 30 && s.angle_deg > 0 && s.angle_deg <= 360)) this.err(path, '範囲外です'); }
    else if (s.kind === 'line') { if (!(s.length > 0 && s.length <= 40 && s.width > 0 && s.width <= 10)) this.err(path, '範囲外です'); }
    else this.err(`${path}.kind`, '不正な形状です');
  }
  points(o: Obj, k: string, w: number, h: number) {
    for (const [i, p] of this.arr(o, k).entries()) {
      if (!isObj(p) || typeof p.id !== 'string' || typeof p.x !== 'number' || typeof p.y !== 'number') { this.err(`${k}[${i}]`, '地点定義が不正です'); continue; }
      if (p.x < 1 || p.y < 1 || p.x >= w - 1 || p.y >= h - 1) this.err(`${k}[${i}]`, '地点がマップ外です');
    }
  }
}

const SCHEMAS: Record<ContentKind, (c: Checker, d: Obj) => void> = {
  category: (c, d) => { c.str(d, 'display_name'); c.num(d, 'sort', 0, 9999, true); },
  body_color: (c, d) => {
    c.str(d, 'display_name'); c.num(d, 'sort', 0, 9999, true);
    if (typeof d.hex !== 'string' || !/^#[0-9a-f]{6}$/i.test(d.hex)) c.err('hex', '#RRGGBB形式が必要です');
  },
  species: (c, d) => {
    c.str(d, 'display_name'); c.str(d, 'category_id'); c.str(d, 'description');
    c.enumv(d, 'candidate_type', ['normal', 'special']); c.enumv(d, 'rarity_tier', RARITIES); c.enumv(d, 'existence_rank', EXISTENCE_RANKS);
    c.stats(d, 'base_stats', 100000); c.stats(d, 'growth_profile', 10000);
    c.num(d, 'body_size', 0.2, 6); c.enumv(d, 'primary_attribute', ELEMENTS);
    for (const e of c.arr(d, 'secondary_attributes')) if (!(ELEMENTS as readonly unknown[]).includes(e)) c.err('secondary_attributes', '不正な属性です');
    for (const e of c.arr(d, 'weaknesses')) if (!(ELEMENTS as readonly unknown[]).includes(e)) c.err('weaknesses', '不正な属性です');
    for (const e of c.arr(d, 'movement_traits')) if (!(MOVEMENT_TRAITS as readonly unknown[]).includes(e)) c.err('movement_traits', '不正な移動適性です');
    if (!isObj(d.resistances)) c.err('resistances', '必須項目です');
    else for (const [k, v] of Object.entries(d.resistances)) if (!(ELEMENTS as readonly string[]).includes(k) || typeof v !== 'number' || v < -1 || v > 0.9) c.err(`resistances.${k}`, '不正です');
    if (!isObj(d.status_resistances)) c.err('status_resistances', '必須項目です');
    c.str(d, 'combo_definition_id'); c.arr(d, 'exclusive_skill_ids'); c.arr(d, 'habitat_ids'); c.arr(d, 'spawn_rule_ids');
    c.str(d, 'asset_set_id'); c.enumv(d, 'discovery_policy', ['on_encounter', 'on_defeat', 'on_evolve']);
    c.str(d, 'grade_down_species_id', true); c.str(d, 'drop_table_id', true); c.num(d, 'data_version', 1, 1e6, true);
  },
  evolution: (c, d) => {
    c.str(d, 'from_species_id'); c.str(d, 'to_species_id');
    if (d.from_species_id === d.to_species_id) c.err('to_species_id', '自己進化は不可です');
    const walk = (g: unknown, path: string, depth: number) => {
      if (!isObj(g)) return c.err(path, '条件グループが必要です');
      if (depth > 6) return c.err(path, '条件のネストが深すぎます');
      c.str(g, 'condition_group_id'); c.enumv(g, 'condition_mode', ['AND', 'OR']);
      const conds = Array.isArray(g.conditions) ? g.conditions : (c.err(`${path}.conditions`, '配列が必要です'), []);
      conds.forEach((x, i) => walk(x, `${path}.conditions[${i}]`, depth + 1));
      if (g.minimum_level !== undefined && (typeof g.minimum_level !== 'number' || g.minimum_level < 1 || g.minimum_level > 100)) c.err(`${path}.minimum_level`, '範囲外です');
      for (const t of (g.time_windows as unknown[]) ?? []) if (!(DAY_PERIODS as readonly unknown[]).includes(t)) c.err(`${path}.time_windows`, '不正な時間帯です');
      for (const w of (g.weather_ids as unknown[]) ?? []) if (!(WEATHERS as readonly unknown[]).includes(w)) c.err(`${path}.weather_ids`, '不正な天候です');
      for (const it of (g.required_items as Obj[]) ?? []) if (!isObj(it) || typeof it.item_id !== 'string' || typeof it.qty !== 'number' || it.qty < 1) c.err(`${path}.required_items`, '不正です');
      if (g.is_hidden === true && typeof g.discovery_key !== 'string') c.warn(`${path}.discovery_key`, '隠し条件はdiscovery_keyの設定を推奨します');
    };
    walk(d.condition_group, 'condition_group', 0);
  },
  combo: (c, d) => {
    c.num(d, 'reset_ms', 100, 5000);
    const steps = c.arr(d, 'steps');
    if (steps.length === 0 || steps.length > 8) c.err('steps', '1〜8段が必要です');
    steps.forEach((s, i) => {
      if (!isObj(s)) return c.err(`steps[${i}]`, '不正です');
      c.num(s, 'power', 0.1, 20); c.num(s, 'recovery_ms', 50, 3000); c.enumv(s, 'scaling', ['attack', 'magic_attack']); c.shape(s.shape, `steps[${i}].shape`);
      if (s.element !== undefined) c.enumv(s, 'element', ELEMENTS);
      if (s.lunge !== undefined) c.num(s, 'lunge', -2, 3);
      if (s.knockback !== undefined) c.num(s, 'knockback', 0, 3);
      if (s.lifesteal !== undefined) c.num(s, 'lifesteal', 0, 0.5);
      const builds = (v: unknown, path: string) => {
        if (v === undefined) return;
        if (!Array.isArray(v)) return c.err(path, '配列が必要です');
        v.forEach((b, k) => { if (!isObj(b) || !(BUILD_KINDS as readonly string[]).includes(String(b.kind)) || typeof b.amount !== 'number' || b.amount <= 0 || b.amount > 100) c.err(`${path}[${k}]`, '蓄積の種類と量(1〜100)が不正です'); });
      };
      builds(s.build, `steps[${i}].build`);
      if (s.follow_up !== undefined) {
        const f = s.follow_up;
        if (!isObj(f)) c.err(`steps[${i}].follow_up`, '不正です');
        else {
          c.num(f, 'delay_ms', 50, 2000); c.num(f, 'power', 0.1, 10); c.enumv(f, 'scaling', ['attack', 'magic_attack']);
          if (f.element !== undefined) c.enumv(f, 'element', ELEMENTS);
          if (!f.chase) c.shape(f.shape, `steps[${i}].follow_up.shape`);
          builds(f.build, `steps[${i}].follow_up.build`);
        }
      }
    });
    if (d.element_build !== undefined) c.num(d, 'element_build', 0, 100);
    if (d.charge !== undefined) {
      if (!isObj(d.charge)) c.err('charge', '不正です');
      else {
        c.num(d.charge, 'move_slow', 0, 0.9);
        const lv = c.arr(d.charge, 'levels');
        if (lv.length < 2 || lv.length > 4) c.err('charge.levels', '2〜4段階が必要です');
        lv.forEach((l, k) => { if (!isObj(l)) return c.err(`charge.levels[${k}]`, '不正です'); c.num(l, 'hold_ms', 0, 5000); c.num(l, 'power', 0.5, 5); c.num(l, 'range', 0.5, 3); });
      }
    }
  },
  skill: (c, d) => {
    c.str(d, 'display_name'); c.str(d, 'description'); c.str(d, 'category'); c.enumv(d, 'attribute', ELEMENTS);
    c.num(d, 'mp_cost', 0, 100000, true); c.num(d, 'cooldown_ms', 0, 3_600_000, true); c.num(d, 'range', 0, 40);
    c.num(d, 'cast_time_ms', 0, 10000, true); c.num(d, 'recovery_time_ms', 0, 10000, true); c.num(d, 'min_level', 1, 100, true);
    c.enumv(d, 'target_type', ['enemy', 'self', 'ally', 'area', 'ally_dead']); c.enumv(d, 'inheritance_class', ['standard', 'species_bound']);
    if (d.vfx_id != null && !getFx(String(d.vfx_id))) c.err('vfx_id', '攻撃エフェクト一覧(FX-001〜FX-500)にないIDです');
    if (d.area_shape !== null) c.shape(d.area_shape, 'area_shape');
    if (d.sp_cost !== null && (typeof d.sp_cost !== 'number' || d.sp_cost < 1 || d.sp_cost > 300)) c.err('sp_cost', '1〜300またはnullです');
    const methods = c.arr(d, 'acquisition_methods');
    if (methods.length === 0) c.err('acquisition_methods', '取得方法が必要です');
    if (methods.includes('sp') && d.sp_cost === null) c.err('sp_cost', 'SP習得にはsp_costが必要です');
    const effects = c.arr(d, 'effects');
    if (effects.length === 0) c.err('effects', '効果が必要です');
    for (const [i, e] of effects.entries()) {
      if (!isObj(e)) { c.err(`effects[${i}]`, '不正です'); continue; }
      const t = e.type;
      if (t === 'damage') { c.num(e, 'power', 0.1, 50); c.enumv(e, 'scaling', ['attack', 'magic_attack']); c.enumv(e, 'element', ELEMENTS); }
      else if (t === 'heal') c.num(e, 'percent', 1, 100);
      else if (t === 'status_apply') { c.enumv(e, 'status', STATUS_EFFECTS); c.num(e, 'chance', 0, 1); c.num(e, 'duration_ms', 100, 60000); }
      else if (t === 'movement') { c.num(e, 'distance', 0.5, 12); c.num(e, 'iframes_ms', 0, 2000); }
      else if (t === 'defense_effect') { c.enumv(e, 'stat', STAT_KEYS); c.num(e, 'percent', -90, 300); c.num(e, 'duration_ms', 100, 600000); }
      else if (t === 'passive') { if (!isObj(e.bonus_percent)) c.err(`effects[${i}].bonus_percent`, '必須です'); }
      else if (t === 'status_build') c.num(e, 'amount', 1, 100);
      else if (t === 'area_damage') { c.num(e, 'power', 0.1, 50); c.enumv(e, 'scaling', ['attack', 'magic_attack']); c.enumv(e, 'element', ELEMENTS); c.shape(e.shape, `effects[${i}].shape`); c.num(e, 'range', 0, 12); c.num(e, 'ticks', 1, 20, true); c.num(e, 'interval_ms', 100, 5000); c.num(e, 'delay_ms', 0, 5000); }
      else if (t === 'regen') { c.num(e, 'percent', 1, 100); c.num(e, 'duration_ms', 500, 60000); }
      else if (t === 'enemy_debuff') { c.enumv(e, 'stat', ['attack', 'move_speed', 'accuracy', 'defense']); c.num(e, 'percent', 1, 90); c.num(e, 'duration_ms', 100, 60000); c.num(e, 'radius', 0, 12); }
      else if (t === 'shield') { c.num(e, 'percent', 1, 100); c.num(e, 'duration_ms', 100, 60000); if (e.hp_cost_percent !== undefined) c.num(e, 'hp_cost_percent', 0, 90); }
      else if (t === 'guard') { c.num(e, 'percent', 1, 90); c.num(e, 'duration_ms', 100, 60000); }
      else if (t === 'next_skill_boost') { c.num(e, 'percent', 1, 100); c.num(e, 'duration_ms', 100, 60000); }
      else if (t === 'evade') { c.num(e, 'duration_ms', 100, 10000); if (e.dash !== undefined) c.num(e, 'dash', 0.5, 12); }
      else if (t === 'dodge_boost') { c.num(e, 'distance_percent', 0, 200); c.num(e, 'next_attack_percent', 0, 500); c.num(e, 'duration_ms', 100, 60000); }
      else if (t === 'trigger') {
        const tg = e.trigger;
        if (!isObj(tg) || !['adapt_resist', 'emergency_heal', 'every_hits', 'skill_uses_restore', 'hits_weaken', 'after_dodge', 'auto_guard', 'melee_guard', 'last_stand', 'focus_stack', 'engage_tick', 'calm_regen'].includes(String(tg.kind))) c.err(`effects[${i}].trigger`, '未知の発動条件です');
      }
      else if (!['cleanse', 'reveal', 'revive', 'escape_dungeon'].includes(String(t))) c.err(`effects[${i}].type`, '未知の効果型です');
    }
  },
  skill_pack: (c, d) => {
    c.enumv(d, 'type', ['sp', 'recipe']);
    const rows = c.arr(d, 'rows');
    if (rows.length === 0 || rows.length > 200) c.err('rows', '1〜200行が必要です');
    if (d.type === 'sp') { c.str(d, 'system'); c.enumv(d, 'element', ELEMENTS); }
    rows.forEach((r, i) => { if (!Array.isArray(r) || r.length !== (d.type === 'sp' ? 12 : 13)) c.err(`rows[${i}]`, '列数が不正です'); });
  },
  recipe: (c, d) => {
    c.str(d, 'result_skill_id'); c.str(d, 'required_recipe_item_id'); c.bool(d, 'allow_duplicate_ingredient');
    if (d.condition !== undefined) c.enumv(d, 'condition', ['night', 'element_env', 'terrain', 'any']);
    if (d.condition_element !== undefined) c.enumv(d, 'condition_element', ELEMENTS);
    const ing = c.arr(d, 'ingredient_skill_ids');
    if (ing.length < 2 || ing.length > 5) c.err('ingredient_skill_ids', '素材は2〜5個です');
    if (new Set(ing).size !== ing.length && d.allow_duplicate_ingredient !== true) c.err('ingredient_skill_ids', '重複素材は明示許可が必要です');
  },
  item: (c, d) => {
    c.str(d, 'display_name'); c.str(d, 'description');
    c.enumv(d, 'category', ['hp_recovery', 'mp_recovery', 'revival', 'evolution_material', 'skill_recipe', 'respec', 'escape', 'unlock_key', 'record']);
    c.enumv(d, 'rarity', RARITIES); c.num(d, 'stack_limit', 0, 1e9, true); c.enumv(d, 'use_target', ['self', 'ally', 'none']);
    c.enumv(d, 'effect_type', ['heal_hp', 'heal_mp', 'cleanse', 'revival', 'respec', 'escape_dungeon', 'recipe', 'grant_trait', 'none']);
    if (!isObj(d.effect_value)) c.err('effect_value', '必須です');
    if (!isObj(d.use_conditions)) c.err('use_conditions', '必須です');
    c.bool(d, 'consumed_on_use'); c.bool(d, 'progression_protected'); c.bool(d, 'event_only');
    const ev = (d.effect_value ?? {}) as Obj;
    if (d.effect_type === 'revival' && typeof ev.revival_profile_id !== 'string') c.err('effect_value.revival_profile_id', '復活プロファイルが必要です');
    if (d.effect_type === 'recipe' && typeof ev.recipe_id !== 'string') c.err('effect_value.recipe_id', 'レシピIDが必要です');
    if (d.effect_type === 'grant_trait') {
      if (!(MOVEMENT_TRAITS as readonly string[]).includes(String(ev.trait))) c.err('effect_value.trait', '移動能力の指定が不正です');
      if (!(Number(ev.duration_sec) > 0 && Number(ev.duration_sec) <= 7200)) c.err('effect_value.duration_sec', '効果時間は1〜7200秒です');
    }
    if ((d.effect_type === 'heal_hp' || d.effect_type === 'heal_mp') && !(Number(ev.amount ?? 0) > 0 || Number(ev.percent ?? 0) > 0)) c.err('effect_value', '回復量が必要です');
  },
  revival_profile: (c, d) => {
    c.str(d, 'display_name'); c.num(d, 'priority', 0, 1000, true); c.enumv(d, 'keep_species', ['current', 'last_evolved']);
    c.num(d, 'keep_level_percent', 0, 100); c.num(d, 'keep_allocation_percent', 0, 100);
    c.enumv(d, 'keep_skills', ['none', 'sp_synthesis', 'partial_sp_synthesis', 'all']); c.bool(d, 'full_restore');
    c.num(d, 'hp_percent', 1, 100); c.num(d, 'mp_percent', 0, 100);
  },
  enemy: (c, d) => {
    c.str(d, 'species_id'); c.str(d, 'display_name'); c.str(d, 'asset_set_id');
    c.enumv(d, 'enemy_class', ['normal', 'strong', 'rare', 'region_boss', 'wandering_boss', 'hidden_boss', 'dungeon_boss', 'mythic', 'divine', 'creation', 'transcendent', 'world_boss']);
    const lr = d.level_range;
    if (!Array.isArray(lr) || lr.length !== 2 || typeof lr[0] !== 'number' || typeof lr[1] !== 'number' || lr[0] < 1 || lr[1] > 100 || lr[0] > lr[1]) c.err('level_range', '[最小,最大]で1〜100です');
    c.stats(d, 'base_stats', 1e7); c.num(d, 'stat_growth_percent', 0, 100); c.num(d, 'move_speed', 0, 15); c.num(d, 'exp_reward', 0, 1e9, true);
    c.num(d, 'respawn_sec', 1, 86400 * 7); c.num(d, 'parry_resistance', 0, 1);
    if (!isObj(d.ai_profile)) c.err('ai_profile', '必須です');
    else {
      const a = d.ai_profile;
      c.enumv(a, 'tendency', ['aggressive', 'timid', 'cautious', 'ambush', 'territorial', 'wander']);
      c.num(a, 'sight_range', 0, 40); c.num(a, 'pursuit_range', 0, 80); c.num(a, 'flee_hp_percent', 0, 100);
    }
    const attacks = c.arr(d, 'attacks');
    if (attacks.length === 0) c.err('attacks', '攻撃パターンが必要です');
    attacks.forEach((a, i) => {
      if (!isObj(a)) return c.err(`attacks[${i}]`, '不正です');
      c.str(a, 'attack_id'); c.num(a, 'windup_ms', 150, 10000); c.num(a, 'active_ms', 0, 3000); c.num(a, 'cooldown_ms', 0, 60000);
      c.num(a, 'power', 0, 100); c.num(a, 'range', 0.3, 40); c.enumv(a, 'scaling', ['attack', 'magic_attack']); c.enumv(a, 'element', ELEMENTS);
      c.shape(a.shape, `attacks[${i}].shape`);
      if (a.devour_heal_percent !== undefined) c.num(a, 'devour_heal_percent', 0, 50);
      if (isObj(a.status) && a.status.immune_ms !== undefined) c.num(a.status, 'immune_ms', 0, 60000);
      if (a.barrier_ms !== undefined) { c.num(a, 'barrier_ms', 0, 15000); if (isObj(a.shape) && a.shape.kind !== 'line') c.err(`attacks[${i}].barrier_ms`, '封鎖線は直線の攻撃のみです'); }
      if (a.pull !== undefined) c.num(a, 'pull', -6, 6);
      if (a.nonlethal_percent !== undefined) c.num(a, 'nonlethal_percent', 1, 95);
      if (a.opening_ms !== undefined) c.num(a, 'opening_ms', 0, 10000);
      if (a.volley !== undefined) { if (!isObj(a.volley)) c.err(`attacks[${i}].volley`, '不正です'); else { c.num(a.volley, 'count', 1, 8, true); c.num(a.volley, 'interval_ms', 100, 5000); c.num(a.volley, 'radius', 0.3, 6); c.num(a.volley, 'spread', 0, 10); } }
      if (a.safe_spots !== undefined) { if (!isObj(a.safe_spots)) c.err(`attacks[${i}].safe_spots`, '不正です'); else { c.num(a.safe_spots, 'count', 1, 6, true); c.num(a.safe_spots, 'fakes', 0, 4, true); c.num(a.safe_spots, 'distance', 1, 30); c.num(a.safe_spots, 'radius', 0.8, 5); } }
      // トールの試練（資料24）
      if (a.returns !== undefined) { if (!isObj(a.returns) || (isObj(a.shape) && a.shape.kind !== 'line')) c.err(`attacks[${i}].returns`, '帰還は直線の攻撃のみです'); else { c.num(a.returns, 'delay_ms', 200, 5000); c.num(a.returns, 'offset', 0, 4); c.num(a.returns, 'power_percent', 1, 100); } }
      if (a.spokes !== undefined) { if (!isObj(a.spokes) || (isObj(a.shape) && a.shape.kind !== 'line')) c.err(`attacks[${i}].spokes`, '放射は直線の攻撃のみです'); else c.num(a.spokes, 'count', 2, 12, true); }
      if (a.self_buff !== undefined) { if (!isObj(a.self_buff)) c.err(`attacks[${i}].self_buff`, '不正です'); else { c.enumv(a.self_buff, 'kind', ['afterimage', 'haste']); c.num(a.self_buff, 'duration_ms', 500, 30000); c.str(a.self_buff, 'name'); } }
      if (a.cooldown_by_hp !== undefined) { if (!isObj(a.cooldown_by_hp)) c.err(`attacks[${i}].cooldown_by_hp`, '不正です'); else { c.num(a.cooldown_by_hp, 'max_ms', 1000, 120000); c.num(a.cooldown_by_hp, 'min_ms', 1000, 120000); c.num(a.cooldown_by_hp, 'from_percent', 1, 100); if (Number(a.cooldown_by_hp.min_ms) > Number(a.cooldown_by_hp.max_ms)) c.err(`attacks[${i}].cooldown_by_hp`, '最短が最長を超えています'); } }
      if (a.instant_kill && Number(a.windup_ms) < 1000) c.err(`attacks[${i}].windup_ms`, '即死攻撃は1秒以上の予兆が必要です');
      if (a.skill_priority !== undefined) c.num(a, 'skill_priority', 0, 100);
      if (a.decoys !== undefined) { if (!isObj(a.decoys)) c.err(`attacks[${i}].decoys`, '不正です'); else { c.str(a.decoys, 'enemy_id'); c.num(a.decoys, 'count', 1, 4, true); c.num(a.decoys, 'life_ms', 1000, 30000); } }
    });
    if (d.guard !== undefined) { if (!isObj(d.guard)) c.err('guard', '不正です'); else { c.num(d.guard, 'front_reduce_percent', 0, 90); c.num(d.guard, 'rear_bonus_percent', 0, 200); } }
    if (d.seal !== undefined) { if (!isObj(d.seal)) c.err('seal', '不正です'); else { c.num(d.seal, 'hp_percent', 1, 90); c.str(d.seal, 'text'); c.str(d.seal, 'broken_text'); } }
    const ids = new Set(attacks.filter(isObj).map((a) => a.attack_id));
    if (d.awakening !== undefined) {
      const aw = d.awakening;
      if (!isObj(aw) || !isObj(aw.phase) || !isObj(aw.state_labels)) c.err('awakening', '不正です');
      else {
        c.str(aw, 'immortal_text'); c.str(aw, 'awaken_text');
        for (const k of ['sleeping', 'immortal', 'awakened']) c.str(aw.state_labels as Obj, k);
        for (const a of ((aw.phase as Obj).attack_ids as unknown[]) ?? []) if (!ids.has(a)) c.err('awakening.phase.attack_ids', `未定義の攻撃: ${String(a)}`);
      }
    }
    if (d.lethal_unless_mdef_alloc !== undefined && (!Number.isInteger(d.lethal_unless_mdef_alloc) || (d.lethal_unless_mdef_alloc as number) < 1 || (d.lethal_unless_mdef_alloc as number) > 990)) c.err('lethal_unless_mdef_alloc', '1〜990 の整数にしてください');
    if (d.attack_loop !== undefined) {
      const loop = c.arr(d, 'attack_loop');
      if (!loop.length) c.err('attack_loop', '空です');
      for (const a of loop) if (!ids.has(a)) c.err('attack_loop', `未定義の攻撃: ${String(a)}`);
    }
    const aiChk = (x: unknown, path: string) => { if (!isObj(x)) c.err(path, '不正です'); else { c.num(x, 'delay_ms', 100, 5000); c.num(x, 'power_percent', 1, 100); } };
    if (d.afterimage !== undefined) aiChk(d.afterimage, 'afterimage');
    for (const [i, p] of c.arr(d, 'phases').entries()) {
      if (isObj(p) && p.afterimage !== undefined) aiChk(p.afterimage, `phases[${i}].afterimage`);
      if (isObj(p) && p.transition_ms !== undefined) c.num(p, 'transition_ms', 0, 10000);
      if (isObj(p) && p.predict_strike !== undefined) { const ps = p.predict_strike; if (!isObj(ps)) c.err(`phases[${i}].predict_strike`, '不正です'); else { c.num(ps, 'every_ms', 500, 20000); c.num(ps, 'delay_ms', 500, 5000); c.num(ps, 'radius', 0.3, 5); c.num(ps, 'power', 0, 100); } }
      if (!isObj(p)) { c.err(`phases[${i}]`, '不正です'); continue; }
      c.num(p, 'hp_below_percent', 1, 99);
      for (const a of (p.attack_ids as unknown[]) ?? []) if (!ids.has(a)) c.err(`phases[${i}].attack_ids`, `未定義の攻撃: ${String(a)}`);
    }
    for (const [i, dr] of c.arr(d, 'drops').entries()) {
      if (!isObj(dr)) { c.err(`drops[${i}]`, '不正です'); continue; }
      c.str(dr, 'item_id'); c.num(dr, 'chance', 0, 1); c.num(dr, 'min', 1, 999, true); c.num(dr, 'max', 1, 999, true);
      c.enumv(dr, 'type', ['guaranteed', 'chance', 'rare', 'first_kill', 'conditional', 'hidden']);
      if (Number(dr.min) > Number(dr.max)) c.err(`drops[${i}]`, 'min>maxです');
    }
  },
  region: (c, d) => {
    c.str(d, 'name'); c.str(d, 'tile_set_id');
    c.num(d, 'width', 16, 512, true); c.num(d, 'height', 16, 512, true); c.num(d, 'seed', 0, 2 ** 32 - 1, true);
    const w = Number(d.width), h = Number(d.height);
    c.points(d, 'entrances', w, h); c.points(d, 'exits', w, h); c.points(d, 'bases', w, h); c.points(d, 'boss_points', w, h);
    c.points(d, 'treasure_points', w, h); c.points(d, 'hidden_points', w, h); c.points(d, 'dungeon_entrances', w, h);
    if (d.exchange_points !== undefined) c.points(d, 'exchange_points', w, h);
    if ((d.entrances as unknown[] | undefined)?.length === 0) c.err('entrances', '入口が1つ以上必要です');
    for (const wp of c.arr(d, 'weather_profile')) if (!isObj(wp) || !(WEATHERS as readonly unknown[]).includes(wp.weather_id)) c.err('weather_profile', '不正な天候です');
    for (const lm of c.arr(d, 'landmarks')) if (!isObj(lm) || !(TILE_NAMES as readonly unknown[]).includes(lm.tile)) c.err('landmarks', '不正なランドマークです');
    c.bool(d, 'pvp_allowed'); c.bool(d, 'is_start_region');
    if (!isObj(d.generator)) c.err('generator', '必須です');
    const gids = new Set<string>();
    for (const [i, g] of ((d.gimmicks as unknown[] | undefined) ?? []).entries()) {
      if (!isObj(g)) { c.err(`gimmicks[${i}]`, '不正です'); continue; }
      gids.add(String(g.id));
      if (!(TILE_NAMES as readonly unknown[]).includes(g.from_tile) || !(TILE_NAMES as readonly unknown[]).includes(g.to_tile)) c.err(`gimmicks[${i}]`, '不正なタイルです');
      if (g.from_tile === 'exit' || g.to_tile === 'exit' || g.from_tile === 'stairs' || g.to_tile === 'stairs') c.err(`gimmicks[${i}]`, '出口・階段は変化させられません');
      const per = Number(g.period_sec), act = Number(g.active_sec), warn = Number(g.warn_sec);
      if (!(per >= 30 && act > 0 && act < per && warn >= 3 && warn < per - act)) c.err(`gimmicks[${i}]`, '周期・継続・予告秒数が不正です（予告3秒以上）');
      for (const r of (g.rects as unknown[] | undefined) ?? []) if (!isObj(r) || !(Number(r.x) >= 1 && Number(r.y) >= 1 && Number(r.x) + Number(r.w) <= w - 1 && Number(r.y) + Number(r.h) <= h - 1)) c.err(`gimmicks[${i}].rects`, '範囲が地図外です');
      for (const k of ['warn_text', 'start_text', 'end_text', 'label']) if (typeof g[k] !== 'string' || !g[k]) c.err(`gimmicks[${i}].${k}`, '必須です');
    }
    for (const [list, name] of [[d.exits, 'exits'], [d.dungeon_entrances, 'dungeon_entrances']] as const) for (const [i, e] of ((list as unknown[] | undefined) ?? []).entries()) {
      if (!isObj(e) || e.requires === undefined) continue;
      const rq0 = e.requires;
      if (!isObj(rq0) || typeof rq0.hint !== 'string' || !rq0.hint) { c.err(`${name}[${i}].requires`, 'hintが必須です'); continue; }
      if (rq0.alternatives !== undefined && !Array.isArray(rq0.alternatives)) c.err(`${name}[${i}].requires.alternatives`, '配列が必要です');
      for (const rq of [rq0, ...((Array.isArray(rq0.alternatives) ? rq0.alternatives : []) as Obj[]).filter(isObj)]) {
      for (const t of (rq.traits_any as unknown[] | undefined) ?? []) if (!(MOVEMENT_TRAITS as readonly unknown[]).includes(t)) c.err(`${name}[${i}].requires.traits_any`, '不正な移動能力です');
      for (const t of (rq.periods as unknown[] | undefined) ?? []) if (!(DAY_PERIODS as readonly unknown[]).includes(t)) c.err(`${name}[${i}].requires.periods`, '不正な時間帯です');
      for (const t of (rq.weather as unknown[] | undefined) ?? []) if (!(WEATHERS as readonly unknown[]).includes(t)) c.err(`${name}[${i}].requires.weather`, '不正な天候です');
      if (rq.gimmick_active !== undefined && !gids.has(String(rq.gimmick_active))) c.err(`${name}[${i}].requires.gimmick_active`, '同じ地域のギミックIDが必要です');
      if (isObj(rq.claimed_count) && !(Number(rq.claimed_count.n) >= 1 && Number(rq.claimed_count.n) <= ((rq.claimed_count.keys as unknown[]) ?? []).length)) c.err(`${name}[${i}].requires.claimed_count`, '必要数が不正です');
      }
    }
  },
  dungeon: (c, d) => {
    c.str(d, 'name'); c.str(d, 'region_id'); c.str(d, 'tile_set_id');
    c.enumv(d, 'structure', ['fixed', 'random', 'multi', 'special']); c.num(d, 'floor_count', 1, 200, true); c.num(d, 'death_item_loss_percent', 0, 100);
    if (d.charge !== undefined) {
      const cg = d.charge;
      if (!isObj(cg)) c.err('charge', '不正です');
      else {
        c.str(cg, 'label'); c.enumv(cg, 'element', ELEMENTS); c.num(cg, 'per_hit', 1, 100); c.num(cg, 'decay_per_sec', 0, 50); c.num(cg, 'high', 1, 99);
        c.num(cg, 'high_damage_percent', 0, 200); c.num(cg, 'overload_ms', 500, 30000); c.num(cg, 'overload_power', 0, 100); c.num(cg, 'overload_radius', 0.5, 6);
        c.num(cg, 'rod_amount', 1, 100); c.num(cg, 'rod_cooldown_ms', 1000, 120000);
      }
    }
    const floors = c.arr(d, 'floors');
    if (floors.length !== d.floor_count) c.err('floors', '階層数とfloor_countが一致しません');
    floors.forEach((f, i) => {
      if (!isObj(f)) return c.err(`floors[${i}]`, '不正です');
      if (f.floor !== i + 1) c.err(`floors[${i}].floor`, '階層番号は1から連番です');
      c.num(f, 'width', 16, 256, true); c.num(f, 'height', 16, 256, true); if (f.max_enemies !== undefined) c.num(f, 'max_enemies', 1, 600, true);
      c.points(f, 'chests', Number(f.width), Number(f.height));
      if (f.dream !== undefined) {
        const dr = f.dream, w = Number(f.width), h = Number(f.height);
        const inside = (pt: unknown, path: string) => { if (!isObj(pt) || typeof pt.x !== 'number' || typeof pt.y !== 'number' || pt.x < 1 || pt.y < 1 || pt.x >= w - 1 || pt.y >= h - 1) c.err(path, '座標が範囲外です'); };
        if (!isObj(dr)) { c.err(`floors[${i}].dream`, '不正です'); return; }
        c.num(dr, 'layer', 1, 5, true); c.str(dr, 'title'); c.str(dr, 'intro');
        if (dr.shard !== undefined) inside(dr.shard, `floors[${i}].dream.shard`);
        for (const [j, sg] of c.arr(dr, 'signs').entries()) inside(sg, `floors[${i}].dream.signs[${j}]`);
        if (isObj(dr.echo)) {
          inside(dr.echo.point, `floors[${i}].dream.echo.point`);
          const gl = (dr.echo.glyphs as Obj[]) ?? [];
          if (gl.length !== 4) c.err(`floors[${i}].dream.echo.glyphs`, '紋様は4つです');
          gl.forEach((g, j) => inside(g, `floors[${i}].dream.echo.glyphs[${j}]`));
        }
        if (dr.moons !== undefined) { const ms = dr.moons as unknown[]; if (!Array.isArray(ms) || ms.length !== 4) c.err(`floors[${i}].dream.moons`, '月は4つです'); else ms.forEach((m, j) => inside(m, `floors[${i}].dream.moons[${j}]`)); }
        if (dr.altar !== undefined) {
          const al = dr.altar as Obj[];
          if (!Array.isArray(al) || al.length !== 4 || new Set(al.map((x) => x.slot)).size !== 4) c.err(`floors[${i}].dream.altar`, '台座は記憶・時間・影・現実の4つです');
          else al.forEach((x, j) => { inside(x, `floors[${i}].dream.altar[${j}]`); c.enumv(x, 'slot', ['memory', 'time', 'shadow', 'reality']); });
        }
      }
      if (f.rlyeh !== undefined) {
        const rf = f.rlyeh, w = Number(f.width), h = Number(f.height), base = `floors[${i}].rlyeh`;
        const inside = (pt: unknown, path: string) => { if (!isObj(pt) || typeof pt.x !== 'number' || typeof pt.y !== 'number' || pt.x < 1 || pt.y < 1 || pt.x >= w - 1 || pt.y >= h - 1) c.err(path, '座標が範囲外です'); };
        if (!isObj(rf)) { c.err(base, '不正です'); return; }
        c.enumv(rf, 'area', ['trench', 'city', 'tide', 'star', 'gate', 'outer', 'altar', 'beach', 'corridor', 'tower', 'garden', 'skyaltar', 'center', 'storm_rift', 'storm_stage', 'storm_throne']); c.str(rf, 'title'); c.str(rf, 'intro'); c.str(rf, 'stairs_hint');
        if (!Array.isArray(rf.stairs_requires)) c.err(`${base}.stairs_requires`, '配列が必要です');
        for (const k of ['signs', 'records', 'valves', 'mirrors', 'doors', 'anchors', 'pillars', 'stones', 'lights', 'shadows', 'devices', 'pedestals', 'rods'] as const) {
          if (rf[k] === undefined) continue;
          const list = rf[k] as unknown[];
          if (!Array.isArray(list)) { c.err(`${base}.${k}`, '配列が必要です'); continue; }
          list.forEach((pt, j) => inside(pt, `${base}.${k}[${j}]`));
        }
        if (rf.bonus !== undefined) inside(rf.bonus, `${base}.bonus`);
        for (const k of ['core_device', 'stabilizer', 'safe_area'] as const) if (rf[k] !== undefined) inside(rf[k], `${base}.${k}`);
        // 暗き天を照らす者の試練: the answers index three lights / three shadows, the star order needs the five stars, the altar its three clues
        if (rf.lights !== undefined && (rf.lights as unknown[]).length !== 3) c.err(`${base}.lights`, '灯火は3つです');
        if (rf.shadows !== undefined && (rf.shadows as unknown[]).length !== 3) c.err(`${base}.shadows`, '影の通路は3つです');
        if (rf.devices !== undefined && new Set((rf.devices as Obj[]).map((d) => d.star)).size !== 5) c.err(`${base}.devices`, '観測装置は5つの星です');
        if (rf.pedestals !== undefined && new Set((rf.pedestals as Obj[]).map((d) => d.slot)).size !== 3) c.err(`${base}.pedestals`, '台座は反射・影・星辰の3つです');
        if (isObj(rf.hands)) {
          const hd = rf.hands;
          c.num(hd, 'radius', 1, 20); c.num(hd, 'watch_ms', 500, 20000); c.num(hd, 'rest_ms', 500, 20000); c.num(hd, 'san_per_sec', 0, 50); c.num(hd, 'pause_ms', 0, 30000);
          if (!Array.isArray(hd.patterns) || !hd.patterns.length) c.err(`${base}.hands.patterns`, '配置候補が必要です');
          else (hd.patterns as unknown[][]).forEach((pat, j) => (Array.isArray(pat) ? pat : []).forEach((pt, k) => inside(pt, `${base}.hands.patterns[${j}][${k}]`)));
        }
        const valves = (rf.valves as Obj[]) ?? [];
        if (rf.valves !== undefined && (valves.length !== 4 || new Set(valves.map((v) => v.flow)).size !== 4)) c.err(`${base}.valves`, '弁は弱流・強流・停止・逆流の4つです');
        if (rf.mirrors !== undefined && (rf.mirrors as unknown[]).length !== 3) c.err(`${base}.mirrors`, '反射盤は3枚です');
        if (rf.doors !== undefined && (rf.doors as unknown[]).length !== 2) c.err(`${base}.doors`, '扉は2つです');
        const anchors = (rf.anchors as Obj[]) ?? [];
        if (rf.anchors !== undefined && (anchors.length !== 3 || new Set(anchors.map((a) => a.anchor)).size !== 3)) c.err(`${base}.anchors`, '錨点は潮・星・記憶の3つです');
        if (rf.stones !== undefined && (rf.stones as unknown[]).length !== 3) c.err(`${base}.stones`, '共鳴石は3つです');
        if (rf.time_limit_ms !== undefined) c.num(rf, 'time_limit_ms', 60000, 3600000);
        if (isObj(rf.tide_arena)) { c.num(rf.tide_arena, 'strength', 0, 4); c.num(rf.tide_arena, 'phase_ms', 2000, 60000); }
      }
    });
  },
  achievement: (c, d) => {
    c.str(d, 'display_name'); c.str(d, 'description'); c.bool(d, 'hidden');
    if (!isObj(d.condition)) c.err('condition', '必須です');
    else c.enumv(d.condition, 'type', ['level', 'evolutions', 'discovered', 'defeats', 'synthesis', 'dungeon_floor', 'duel_wins', 'boss_defeats', 'regions_visited']);
    c.arr(d, 'reward_title_ids'); c.arr(d, 'reward_decoration_ids');
  },
  title: (c, d) => { c.str(d, 'display_name'); c.enumv(d, 'source', ['achievement', 'discovery', 'defeat', 'evolution', 'exploration', 'hidden']); },
  decoration: (c, d) => {
    c.str(d, 'display_name'); c.enumv(d, 'slot', ['frame', 'background', 'nameplate']);
    if (typeof d.color !== 'string' || !/^#[0-9a-f]{6}$/i.test(d.color)) c.err('color', '#RRGGBB形式が必要です');
  },
  event: (c, d) => {
    c.str(d, 'name'); c.enumv(d, 'category', ['permanent', 'limited', 'special_spawn', 'world', 'hidden']);
    const s = Date.parse(String(d.start_at)), e = Date.parse(String(d.end_at));
    if (!Number.isFinite(s) || !String(d.start_at).endsWith('Z')) c.err('start_at', 'UTCのISO時刻が必要です');
    if (!Number.isFinite(e) || !String(d.end_at).endsWith('Z')) c.err('end_at', 'UTCのISO時刻が必要です');
    if (Number.isFinite(s) && Number.isFinite(e) && e <= s) c.err('end_at', '終了は開始より後にしてください');
    c.arr(d, 'region_ids'); c.arr(d, 'map_changes'); c.arr(d, 'spawn_overrides'); c.arr(d, 'boss_ids'); c.arr(d, 'reward_items');
    c.enumv(d, 'rerun_policy', ['none', 'manual']); c.num(d, 'version', 1, 1e6, true);
  },
};

export interface ValidateOptions {
  /** asset ids known to the asset registry with license info. Ids starting with "proc:" are built-in procedural art. */
  assetIds?: Set<string>;
}

/**
 * Validate `records` as a whole set. Reference checks consider only records that are published (or the given
 * record itself, when validating for publish) so published data never points at drafts.
 */
export function validateContent(records: ContentRecord[], opts: ValidateOptions = {}, publishingIds: Set<string> = new Set()): ValidationReport {
  const errors: Issue[] = [];
  const warnings: Issue[] = [];
  const key = (k: string, id: string) => `${k}:${id}`;
  const live = (r: ContentRecord) => r.status === 'published' || r.status === 'disabled' || publishingIds.has(key(r.kind, r.id));
  const byKind = new Map<ContentKind, Map<string, Obj>>();
  for (const k of CONTENT_KINDS) byKind.set(k, new Map());
  const seen = new Set<string>();
  for (const r of records) {
    const c = new Checker(r.kind, r.id);
    if (!(CONTENT_KINDS as readonly string[]).includes(r.kind)) { c.err('kind', '未知の種別です'); errors.push(...c.errors); continue; }
    if (!ID_RE.test(r.id)) c.err('id', 'IDは英小文字・数字・_で2〜64文字です');
    if (seen.has(key(r.kind, r.id))) c.err('id', 'IDが重複しています');
    seen.add(key(r.kind, r.id));
    if (!isObj(r.data)) { c.err('data', 'オブジェクトが必要です'); errors.push(...c.errors); continue; }
    if (r.data[ID_FIELD[r.kind]] !== r.id) c.err(ID_FIELD[r.kind], 'データ内IDがレコードIDと一致しません');
    SCHEMAS[r.kind](c, r.data);
    errors.push(...c.errors);
    warnings.push(...c.warnings);
    if (live(r)) byKind.get(r.kind)!.set(r.id, r.data);
  }
  // 資料20 skill packs: expand and check every generated skill / recipe / item like a normal record
  {
    const packRecs = records.filter((r) => r.kind === 'skill_pack' && isObj(r.data) && Array.isArray(r.data.rows));
    const ex = expandPacks(packRecs.map((r) => r.data as unknown as SkillPackDef));
    for (const m of ex.errors) errors.push({ kind: 'skill_pack', id: m.split(':')[0]!, path: 'rows', message: m });
    const liveIds = new Set(packRecs.filter(live).map((r) => r.id));
    const anyLive = liveIds.size > 0;
    const put = (k: ContentKind, id: string, d: Obj) => {
      const c = new Checker(k, id);
      if (seen.has(key(k, id))) c.err('id', '展開したIDが既存レコードと重複しています');
      SCHEMAS[k](c, d);
      for (const e of c.errors) errors.push({ ...e, kind: 'skill_pack', path: `${k}:${id}.${e.path}` });
      if (anyLive) byKind.get(k)!.set(id, d);
    };
    for (const sk of ex.skills) put('skill', sk.skill_id, sk as unknown as Obj);
    for (const rc of ex.recipes) put('recipe', rc.recipe_id, rc as unknown as Obj);
    for (const it of ex.items) put('item', it.item_id, it as unknown as Obj);
  }
  const has = (k: ContentKind, id: unknown) => typeof id === 'string' && byKind.get(k)!.has(id);
  const ref = (k: ContentKind, id: string, path: string, target: ContentKind, v: unknown) => {
    if (v === null || v === undefined) return;
    if (!has(target, v)) errors.push({ kind: k, id, path, message: `公開済みの${target}が見つかりません: ${String(v)}` });
  };
  const asset = (k: ContentKind, id: string, path: string, v: unknown) => {
    if (typeof v !== 'string' || v === '') return;
    if (v.startsWith('proc:')) return;
    if (!opts.assetIds || !opts.assetIds.has(v)) errors.push({ kind: k, id, path, message: `アセットが登録されていないかライセンス未確認です: ${v}` });
  };
  for (const [id, d] of byKind.get('species')!) {
    ref('species', id, 'category_id', 'category', d.category_id);
    ref('species', id, 'combo_definition_id', 'combo', d.combo_definition_id);
    ref('species', id, 'grade_down_species_id', 'species', d.grade_down_species_id);
    for (const s of (d.exclusive_skill_ids as string[]) ?? []) ref('species', id, 'exclusive_skill_ids', 'skill', s);
    for (const r of (d.habitat_ids as string[]) ?? []) {
      if (!has('region', r) && !has('dungeon', r)) errors.push({ kind: 'species', id, path: 'habitat_ids', message: `公開済みの地域・ダンジョンが見つかりません: ${r}` });
    }
    asset('species', id, 'asset_set_id', d.asset_set_id);
  }
  const edges = new Map<string, string[]>();
  for (const [id, d] of byKind.get('evolution')!) {
    ref('evolution', id, 'from_species_id', 'species', d.from_species_id);
    ref('evolution', id, 'to_species_id', 'species', d.to_species_id);
    const g = d.condition_group as Obj;
    const walk = (x: Obj, path: string) => {
      for (const it of (x.required_items as Obj[]) ?? []) ref('evolution', id, `${path}.required_items`, 'item', it.item_id);
      for (const r of (x.allowed_region_ids as string[]) ?? []) ref('evolution', id, `${path}.allowed_region_ids`, 'region', r);
      for (const r of (x.visited_region_ids as string[]) ?? []) ref('evolution', id, `${path}.visited_region_ids`, 'region', r);
      for (const s of (x.skill_usage_records as Obj[]) ?? []) ref('evolution', id, `${path}.skill_usage_records`, 'skill', s.skill_id);
      for (const dr of (x.defeat_records as Obj[]) ?? []) {
        if (!has('enemy', dr.target_id) && !has('species', dr.target_id)) errors.push({ kind: 'evolution', id, path: `${path}.defeat_records`, message: `討伐対象が見つかりません: ${String(dr.target_id)}` });
      }
      if (x.custom_predicate_id && !['never_died_this_form', 'all_skill_slots_equipped', 'level_max'].includes(String(x.custom_predicate_id))) {
        errors.push({ kind: 'evolution', id, path: `${path}.custom_predicate_id`, message: '未登録の述語です' });
      }
      for (const [i, cg] of ((x.conditions as Obj[]) ?? []).entries()) walk(cg, `${path}.conditions[${i}]`);
    };
    if (isObj(g)) walk(g, 'condition_group');
    const from = String(d.from_species_id);
    edges.set(from, [...(edges.get(from) ?? []), String(d.to_species_id)]);
  }
  // unintended cycles in the evolution graph
  const state = new Map<string, number>();
  const cycleAt = (n: string, stack: string[]): string[] | null => {
    state.set(n, 1);
    for (const m of edges.get(n) ?? []) {
      if (state.get(m) === 1) return [...stack, n, m];
      if (!state.get(m)) { const r = cycleAt(m, [...stack, n]); if (r) return r; }
    }
    state.set(n, 2);
    return null;
  };
  for (const n of edges.keys()) {
    if (state.get(n)) continue;
    const cyc = cycleAt(n, []);
    if (cyc) { errors.push({ kind: 'evolution', id: cyc[0]!, path: 'graph', message: `進化経路が循環しています: ${cyc.join(' → ')}` }); break; }
  }
  // reachability from start species
  const reach = new Set<string>(['primordial_life']);
  const queue = ['primordial_life'];
  while (queue.length) for (const m of edges.get(queue.shift()!) ?? []) if (!reach.has(m)) { reach.add(m); queue.push(m); }
  for (const id of byKind.get('species')!.keys()) if (!reach.has(id)) warnings.push({ kind: 'species', id, path: 'evolution', message: '開始種族から進化経路で到達できません' });

  for (const [id, d] of byKind.get('skill')!) {
    for (const s of (d.species_restrictions as string[]) ?? []) ref('skill', id, 'species_restrictions', 'species', s);
    for (const s of (d.category_restrictions as string[]) ?? []) ref('skill', id, 'category_restrictions', 'category', s);
  }
  for (const [id, d] of byKind.get('recipe')!) {
    ref('recipe', id, 'result_skill_id', 'skill', d.result_skill_id);
    ref('recipe', id, 'required_recipe_item_id', 'item', d.required_recipe_item_id);
    for (const s of (d.ingredient_skill_ids as string[]) ?? []) ref('recipe', id, 'ingredient_skill_ids', 'skill', s);
    if ((d.ingredient_skill_ids as string[] | undefined)?.includes(String(d.result_skill_id))) errors.push({ kind: 'recipe', id, path: 'result_skill_id', message: '完成スキルを素材にできません' });
  }
  // two recipes with the same ingredient set are ambiguous
  const recipeSets = new Map<string, string>();
  for (const [id, d] of byKind.get('recipe')!) {
    const k = [...((d.ingredient_skill_ids as string[]) ?? [])].sort().join('|');
    if (recipeSets.has(k)) errors.push({ kind: 'recipe', id, path: 'ingredient_skill_ids', message: `素材セットが${recipeSets.get(k)}と重複しています` });
    recipeSets.set(k, id);
  }
  for (const [id, d] of byKind.get('item')!) {
    const ev = (d.effect_value ?? {}) as Obj;
    if (d.effect_type === 'revival') ref('item', id, 'effect_value.revival_profile_id', 'revival_profile', ev.revival_profile_id);
    if (d.effect_type === 'recipe') ref('item', id, 'effect_value.recipe_id', 'recipe', ev.recipe_id);
    if (d.evolution_target_species_id) ref('item', id, 'evolution_target_species_id', 'species', d.evolution_target_species_id);
    asset('item', id, 'asset_id', d.asset_id);
  }
  for (const [id, d] of byKind.get('species')!) {
    const g = d.evolve_from_any as Obj | undefined;
    if (g === undefined) continue;
    if (!isObj(g)) { errors.push({ kind: 'species', id, path: 'evolve_from_any', message: '条件グループが必要です' }); continue; }
    for (const it of (g.required_items as Obj[]) ?? []) ref('species', id, 'evolve_from_any.required_items', 'item', it.item_id);
  }
  for (const [id, d] of byKind.get('enemy')!) {
    ref('enemy', id, 'species_id', 'species', d.species_id);
    for (const dr of (d.drops as Obj[]) ?? []) ref('enemy', id, 'drops', 'item', dr.item_id);
    for (const p of (d.phases as Obj[]) ?? []) if (isObj(p.summon)) ref('enemy', id, 'phases.summon', 'enemy', p.summon.enemy_id);
    for (const a of (d.attacks as Obj[]) ?? []) if (isObj(a.decoys)) ref('enemy', id, 'attacks.decoys', 'enemy', a.decoys.enemy_id);
    asset('enemy', id, 'asset_set_id', d.asset_set_id);
  }
  for (const [id, d] of byKind.get('region')!) {
    for (const [i, s] of ((d.spawn_rules as Obj[]) ?? []).entries()) {
      ref('region', id, 'spawn_rules', 'enemy', s.enemy_id);
      if (s.chance !== undefined && !(typeof s.chance === 'number' && s.chance > 0 && s.chance <= 1)) errors.push({ kind: 'region', id, path: `spawn_rules[${i}].chance`, message: '0より大きく1以下の数値が必要です' });
      if (s.pool !== undefined && !(isObj(s.pool) && typeof s.pool.id === 'string' && s.pool.id !== '' && Number.isInteger(s.pool.max) && (s.pool.max as number) >= 1)) errors.push({ kind: 'region', id, path: `spawn_rules[${i}].pool`, message: 'id と 1以上の整数 max が必要です' });
    }
    for (const b of (d.boss_points as Obj[]) ?? []) ref('region', id, 'boss_points', 'enemy', b.enemy_id);
    for (const e of (d.exits as Obj[]) ?? []) {
      ref('region', id, 'exits', 'region', e.to_region_id);
      const target = byKind.get('region')!.get(String(e.to_region_id));
      if (target && !((target.entrances as Obj[]) ?? []).some((en) => en.id === e.to_entrance_id)) errors.push({ kind: 'region', id, path: 'exits', message: `遷移先入口がありません: ${String(e.to_entrance_id)}` });
    }
    for (const de of (d.dungeon_entrances as Obj[]) ?? []) {
      ref('region', id, 'dungeon_entrances', 'dungeon', de.dungeon_id);
      if (de.event_id !== undefined) ref('region', id, 'dungeon_entrances.event_id', 'event', de.event_id);
    }
    for (const e of [...((d.exits as Obj[]) ?? []), ...((d.dungeon_entrances as Obj[]) ?? [])]) {
      const rq1 = e.requires as Obj | undefined;
      if (!rq1) continue;
      for (const rq of [rq1, ...((Array.isArray(rq1.alternatives) ? rq1.alternatives : []) as Obj[])]) {
      for (const it of (rq.items_any as string[]) ?? []) ref('region', id, 'requires.items_any', 'item', it);
      for (const k of [...((rq.claimed_all as string[]) ?? []), ...(((rq.claimed_count as Obj | undefined)?.keys as string[]) ?? [])]) {
        const [kind, rid, pid] = String(k).split(':');
        const reg = byKind.get('region')!.get(String(rid));
        if (kind !== 'hidden' || !reg || !((reg.hidden_points as Obj[]) ?? []).some((hp) => hp.id === pid)) errors.push({ kind: 'region', id, path: 'requires.claimed', message: `発見地点が見つかりません: ${String(k)}` });
      }
      }
    }
    for (const t of [...((d.treasure_points as Obj[]) ?? []), ...((d.hidden_points as Obj[]) ?? [])]) for (const it of (t.items as Obj[]) ?? []) ref('region', id, 'items', 'item', it.item_id);
    asset('region', id, 'map_asset_id', d.map_asset_id);
  }
  if (byKind.get('region')!.size > 0 && ![...byKind.get('region')!.values()].some((r) => r.is_start_region === true)) {
    warnings.push({ kind: 'region', id: '-', path: 'is_start_region', message: '公開済みの開始地域がありません' });
  }
  for (const [id, d] of byKind.get('dungeon')!) {
    if (isObj(d.sanity)) {
      ref('dungeon', id, 'sanity.required_skill_id', 'skill', d.sanity.required_skill_id);
      ref('dungeon', id, 'sanity.boss_enemy_id', 'enemy', d.sanity.boss_enemy_id);
    }
    ref('dungeon', id, 'region_id', 'region', d.region_id);
    for (const f of (d.floors as Obj[]) ?? []) {
      for (const s of (f.spawn_rules as Obj[]) ?? []) ref('dungeon', id, 'floors.spawn_rules', 'enemy', s.enemy_id);
      ref('dungeon', id, 'floors.boss_enemy_id', 'enemy', f.boss_enemy_id);
      if (isObj(f.rlyeh) && f.rlyeh.fail_enemy_id) ref('dungeon', id, 'floors.rlyeh.fail_enemy_id', 'enemy', f.rlyeh.fail_enemy_id);
      if (isObj(f.rlyeh) && isObj(f.rlyeh.bonus)) for (const it of (f.rlyeh.bonus.items as Obj[]) ?? []) ref('dungeon', id, 'floors.rlyeh.bonus', 'item', it.item_id);
      for (const ch of (f.chests as Obj[]) ?? []) for (const it of (ch.items as Obj[]) ?? []) ref('dungeon', id, 'floors.chests', 'item', it.item_id);
      for (const it of (f.first_clear_reward as Obj[]) ?? []) ref('dungeon', id, 'floors.first_clear_reward', 'item', it.item_id);
    }
  }
  for (const [id, d] of byKind.get('achievement')!) {
    for (const t of (d.reward_title_ids as string[]) ?? []) ref('achievement', id, 'reward_title_ids', 'title', t);
    for (const t of (d.reward_decoration_ids as string[]) ?? []) ref('achievement', id, 'reward_decoration_ids', 'decoration', t);
  }
  for (const [id, d] of byKind.get('event')!) {
    for (const r of (d.region_ids as string[]) ?? []) ref('event', id, 'region_ids', 'region', r);
    for (const s of (d.spawn_overrides as Obj[]) ?? []) { ref('event', id, 'spawn_overrides', 'enemy', s.enemy_id); ref('event', id, 'spawn_overrides', 'region', s.region_id); }
    for (const b of (d.boss_ids as string[]) ?? []) ref('event', id, 'boss_ids', 'enemy', b);
    for (const it of (d.reward_items as Obj[]) ?? []) ref('event', id, 'reward_items', 'item', it.item_id);
  }
  return { ok: errors.length === 0, errors, warnings };
}

/** Build a typed bundle from published records. */
export function buildBundle(records: ContentRecord[], revision: number): ContentBundle {
  const b = { revision, disabled: new Set<string>() } as ContentBundle;
  for (const k of CONTENT_KINDS) (b as unknown as Record<string, Map<string, unknown>>)[k] = new Map();
  for (const r of records) {
    if (r.status === 'disabled' && r.kind !== 'event') b.disabled.add(`${r.kind}:${r.id}`);
    else if (r.status !== 'published') continue;
    (b as unknown as Record<string, Map<string, unknown>>)[r.kind]!.set(r.id, r.data);
  }
  // owner decision 2026-12-15: species marked evolve_from_any can be reached from every player species
  // (one generated route per species; an explicit route of the same pair wins)
  const anyTargets = [...b.species.values()].filter((sp) => sp.evolve_from_any);
  if (anyTargets.length) {
    const playable = new Set<string>(['primordial_life']);
    for (const ev of b.evolution.values()) { playable.add(ev.from_species_id); playable.add(ev.to_species_id); }
    for (const t of anyTargets) playable.add(t.species_id);
    const pairs = new Set([...b.evolution.values()].map((ev) => `${ev.from_species_id}>${ev.to_species_id}`));
    for (const t of anyTargets) for (const from of playable) {
      if (from === t.species_id || pairs.has(`${from}>${t.species_id}`) || !b.species.has(from)) continue;
      const id = `evo_any_${t.species_id}__${from}`;
      b.evolution.set(id, { evolution_id: id, from_species_id: from, to_species_id: t.species_id,
        condition_group: { ...t.evolve_from_any!, condition_group_id: `${id}_g` } });
    }
  }
  // 資料20: expand skill packs into skills / recipes / recipe items (existing ids win), and index recipe drops by element
  if (b.skill_pack.size) {
    const ex = expandPacks([...b.skill_pack.values()]);
    for (const sk of ex.skills) if (!b.skill.has(sk.skill_id)) b.skill.set(sk.skill_id, sk);
    for (const rc of ex.recipes) if (!b.recipe.has(rc.recipe_id)) b.recipe.set(rc.recipe_id, rc);
    for (const it of ex.items) if (!b.item.has(it.item_id)) b.item.set(it.item_id, it);
    const pool = new Map<string, string[]>([['*', []]]);
    for (const rc of ex.recipes) {
      pool.get('*')!.push(rc.required_recipe_item_id);
      const el = rc.condition_element ?? 'none';
      if (!pool.has(el)) pool.set(el, []);
      pool.get(el)!.push(rc.required_recipe_item_id);
    }
    b.recipe_pool = pool;
  }
  return b;
}
