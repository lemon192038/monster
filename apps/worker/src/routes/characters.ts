// Character endpoints (§120). Owner-checked; commands are server-confirmed with command_id + expected_version.
import {
  itemLabel, itemGuide, searchItems, exchangeableCores, CORE_RANKS,
  characterView, evolutionOverview, conditionCtx, recipeConditionError, RECIPE_CONDITION_LABELS, isAtBase, learnableSkills, newCharacter, runCommand, speciesPublicDetail, GameError,
  validateCommandId, isActive, slotItemAllowed, pastSpecies, type CharacterState, type RuleCtx,
} from '@monster/shared';
import { q } from '../db.ts';
import { loadGame, type Game } from '../game.ts';
import { commitCharacter, mergeAccountProgress, mutateAccount, ownedCharacter, type CharacterRow } from '../repo.ts';
import { applyCharacterCommand, type CharacterCommand } from '../commands.ts';
import { liveRoomOf, rateLimit, roomCall, roomResult, type Ctx, type RoomReply, type Router } from '../ctx.ts';
import { uuid } from '../http.ts';

function ruleCtx(game: Game, st: CharacterState): RuleCtx {
  return { content: game.content, cfg: game.cfg, nowMs: Date.now(), rng: Math.random, atBase: isAtBase(st, game.content), inCombat: false };
}

async function owned(c: Ctx): Promise<{ row: CharacterRow; game: Game }> {
  const user = await c.user();
  await c.account();
  const row = await ownedCharacter(c.db, uuid(c.params.id, 'キャラクター'), user.id);
  return { row, game: await loadGame(c.db) };
}

/** While connected the AreaRoom is the single authority; otherwise apply with compare-and-set on the row. */
export async function characterCommand(c: Ctx, name: CharacterCommand, body: Record<string, unknown>) {
  if (name === 'admin_grant') throw new GameError('FORBIDDEN'); // only via the admin route
  const user = await c.user();
  await c.account();
  const id = uuid(c.params.id, 'キャラクター');
  validateCommandId(body.command_id);
  await rateLimit(c, 'cmd', user.id, (await loadGame(c.db)).cfg.security.command_rate_per_minute);
  const room = await liveRoomOf(c.db, id);
  if (room) {
    const r = await roomCall<RoomReply>(c.env, room, '/command', { character_id: id, user_id: user.id, name, body });
    const data = roomResult(r);
    if (data !== null) return data;
  }
  for (let attempt = 0; attempt < 3; attempt++) {
    const row = await ownedCharacter(c.db, id, user.id);
    const game = await loadGame(c.db);
    const account = (await c.account()).records;
    const accCopy = structuredClone(account);
    const ctx = ruleCtx(game, row.state);
    const { state, outcome } = runCommand(row.state, body.command_id, body.expected_version, (d) => applyCharacterCommand(name, body, d, accCopy, ctx));
    if (!outcome.replayed) {
      try {
        await commitCharacter(c.db, id, row.row_version, state, [{ actor: user.id, action: `character_${name}`, target: id, command_id: body.command_id }]);
      } catch (e) {
        if (e instanceof GameError && e.code === 'VERSION_CONFLICT' && attempt < 2) continue; // row changed by a room flush: re-validate
        throw e;
      }
      await mutateAccount(c.db, user.id, (r) => mergeAccountProgress(r, accCopy));
    }
    return { result: outcome.result, replayed: outcome.replayed, character: characterView(state, game.content, game.cfg) };
  }
  throw new GameError('VERSION_CONFLICT');
}

function skillView(game: Game, id: string) {
  const s = game.content.skill.get(id);
  if (!s) return { skill_id: id, display_name: '提供終了スキル', available: false };
  return {
    skill_id: s.skill_id, display_name: s.display_name, description: s.description, category: s.category, attribute: s.attribute,
    mp_cost: s.mp_cost, cooldown_ms: s.cooldown_ms, range: s.range, target_type: s.target_type, cast_time_ms: s.cast_time_ms,
    passive: s.category === 'passive', available: isActive(game.content, 'skill', id),
  };
}

function itemView(game: Game, id: string, qty: number, discovered: readonly string[]) {
  const it = game.content.item.get(id);
  if (!it) return { item_id: id, display_name: '提供終了アイテム', quantity: qty, usable: false, category: 'unknown' };
  const label = itemLabel(game.content, id, discovered);
  return {
    item_id: id, display_name: label.name, description: label.description, category: it.category, rarity: it.rarity, quantity: qty,
    use_target: it.use_target, use_conditions: it.use_conditions, effect_type: it.effect_type, progression_protected: it.progression_protected,
    usable: isActive(game.content, 'item', id) && it.effect_type !== 'none', asset_id: it.asset_id,
  };
}

export function registerCharacterRoutes(r: Router) {
  r.add('GET', '/api/v1/characters', async (c) => {
    const user = await c.user();
    await c.account();
    const game = await loadGame(c.db);
    const limit = Math.min(50, Math.max(1, Number(c.url.searchParams.get('limit') ?? 20) || 20));
    const offset = Math.max(0, Number(c.url.searchParams.get('offset') ?? 0) || 0);
    const rows = await c.db.select<{ character_id: string; state: CharacterState; updated_at: string }>('characters', `owner_user_id=eq.${q(user.id)}&deleted_at=is.null&select=character_id,state,updated_at&order=updated_at.desc&limit=${limit}&offset=${offset}`);
    return {
      items: rows.map((x) => ({
        character_id: x.character_id, name: x.state.name, color_id: x.state.color_id, species_id: x.state.species_id,
        species_name: game.content.species.get(x.state.species_id)?.display_name ?? null, level: x.state.level,
        life_state: x.state.life_state, region_name: game.content.region.get(x.state.region_id)?.name ?? null, updated_at: x.updated_at,
      })),
      limit, offset,
    };
  });

  r.add('POST', '/api/v1/characters', async (c) => {
    const user = await c.user();
    await c.account();
    const b = await c.body();
    for (const k of Object.keys(b)) if (!['name', 'color_id', 'command_id'].includes(k)) throw new GameError('VALIDATION_ERROR', `指定できない項目です: ${k}`); // §120: species/stats/level are rejected
    const commandId = validateCommandId(b.command_id);
    await rateLimit(c, 'char_create', user.id, 10, 3600);
    const game = await loadGame(c.db);
    const st = newCharacter({ id: crypto.randomUUID(), owner_user_id: user.id, name: b.name, color_id: b.color_id }, { content: game.content, cfg: game.cfg, nowMs: Date.now() });
    // No character count limit (§ 複数キャラクター: 上限を仕様に追加しない). The RPC parameter is an integer-range guard only.
    const res = await c.db.rpc<{ character_id: string; state: CharacterState; replayed: boolean }>('create_character', { p_owner: user.id, p_command_id: commandId, p_state: st, p_max: 2147483647 });
    await mutateAccount(c.db, user.id, (rec) => { if (!rec.discovered_species.includes(res.state.species_id)) rec.discovered_species.push(res.state.species_id); });
    return { character: characterView(res.state, game.content, game.cfg), replayed: res.replayed };
  });

  r.add('GET', '/api/v1/characters/:id', async (c) => {
    const { row, game } = await owned(c);
    return { character: characterView(row.state, game.content, game.cfg), connected_room: row.room_id ? true : false };
  });

  r.add('GET', '/api/v1/characters/:id/progression', async (c) => {
    const { row, game } = await owned(c);
    const v = characterView(row.state, game.content, game.cfg);
    return {
      level: v.level, experience: v.experience, exp_to_next: v.exp_to_next, max_level: game.cfg.fixed.max_level,
      unspent_stat_points: v.unspent_stat_points, unspent_skill_points: v.unspent_skill_points, alloc: v.alloc,
      base_stats_now: v.base_stats_now, stats: v.stats, stat_point_value: game.cfg.progression.stat_point_value, version: v.version,
    };
  });

  const cmd = (name: CharacterCommand) => async (c: Ctx) => characterCommand(c, name, await c.body());
  r.add('POST', '/api/v1/characters/:id/allocate-stats', cmd('allocate'));
  r.add('POST', '/api/v1/characters/:id/respec', cmd('respec'));
  r.add('POST', '/api/v1/characters/:id/evolve', cmd('evolve'));
  r.add('POST', '/api/v1/characters/:id/grade-down', cmd('grade_down'));
  r.add('POST', '/api/v1/characters/:id/revert', cmd('revert'));
  r.add('POST', '/api/v1/characters/:id/skills/learn', cmd('learn'));
  r.add('PUT', '/api/v1/characters/:id/skills/equipment', cmd('equip'));
  r.add('POST', '/api/v1/characters/:id/skills/synthesize', cmd('synthesize'));
  r.add('POST', '/api/v1/characters/:id/items/use', cmd('use_item'));
  r.add('PATCH', '/api/v1/characters/:id/name', cmd('set_name'));
  r.add('PATCH', '/api/v1/characters/:id/color', cmd('set_color'));
  r.add('PATCH', '/api/v1/characters/:id/pvp', cmd('set_pvp'));

  r.add('GET', '/api/v1/characters/:id/evolutions', async (c) => {
    const { row, game } = await owned(c);
    const account = (await c.account()).records;
    const ctx = ruleCtx(game, row.state);
    // owner exception 2026-12-14: every route from the current species, met or not, hidden ones included
    const routes = evolutionOverview(row.state, account, game.content, game.cfg, conditionCtx(row.state, ctx));
    return {
      unlock_level: game.cfg.fixed.evolution_unlock_level,
      candidates: routes.map((x) => ({
        evolution_id: x.evolution_id, ready: x.ready, hidden: x.hidden, requirements: x.requirements,
        species: speciesPublicDetail(x.to, game.content),
        required_items: x.required_items,
      })),
      // owner decision 2026-12-16: species this character has been before (any level, back to Lv.1)
      past: pastSpecies(row.state, game.content).map((s) => speciesPublicDetail(s, game.content)),
    };
  });

  r.add('GET', '/api/v1/characters/:id/evolution-history', async (c) => {
    const { row } = await owned(c);
    return { history: row.state.evolution_history };
  });

  r.add('GET', '/api/v1/characters/:id/skills', async (c) => {
    const { row, game } = await owned(c);
    const qtext = (c.url.searchParams.get('q') ?? '').slice(0, 40);
    const items = Object.entries(row.state.skills)
      .map(([id, s]) => ({ ...skillView(game, id), acquired_method: s.method, acquired_at: s.at, equipped_slot: row.state.equipped.indexOf(id) }))
      .filter((s) => !qtext || s.display_name.includes(qtext));
    // owner decision 2026-12-16: recovery items that can be put in a skill slot (owned ones only)
    const slot_items = Object.entries(row.state.inventory).filter(([id, n]) => n > 0 && slotItemAllowed(game.content, id))
      .map(([id, qty]) => ({ key: `item:${id}`, item_id: id, name: game.content.item.get(id)?.display_name ?? id, qty }));
    return { items, equipped: row.state.equipped, cooldowns: row.state.cooldowns, slot_items };
  });

  r.add('GET', '/api/v1/characters/:id/skills/learnable', async (c) => {
    const { row, game } = await owned(c);
    const all = learnableSkills(row.state, { content: game.content });
    const p = c.url.searchParams;
    const system = p.get('system') ?? '', cls = p.get('class') ?? '', grade = p.get('grade') ?? '', qtext = (p.get('q') ?? '').slice(0, 40);
    const offset = Math.max(0, Math.min(100000, Number(p.get('offset')) | 0));
    const limit = Math.max(1, Math.min(60, Number(p.get('limit')) || 30));
    const hit = all.filter((s) => (!system || s.system === system) && (!cls || s.skill_class === cls) && (!grade || s.grade === grade) && (!qtext || s.display_name.includes(qtext)));
    const uniq = (xs: (string | undefined)[]) => [...new Set(xs.filter((x): x is string => !!x))];
    return {
      unspent_skill_points: row.state.unspent_skill_points, total: hit.length, offset, limit,
      facets: { systems: uniq(all.map((s) => s.system)), classes: uniq(all.map((s) => s.skill_class)), grades: uniq(all.map((s) => s.grade)) },
      items: hit.slice(offset, offset + limit).map((x) => ({ ...skillView(game, x.skill_id), sp_cost: x.sp_cost, min_level: x.min_level, learned: false })),
    };
  });

  r.add('GET', '/api/v1/characters/:id/recipes', async (c) => {
    const { row, game } = await owned(c);
    // owner exception 2026-12-15 (replaces §120): recipes are public, with the skills they use
    const ing = (rec: { ingredient_skill_ids: string[] } | undefined) => (rec?.ingredient_skill_ids ?? []).map((id) => ({ skill_id: id, name: game.content.skill.get(id)?.display_name ?? id, owned: !!row.state.skills[id] }));
    const out: { recipe_item_id: string; item_name: string; result_skill_name: string; quantity: number; condition: string; condition_met: boolean; ingredients: { skill_id: string; name: string; owned: boolean }[] }[] = [];
    for (const [itemId, qty] of Object.entries(row.state.inventory)) {
      const it = game.content.item.get(itemId);
      if (!it || it.effect_type !== 'recipe' || qty <= 0) continue;
      const rec = it.effect_value.recipe_id ? game.content.recipe.get(it.effect_value.recipe_id) : undefined;
      const sk = rec ? game.content.skill.get(rec.result_skill_id) : undefined;
      const err = rec ? recipeConditionError(rec, row.state, game.content, Date.now(), game.cfg) : null;
      out.push({ recipe_item_id: itemId, item_name: it.display_name, result_skill_name: sk?.display_name ?? '', quantity: qty, condition: RECIPE_CONDITION_LABELS[rec?.condition ?? 'any'], condition_met: !err, ingredients: ing(rec) });
    }
    return { items: out };
  });

  // レシピ一覧: every published recipe, held or not, with its ingredients (owner exception 2026-12-15)
  r.add('GET', '/api/v1/characters/:id/recipe-book', async (c) => {
    const { row, game } = await owned(c);
    const p = c.url.searchParams;
    const qtext = (p.get('q') ?? '').slice(0, 40), only = p.get('only') ?? '';
    const offset = Math.max(0, Math.min(100000, Number(p.get('offset')) | 0));
    const limit = Math.max(1, Math.min(60, Number(p.get('limit')) || 30));
    const name = (id: string) => game.content.skill.get(id)?.display_name ?? id;
    const rows = [...game.content.recipe.values()].map((rec) => {
      const ings = rec.ingredient_skill_ids.map((id) => ({ skill_id: id, name: name(id), owned: !!row.state.skills[id] }));
      return { recipe_id: rec.recipe_id, result_skill_name: name(rec.result_skill_id), learned: !!row.state.skills[rec.result_skill_id],
        recipe_item_name: game.content.item.get(rec.required_recipe_item_id)?.display_name ?? '', held: row.state.inventory[rec.required_recipe_item_id] ?? 0,
        condition: RECIPE_CONDITION_LABELS[rec.condition ?? 'any'], ingredients: ings, ready: ings.every((x) => x.owned) };
    });
    const hit = rows.filter((x) => (!qtext || x.result_skill_name.includes(qtext) || x.ingredients.some((i) => i.name.includes(qtext)))
      && (only !== 'held' || x.held > 0) && (only !== 'ready' || x.ready));
    return { total: hit.length, offset, limit, items: hit.slice(offset, offset + limit) };
  });

  r.add('GET', '/api/v1/characters/:id/inventory', async (c) => {
    const { row, game } = await owned(c);
    const acct = await c.account();
    const cat = c.url.searchParams.get('category');
    const qtext = (c.url.searchParams.get('q') ?? '').slice(0, 40);
    const items = Object.entries(row.state.inventory)
      .map(([id, n]) => itemView(game, id, n, acct.records.discovered_species))
      .filter((x) => (!cat || x.category === cat) && (!qtext || x.display_name.includes(qtext)));
    return { items };
  });

  // 素材検索 (owner request 2026-12-16): every item, owned or not, with full details (owner exception)
  r.add('GET', '/api/v1/characters/:id/item-search', async (c) => {
    const { row, game } = await owned(c);
    const p = c.url.searchParams;
    const offset = Math.max(0, Math.min(100000, Number(p.get('offset')) | 0));
    const limit = Math.max(1, Math.min(60, Number(p.get('limit')) || 30));
    const res = searchItems(game.content, (p.get('q') ?? '').slice(0, 40), (p.get('category') ?? '').slice(0, 40), offset, limit);
    return { total: res.total, offset, items: res.items.map((x) => ({ ...x, owned: row.state.inventory[x.item_id] ?? 0 })) };
  });
  // 核交換所 catalogue (owner exception 2026-12-16): every core that can be handed over or received, with its rank
  r.add('GET', '/api/v1/characters/:id/core-exchange', async (c) => {
    const { game } = await owned(c);
    return { ranks: CORE_RANKS, cores: exchangeableCores(game.content) };
  });
  r.add('GET', '/api/v1/characters/:id/item-guide/:itemId', async (c) => {
    const { row, game } = await owned(c);
    const g = itemGuide(game.content, String(c.params.itemId).slice(0, 100));
    if (!g) throw new GameError('NOT_FOUND', 'アイテムが見つかりません');
    return { ...g, owned: row.state.inventory[g.item_id] ?? 0 };
  });

  r.add('GET', '/api/v1/characters/:id/achievements', async (c) => {
    const { row, game } = await owned(c);
    const account = (await c.account()).records;
    const achieved: unknown[] = [];
    const open: unknown[] = [];
    for (const a of game.content.achievement.values()) {
      const at = account.achievements[a.achievement_id];
      const rewards = {
        titles: a.reward_title_ids.map((t) => game.content.title.get(t)?.display_name ?? '').filter(Boolean),
        decorations: a.reward_decoration_ids.map((d) => game.content.decoration.get(d)?.display_name ?? '').filter(Boolean),
      };
      if (at) achieved.push({ achievement_id: a.achievement_id, display_name: a.display_name, description: a.description, achieved_at: at, rewards });
      else if (!a.hidden) open.push({ achievement_id: a.achievement_id, display_name: a.display_name, description: a.description, rewards }); // hidden: never before achieved
    }
    return {
      achieved, open,
      records: row.state.records,
      titles: account.titles.map((t) => ({ title_id: t, display_name: game.content.title.get(t)?.display_name ?? '' })),
      decorations: account.decorations.map((d) => { const x = game.content.decoration.get(d); return { decoration_id: d, display_name: x?.display_name ?? '', slot: x?.slot ?? null }; }),
      main_title_id: account.main_title_id, sub_title_ids: account.sub_title_ids, equipped_decorations: account.equipped_decorations,
    };
  });
}
