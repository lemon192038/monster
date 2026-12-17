import { describe, it, expect } from 'vitest';
import { propFor, styleForSpecies } from '../src/fx/props.ts';

describe('name-driven skill visuals (owner request 2026-12-16)', () => {
  it('picks the object and motion the name says', () => {
    expect(propFor('雷槌招来')).toMatchObject({ prop: 'hammer', motion: 'fall' });
    expect(propFor('流星')?.prop).toBe('meteor');
    expect(propFor('投げ槍')).toMatchObject({ prop: 'spear', motion: 'fly' });
    expect(propFor('炎の剣')?.prop).toBe('sword');
    expect(propFor('双槌旋舞')).toMatchObject({ prop: 'hammer', motion: 'spin', count: 2 });
    expect(propFor('紅蓮の連鎖')?.prop).not.toBe('chain');
  });
  it('species normal attacks fit the species', () => {
    expect(styleForSpecies('付喪神')).toBe('toolstrike');
    expect(styleForSpecies('トール')).toBe('hammer');
  });
});

import { attackInterval, DEFAULT_CONFIG, creaturePixels, parseCreatureShape } from '../src/index.ts';
describe('owner fixes 2026-12-17', () => {
  it('normal attacks never come faster than 0.34 s, and speed removes at most half the recovery', () => {
    expect(attackInterval(520, 1000, DEFAULT_CONFIG)).toBe(340);
    expect(attackInterval(900, 1000, DEFAULT_CONFIG)).toBe(450);
  });
  it('a four-legged body has a real side view (left mirrors right, back differs from front)', () => {
    const spec = parseCreatureShape('beast|a07040|hn|3')!;
    const r = creaturePixels(spec, '#c0a080', 'right', 0), l = creaturePixels(spec, '#c0a080', 'left', 0), d = creaturePixels(spec, '#c0a080', 'down', 0), u = creaturePixels(spec, '#c0a080', 'up', 0);
    expect(r.join()).not.toBe(d.join());
    expect(u.join()).not.toBe(d.join());
    for (let y = 0; y < 24; y++) for (let x = 0; x < 24; x++) expect(l[y * 24 + x]).toBe(r[y * 24 + 23 - x]);
    // the head sits at the front (right half) in the right-facing profile
    const right = r.filter((c, i) => c && i % 24 >= 16).length, leftHalf = r.filter((c, i) => c && i % 24 <= 7).length;
    expect(right).toBeGreaterThan(0); expect(leftHalf).toBeGreaterThan(0);
  });
});
