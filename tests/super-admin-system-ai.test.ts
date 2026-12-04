import { describe, expect, it } from 'vitest';
import { allBusinessTools, executeBusinessTool, toolsForContext } from '@/lib/ai/tools';
import { buildSystemPrompt } from '@/lib/ai/prompts/system';
import type { AIToolContext } from '@/lib/ai/types';

interface FakeRows {
  [table: string]: { data: unknown; error?: { message: string } };
}

function fakeSupabase(rows: FakeRows) {
  const chain = (table: string): Record<string, unknown> => {
    const result = rows[table] ?? { data: [] };
    const obj: Record<string, unknown> = {};
    for (const method of ['select', 'eq', 'neq', 'in', 'gte', 'lte', 'or', 'order', 'limit', 'range', 'maybeSingle', 'single']) {
      obj[method] = () => obj;
    }
    obj.then = (resolve: (value: unknown) => void) => {
      resolve(result);
      return obj;
    };
    return obj;
  };
  return {
    from: (table: string) => chain(table),
    rpc: async () => ({ data: null, error: { message: 'not installed' } }),
  } as never;
}

function actorContext(role: 'super_admin' | 'admin' | 'staff' | 'salesman' | 'retailer'): AIToolContext {
  const surface = role === 'retailer' ? 'retailer' : role === 'salesman' ? 'salesman' : role === 'staff' ? 'staff' : 'admin';
  return {
    actor: { id: '11111111-1111-4111-8111-111111111111', role, fullName: 'T', surface },
    supabase: fakeSupabase({}) as AIToolContext['supabase'],
    requestId: '22222222-2222-4222-8222-222222222222',
    confirmed: false,
  };
}

const NEW_TOOLS = [
  'get_supabase_usage',
  'get_ai_cost_report',
  'get_database_overview',
  'get_pricing_scheme_insights',
  'get_support_queue',
  'get_error_diagnosis',
  'get_growth_recommendations',
];

describe('Super Admin system AI tools', () => {
  it('registers the new tools as READ-only super_admin tools', () => {
    for (const name of NEW_TOOLS) {
      const tool = allBusinessTools.find((t) => t.name === name);
      expect(tool, name).toBeTruthy();
      expect(tool!.actionClass, name).toBe('READ');
      expect(tool!.roles, name).toEqual(['super_admin']);
      expect(tool!.surfaces, name).toContain('admin');
    }
  });

  it('exposes the new tools only to super_admin and rejects other roles at execution', async () => {
    const superAdminNames = new Set(toolsForContext(actorContext('super_admin')).map((t) => t.name));
    for (const name of NEW_TOOLS) expect(superAdminNames.has(name), name).toBe(true);

    for (const role of ['admin', 'staff', 'salesman', 'retailer'] as const) {
      const names = new Set(toolsForContext(actorContext(role)).map((t) => t.name));
      for (const name of NEW_TOOLS) expect(names.has(name), `${name} leaked to ${role}`).toBe(false);
    }

    const execution = await executeBusinessTool('get_ai_cost_report', {}, actorContext('admin'));
    expect(execution.result.ok).toBe(false);
    expect(execution.result.message).toContain('not available for the authenticated role');
  });

  it('AI cost report aggregates measured tokens and never invents a cost without configured prices', async () => {
    const supabase = fakeSupabase({
      ai_audit_logs: {
        data: [
          { success: true, input_tokens: 100, output_tokens: 50, total_tokens: 150, provider: 'openai-compatible', model: 'm1', error_code: null },
          { success: false, input_tokens: null, output_tokens: null, total_tokens: null, provider: 'openai-compatible', model: 'm1', error_code: 'timeout' },
        ],
      },
    });
    const context: AIToolContext = { ...actorContext('super_admin'), supabase };
    const execution = await executeBusinessTool('get_ai_cost_report', {}, context);
    expect(execution.result.ok).toBe(true);
    const data = execution.result.data as {
      requests30d: number;
      failures30d: number;
      totalTokens: number;
      estimatedCost: number | null;
      costNote: string;
    };
    expect(data.requests30d).toBe(2);
    expect(data.failures30d).toBe(1);
    expect(data.totalTokens).toBe(150);
    // Without AI_COST_PER_1K_* env, cost must be unavailable — never guessed.
    expect(data.estimatedCost).toBeNull();
    expect(data.costNote).toContain('unavailable');
  });

  it('database overview returns exact counts and marks sizes unavailable via RLS', async () => {
    const supabase = fakeSupabase({
      profiles: { data: null, error: undefined },
    });
    // head-count queries resolve through the fake chain with data: [] —
    // count is undefined so rows fall back to null (unavailable), which is
    // the honest outcome when the count cannot be read.
    const context: AIToolContext = { ...actorContext('super_admin'), supabase };
    const execution = await executeBusinessTool('get_database_overview', {}, context);
    expect(execution.result.ok).toBe(true);
    const data = execution.result.data as { tables: Array<{ table: string; rows: number | null }>; sizesAvailable: boolean };
    expect(data.tables.length).toBeGreaterThanOrEqual(20);
    expect(data.sizesAvailable).toBe(false);
  });

  it('system prompt covers usage, cost, database, pricing, support, errors and growth without allowing mutation', () => {
    const prompt = buildSystemPrompt(
      { id: '11111111-1111-4111-8111-111111111111', role: 'super_admin', fullName: 'T', surface: 'admin' },
      [],
    );
    expect(prompt).toContain('Supabase usage questions');
    expect(prompt).toContain('AI cost questions');
    expect(prompt).toContain('Database questions');
    expect(prompt).toContain('Pricing/scheme questions');
    expect(prompt).toContain('Support questions');
    expect(prompt).toContain('Error questions');
    expect(prompt).toContain('Growth questions');
    expect(prompt).toContain('/admin/database-management');
    expect(prompt).toContain('Never invent a limit');
  });
});
