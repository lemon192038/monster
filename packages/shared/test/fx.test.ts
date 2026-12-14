import { describe, expect, it } from 'vitest';
import { FX_CATALOG, chooseFx, formOf, getFx, paletteFor } from '../src/fx/catalog.ts';
import { validateContent } from '../src/content/validate.ts';
import { starterRecords } from './helpers.ts';

describe('attack effect catalog (docs/spec/13, 14)', () => {
  it('holds the 500 ledger entries: unique ids, 20 categories of 25, ledger timing and frames', () => {
    expect(FX_CATALOG).toHaveLength(500);
    expect(new Set(FX_CATALOG.map((d) => d.id)).size).toBe(500);
    const cats = new Map<string, number>();
    for (const d of FX_CATALOG) cats.set(d.category, (cats.get(d.category) ?? 0) + 1);
    expect(cats.size).toBe(20);
    for (const n of cats.values()) expect(n).toBe(25);
    expect(getFx('FX-001')).toMatchObject({ name: '横薙ぎ斬り', duration_ms: 240, frames: 8, form: 'slash', variation: 'front', priority: 0 });
    for (const d of FX_CATALOG) { expect(d.frames).toBeGreaterThan(0); expect(d.duration_ms).toBeGreaterThan(100); expect(paletteFor(d.category).length).toBeGreaterThanOrEqual(5); }
  });
  it('derives the drawing form from the name and category', () => {
    expect(formOf('火柱', '炎')).toBe('pillar');
    expect(formOf('水弾', '水')).toBe('projectile');
    expect(formOf('落雷', '雷')).toBe('bolt');
    expect(formOf('大上段斬り', '重斬撃')).toBe('heavy');
    expect(formOf('呪縛輪・型24', '通常斬撃')).toBe('ring');
    expect(paletteFor('魔界・呪詛')).not.toEqual(paletteFor('複合・究極'));
  });
  it('chooses an explicit vfx_id, otherwise by element and shape, deterministically', () => {
    expect(chooseFx({ vfx: 'FX-130', element: 'none', shape: null }).id).toBe('FX-130');
    const water = chooseFx({ element: 'water', shape: { kind: 'circle', radius: 0.9 }, range: 3, ref: 'skill_water_shot' });
    expect(water.category).toBe('水');
    expect(water.form).toBe('projectile');
    expect(chooseFx({ element: 'water', shape: { kind: 'circle', radius: 0.9 }, range: 3, ref: 'skill_water_shot' }).id).toBe(water.id);
    expect(chooseFx({ vfx: 'FX-999', element: 'fire', shape: { kind: 'cone', radius: 2.5, angle_deg: 70 } }).category).toBe('炎');
    expect(chooseFx({ element: 'none', shape: { kind: 'line', length: 2, width: 1 } }).category).toBe('刺突・突進');
  });
  it('content validation rejects a skill vfx_id that is not in the ledger', () => {
    const recs = structuredClone(starterRecords());
    const sk = recs.find((r) => r.kind === 'skill')!;
    (sk.data as { vfx_id: string | null }).vfx_id = 'FX-777';
    const rep = validateContent(recs, {}, new Set(recs.map((r) => `${r.kind}:${r.id}`)));
    expect(rep.errors.some((e) => e.path === 'vfx_id')).toBe(true);
    (sk.data as { vfx_id: string | null }).vfx_id = 'FX-010';
    expect(validateContent(recs, {}, new Set(recs.map((r) => `${r.kind}:${r.id}`))).errors.some((e) => e.path === 'vfx_id')).toBe(false);
  });
});
