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
