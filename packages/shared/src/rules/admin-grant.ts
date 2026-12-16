// Admin grants (owner request 2026-12-15): an admin gives a character items, levels, points, skills, titles,
// decorations, experience, species discoveries or a full heal. Pure; the Worker / AreaRoom apply it as the authority.
import { GameError } from '../errors.ts';
import { isActive, type AccountRecords, type CharacterState } from '../types.ts';
import { addItem, removeItem, grantExperience, grantSkill, maxHpMp, type RuleCtx } from './character.ts';

export const ADMIN_GRANT_TYPES = ['item', 'item_remove', 'level', 'experience', 'stat_points', 'skill_points', 'skill', 'title', 'decoration', 'discover_species', 'heal'] as const;
export type AdminGrantType = (typeof ADMIN_GRANT_TYPES)[number];
export const ADMIN_GRANT_LABELS: Record<AdminGrantType, string> = {
  item: 'アイテム', item_remove: 'アイテム回収', level: 'レベル', experience: '経験値', stat_points: 'ステータスポイント', skill_points: 'スキルポイント', skill: 'スキル',
  title: '称号', decoration: '装飾', discover_species: '図鑑登録（種族）', heal: 'HP・MP全回復',
};

const int = (v: unknown, min: number, max: number, what: string): number => {
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw new GameError('VALIDATION_ERROR', `${what}は${min}〜${max}の整数で入力してください`);
  return n;
};
const id = (v: unknown, what: string): string => {
  if (typeof v !== 'string' || !/^[A-Za-z0-9_.:-]{1,100}$/.test(v)) throw new GameError('VALIDATION_ERROR', `${what}を選択してください`);
  return v;
};

export function adminGrant(st: CharacterState, account: AccountRecords, body: Record<string, unknown>, ctx: RuleCtx): { type: AdminGrantType; summary: string } {
  const type = body.type as AdminGrantType;
  if (!ADMIN_GRANT_TYPES.includes(type)) throw new GameError('VALIDATION_ERROR', '付与の種類が不正です');
  const c = ctx.content;
  switch (type) {
    case 'item': {
      const itemId = id(body.item_id, 'アイテム');
      const def = c.item.get(itemId);
      if (!def) throw new GameError('NOT_FOUND', 'アイテムが見つかりません');
      const qty = int(body.qty ?? 1, 1, 9999, '個数');
      const added = addItem(st, itemId, qty, ctx);
      if (added <= 0) throw new GameError('CONFLICT', 'このアイテムはこれ以上持てません');
      return { type, summary: `${def.display_name}×${added}` };
    }
    case 'item_remove': {
      const itemId = id(body.item_id, 'アイテム');
      const def = c.item.get(itemId);
      const held = st.inventory[itemId] ?? 0;
      if (held <= 0) throw new GameError('CONFLICT', `${def?.display_name ?? itemId}を持っていません`);
      const qty = Math.min(held, int(body.qty ?? held, 1, 9999, '個数'));
      removeItem(st, itemId, qty);
      return { type, summary: `${def?.display_name ?? itemId}×${qty}を回収` };
    }
    case 'level': {
      const max = ctx.cfg.fixed.max_level;
      const to = int(body.level, 1, max, 'レベル');
      if (to < st.level) throw new GameError('VALIDATION_ERROR', `現在のLv.${st.level}より下げることはできません`);
      const d = to - st.level;
      st.level = to;
      st.experience = 0;
      st.unspent_stat_points += d * ctx.cfg.fixed.stat_points_per_level;
      st.unspent_skill_points += d * ctx.cfg.fixed.skill_points_per_level;
      return { type, summary: `Lv.${to}（ステータスポイント+${d * ctx.cfg.fixed.stat_points_per_level}、スキルポイント+${d * ctx.cfg.fixed.skill_points_per_level}）` };
    }
    case 'experience': {
      if (st.life_state !== 'alive') throw new GameError('CONFLICT', '死亡中のキャラクターには付与できません');
      const r = grantExperience(st, int(body.amount, 1, 100_000_000, '経験値'), ctx);
      return { type, summary: `経験値+${r.gained}（${r.levelsGained}レベル上昇）` };
    }
    case 'stat_points': { const n = int(body.amount, 1, 100_000, 'ポイント'); st.unspent_stat_points += n; return { type, summary: `ステータスポイント+${n}` }; }
    case 'skill_points': { const n = int(body.amount, 1, 100_000, 'ポイント'); st.unspent_skill_points += n; return { type, summary: `スキルポイント+${n}` }; }
    case 'skill': {
      const sid = id(body.skill_id, 'スキル');
      const sk = c.skill.get(sid);
      if (!sk) throw new GameError('NOT_FOUND', 'スキルが見つかりません');
      if (!grantSkill(st, sid, 'event', 'admin', ctx)) throw new GameError('CONFLICT', '習得済みです');
      return { type, summary: `スキル「${sk.display_name}」` };
    }
    case 'title': {
      const tid = id(body.title_id, '称号');
      const t = c.title.get(tid);
      if (!t) throw new GameError('NOT_FOUND', '称号が見つかりません');
      if (account.titles.includes(tid)) throw new GameError('CONFLICT', '取得済みです');
      account.titles.push(tid);
      return { type, summary: `称号「${t.display_name}」` };
    }
    case 'decoration': {
      const did = id(body.decoration_id, '装飾');
      const d = c.decoration.get(did);
      if (!d) throw new GameError('NOT_FOUND', '装飾が見つかりません');
      if (account.decorations.includes(did)) throw new GameError('CONFLICT', '取得済みです');
      account.decorations.push(did);
      return { type, summary: `装飾「${d.display_name}」` };
    }
    case 'discover_species': {
      const sp = id(body.species_id, '種族');
      const s = c.species.get(sp);
      if (!s || !isActive(c, 'species', sp)) throw new GameError('NOT_FOUND', '種族が見つかりません');
      if (account.discovered_species.includes(sp)) throw new GameError('CONFLICT', '図鑑に登録済みです');
      account.discovered_species.push(sp);
      return { type, summary: `図鑑登録「${s.display_name}」` };
    }
    case 'heal': {
      if (st.life_state !== 'alive') throw new GameError('CONFLICT', '死亡中のキャラクターは回復できません');
      const m = maxHpMp(st, ctx);
      st.hp = m.hp; st.mp = m.mp;
      return { type, summary: 'HP・MP全回復' };
    }
  }
}
