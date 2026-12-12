import { readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SCHEMA_VERSION } from '../src/release.ts';

describe('release manifest', () => {
  it('schema version matches the newest migration', () => {
    const newest = readdirSync('supabase/migrations').filter((f) => f.endsWith('.sql')).sort().pop()!;
    expect(newest.split('_')[0]).toBe(SCHEMA_VERSION);
  });
});
