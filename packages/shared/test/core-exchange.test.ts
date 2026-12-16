import { describe, expect, it } from 'vitest';
import { World, newExplored, mulberry32, newCharacter, checkCoreExchange, exchangeableCores, type ServerMsg } from '../src/index.ts';
import { bundle, cfg, ctx, emptyAccountRecords } from './helpers.ts';

// 核交換所 (owner exception 2026-12-16): 同ランク2個 or 1つ上のランク1個 → 同ランクの好きな核1個.
const content = bundle();
const cores = exchangeableCores(content);
const ofRank = (r: string) => cores.filter((c) => c.rank === r).map((c) => c.item_id);
const [n1, n2, n3] = ofRank('N');
const [r1] = ofRank('R');
const [ex1] = ofRank('EX');
const [lr1, lr2] = ofRank('LR');

describe('core exchange rule', () => {
  it('ranks follow rarity and god cores are never exchangeable', () => {
    expect(n1 && n3 && r1 && ex1 && lr2).toBeTruthy();
    for (const g of ['item_core_thor', 'item_core_hypnos', 'item_core_cthulhu', 'item_core_skyeye']) expect(cores.some((c) => c.item_id === g)).toBe(false);
    expect(checkCoreExchange(content, { [n1!]: 2, item_core_thor: 1 }, ['item_core_thor'], lr1!)).toMatch(/渡せない/);
    expect(checkCoreExchange(content, { [lr1!]: 2 }, [lr1!, lr1!], 'item_core_thor')).toMatch(/交換できません/);
  });
  it('accepts two of the same rank or one of the next rank up', () => {
    expect(checkCoreExchange(content, { [n1!]: 1, [n2!]: 1 }, [n1!, n2!], n3!)).toBeNull();
    expect(checkCoreExchange(content, { [n1!]: 2 }, [n1!, n1!], n3!)).toBeNull();
    expect(checkCoreExchange(content, { [r1!]: 1 }, [r1!], n3!)).toBeNull();
    expect(checkCoreExchange(content, { [ex1!]: 1 }, [ex1!], lr2!)).toBeNull();
  });
  it('rejects every other shape', () => {
    expect(checkCoreExchange(content, { [n1!]: 1 }, [n1!, n1!], n3!)).toMatch(/足りません/);
    expect(checkCoreExchange(content, { [n1!]: 1 }, [n1!], n3!)).toMatch(/1つ上/);
    expect(checkCoreExchange(content, { [r1!]: 1, [n1!]: 1 }, [r1!, n1!], n3!)).toMatch(/同じランク/);
    expect(checkCoreExchange(content, { [ex1!]: 1 }, [ex1!], n3!)).toMatch(/1つ上/);
    expect(checkCoreExchange(content, { [n1!]: 1, [n2!]: 1 }, [n1!, n2!], n1!)).toMatch(/同じ核/);
    expect(checkCoreExchange(content, { [n1!]: 3 }, [n1!, n1!, n1!], n3!)).toMatch(/2個/);
    expect(checkCoreExchange(content, {}, [], n3!)).toMatch(/2個/);
  });
});

describe('core exchange in the grassland', () => {
  function setup() {
    const region = { ...content.region.get('grassland')!, spawn_rules: [], boss_points: [] };
    const sent: ServerMsg[] = [];
    const w = new World({
      instanceId: 'field:grassland:0', kind: 'field', region, content, cfg, rng: mulberry32(3), now: Date.UTC(2026, 11, 16),
      host: { send: (_id, m) => { sent.push(m); }, markDirty: () => {}, markAccountDirty: () => {}, transfer: () => {}, audit: () => {} },
    });
    const st = newCharacter({ id: 'a', owner_user_id: 'u_a', name: 'a', color_id: 'color_moss' }, ctx(content));
    const shop = region.exchange_points![0]!;
    st.pos = { x: shop.x + 0.5, y: shop.y + 1.5 };
    st.inventory[n1!] = 1; st.inventory[n2!] = 1; st.inventory[r1!] = 1;
    const p = w.addPlayer(st, emptyAccountRecords(), newExplored(region.width, region.height), { id: null, members: [] });
    return { w, p, sent, shop };
  }
  it('the counter is a point of interest and opens the exchange with the live owned cores', () => {
    const t = setup();
    expect(t.w.poisFor(t.p).some((x) => x.kind === 'exchange' && x.label === '核交換所')).toBe(true);
    t.w.handle('a', { t: 'interact' });
    const m = t.sent.find((x) => x.t === 'exchange_prompt') as Extract<ServerMsg, { t: 'exchange_prompt' }>;
    expect(m.owned.map((o) => o.item_id).sort()).toEqual([n1, n2, r1].sort());
  });
  it('swaps on the server: two N for the chosen N, then one R for another N', () => {
    const t = setup();
    t.w.handle('a', { t: 'core_exchange', give: [n1!, n2!], want: n3! });
    expect(t.p.st.inventory[n1!]).toBeUndefined();
    expect(t.p.st.inventory[n2!]).toBeUndefined();
    expect(t.p.st.inventory[n3!]).toBe(1);
    t.w.handle('a', { t: 'core_exchange', give: [r1!], want: n1! });
    expect(t.p.st.inventory[r1!]).toBeUndefined();
    expect(t.p.st.inventory[n1!]).toBe(1);
  });
  it('refuses away from the counter and leaves the inventory untouched', () => {
    const t = setup();
    t.p.st.pos = { x: t.shop.x + 20.5, y: t.shop.y + 0.5 };
    t.w.handle('a', { t: 'core_exchange', give: [n1!, n2!], want: n3! });
    expect(t.sent.some((m) => m.t === 'notice' && /核交換所の近く/.test(m.text))).toBe(true);
    expect(t.p.st.inventory[n1!]).toBe(1);
  });
});
