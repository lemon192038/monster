// §173-174: tunable settings are separated from fixed rules. Fixed rules are NOT part of the editable schema.
import type { DayPeriod, Element, WeatherId } from './types.ts';

export const FIXED_RULES = {
  max_level: 100,
  evolution_unlock_level: 50,
  stat_points_per_level: 10,
  skill_points_per_level: 3,
  skill_slots: 4,
  party_max_members: 4,
  party_experience_distribution: 'equal',
  world_drop_claim_policy: 'first_touch',
  friend_limit: 100,
  player_collision: 'disabled',
  nameplate_visibility: 'nearby_only',
  synthesis_min: 2,
  synthesis_max: 5,
  start_species_id: 'primordial_life',
  pvp_toggle_scope: 'global',
  pvp_off_is_untargetable: true,
  duel_requires_acceptance: true,
  duel_penalty: 'none',
  pvp_ranking: false,
  escape_policy: 'always_success',
  parry_button: false,
  grade_down_carry_percent: 10,
} as const;

export interface TunableConfig {
  progression: {
    experience_curve_id: string;
    exp_base: number;
    exp_exponent: number;
    overflow_exp_policy: 'discard' | 'keep';
    heal_on_level_up: boolean;
    stat_point_value: { hp: number; mp: number; attack: number; defense: number; magic_attack: number; magic_defense: number; speed: number; luck: number };
  };
  combat: {
    tick_hz: number;
    combo_input_window_ms: number;
    attack_interval_min_ms: number;
    attack_interval_max_ms: number;
    speed_interval_factor: number; // fraction of recovery removed per speed point
    /** owner request 2026-12-17: speed shortens the recovery by at most this fraction (normal attacks read as real swings) */
    speed_interval_max_reduction: number;
    dodge_distance: number;
    dodge_invulnerability_ms: number;
    dodge_cooldown_ms: number;
    parry_input: 'attack' | 'dodge';
    parry_window_ms: number;
    parry_latency_tolerance_ms: number;
    parry_counter_power: number;
    parry_chain_limit: number; // max consecutive parries within chain window
    parry_chain_window_ms: number;
    crit_base: number;
    crit_per_luck: number;
    crit_multiplier: number;
    defense_constant: number;
    base_move_speed: number;
    move_speed_per_speed: number;
    max_move_speed: number;
    weak_multiplier: number;
    strong_affinity: [Element, Element][]; // attacker > defender
    special_affinity: [Element, Element][]; // mutual
    escape_aggro_drop_ms: number;
    party_enemy_hp_scale: number; // extra enemy HP per additional party member
    party_enemy_attack_scale: number;
    /** 資料18 status build-up: threshold, decay per second, stat scale (factor = 0.5 + s/(s+k)), durations */
    build_threshold: number;
    build_decay_per_sec: number;
    build_stat_k: number;
    build_duration_ms: number;
    /** charge attacks keep growing past their last level without limit; only the reach stops at this multiple */
    charge_range_max: number;
    /** overall factor on skill damage after the cooldown-based scale below (owner decision 2026-12-16) */
    skill_power_multiplier: number;
    /**
     * owner decision 2026-12-16 (balance): one skill use hits about as hard as normal attacks over
     * (cooldown_s * skill_cd_factor + skill_base_seconds) seconds, at skill_ref_dps normal power per second.
     * Each skill's own power moves that by (power / skill_ref_power) ^ skill_power_spread, kept within the two clamps.
     */
    skill_ref_dps: number;
    skill_cd_factor: number;
    skill_base_seconds: number;
    skill_ref_power: number;
    skill_power_spread: number;
    skill_power_min: number;
    skill_power_max: number;
    /** guard end bursts and evade counters: this share of a skill hit, relative to their reference power */
    skill_secondary_share: number;
    skill_secondary_ref_power: number;
    /** passive bonus hits (n撃目の追撃, 交戦中の追撃) power multiplier */
    passive_bonus_multiplier: number;
    /** owner decision 2026-12-16: every PvP / 決闘 hit is scaled by this percent */
    pvp_damage_percent: number;
  };
  recovery: {
    hp_regeneration_percent_per_sec: number;
    mp_regeneration_percent_per_sec: number;
    combat_regen_suppression_ms: number;
    offline_regeneration_policy: 'full' | 'none';
    revival_item_priority: 'highest_priority' | 'player_choice';
    respawn_choice_timeout_sec: number;
    status_tick_ms: number;
    poison_percent_per_tick: number;
    burn_percent_per_tick: number;
    bleed_percent_per_tick: number;
  };
  death: {
    default_dungeon_item_loss_percent: number;
  };
  party: { exp_share_radius: number };
  dungeon: { allow_start_from_highest: boolean };
  world: {
    day_cycle_minutes: number;
    day_periods: { period: DayPeriod; start_fraction: number }[];
    weather_period_minutes: number;
    region_instance_limit: number;
    max_enemies_per_instance: number;
    interest_radius: number;
    max_snapshot_players: number; // nearest players sent per snapshot (party members and duel opponent always included)
    chunk_size: number;
    spawn_update_interval_ms: number;
    far_ai_interval_ms: number;
    world_drop_lifetime_sec: number;
    /** 資料20: chance per kill that a skill recipe drops (normal enemies / bosses) */
    recipe_drop_chance: number;
    recipe_drop_chance_boss: number;
    party_disconnect_timeout_sec: number;
    nameplate_radius: number;
    base_only_actions: string[];
  };
  social: {
    chat_max_length: number;
    chat_rate_per_minute: number;
    chat_retention_days: number;
    away_after_sec: number;
    profile_image_max_bytes: number;
    profile_image_max_dimension: number;
  };
  security: {
    command_rate_per_minute: number;
    max_move_tolerance: number;
    guest_start_per_ip_per_hour: number;
  };
  client: {
    minimum_client_version: string;
    maintenance: boolean;
    maintenance_message: string;
    read_only: boolean; // degraded mode: progress operations stop, saved data stays readable
    read_only_message: string;
    terms_version: string;
    terms_text: string; // operator-editable terms shown on the title screen
  };
  grade_down: {
    skill_retention: 'all_learned' | 'sp_synthesis' | 'none';
  };
}

export const DEFAULT_TUNABLES: TunableConfig = {
  progression: {
    experience_curve_id: 'power_v1',
    exp_base: 20,
    exp_exponent: 1.6,
    overflow_exp_policy: 'discard',
    heal_on_level_up: true,
    stat_point_value: { hp: 10, mp: 5, attack: 1, defense: 1, magic_attack: 1, magic_defense: 1, speed: 1, luck: 1 },
  },
  combat: {
    tick_hz: 20,
    combo_input_window_ms: 600,
    attack_interval_min_ms: 340,
    attack_interval_max_ms: 900,
    speed_interval_factor: 0.004,
    speed_interval_max_reduction: 0.5,
    dodge_distance: 3,
    dodge_invulnerability_ms: 300,
    dodge_cooldown_ms: 800,
    parry_input: 'attack',
    parry_window_ms: 150,
    parry_latency_tolerance_ms: 100,
    parry_counter_power: 1.5,
    parry_chain_limit: 3,
    parry_chain_window_ms: 3000,
    crit_base: 0.05,
    crit_per_luck: 0.002,
    crit_multiplier: 1.5,
    defense_constant: 100,
    base_move_speed: 4,
    move_speed_per_speed: 0.01,
    max_move_speed: 9,
    weak_multiplier: 1.5,
    strong_affinity: [['fire', 'plant'], ['water', 'fire'], ['thunder', 'water'], ['wind', 'earth'], ['earth', 'thunder']],
    special_affinity: [['light', 'dark']],
    escape_aggro_drop_ms: 4000,
    party_enemy_hp_scale: 0.5,
    party_enemy_attack_scale: 0.1,
    build_threshold: 100,
    build_decay_per_sec: 12,
    build_stat_k: 100,
    build_duration_ms: 4000,
    charge_range_max: 3,
    skill_power_multiplier: 1,
    skill_ref_dps: 2.5,
    skill_cd_factor: 0.35,
    skill_base_seconds: 2,
    skill_ref_power: 1.68,
    skill_power_spread: 0.4,
    skill_power_min: 0.75,
    skill_power_max: 1.35,
    skill_secondary_share: 0.4,
    skill_secondary_ref_power: 0.12,
    passive_bonus_multiplier: 5,
    pvp_damage_percent: 30,
  },
  recovery: {
    hp_regeneration_percent_per_sec: 1,
    mp_regeneration_percent_per_sec: 1.5,
    combat_regen_suppression_ms: 5000,
    offline_regeneration_policy: 'full',
    revival_item_priority: 'player_choice',
    respawn_choice_timeout_sec: 60,
    status_tick_ms: 1000,
    poison_percent_per_tick: 2,
    burn_percent_per_tick: 3,
    bleed_percent_per_tick: 2,
  },
  death: { default_dungeon_item_loss_percent: 0 },
  party: { exp_share_radius: 30 },
  dungeon: { allow_start_from_highest: true },
  world: {
    day_cycle_minutes: 96,
    day_periods: [
      { period: 'morning', start_fraction: 0 },
      { period: 'day', start_fraction: 0.2 },
      { period: 'evening', start_fraction: 0.6 },
      { period: 'night', start_fraction: 0.75 },
    ],
    weather_period_minutes: 30,
    region_instance_limit: 40,
    max_enemies_per_instance: 60,
    interest_radius: 14,
    max_snapshot_players: 40,
    chunk_size: 16,
    spawn_update_interval_ms: 2000,
    far_ai_interval_ms: 500,
    world_drop_lifetime_sec: 60,
    recipe_drop_chance: 0.03,
    recipe_drop_chance_boss: 0.35,
    party_disconnect_timeout_sec: 120,
    nameplate_radius: 6,
    base_only_actions: ['evolve', 'grade_down', 'respec', 'learn', 'synthesize', 'equip', 'manual_save'],
  },
  social: { chat_max_length: 200, chat_rate_per_minute: 20, chat_retention_days: 14, away_after_sec: 180, profile_image_max_bytes: 524288, profile_image_max_dimension: 1024 },
  security: { command_rate_per_minute: 120, max_move_tolerance: 1.25, guest_start_per_ip_per_hour: 30 },
  client: { minimum_client_version: '1.0.0', maintenance: false, maintenance_message: '', read_only: false, read_only_message: '', terms_version: '1', terms_text: '本サービスの利用規約は運営者が管理画面の設定(client.terms_text)で定めます。ゲストで開始したデータは端末のログイン状態に紐づくため、アカウント連携を行わずにログアウト・端末変更をすると引き継げません。チャットでは他のプレイヤーへの迷惑行為を行わないでください。' },
  grade_down: { skill_retention: 'sp_synthesis' },
};

export interface GameConfig extends TunableConfig {
  fixed: typeof FIXED_RULES;
}

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Merge an override onto defaults. Unknown keys and type-mismatched values are dropped; fixed rules cannot be overridden. */
export function mergeTunables(override: unknown, base: TunableConfig = DEFAULT_TUNABLES): { config: TunableConfig; rejected: string[] } {
  const rejected: string[] = [];
  const walk = (b: unknown, o: unknown, path: string): unknown => {
    if (o === undefined) return structuredClone(b);
    if (isObj(b)) {
      if (!isObj(o)) {
        rejected.push(path);
        return structuredClone(b);
      }
      for (const k of Object.keys(o)) if (!(k in b)) rejected.push(`${path}.${k}`);
      const out: Record<string, unknown> = {};
      for (const k of Object.keys(b)) out[k] = walk(b[k], o[k], `${path}.${k}`);
      return out;
    }
    if (Array.isArray(b)) {
      if (!Array.isArray(o)) {
        rejected.push(path);
        return structuredClone(b);
      }
      return structuredClone(o);
    }
    if (typeof o !== typeof b || (typeof o === 'number' && (!Number.isFinite(o) || o < 0))) {
      rejected.push(path);
      return b;
    }
    return o;
  };
  const config = walk(base, override, '$') as TunableConfig;
  return { config, rejected };
}

export function buildConfig(override?: unknown): GameConfig {
  return { ...mergeTunables(override).config, fixed: FIXED_RULES };
}

export const DEFAULT_CONFIG: GameConfig = buildConfig();

export function dayPeriodAt(nowMs: number, cfg: GameConfig): DayPeriod {
  const cycle = cfg.world.day_cycle_minutes * 60_000;
  const f = (nowMs % cycle) / cycle;
  let cur: DayPeriod = cfg.world.day_periods[0]?.period ?? 'day';
  for (const p of cfg.world.day_periods) if (f >= p.start_fraction) cur = p.period;
  return cur;
}

export type { WeatherId };
