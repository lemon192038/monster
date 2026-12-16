// 核交換所 (owner exception 2026-12-16, 草原): hand over two evolution cores of one rank, or one core of the
// next rank up, and receive one core of that rank of the player's choice. Rank = the item's rarity.
// God cores (event_only) are never exchanged either way: they stay first-clear rewards of their trials.
import { isActive, type ContentBundle, type ItemDef } from '../types.ts';

export const CORE_RANKS = ['N', 'R', 'SR', 'SSR', 'UR', 'LR', 'EX'] as const;

export function coreRank(def: ItemDef | undefined): number {
  return def ? (CORE_RANKS as readonly string[]).indexOf(def.rarity) : -1;
}

export function isExchangeableCore(content: ContentBundle, itemId: string): boolean {
  const d = content.item.get(itemId);
  return !!d && d.category === 'evolution_material' && !d.event_only && coreRank(d) >= 0 && isActive(content, 'item', itemId);
}

export function exchangeableCores(content: ContentBundle): { item_id: string; display_name: string; rank: string }[] {
  return [...content.item.values()]
    .filter((d) => isExchangeableCore(content, d.item_id))
    .sort((a, b) => coreRank(a) - coreRank(b) || a.display_name.localeCompare(b.display_name, 'ja'))
    .map((d) => ({ item_id: d.item_id, display_name: d.display_name, rank: d.rarity }));
}

/** Returns an error message, or null when the trade is valid. `give` lists one entry per core handed over. */
export function checkCoreExchange(content: ContentBundle, inventory: Record<string, number>, give: string[], want: string): string | null {
  if (!Array.isArray(give) || (give.length !== 1 && give.length !== 2) || typeof want !== 'string') return '渡す核は2個（同じランク）か1個（1つ上のランク）です';
  if (!isExchangeableCore(content, want)) return 'その核は交換できません';
  for (const g of give) if (typeof g !== 'string' || !isExchangeableCore(content, g)) return '渡せない核が含まれています';
  if (give.includes(want)) return '受け取る核と同じ核は渡せません';
  const need: Record<string, number> = {};
  for (const g of give) need[g] = (need[g] ?? 0) + 1;
  for (const [id, n] of Object.entries(need)) if ((inventory[id] ?? 0) < n) return `${content.item.get(id)!.display_name}が足りません`;
  const target = coreRank(content.item.get(want));
  const ranks = give.map((g) => coreRank(content.item.get(g)));
  if (give.length === 2 && ranks.every((r) => r === target)) return null;
  if (give.length === 1 && ranks[0] === target + 1) return null;
  return give.length === 2 ? '2個渡すときは、受け取る核と同じランクの核にしてください' : '1個渡すときは、受け取る核より1つ上のランクの核にしてください';
}
