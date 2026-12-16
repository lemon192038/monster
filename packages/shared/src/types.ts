// Core content and state types (spec 01 §30-31, 02, 03, 04, 05, 06, 07).

export const STAT_KEYS = ['hp', 'mp', 'attack', 'defense', 'magic_attack', 'magic_defense', 'speed', 'luck'] as const;
export type StatKey = (typeof STAT_KEYS)[number];
export type Stats = Record<StatKey, number>;
export const STAT_LABELS: Record<StatKey, string> = {
  hp: 'HP', mp: 'MP', attack: '攻撃', defense: '防御', magic_attack: '魔法攻撃', magic_defense: '魔法防御', speed: '速度', luck: '運',
};

// §30: draft, review, published, disabled, archived. Events additionally use ended (§50).
export const CONTENT_STATUSES = ['draft', 'review', 'published', 'disabled', 'ended', 'archived'] as const;
export type ContentStatus = (typeof CONTENT_STATUSES)[number];

export const RARITIES = ['N', 'R', 'SR', 'SSR', 'UR', 'LR', 'EX'] as const;
export type Rarity = (typeof RARITIES)[number];
export const EXISTENCE_RANKS = ['none', 'Ancient', 'Mythical', 'Divine', 'Creation', 'Transcendent'] as const;
export type ExistenceRank = (typeof EXISTENCE_RANKS)[number];
export const EXISTENCE_RANK_LABELS: Record<ExistenceRank, string> = { none: '通常', Ancient: '古代', Mythical: '神話', Divine: '神域', Creation: '創造', Transcendent: '超越' };

// §9 attributes
export const ELEMENTS = [
  'none',
  'fire', 'water', 'wind', 'earth', 'thunder', 'ice',
  'poison', 'paralysis', 'corrosion', 'bleed',
  'light', 'holy', 'divine', 'blessing',
  'dark', 'demon', 'curse', 'death',
  'plant', 'life', 'beast', 'insect',
  'metal', 'rock', 'crystal', 'sand',
  'time', 'space', 'gravity', 'fate',
  'chaos', 'creation', 'void', 'eternity',
] as const;
export type Element = (typeof ELEMENTS)[number];
export const ELEMENT_LABELS: Record<Element, string> = {
  none: '無', fire: '火', water: '水', wind: '風', earth: '土', thunder: '雷', ice: '氷',
  poison: '毒', paralysis: '麻痺', corrosion: '腐食', bleed: '出血',
  light: '光', holy: '聖', divine: '神', blessing: '祝福',
  dark: '闇', demon: '悪魔', curse: '呪い', death: '死',
  plant: '植物', life: '生命', beast: '獣', insect: '虫',
  metal: '金属', rock: '岩', crystal: '結晶', sand: '砂',
  time: '時間', space: '空間', gravity: '重力', fate: '運命',
  chaos: '混沌', creation: '創造', void: '虚無', eternity: '永遠',
};

// §12 status effects
export const STATUS_EFFECTS = ['poison', 'paralysis', 'freeze', 'burn', 'petrify', 'curse', 'silence', 'fear', 'bleed'] as const;
export type StatusEffectId = (typeof STATUS_EFFECTS)[number];
export const STATUS_LABELS: Record<StatusEffectId, string> = {
  poison: '毒', paralysis: '麻痺', freeze: '凍結', burn: '火傷', petrify: '石化', curse: '呪い', silence: '沈黙', fear: '恐怖', bleed: '出血',
};

// §13
export const MOVEMENT_TRAITS = ['ground', 'water_walk', 'swim', 'wall_pass', 'obstacle_pass', 'fly', 'burrow'] as const;
export type MovementTrait = (typeof MOVEMENT_TRAITS)[number];
export const MOVEMENT_LABELS: Record<MovementTrait, string> = { ground: '地上', water_walk: '水上歩行', swim: '水中', wall_pass: '壁抜け', obstacle_pass: '障害物通過', fly: '飛行', burrow: '潜行' };
export const DAY_PERIODS = ['morning', 'day', 'evening', 'night'] as const;
export type DayPeriod = (typeof DAY_PERIODS)[number];
export const DAY_PERIOD_LABELS: Record<DayPeriod, string> = { morning: '朝', day: '昼', evening: '夕', night: '夜' };
export const WEATHERS = ['clear', 'cloudy', 'rain', 'heavy_rain', 'thunderstorm', 'snow', 'blizzard', 'fog', 'sandstorm'] as const;
export type WeatherId = (typeof WEATHERS)[number];
export const WEATHER_LABELS: Record<WeatherId, string> = {
  clear: '晴れ', cloudy: '曇り', rain: '雨', heavy_rain: '大雨', thunderstorm: '雷雨', snow: '雪', blizzard: '吹雪', fog: '霧', sandstorm: '砂嵐',
};

export const CONTENT_KINDS = [
  'category', 'species', 'evolution', 'combo', 'skill', 'recipe', 'item', 'revival_profile', 'enemy', 'region', 'dungeon',
  'achievement', 'title', 'decoration', 'event', 'body_color', 'skill_pack',
] as const;
export type ContentKind = (typeof CONTENT_KINDS)[number];

export interface ContentRecord<T = unknown> {
  kind: ContentKind;
  id: string;
  status: ContentStatus;
  version: number;
  data: T;
  updated_at?: string;
}

export interface CategoryDef { category_id: string; display_name: string; sort: number }
export interface BodyColorDef { color_id: string; display_name: string; hex: string; sort: number }

export interface SpeciesDef {
  species_id: string;
  display_name: string;
  /** evolution target from every player species, whatever its lineage (owner decision 2026-12-15:
   *  原始生命体・夢界神・旧神); the routes are generated when the content is loaded */
  evolve_from_any?: ConditionGroup;
  category_id: string;
  candidate_type: 'normal' | 'special';
  rarity_tier: Rarity;
  existence_rank: ExistenceRank;
  description: string;
  base_stats: Stats;
  growth_profile: Stats; // per-level growth
  body_size: number; // collision radius in tiles
  primary_attribute: Element;
  secondary_attributes: Element[];
  resistances: Partial<Record<Element, number>>; // 0..0.9 reduction
  status_resistances: Partial<Record<StatusEffectId, number>>; // 0..1 chance to resist
  weaknesses: Element[];
  movement_traits: MovementTrait[];
  combo_definition_id: string;
  exclusive_skill_ids: string[];
  habitat_ids: string[];
  spawn_rule_ids: string[];
  drop_table_id: string | null;
  asset_set_id: string;
  discovery_policy: 'on_encounter' | 'on_defeat' | 'on_evolve';
  grade_down_species_id: string | null; // one rank lower (§6)
  data_version: number;
}

export type CompareOp = '>=' | '<=' | '>' | '<' | '==';

export interface ConditionGroup {
  condition_group_id: string;
  condition_mode: 'AND' | 'OR';
  conditions: ConditionGroup[];
  is_hidden?: boolean;
  discovery_key?: string | null;
  required_items?: { item_id: string; qty: number }[];
  minimum_level?: number;
  allowed_region_ids?: string[];
  /** regions the character has reached at least once (資料16: 対応環境への到達記録) */
  visited_region_ids?: string[];
  time_windows?: DayPeriod[];
  weather_ids?: WeatherId[];
  defeat_records?: { target_id: string; count: number }[];
  skill_usage_records?: { skill_id: string; count: number }[];
  attribute_constraints?: { stat: StatKey; op: CompareOp; value: number }[];
  combat_constraints?: { type: 'max_deaths_this_form' | 'min_duel_wins' | 'min_boss_defeats' | 'min_parries' | 'min_skill_uses'; value: number }[];
  custom_predicate_id?: string | null;
}

export interface EvolutionDef {
  evolution_id: string;
  from_species_id: string;
  to_species_id: string;
  condition_group: ConditionGroup;
}

export type ShapeDef =
  | { kind: 'circle'; radius: number; offset?: number }
  | { kind: 'cone'; radius: number; angle_deg: number }
  | { kind: 'line'; length: number; width: number };

/** 資料18: what a normal-attack hit builds up on the target (reaching the threshold triggers it). */
export const BUILD_KINDS = ['burn', 'freeze', 'paralysis', 'poison', 'bleed', 'petrify', 'curse', 'fear', 'slow', 'bind', 'corrode', 'flinch', 'purify'] as const;
export type BuildKind = (typeof BUILD_KINDS)[number];
export const BUILD_LABELS: Record<BuildKind, string> = {
  burn: '火傷', freeze: '凍結', paralysis: '感電', poison: '毒', bleed: '出血', petrify: '石化', curse: '呪い', fear: '恐怖',
  slow: '鈍足', bind: '束縛', corrode: '腐食', flinch: '怯み', purify: '浄化',
};
export interface ComboStep {
  power: number;
  shape: ShapeDef;
  scaling: 'attack' | 'magic_attack';
  recovery_ms: number; // base time before next input is accepted (scaled by speed, clamped)
  /** effect drawn for this step (client); absent = plain strike */
  style?: string;
  /** fixed attack element; absent = the species' primary attribute */
  element?: Element;
  /** build-up per hit (資料18 §3, §6) */
  build?: { kind: BuildKind; amount: number }[];
  /** attacker steps forward (negative = steps back) this many tiles */
  lunge?: number;
  /** pushes non-boss targets back this many tiles */
  knockback?: number;
  /** share of damage dealt restored as HP (not a status effect) */
  lifesteal?: number;
  /** a second hit after a delay: on the first target hit (chase) or in its own shape */
  follow_up?: { delay_ms: number; power: number; scaling: 'attack' | 'magic_attack'; element?: Element; style?: string; chase?: boolean; shape?: ShapeDef; build?: { kind: BuildKind; amount: number }[] };
}
export interface ComboDef {
  combo_definition_id: string;
  steps: ComboStep[];
  reset_ms: number; // input window to continue combo
  /** 資料18 normal attack name/description shown to players */
  display_name?: string;
  description?: string;
  /** element-matched build-up added to every hit from the species' attribute (資料18 §5) */
  element_build?: number;
  /** hold the attack button to charge, release to strike (鬼人・ドラゴニュート) */
  /** uncapped: no 溜め level limit (owner 2026-12-16: only 暗き天を照らす者); otherwise CHARGE_LEVEL_CAP */
  charge?: { levels: { hold_ms: number; power: number; range: number }[]; move_slow: number; uncapped?: boolean };
}

// §03 typed effect model. No scripts.
/** Optional damage modifiers (資料17 固有スキル). Absent = plain damage. */
export interface DamageMods {
  /** number of hits (each rolls its own damage) */
  hits?: number;
  /** last hit staggers non-boss enemies for this long */
  flinch_ms?: number;
  /** use the higher of attack / magic attack */
  best_of?: boolean;
  /** extra power per 100% of the target's missing HP (0.2 = +20% power at 0 HP) */
  missing_hp_power?: number;
  ignore_defense?: number; // 0..1
  ignore_resist?: number; // 0..1
  lifesteal?: number; // 0..1 of damage dealt
  /** extra power when the target has any status effect / enemy debuff */
  bonus_vs_debuffed?: number;
  /** extra power per active status/debuff on the target, up to max */
  per_debuff?: { power: number; max: number };
  /** extra power when weather or the ground under the caster matches the element */
  env_bonus?: number;
  /** extra hit of this fraction of the damage in the element of the caster's previous skill */
  convert_last_element?: number;
  /** 資料20: hit at most this many targets, nearest to the area centre first (単体=1, 分岐=n) */
  max_targets?: number;
  /** 資料20 合成の副次効果: only when weather / ground matches the element */
  env_only?: boolean;
}

/** Passive triggers (資料17 固有スキル): active while equipped. Counters reset when combat ends. */
export type TriggerDef =
  | { kind: 'adapt_resist'; percent: number; max: number }
  | { kind: 'emergency_heal'; uses: number; heal_percent: number; speed_percent: number; duration_ms: number }
  | { kind: 'every_hits'; n: number; power: number }
  | { kind: 'skill_uses_restore'; n: number; percent: number }
  | { kind: 'hits_weaken'; n: number; percent: number; duration_ms: number; /** default attack; move_speed = 行動遅延 */ stat?: 'attack' | 'move_speed' }
  | { kind: 'after_dodge'; window_ms: number; attack_percent: number; heal_percent: number }
  | { kind: 'auto_guard'; percent: number; next_element_percent: number; cooldown_ms: number }
  | { kind: 'melee_guard'; percent: number; next_attack_percent: number }
  | { kind: 'last_stand'; uses: number; hp: number; heal_down_percent: number; duration_ms: number }
  | { kind: 'focus_stack'; percent: number; max: number }
  | { kind: 'engage_tick'; every_ms: number; power: number }
  | { kind: 'calm_regen'; after_ms: number; percent: number };

export type EffectNode =
  | { type: 'damage'; power: number; scaling: 'attack' | 'magic_attack'; element: Element; mods?: DamageMods }
  | { type: 'status_build'; amount: number }
  | { type: 'enemy_debuff'; stat: 'attack' | 'move_speed' | 'accuracy' | 'defense'; percent: number; duration_ms: number; radius: number }
  /** 資料20: damage in its own area, possibly delayed and repeated (脈動・領域・反響・奔流・追尾・分岐・刻印) */
  | { type: 'area_damage'; power: number; scaling: 'attack' | 'magic_attack'; element: Element; shape: ShapeDef; range: number; ticks: number; interval_ms: number; delay_ms: number; mods?: DamageMods }
  /** 資料20 再生: heals this % of max HP in total, spread over the duration (once per second) */
  | { type: 'regen'; percent: number; duration_ms: number; target: 'self' | 'party' }
  | { type: 'shield'; percent: number; duration_ms: number; hp_cost_percent?: number; single_hit?: boolean }
  | { type: 'guard'; percent: number; duration_ms: number; env_bonus?: number; ranged_only?: boolean; end_burst_power?: number }
  | { type: 'next_skill_boost'; percent: number; duration_ms: number }
  | { type: 'evade'; duration_ms: number; dash?: number; slow_percent?: number; counter_power?: number }
  | { type: 'dodge_boost'; distance_percent: number; next_attack_percent: number; duration_ms: number }
  | { type: 'trigger'; trigger: TriggerDef }
  | { type: 'heal'; percent: number; target: 'self' | 'party' }
  | { type: 'defense_effect'; stat: StatKey; percent: number; duration_ms: number; target: 'self' | 'party' }
  | { type: 'status_apply'; status: StatusEffectId; chance: number; duration_ms: number }
  | { type: 'cleanse'; statuses: StatusEffectId[] | 'all'; target: 'self' | 'party' }
  | { type: 'movement'; kind: 'dash' | 'blink'; distance: number; iframes_ms: number }
  | { type: 'reveal'; radius: number }
  | { type: 'revive'; percent: number }
  | { type: 'escape_dungeon' }
  | { type: 'passive'; bonus_percent: Partial<Stats>; traits?: MovementTrait[] };

export type SkillAcquisition = 'sp' | 'drop' | 'condition' | 'item' | 'synthesis' | 'event' | 'hidden' | 'species';

export interface SkillDef {
  skill_id: string;
  display_name: string;
  description: string;
  category: string;
  attribute: Element;
  mp_cost: number;
  cooldown_ms: number;
  range: number; // tiles from caster to area center (0 = self-centered)
  area_shape: ShapeDef | null;
  cast_time_ms: number;
  recovery_time_ms: number;
  target_type: 'enemy' | 'self' | 'ally' | 'area' | 'ally_dead';
  effects: EffectNode[];
  acquisition_methods: SkillAcquisition[];
  sp_cost: number | null;
  min_level: number;
  species_restrictions: string[]; // empty = any
  category_restrictions: string[];
  inheritance_class: 'standard' | 'species_bound';
  /** 資料17: species unique skills stay learned after evolution */
  keep_on_evolve?: boolean;
  /** 資料20: system (系統), class (分類), grade and source id; 'enemy_near' = usable only with an enemy nearby */
  system?: string; skill_class?: string; grade?: string; source_id?: string; use_condition?: 'enemy_near';
  animation_id: string | null;
  sfx_id: string | null;
  vfx_id: string | null;
}

/** 資料20: compact source rows for many skills; expanded into skill / recipe / item records when the bundle is built.
 *  sp rows: [no, name, class, grade, sp_cost, target, description, duration_s, cooldown_s, value, radius_m, condition]
 *  recipe rows: [no, name, synth_class, a_no, b_no, a_percent, b_percent, sub_radius_m, condition, mp_cost, duration_s, cooldown_s, description] */
export interface SkillPackDef {
  pack_id: string;
  type: 'sp' | 'recipe';
  /** sp: 系統 name, its element in this game and the status word of its description */
  system?: string;
  element?: Element;
  rows: (string | number)[][];
}

export interface RecipeDef {
  recipe_id: string;
  result_skill_id: string;
  ingredient_skill_ids: string[]; // 2..5, order-independent
  required_recipe_item_id: string;
  allow_duplicate_ingredient: boolean;
  /** 資料20 合成条件: night = only at night, element_env = weather matches the element, terrain = the region's ground matches it */
  condition?: 'night' | 'element_env' | 'terrain' | 'any';
  condition_element?: Element;
}

export type ItemCategory = 'hp_recovery' | 'mp_recovery' | 'revival' | 'evolution_material' | 'skill_recipe' | 'respec' | 'escape' | 'unlock_key' | 'record';

export interface ItemDef {
  item_id: string;
  display_name: string;
  description: string;
  category: ItemCategory;
  rarity: Rarity;
  stack_limit: number; // 0 = unlimited
  use_target: 'self' | 'ally' | 'none';
  use_conditions: { in_combat: boolean; in_dungeon_only?: boolean; at_base_only?: boolean };
  effect_type: 'heal_hp' | 'heal_mp' | 'cleanse' | 'revival' | 'respec' | 'escape_dungeon' | 'recipe' | 'grant_trait' | 'none';
  effect_value: { amount?: number; percent?: number; revival_profile_id?: string; recipe_id?: string; statuses?: StatusEffectId[] | 'all'; trait?: MovementTrait; duration_sec?: number };
  consumed_on_use: boolean;
  progression_protected: boolean; // protected from dungeon death loss
  event_only: boolean;
  asset_id: string | null;
  /** evolution cores (資料16): the species this core evolves into; name and description stay hidden until that species is discovered */
  evolution_target_species_id?: string | null;
}

// recovery.json revival_restore_profiles (§173.3). Each item names a profile.
export interface RevivalProfileDef {
  revival_profile_id: string;
  display_name: string;
  priority: number; // higher is used first when multiple are owned
  keep_species: 'current' | 'last_evolved';
  keep_level_percent: number; // 0..100 of current level kept (min Lv.1)
  keep_allocation_percent: number;
  keep_skills: 'none' | 'sp_synthesis' | 'partial_sp_synthesis' | 'all';
  full_restore: boolean; // exact pre-death state
  hp_percent: number;
  mp_percent: number;
}

export interface EnemyAttackDef {
  attack_id: string;
  windup_ms: number; // visible telegraph
  active_ms: number;
  cooldown_ms: number;
  shape: ShapeDef;
  power: number;
  scaling: 'attack' | 'magic_attack';
  element: Element;
  range: number;
  dodgeable: boolean;
  parryable: boolean;
  status?: { status: StatusEffectId; chance: number; duration_ms: number; /** after it ends the same status cannot be applied again for this long */ immune_ms?: number };
  /** イベント「ヒュプノスの試練」: the attacker reappears beside its target before the wind-up (夢界転移) */
  teleport?: boolean;
  /** absorbs its own summons when the hit lands and heals this % of max HP per summon (夢喰い; kill them first to stop it) */
  devour_heal_percent?: number;
  /** イベント「クトゥルフの試練」(docs/spec/22): the hit line stays as a short-lived wall for players (触腕の封鎖線) */
  barrier_ms?: number;
  /** delayed impacts after the wind-up (星辰照準): each lands interval_ms after the previous one */
  volley?: { count: number; interval_ms: number; radius: number; spread: number };
  /** tiles players caught by the hit are moved toward (+) or away from (-) the attacker (潮流圧壊) */
  pull?: number;
  /** the whole shape hits except inside these safe spots on a ring around the attacker (逆潮の檻 / 旧き神の一瞥・最終大技) */
  safe_spots?: { count: number; distance: number; radius: number; fakes: number; drift?: boolean };
  /** splits into lookalikes that act with fake previews; the real one reappears beside the target (認識の裂け目) */
  decoys?: { enemy_id: string; count: number; life_ms: number };
  /** the preview flickers out early and nothing hits (偽の攻撃予兆; only decoys use it) */
  fake?: boolean;
  /** caught players cannot be killed by it: at most this % of max HP, then a short bind (最終大技は即死させない) */
  nonlethal_percent?: number;
  /** after a successful evade of this attack the attacker stays open for this long (大きく隙を見せる) */
  opening_ms?: number;
  /** クトゥルフの試練: SAN gained by a player caught in (or, for a 0-power call, within reach of) this attack */
  san?: number;
  /** 神性再生: the attacker heals this share of its max HP instead of hitting */
  self_heal_percent?: number;
  // ---- トールの試練（資料24）
  /** 帰還する雷槌: the line flies back to the attacker after delay_ms, offset sideways by `offset` tiles (both ways hit) */
  returns?: { delay_ms: number; offset: number; power_percent: number };
  /** 雷槍放射: the line is fired in `count` directions evenly spread from the aimed one */
  spokes?: { count: number };
  /** 雷影の加速 / 神速の連打: no hit, the attacker gains a buff for a while */
  self_buff?: { kind: 'afterimage' | 'haste'; duration_ms: number; name: string };
  /** エル・トール: a hit kills outright (the telegraph and the wind-up must leave time to step out) */
  instant_kill?: boolean;
  /** cooldown shrinks as HP falls: max_ms at the start of the last phase, min_ms near 0 HP */
  cooldown_by_hp?: { max_ms: number; min_ms: number; from_percent: number };
  /** the afterimage does not replay this attack (形態移行・必殺技・帰還など) */
  untraceable?: boolean;
  /** a skill: used after a loop attack, highest priority first (attack_loop enemies) */
  skill_priority?: number;
}

export interface DropEntry {
  item_id: string;
  type: 'guaranteed' | 'chance' | 'rare' | 'first_kill' | 'conditional' | 'hidden';
  chance: number;
  min: number;
  max: number;
  condition?: { weather?: WeatherId[]; periods?: DayPeriod[] };
}

export type EnemyClass =
  | 'normal' | 'strong' | 'rare' | 'region_boss' | 'wandering_boss' | 'hidden_boss' | 'dungeon_boss'
  | 'mythic' | 'divine' | 'creation' | 'transcendent' | 'world_boss';

export interface BossPhaseDef {
  hp_below_percent: number;
  attack_ids: string[];
  speed_multiplier: number;
  summon: { enemy_id: string; count: number } | null;
  announce: string | null;
  /** トール: no attacks and no damage taken for this long when the phase starts (形態移行演出) */
  transition_ms?: number;
  /** 雷の残像 from this phase on */
  afterimage?: AfterimageDef;
  /** 位置予測落雷 from this phase on: each player's position is marked every every_ms and struck delay_ms later */
  predict_strike?: { every_ms: number; delay_ms: number; radius: number; power: number };
}
/** 雷の残像: the last loop attack is replayed by an afterimage delay_ms later, weaker */
export interface AfterimageDef { delay_ms: number; power_percent: number }

export interface EnemyDef {
  /** 石殻の守護像 / 深淵の門番: damage from the front is reduced; from behind (or during recovery) it is raised */
  guard?: { front_reduce_percent: number; rear_bonus_percent: number };
  /** 封印柱: HP cannot fall below hp_percent until the floor's pillars are all activated (資料22 §6-1 フェーズ3) */
  seal?: { hp_percent: number; text: string; broken_text: string };
  /** attacks used before the first phase change (default: all) */
  opening_attack_ids?: string[];
  /** names shown as the boss state for phase 0..n (フェーズ1：深海の主 …) */
  phase_names?: string[];
  /** 永劫再生: after this long without being hit by a player, HP comes back by percent_per_sec of max HP */
  idle_regen?: { after_ms: number; percent_per_sec: number };
  /** トール: the base attacks in this fixed order (通常1→1→2→3…); skills of the current phase come after a loop attack */
  attack_loop?: string[];
  /** 雷の残像 from the start (雷影の戦士) */
  afterimage?: AfterimageDef;
  /** トール: every hit (normal attacks included) is lethal unless the target allocated at least this many points to 魔法防御 */
  lethal_unless_mdef_alloc?: number;
  enemy_id: string;
  species_id: string;
  display_name: string;
  enemy_class: EnemyClass;
  level_range: [number, number];
  base_stats: Stats; // at level_range[0]
  stat_growth_percent: number; // per level above min
  attributes: Element[];
  resistances: Partial<Record<Element, number>>;
  weaknesses: Element[];
  ai_profile: {
    tendency: 'aggressive' | 'timid' | 'cautious' | 'ambush' | 'territorial' | 'wander';
    sight_range: number;
    pursuit_range: number;
    flee_hp_percent: number;
    group: boolean;
  };
  move_speed: number;
  attacks: EnemyAttackDef[];
  phases: BossPhaseDef[];
  parry_resistance: number; // 0..1 chance a parry is ignored
  exp_reward: number;
  drops: DropEntry[];
  respawn_sec: number;
  asset_set_id: string;
  /** イベント「ヒュプノスの試練」: HP stops at 1 (不滅) until the dream awakening is complete, then this phase starts */
  awakening?: {
    immortal_text: string; awaken_text: string; phase: BossPhaseDef; state_labels: { sleeping: string; immortal: string; awakened: string };
    /** HP restored on awakening, % of max (資料 §7-2 says damage resumes from HP 1: default 0) */
    awaken_hp_percent?: number;
  };
  /** no experience, drops or recipe drops: the only reward comes from the floor's first-clear reward */
  no_extra_rewards?: boolean;
}

export interface PointDef { id: string; x: number; y: number }

export interface SpawnRule {
  enemy_id: string;
  max: number;
  periods?: DayPeriod[];
  weather?: WeatherId[];
  /** chance (0–1) that a free place is filled at one spawn update (default 1: refilled at once) */
  chance?: number;
  /** rules sharing a pool id never have more than pool.max enemies alive together (e.g. one 希少種 per area) */
  pool?: { id: string; max: number };
}

export interface RegionDef {
  region_id: string;
  name: string;
  map_asset_id: string | null;
  tile_set_id: string;
  ambient_sfx: string | null;
  bgm_id: string | null;
  weather_profile: { weather_id: WeatherId; weight: number }[];
  width: number;
  height: number;
  seed: number;
  generator: { kind: 'field' | 'cave' | 'open'; wall: number; water: number; tree: number; lava: number };
  landmarks: { x: number; y: number; w: number; h: number; tile: TileName }[];
  spawn_rules: SpawnRule[];
  entrances: PointDef[];
  exits: (PointDef & { to_region_id: string; to_entrance_id: string; requires?: AccessRequirement })[];
  bases: (PointDef & { radius: number })[];
  boss_points: (PointDef & { enemy_id: string })[];
  treasure_points: (PointDef & { items: { item_id: string; qty: number }[] })[];
  hidden_points: (PointDef & { reveal_radius: number; label: string; items: { item_id: string; qty: number }[] })[];
  /** 核交換所 (owner exception 2026-12-16) */
  exchange_points?: (PointDef & { label: string })[];
  /** event_id: the entrance exists only while that event is active (hidden and closed otherwise) */
  dungeon_entrances: (PointDef & { dungeon_id: string; requires?: AccessRequirement; event_id?: string;
    /** hidden until found (深海からの脈動): rolled once a minute while exploring the region after visiting requires_visited */
    discover?: { flag: string; chance_per_min: number; interval_ms?: number; requires_visited: string[]; text: string } })[];
  terrain_damage: Partial<Record<TileName, number>>; // percent max HP per second
  /** timed terrain changes (tide, lava waves, time phases …): announced warn_sec before, never block a key point permanently */
  gimmicks?: RegionGimmick[];
  pvp_allowed: boolean;
  is_start_region: boolean;
}

/** Natural-discovery unlock condition (資料15 §6 Unlock condition). All listed groups must hold (AND); lists inside a group are ANY. Items are never consumed. */
export interface AccessRequirement {
  traits_any?: MovementTrait[];
  items_any?: string[];
  /** claimed keys such as "hidden:<region_id>:<point_id>" (a discovered hidden spot) */
  claimed_all?: string[];
  claimed_count?: { keys: string[]; n: number };
  periods?: DayPeriod[];
  weather?: WeatherId[];
  gimmick_active?: string;
  /** other ways in: met when ANY alternative is met (資料15 §7: never one species only) */
  alternatives?: Omit<AccessRequirement, 'hint' | 'alternatives'>[];
  /** shown when the requirement is not met (must not name undiscovered content) */
  hint: string;
}

export interface RegionGimmick {
  id: string;
  label: string;
  rects: { x: number; y: number; w: number; h: number }[];
  from_tile: TileName;
  to_tile: TileName;
  /** when true the rects switch the other way round: to_tile → from_tile (used for paired phases) */
  invert?: boolean;
  period_sec: number;
  active_sec: number;
  offset_sec?: number;
  warn_sec: number;
  warn_text: string;
  start_text: string;
  end_text: string;
}

export const TILE_NAMES = ['floor', 'wall', 'water', 'deep_water', 'tree', 'lava', 'rock', 'stairs', 'exit'] as const;
export type TileName = (typeof TILE_NAMES)[number];

export interface DungeonFloorDef {
  floor: number;
  width: number;
  height: number;
  seed: number;
  generator: { kind: 'field' | 'cave' | 'open'; wall: number; water: number; tree: number; lava: number };
  randomize_each_entry: boolean;
  spawn_rules: SpawnRule[];
  boss_enemy_id: string | null;
  chests: (PointDef & { items: { item_id: string; qty: number }[] })[];
  first_clear_reward: { item_id: string; qty: number }[];
  special_exit: boolean;
  /** enemies allowed on this floor at once (default: world.max_enemies_per_instance) — モンスターハウス */
  max_enemies?: number;
  /** イベント「ヒュプノスの試練」 夢界の層 */
  dream?: DreamFloorDef;
  rlyeh?: RlyehFloorDef;
}

/** 夢界の層（資料: ヒュプノスの試練 §5, §6）. Answers come from rules/dream.ts, never from the client. */
export interface DreamFloorDef {
  layer: number; // 1..5
  title: string;
  intro: string;
  /** floor exits are not shown (leave with the dungeon leave button) */
  hide_exits: boolean;
  /** the stairs stay closed until this condition is achieved (通路が開く / 月宮の封印) */
  stairs_requires?: 'echo' | 'moon';
  stairs_hint?: string;
  shard?: PointDef & { label: string; text: string };
  signs: (PointDef & { label: string; text: string; clue?: 'clock' })[];
  echo?: { point: PointDef; glyphs: (PointDef & { sound: string })[] };
  moons?: PointDef[];
  altar?: (PointDef & { slot: DreamAltarSlot })[];
}

/** 区画（資料22 §3）: gimmicks are read and checked on the server (rules/rlyeh.ts); progress lives in CharacterState.claimed */
export interface RlyehFloorDef {
  area: 'trench' | 'city' | 'tide' | 'star' | 'gate' | 'outer' | 'altar'
    // 暗き天を照らす者の試練（資料23）
    | 'beach' | 'corridor' | 'tower' | 'garden' | 'skyaltar' | 'center'
    // トールの試練（資料24）
    | 'storm_rift' | 'storm_stage' | 'storm_throne';
  title: string;
  intro: string;
  /** flags (RLYEH_KEYS values) needed before the stairs open */
  stairs_requires: string[];
  stairs_hint: string;
  /** stone pillars (2x2 rock) that block the abyssal gaze */
  gaze_blockers?: { x: number; y: number }[];
  /** トールの試練: 避雷柱 — 調べると雷電支力を放電する（柱ごとに再使用時間） */
  rods?: PointDef[];
  /** トールの試練: the trial fails when this long has passed on this floor */
  time_limit_ms?: number;
  /** flag granted to everyone present when they take the stairs (区画突破) */
  clear_flag?: string;
  /** steady water flow in tiles per second (沈黙の海溝の弱い横流れ) */
  flow?: { x: number; y: number };
  signs: (PointDef & { label: string; text: string; clue?: 'waveform' | 'starchart' | 'ceiling' | 'reflection' | 'viewpoint' | 'tablet' | 'crest' | 'stars'; flag?: string })[];
  /** collectibles granting the given flag (都市の記録片) */
  records?: (PointDef & { label: string; text: string; flag: string })[];
  valves?: (PointDef & { flow: 'weak' | 'strong' | 'stop' | 'reverse' })[];
  mirrors?: PointDef[];
  doors?: PointDef[];
  anchors?: (PointDef & { anchor: 'tide' | 'star' | 'memory' })[];
  pillars?: PointDef[];
  stones?: (PointDef & { mark: string })[];
  bonus?: PointDef & { items: { item_id: string; qty: number }[] };
  /** enemy added when a gimmick is failed (逆流の追加出現 / 守護像の起動 / 共鳴石) */
  fail_enemy_id?: string;
  /** the boss arena's tidal phases (潮汐位相) run on this floor */
  tide_arena?: { strength: number; phase_ms: number };
  // ---- 暗き天を照らす者の試練（資料23）: answers differ per character (skyeyeAnswers)
  /** 星の消えた浜辺: three lights, only the real one reflects in the water */
  lights?: PointDef[];
  /** 逆光の回廊: three shadow passages, only the real one follows the player's movement */
  shadows?: PointDef[];
  /** 沈黙する観測塔: floor devices to start in the projected star order */
  devices?: (PointDef & { star: string })[];
  /** 無数の手の庭: watching hands (one pattern is drawn per entry), the central device, the watch cycle */
  hands?: { enemy_id: string; patterns: PointDef[][]; radius: number; watch_ms: number; rest_ms: number; san_per_sec: number; pause_ms: number };
  core_device?: PointDef;
  /** 黒天の祭壇: one pedestal per clue */
  pedestals?: (PointDef & { slot: 'reflection' | 'shadow' | 'star' })[];
  /** SAN 安定装置: lowers SAN once per player per entry of the floor */
  stabilizer?: PointDef;
  /** 安全地帯: SAN falls while waiting inside */
  safe_area?: PointDef & { r: number };
}
export const DREAM_ALTAR_SLOTS = ['memory', 'time', 'shadow', 'reality'] as const;
export type DreamAltarSlot = (typeof DREAM_ALTAR_SLOTS)[number];

export interface DungeonDef {
  dungeon_id: string;
  name: string;
  region_id: string;
  structure: 'fixed' | 'random' | 'multi' | 'special';
  floor_count: number;
  tile_set_id: string;
  bgm_id: string | null;
  death_item_loss_percent: number; // §12 per-dungeon setting
  /** トールの試練: 雷電支力 */
  charge?: ChargeDef;
  floors: DungeonFloorDef[];
  /** クトゥルフの試練 SAN値 (0 = 正常 … 100 = 発狂・試練失敗); every number here is an initial balance value */
  sanity?: SanityDef;
}

/** トールの試練: 雷電支力 — a combat gauge (not SAN), kept only inside the trial */
export interface ChargeDef {
  label: string;
  /** gained per hit of the element taken */
  element: Element;
  per_hit: number;
  decay_per_sec: number;
  /** at or above: that element's damage taken rises */
  high: number;
  high_damage_percent: number;
  /** at max: 帯電過多 for overload_ms — each dodge releases a small discharge around the player */
  overload_ms: number;
  overload_power: number;
  overload_radius: number;
  /** 避雷柱 */
  rod_amount: number;
  rod_cooldown_ms: number;
}

export interface SanityDef {
  /** SP skill 「神に謁見せしもの」: no SAN for attacking, resistance, tells phantoms apart, later perception effects */
  required_skill_id: string;
  skill_resist_percent: number;
  skill_threshold_delay: number;
  /** effective 魔法防御 below this: every SAN gain is multiplied; above it, aura / gaze / domain shrink with the ratio */
  mdef_threshold: number;
  low_mdef_multiplier: number;
  /** 運: chance (percent per point of luck, capped) to shrug off one ability's SAN */
  luck_resist_percent_per_point: number;
  luck_resist_cap_percent: number;
  boss_enemy_id: string;
  first_sight: number;
  attack: number;
  ability_default: number;
  phantom: number;
  tablet: number;
  /** 神格領域: the boss floor */
  domain_floor: number;
  domain_per_min: number;
  /** 精神汚染: per second at the boss, falling to 0 at the radius */
  aura_radius: number;
  aura_per_sec: number;
  /** 深淵の視線: per second while the boss sees the player (walls and stone pillars block it) */
  gaze_per_sec: number;
  gaze_range: number;
  /** 暗き天を照らす者の試練（資料23） — all optional so 沈黙の底 keeps its rules */
  /** SAN 100: 'death' (沈黙の底: 発狂死) or 'expel' (no death: back to the entrance, the trial's progress is reset) */
  on_max?: 'death' | 'expel';
  /** flags starting with this prefix are the trial's progress, reset on expel and on clear */
  progress_prefix?: string;
  /** 魔法防御 needed before the trial can start (checked at the entrance) */
  entry_min_mdef?: number;
  /** stage names for 0-19 … 100 */
  labels?: string[];
  /** wrong gimmick answer (capped per floor entry), correct answer (negative = lowers), stabilizer, safe area per second */
  wrong?: number;
  wrong_cap_per_floor?: number;
  correct?: number;
  stabilizer?: number;
  safe_per_sec?: number;
  /** attacking a fake weakpoint (decoy) */
  fake_weakpoint?: number;
  /** the boss's name in notices */
  boss_name?: string;
}

export type AchievementCondition =
  | { type: 'level'; value: number }
  | { type: 'evolutions'; value: number }
  | { type: 'discovered'; value: number }
  | { type: 'defeats'; value: number; target_id?: string }
  | { type: 'synthesis'; value: number }
  | { type: 'dungeon_floor'; dungeon_id: string; value: number }
  | { type: 'duel_wins'; value: number }
  | { type: 'boss_defeats'; value: number }
  | { type: 'regions_visited'; value: number };

export interface AchievementDef {
  achievement_id: string;
  display_name: string;
  description: string;
  hidden: boolean;
  condition: AchievementCondition;
  reward_title_ids: string[];
  reward_decoration_ids: string[];
}

export interface TitleDef { title_id: string; display_name: string; source: 'achievement' | 'discovery' | 'defeat' | 'evolution' | 'exploration' | 'hidden' }
export interface DecorationDef { decoration_id: string; display_name: string; slot: 'frame' | 'background' | 'nameplate'; color: string }

export interface EventDef {
  event_id: string;
  name: string;
  category: 'permanent' | 'limited' | 'special_spawn' | 'world' | 'hidden';
  start_at: string;
  end_at: string;
  timezone_policy: 'utc';
  trigger_conditions: { type: 'schedule' }[];
  region_ids: string[];
  map_changes: { region_id: string; x: number; y: number; tile: TileName }[];
  spawn_overrides: { region_id: string; enemy_id: string; max: number }[];
  boss_ids: string[];
  reward_items: { item_id: string; qty: number }[];
  announcement_policy: { message: string } | null;
  rerun_policy: 'none' | 'manual';
  end_cleanup_policy: 'remove_spawns';
  version: number;
}

export interface ContentBundle {
  category: Map<string, CategoryDef>;
  body_color: Map<string, BodyColorDef>;
  species: Map<string, SpeciesDef>;
  evolution: Map<string, EvolutionDef>;
  combo: Map<string, ComboDef>;
  skill: Map<string, SkillDef>;
  recipe: Map<string, RecipeDef>;
  item: Map<string, ItemDef>;
  revival_profile: Map<string, RevivalProfileDef>;
  enemy: Map<string, EnemyDef>;
  region: Map<string, RegionDef>;
  dungeon: Map<string, DungeonDef>;
  achievement: Map<string, AchievementDef>;
  title: Map<string, TitleDef>;
  decoration: Map<string, DecorationDef>;
  event: Map<string, EventDef>;
  skill_pack: Map<string, SkillPackDef>;
  /** 資料20: recipe items found as enemy drops, by element ('*' = all) — built from skill packs */
  recipe_pool?: Map<string, string[]>;
  revision: number;
  /** kind:id of disabled records: kept for existing holdings, excluded from new spawns/acquisition (§30). */
  disabled: Set<string>;
}

export function isActive(content: ContentBundle, kind: ContentKind, id: string): boolean {
  return !content.disabled.has(`${kind}:${id}`);
}

export const ID_FIELD: Record<ContentKind, string> = {
  category: 'category_id', body_color: 'color_id', species: 'species_id', evolution: 'evolution_id', combo: 'combo_definition_id',
  skill: 'skill_id', recipe: 'recipe_id', item: 'item_id', revival_profile: 'revival_profile_id', enemy: 'enemy_id',
  region: 'region_id', dungeon: 'dungeon_id', achievement: 'achievement_id', title: 'title_id', decoration: 'decoration_id', event: 'event_id',
  skill_pack: 'pack_id',
};

export type LifeState = 'alive' | 'dead';

export interface LearnedSkill { method: SkillAcquisition; source_id: string | null; at: string }

/** Per-character mutable state (individual growth data). */
export interface CharacterState {
  id: string;
  owner_user_id: string;
  name: string;
  color_id: string;
  species_id: string;
  last_evolved_species_id: string;
  level: number;
  experience: number;
  base_bonus: Stats; // from grade-down (§6)
  alloc: Stats;
  unspent_stat_points: number;
  unspent_skill_points: number;
  skills: Record<string, LearnedSkill>;
  equipped: (string | null)[];
  inventory: Record<string, number>;
  known_recipes: string[]; // recipes successfully synthesized
  records: CharacterRecords;
  evolution_history: { species_id: string; at: string; kind: 'start' | 'evolve' | 'grade_down' | 'death' | 'revive' | 'revert' }[];
  region_id: string;
  pos: { x: number; y: number };
  dungeon: { dungeon_id: string; floor: number } | null;
  /** クトゥルフの試練: SAN値 of the current trial (kept across its floors, cleared when the dungeon is left) */
  trial_san?: number;
  /** トールの試練: 雷電支力 0..100 (kept only inside the trial) */
  trial_charge?: number;
  hp: number;
  mp: number;
  life_state: LifeState;
  death_snapshot: DeathSnapshot | null;
  cooldowns: Record<string, number>; // skill_id -> epoch ms ready (§cooldown persistence)
  dungeon_progress: Record<string, { highest_floor: number }>;
  claimed: string[]; // treasure / first-clear reward keys (one time)
  visited_regions: string[];
  pvp_enabled: boolean;
  /** movement traits granted for a time by items (epoch ms until) */
  temp_traits?: Partial<Record<MovementTrait, number>>;
  version: number; // expected_version target (bumped on every committed change)
  recent_commands: { id: string; result: unknown }[];
}

export interface CharacterRecords {
  defeats: Record<string, number>; // enemy_id and species_id keys
  total_defeats: number;
  boss_defeats: number;
  skill_uses: Record<string, number>;
  deaths: number;
  deaths_this_form: number;
  evolutions: number;
  synthesis: number;
  duel_wins: number;
  duel_losses: number;
  parries: number;
}

export interface DeathSnapshot {
  at: string;
  in_dungeon: string | null;
  prior: Omit<CharacterState, 'death_snapshot' | 'recent_commands'>;
}

/** Account-level records kept across individuals (§12, §25). */
export interface AccountRecords {
  discovered_species: string[];
  discovered_evolutions: string[];
  achievements: Record<string, string>;
  titles: string[];
  decorations: string[];
  main_title_id: string | null;
  sub_title_ids: string[];
  equipped_decorations: Partial<Record<'frame' | 'background' | 'nameplate', string>>;
}
