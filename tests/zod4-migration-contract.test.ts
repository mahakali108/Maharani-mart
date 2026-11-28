/**
 * Zod 4 migration contract.
 *
 * Zod 3 could not be kept: `zod < 4.6.6` is affected by GHSA-mrhx-c7xc-m3w5
 * (high) — an unconstrained array schema accumulates one issue object per
 * failing element with no cap, so a single large request can exhaust memory and
 * crash the process. The patched release exists only in Zod 4.
 *
 * Zod 4 is not a drop-in replacement for the way this application uses it, and
 * the three differences that actually broke the build are pinned here so a
 * future downgrade or careless schema edit fails loudly:
 *
 *   1. `z.infer` on a bare `z.ZodTypeAny` is `unknown`, not `any`. Every AI tool
 *      array is declared `AIToolDefinition[]` (the default parameter is
 *      `z.ZodTypeAny`), so handlers lost their parameter types.
 *   2. `z.record()` requires the key schema: `z.record(z.unknown())` no longer
 *      compiles; it is `z.record(z.string(), z.unknown())`.
 *   3. `errorMap` is gone from schema params; the custom message is `error`.
 */
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { AIToolInput, type AIToolDefinition } from '@/lib/ai/types';
import { cartTools } from '@/lib/ai/tools/cart';
import { allBusinessTools } from '@/lib/ai/tools';

describe('Zod version contract', () => {
  it('is on a release that contains the GHSA-mrhx-c7xc-m3w5 fix (>= 4.6.6)', async () => {
    const { version } = (await import('zod/package.json', { with: { type: 'json' } })) as {
      version: string;
    };
    const [major = 0, minor = 0, patch = 0] = version.split('.').map(Number);
    expect(major).toBeGreaterThanOrEqual(4);
    if (major === 4) {
      expect(minor > 6 || (minor === 6 && patch >= 6)).toBe(true);
    }
  });

  it('still exposes the result shapes the app reads', () => {
    const result = z.object({ a: z.string() }).safeParse({ a: 1 });
    expect(result.success).toBe(false);
    if (!result.success) {
      // Every caller formats `issues[0].message`, so issues must stay populated.
      expect(result.error.issues.length).toBeGreaterThan(0);
      expect(typeof result.error.issues[0]?.message).toBe('string');
      // app/api/ai/chat/route.ts serialises `.flatten()` into a 400 body.
      expect(result.error.flatten()).toHaveProperty('fieldErrors');
    }
  });

  it('accepts the corrected z.record(key, value) form', () => {
    const schema = z.record(z.string(), z.unknown());
    expect(schema.safeParse({ any: 'value' }).success).toBe(true);
  });

  it('honours the `error` param for a custom enum message', () => {
    const schema = z.enum(['draft', 'published'], { error: 'Choose draft or published.' });
    const result = schema.safeParse('other');
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error.issues[0]?.message).toBe('Choose draft or published.');
  });
});

describe('AI tool input types survive Zod 4 inference', () => {
  it('keeps each handler’s real parsed input type', () => {
    type BudgetInput = AIToolInput<z.ZodObject<{ budget: z.ZodNumber }>>;
    const budget: BudgetInput = { budget: 5000 };
    // @ts-expect-error — a string budget is not the parsed input of that schema.
    const wrong: BudgetInput = { budget: '5000' };
    expect(budget.budget).toBe(5000);
    expect(wrong).toBeTruthy();
  });

  it('assigns every tool handler to the uniform array element type', () => {
    // This is the compile-time assertion: under Zod 4 the entry below failed to
    // assign before AIToolInput preserved the Zod 3 fallback.
    const definitions: AIToolDefinition[] = [...cartTools, ...allBusinessTools];
    expect(definitions.length).toBeGreaterThan(0);
    for (const tool of definitions) {
      expect(typeof tool.execute).toBe('function');
      expect(tool.inputSchema).toBeDefined();
      // The runtime always feeds a handler the output of its own schema.
      expect(typeof tool.inputSchema.safeParse).toBe('function');
    }
  });

  it('validates a cart request against its declared schema before executing', () => {
    const addToCart = cartTools.find((tool) => tool.name === 'add_to_cart');
    expect(addToCart).toBeDefined();
    const tooMany = Array.from({ length: 101 }, () => ({
      packId: '66666666-6666-4666-8666-666666666666',
      quantity: 1,
    }));
    expect(addToCart!.inputSchema.safeParse({ lines: tooMany }).success).toBe(false);
    expect(addToCart!.inputSchema.safeParse({ lines: [] }).success).toBe(false);
    expect(
      addToCart!.inputSchema.safeParse({
        lines: [{ packId: '66666666-6666-4666-8666-666666666666', quantity: 6 }],
      }).success,
    ).toBe(true);
  });
});
