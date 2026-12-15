// ダンジョン「モンスターハウス」 (owner request 2026-12-15): 草原, 100 floors, floor n holds 5n enemies.
// Enemies are existing normal enemies whose level range is closest to the floor number (Lv.1 → Lv.100).
export const MH_ID = 'dungeon_monster_house';
export const MH_ENTRANCE = { region_id: 'grassland', entrance: { id: 'monster_house_gate', x: 30, y: 24, dungeon_id: MH_ID } };

export function buildMonsterHouse(records) {
  const species = new Map(records.filter((r) => r.kind === 'species').map((r) => [r.id, r.data]));
  const pool = records.filter((r) => r.kind === 'enemy' && r.data.enemy_class === 'normal' && !r.id.startsWith('enemy_e16_')
    && (species.get(r.data.species_id)?.movement_traits ?? ['ground']).includes('ground')
    && !/dream|rlyeh|cthulhu|hypnos|deep_|bubble|star_watcher|shell_guardian/.test(r.id)).map((r) => r.data);
  const floors = [];
  for (let n = 1; n <= 100; n++) {
    const mid = (e) => (e.level_range[0] + e.level_range[1]) / 2;
    const pick = [...pool].sort((a, b) => Math.abs(mid(a) - n) - Math.abs(mid(b) - n) || a.enemy_id.localeCompare(b.enemy_id)).slice(0, 4);
    const total = 5 * n;
    const rules = pick.map((e, i) => ({ enemy_id: e.enemy_id, max: Math.floor(total / pick.length) + (i < total % pick.length ? 1 : 0) }));
    const size = Math.min(160, 36 + Math.round(n * 0.9));
    floors.push({ floor: n, width: size, height: size, seed: 7000 + n, generator: { kind: 'open', wall: 0.06, water: 0, tree: 0.03, lava: 0 }, randomize_each_entry: true,
      spawn_rules: rules, max_enemies: total, boss_enemy_id: null, chests: [], first_clear_reward: [], special_exit: n === 100 });
  }
  return { kind: 'dungeon', id: MH_ID, status: 'review', data: {
    dungeon_id: MH_ID, name: 'モンスターハウス', region_id: 'grassland', structure: 'random', floor_count: 100, tile_set_id: 'cave', bgm_id: 'bgm_cave', death_item_loss_percent: 20, floors,
  } };
}
