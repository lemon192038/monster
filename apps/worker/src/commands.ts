// One dispatcher for character commands, used by the Worker (offline path) and AreaRoom (live path).
import {
  allocateStats, equipSkills, evolve, revertSpecies, gradeDown, learnSkill, respec, synthesize, useItem, validateName, setTitles, setDecorations,
  evaluateAchievements, discoverHiddenEvolutions, isoNow, adminGrant, GameError, type AccountRecords, type CharacterState, type RuleCtx,
} from '@monster/shared';

export const CHARACTER_COMMANDS = ['allocate', 'respec', 'evolve', 'revert', 'grade_down', 'learn', 'equip', 'synthesize', 'use_item', 'set_color', 'set_name', 'set_pvp', 'admin_grant'] as const;
export type CharacterCommand = (typeof CHARACTER_COMMANDS)[number];

export function applyCharacterCommand(name: CharacterCommand, body: Record<string, unknown>, st: CharacterState, account: AccountRecords, ctx: RuleCtx): unknown {
  let result: unknown;
  switch (name) {
    case 'allocate': result = allocateStats(st, body.allocations, ctx); break;
    case 'respec': result = respec(st, body.item_id, ctx); break;
    case 'evolve': result = evolve(st, account, body.to_species_id, ctx); break;
    case 'grade_down': result = gradeDown(st, ctx); break;
    case 'revert': result = revertSpecies(st, account, body.to_species_id, ctx); break;
    case 'learn': result = learnSkill(st, body.skill_id, ctx); break;
    case 'equip': result = equipSkills(st, body.slots, ctx); break;
    case 'synthesize': result = synthesize(st, { skill_ids: body.skill_ids, recipe_item_id: body.recipe_item_id }, ctx); break;
    case 'use_item': result = useItem(st, body.item_id, ctx, { inDungeon: !!st.dungeon }); break;
    case 'set_color':
      if (typeof body.color_id !== 'string' || !ctx.content.body_color.has(body.color_id)) throw new GameError('VALIDATION_ERROR', '体色を選択してください');
      st.color_id = body.color_id; // appearance only (§4)
      result = { color_id: st.color_id };
      break;
    case 'set_name':
      st.name = validateName(body.name);
      result = { name: st.name };
      break;
    case 'admin_grant': result = adminGrant(st, account, body, ctx); break;
    case 'set_pvp':
      if (typeof body.enabled !== 'boolean') throw new GameError('VALIDATION_ERROR');
      if (ctx.inCombat) throw new GameError('CONFLICT', '戦闘中はPvP設定を変更できません'); // §44
      st.pvp_enabled = body.enabled;
      result = { pvp_enabled: st.pvp_enabled };
      break;
  }
  discoverHiddenEvolutions(st, account, ctx);
  evaluateAchievements(st, account, ctx.content, isoNow(ctx.nowMs));
  return result;
}

export function applyAccountCommand(name: 'set_titles' | 'set_decorations', body: Record<string, unknown>, account: AccountRecords, ctx: RuleCtx) {
  if (name === 'set_titles') setTitles(account, body.main_title_id ?? null, body.sub_title_ids ?? []);
  else setDecorations(account, body.decorations, ctx.content);
  return { main_title_id: account.main_title_id, sub_title_ids: account.sub_title_ids, equipped_decorations: account.equipped_decorations };
}
