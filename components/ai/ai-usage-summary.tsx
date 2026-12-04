import { createClient } from '@/lib/supabase/server';
import { Card, CardHeader, CardTitle } from '@/components/ui/card';
import { getAIConfig } from '@/lib/ai/config';

/**
 * AI cost-control summary for /admin/ai (server-rendered, RLS client).
 * Measured from ai_audit_logs metadata only — no prompts or transcripts.
 * Estimated cost appears only when the owner configured provider prices.
 */
export async function AIUsageSummary() {
  const supabase = (await createClient());
  const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();

  let requests = 0;
  let failures = 0;
  let totalTokens: number | null = null;
  let inputTokens: number | null = null;
  let outputTokens: number | null = null;
  let truncated = false;
  try {
    const { data, error } = await supabase
      .from('ai_audit_logs' as never)
      .select('success, input_tokens, output_tokens, total_tokens')
      .gte('created_at', since)
      .order('created_at', { ascending: false })
      .limit(5000);
    if (!error && Array.isArray(data)) {
      truncated = data.length >= 5000;
      requests = data.length;
      let sum = 0;
      let inSum = 0;
      let outSum = 0;
      let hasTokens = false;
      for (const row of data as Array<{
        success: boolean;
        input_tokens: number | null;
        output_tokens: number | null;
        total_tokens: number | null;
      }>) {
        if (!row.success) failures += 1;
        if (row.total_tokens !== null || row.input_tokens !== null || row.output_tokens !== null) {
          hasTokens = true;
          sum += row.total_tokens ?? (row.input_tokens ?? 0) + (row.output_tokens ?? 0);
          inSum += row.input_tokens ?? 0;
          outSum += row.output_tokens ?? 0;
        }
      }
      if (hasTokens) {
        totalTokens = sum;
        inputTokens = inSum;
        outputTokens = outSum;
      }
    }
  } catch {
    // Summary stays at zero/unavailable.
  }

  let provider: string | null = null;
  let model: string | null = null;
  try {
    const config = getAIConfig();
    provider = config.provider;
    model = config.model;
  } catch {
    provider = null;
    model = null;
  }

  const per1kIn = Number(process.env.AI_COST_PER_1K_INPUT_TOKENS ?? '');
  const per1kOut = Number(process.env.AI_COST_PER_1K_OUTPUT_TOKENS ?? '');
  const currency = process.env.AI_COST_CURRENCY?.trim() || 'units';
  const estimatedCost: number | null =
    Number.isFinite(per1kIn) && per1kIn > 0 && Number.isFinite(per1kOut) && per1kOut > 0 && inputTokens !== null && outputTokens !== null
      ? (inputTokens / 1000) * per1kIn + (outputTokens / 1000) * per1kOut
      : null;

  const errorRate = requests > 0 ? (failures / requests) * 100 : null;

  return (
    <Card className="mb-4">
      <CardHeader>
        <CardTitle>AI Usage & Cost Control (30 days)</CardTitle>
      </CardHeader>
      <dl className="grid gap-2 text-sm text-ink-700 sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <dt className="text-xs uppercase tracking-wide text-ink-500">Requests</dt>
          <dd className="font-medium">{requests.toLocaleString('en-IN')}{truncated ? ' (capped)' : ''}</dd>
        </div>
        <div>
          <dt className="text-xs uppercase tracking-wide text-ink-500">Tokens</dt>
          <dd className="font-medium">{totalTokens === null ? 'Not Available' : totalTokens.toLocaleString('en-IN')}</dd>
        </div>
        <div>
          <dt className="text-xs uppercase tracking-wide text-ink-500">Error rate</dt>
          <dd className="font-medium">{errorRate === null ? 'Not Available' : `${errorRate.toFixed(1)}%`}</dd>
        </div>
        <div>
          <dt className="text-xs uppercase tracking-wide text-ink-500">Estimated cost</dt>
          <dd className="font-medium">
            {estimatedCost === null ? 'Not Available' : `${estimatedCost.toFixed(2)} ${currency}`}
          </dd>
        </div>
        <div>
          <dt className="text-xs uppercase tracking-wide text-ink-500">Provider</dt>
          <dd className="font-medium">{provider ?? 'Not Available'}</dd>
        </div>
        <div>
          <dt className="text-xs uppercase tracking-wide text-ink-500">Model</dt>
          <dd className="font-medium">{model ?? 'Not Available'}</dd>
        </div>
      </dl>
      <p className="mt-2 text-xs text-ink-500">
        Measured from ai_audit_logs metadata (no prompts or transcripts are stored). Estimated cost requires
        AI_COST_PER_1K_INPUT_TOKENS and AI_COST_PER_1K_OUTPUT_TOKENS — ask the Copilot for the full cost report.
        Full usage detail: /admin/system-usage section G.
      </p>
    </Card>
  );
}
