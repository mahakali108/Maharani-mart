import 'server-only';

/**
 * Super Admin system-usage report (server-only).
 *
 * Sources, honestly labelled:
 *  - MEASURED: `super_admin_database_usage()` RPC (migration 0117) for
 *    database/storage sizes and auth counts; exact head-count queries for
 *    app tables; `ai_audit_logs` aggregates for AI usage.
 *  - ESTIMATED: growth/day and days-until-limit calculated from measured
 *    snapshots; row counts from pg_class are ANALYZE estimates.
 *  - PROVIDER-REPORTED: only what the provider returns through these
 *    interfaces (nothing is fetched from the Supabase Management API —
 *    no management token is configured in this deployment).
 *  - UNAVAILABLE: bandwidth, API request counts, realtime connections,
 *    edge-function invocations, backups, logs, vector storage and cron
 *    are not exposed to the application database. Each such metric is
 *    returned as `unavailable` with instructions to verify it in the
 *    Supabase dashboard. Limits are read ONLY from owner-configured
 *    environment variables holding the official plan values; when unset,
 *    limit/remaining/percent are null — never guessed.
 *
 * Callers must verify the Super Admin session before calling. This module
 * uses the service-role client internally (server-only) because storage
 * catalog totals and the usage RPC are not browser-accessible.
 */

import { createServiceRoleClient } from '@/lib/supabase/server';
import { getStorageUsageReport } from '@/lib/storage/usage';
import { getAIConfig } from '@/lib/ai/config';
import {
  ALERT_CONFIG_KEY,
  ALERT_STATE_KEY,
  DEFAULT_ALERT_CONFIG,
  estimateDaysUntilLimit,
  evaluateAlerts,
  makeMetric,
  nextAlertState,
  normalizeAlertConfig,
  readQuota,
  shouldAlert,
  unavailableMetric,
  type AlertConfig,
  type AlertState,
  type TriggeredAlert,
  type UsageMetric,
} from './metrics';

export interface LargestTable {
  tableName: string;
  sizeBytes: number;
  rowsEstimate: number;
  lastAnalyze: string | null;
}

export interface StorageBucketRow {
  bucket: string;
  fileCount: number;
  sizeBytes: number;
  truncated?: boolean;
}

export interface LargestFile {
  bucket: string;
  name: string;
  sizeBytes: number;
  updatedAt: string | null;
}

export interface AIUsageSummary {
  requests30d: number;
  requestsTruncated: boolean;
  inputTokens: number | null;
  outputTokens: number | null;
  totalTokens: number | null;
  tokenRowsReported: number;
  failures30d: number;
  errorRatePct: number | null;
  providers: { provider: string; model: string; requests: number }[];
  configuredProvider: string | null;
  configuredModel: string | null;
  estimatedCost: number | null;
  costCurrency: string;
  costNote: string;
  warning: string | null;
}

export interface SystemUsageReport {
  generatedAt: string;
  configured: boolean;
  configNote: string | null;
  metrics: UsageMetric[];
  largestTables: LargestTable[];
  storageByBucket: StorageBucketRow[];
  largestFiles: LargestFile[];
  databaseGrowth: {
    bytesPerDay: number | null;
    daysUntilLimit: number | null;
    snapshotCount: number;
    note: string;
  };
  aiUsage: AIUsageSummary;
  alertConfig: AlertConfig;
  activeAlerts: TriggeredAlert[];
  /** Metrics with no application-visible source, with verification steps. */
  unavailable: { label: string; note: string; verifyHow: string }[];
}

interface RpcUsage {
  generated_at?: string;
  database_size_bytes?: number;
  table_count?: number;
  total_rows_estimate?: number;
  largest_tables?: Array<{
    table_name: string;
    size_bytes: number;
    rows_estimate: number;
    last_analyze?: string | null;
    last_autoanalyze?: string | null;
  }>;
  storage_size_bytes?: number;
  storage_file_count?: number;
  storage_by_bucket?: Array<{ bucket: string; file_count: number; size_bytes: number }>;
  largest_files?: Array<{ bucket: string; name: string; size_bytes: number; updated_at?: string | null }>;
  auth_users_total?: number;
  auth_users_created_30d?: number;
}

const CACHE_TTL_MS = 5 * 60 * 1000;
let cache: { report: SystemUsageReport; expiresAt: number } | null = null;

function serviceClient() {
  try {
    return createServiceRoleClient();
  } catch {
    return null;
  }
}

async function headCount(
  supabase: ReturnType<typeof createServiceRoleClient>,
  table: string,
): Promise<number | null> {
  try {
    const { count, error } = await supabase
      .from(table as never)
      .select('id', { count: 'exact', head: true });
    if (error) return null;
    return count ?? null;
  } catch {
    return null;
  }
}

async function countWhere(
  supabase: ReturnType<typeof createServiceRoleClient>,
  table: string,
  column: string,
  value: unknown,
): Promise<number | null> {
  try {
    const { count, error } = await supabase
      .from(table as never)
      .select('id', { count: 'exact', head: true })
      .eq(column, value as never);
    if (error) return null;
    return count ?? null;
  } catch {
    return null;
  }
}

async function readPlatformSetting(
  supabase: ReturnType<typeof createServiceRoleClient>,
  key: string,
): Promise<unknown> {
  try {
    const { data } = await supabase
      .from('platform_settings' as never)
      .select('value')
      .eq('key', key)
      .maybeSingle<{ value: unknown }>();
    return data?.value ?? null;
  } catch {
    return null;
  }
}

async function writePlatformSetting(
  supabase: ReturnType<typeof createServiceRoleClient>,
  key: string,
  value: unknown,
  description: string,
): Promise<void> {
  try {
    await supabase.from('platform_settings' as never).upsert(
      { key, value: value as never, description } as never,
      { onConflict: 'key' },
    );
  } catch {
    // Alert state/config persistence is best-effort; the dashboard still
    // renders measured metrics without it.
  }
}

export async function getAlertConfig(): Promise<AlertConfig> {
  const supabase = serviceClient();
  if (!supabase) return { ...DEFAULT_ALERT_CONFIG };
  return normalizeAlertConfig(await readPlatformSetting(supabase, ALERT_CONFIG_KEY));
}

async function getAlertState(
  supabase: ReturnType<typeof createServiceRoleClient>,
): Promise<AlertState> {
  const raw = await readPlatformSetting(supabase, ALERT_STATE_KEY);
  if (!raw || typeof raw !== 'object') return {};
  const state: AlertState = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (value && typeof value === 'object') {
      const entry = value as { lastAlertAt?: unknown; threshold?: unknown };
      if (typeof entry.lastAlertAt === 'string' && typeof entry.threshold === 'number') {
        state[key] = { lastAlertAt: entry.lastAlertAt, threshold: entry.threshold };
      }
    }
  }
  return state;
}

function aiCostEstimate(inputTokens: number | null, outputTokens: number | null): {
  cost: number | null;
  currency: string;
  note: string;
} {
  const per1kIn = readQuota(process.env, 'AI_COST_PER_1K_INPUT_TOKENS');
  const per1kOut = readQuota(process.env, 'AI_COST_PER_1K_OUTPUT_TOKENS');
  const currency = process.env.AI_COST_CURRENCY?.trim() || 'units';
  if (per1kIn === null || per1kOut === null || inputTokens === null || outputTokens === null) {
    return {
      cost: null,
      currency,
      note:
        'Estimated AI cost is unavailable: set AI_COST_PER_1K_INPUT_TOKENS and AI_COST_PER_1K_OUTPUT_TOKENS to the configured provider prices to enable an estimate. Token counts above are measured from ai_audit_logs.',
    };
  }
  const cost = (inputTokens / 1000) * per1kIn + (outputTokens / 1000) * per1kOut;
  return {
    cost,
    currency,
    note: `Estimated from measured tokens × owner-configured provider prices (${per1kIn} input / ${per1kOut} output per 1K). Verify against the provider invoice; this is not a provider-reported charge.`,
  };
}

async function gatherAIUsage(
  supabase: ReturnType<typeof createServiceRoleClient> | null,
): Promise<AIUsageSummary> {
  const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
  let requests = 0;
  let truncated = false;
  let inputTokens: number | null = null;
  let outputTokens: number | null = null;
  let totalTokens: number | null = null;
  let tokenRows = 0;
  let failures = 0;
  const byProvider = new Map<string, number>();

  if (supabase) {
    try {
      const { data, error } = await supabase
        .from('ai_audit_logs' as never)
        .select('success, input_tokens, output_tokens, total_tokens, provider, model')
        .gte('created_at', since)
        .order('created_at', { ascending: false })
        .limit(5000);
      if (!error && Array.isArray(data)) {
        truncated = data.length >= 5000;
        requests = data.length;
        let inSum = 0;
        let outSum = 0;
        let totSum = 0;
        let hasTokens = false;
        for (const row of data as Array<{
          success: boolean;
          input_tokens: number | null;
          output_tokens: number | null;
          total_tokens: number | null;
          provider: string | null;
          model: string | null;
        }>) {
          if (!row.success) failures += 1;
          if (row.input_tokens !== null || row.output_tokens !== null || row.total_tokens !== null) {
            tokenRows += 1;
            hasTokens = true;
            inSum += row.input_tokens ?? 0;
            outSum += row.output_tokens ?? 0;
            totSum += row.total_tokens ?? inSum + outSum;
          }
          const key = `${row.provider ?? 'unknown'} / ${row.model ?? 'unknown'}`;
          byProvider.set(key, (byProvider.get(key) ?? 0) + 1);
        }
        if (hasTokens) {
          inputTokens = inSum;
          outputTokens = outSum;
          totalTokens = totSum;
        }
      }
    } catch {
      // AI usage stays at zero/unavailable below.
    }
  }

  let configuredProvider: string | null = null;
  let configuredModel: string | null = null;
  try {
    const config = getAIConfig();
    configuredProvider = config.provider;
    configuredModel = config.model;
  } catch {
    configuredProvider = null;
    configuredModel = null;
  }

  const cost = aiCostEstimate(inputTokens, outputTokens);
  const warningThreshold = readQuota(process.env, 'AI_USAGE_WARNING_TOKENS_30D');
  const warning =
    totalTokens !== null && warningThreshold !== null && totalTokens >= warningThreshold
      ? `AI token usage (${totalTokens.toLocaleString('en-IN')} in 30 days) has reached the configured warning level (${warningThreshold.toLocaleString('en-IN')}). Review prompts and tool rounds before increasing limits.`
      : null;

  return {
    requests30d: requests,
    requestsTruncated: truncated,
    inputTokens,
    outputTokens,
    totalTokens,
    tokenRowsReported: tokenRows,
    failures30d: failures,
    errorRatePct: requests > 0 ? (failures / requests) * 100 : null,
    providers: [...byProvider.entries()].map(([key, count]) => {
      const [provider, model] = key.split(' / ');
      return { provider: provider ?? key, model: model ?? '', requests: count };
    }),
    configuredProvider,
    configuredModel,
    estimatedCost: cost.cost,
    costCurrency: cost.currency,
    costNote: cost.note,
    warning,
  };
}

export async function gatherSystemUsageReport(): Promise<SystemUsageReport> {
  const now = Date.now();
  if (cache && cache.expiresAt > now) return cache.report;

  const generatedAt = new Date().toISOString();
  const env = process.env;
  const supabase = serviceClient();
  const configured = supabase !== null;
  const configNote = configured
    ? null
    : 'SUPABASE_SERVICE_ROLE_KEY is not configured on this deployment, so measured database/storage metrics are unavailable. Set it server-side (never expose it to the browser) to enable this dashboard.';

  const metrics: UsageMetric[] = [];
  const unavailable: SystemUsageReport['unavailable'] = [];
  let largestTables: LargestTable[] = [];
  let storageByBucket: StorageBucketRow[] = [];
  let largestFiles: LargestFile[] = [];
  const databaseGrowth: SystemUsageReport['databaseGrowth'] = {
    bytesPerDay: null,
    daysUntilLimit: null,
    snapshotCount: 0,
    note: 'Growth history is unavailable until measured snapshots exist. Snapshots are recorded automatically when this page is viewed (at most once per hour).',
  };

  // --- RPC measured usage (migration 0117) ---------------------------------
  let rpc: RpcUsage | null = null;
  if (supabase) {
    try {
      const { data, error } = await supabase.rpc('super_admin_database_usage' as never);
      if (!error && data) rpc = data as unknown as RpcUsage;
    } catch {
      rpc = null;
    }
  }

  const dbQuota = readQuota(env, 'SUPABASE_DATABASE_QUOTA_BYTES');
  const storageQuota = readQuota(env, 'SUPABASE_STORAGE_QUOTA_BYTES');
  const bandwidthQuota = readQuota(env, 'SUPABASE_BANDWIDTH_QUOTA_BYTES');
  const apiQuota = readQuota(env, 'SUPABASE_API_REQUEST_QUOTA');
  const realtimeQuota = readQuota(env, 'SUPABASE_REALTIME_CONNECTION_QUOTA');
  const edgeQuota = readQuota(env, 'SUPABASE_EDGE_FUNCTION_INVOCATION_QUOTA');

  // --- Database -------------------------------------------------------------
  if (rpc && typeof rpc.database_size_bytes === 'number') {
    metrics.push(
      makeMetric({
        key: 'database_size',
        label: 'Database size used',
        used: rpc.database_size_bytes,
        limit: dbQuota,
        quality: 'measured',
        unit: 'bytes',
        note: 'Measured with pg_database_size() via super_admin_database_usage().',
        verifyHow: 'Supabase dashboard → Database → Database size, or run SELECT pg_database_size(current_database()).',
      }),
    );
    metrics.push(
      makeMetric({
        key: 'table_count',
        label: 'Table count (public schema)',
        used: rpc.table_count ?? null,
        limit: null,
        quality: 'measured',
        unit: 'count',
        note: 'Count of tables in the public schema.',
      }),
    );
    metrics.push(
      makeMetric({
        key: 'total_rows',
        label: 'Total rows (all public tables)',
        used: rpc.total_rows_estimate ?? null,
        limit: null,
        quality: 'estimated',
        unit: 'count',
        note: 'Estimated from pg_class.reltuples (last ANALYZE). Exact per-table counts are shown in Database Management.',
      }),
    );
    largestTables = (rpc.largest_tables ?? []).map((t) => ({
      tableName: t.table_name,
      sizeBytes: t.size_bytes,
      rowsEstimate: t.rows_estimate,
      lastAnalyze: t.last_analyze ?? t.last_autoanalyze ?? null,
    }));

    // Growth from snapshots.
    if (supabase) {
      try {
        const { data: snapshots } = await supabase
          .from('system_usage_snapshots' as never)
          .select('captured_at, database_size_bytes')
          .order('captured_at', { ascending: false })
          .limit(60);
        const rows = (snapshots ?? []) as Array<{ captured_at: string; database_size_bytes: number | null }>;
        const usable = rows.filter((r) => typeof r.database_size_bytes === 'number');
        databaseGrowth.snapshotCount = usable.length;
        if (usable.length >= 2) {
          const latest = usable[0]!;
          const oldest = usable[usable.length - 1]!;
          const days = (new Date(latest.captured_at).getTime() - new Date(oldest.captured_at).getTime()) / 86400000;
          if (days > 0) {
            const perDay = (latest.database_size_bytes! - oldest.database_size_bytes!) / days;
            databaseGrowth.bytesPerDay = perDay;
            databaseGrowth.daysUntilLimit = estimateDaysUntilLimit(
              rpc.database_size_bytes,
              dbQuota,
              perDay,
            );
            databaseGrowth.note = `Calculated from ${usable.length} measured snapshots over ${days.toFixed(1)} days: (latest − oldest) ÷ days. Days-until-limit additionally requires SUPABASE_DATABASE_QUOTA_BYTES.`;
          }
        }
        // Record a fresh snapshot (throttled to once per hour).
        const lastAt = usable[0] ? new Date(usable[0].captured_at).getTime() : 0;
        if (Date.now() - lastAt > 60 * 60 * 1000) {
          await supabase.from('system_usage_snapshots' as never).insert({
            database_size_bytes: rpc.database_size_bytes,
            storage_size_bytes: rpc.storage_size_bytes ?? null,
            storage_file_count: rpc.storage_file_count ?? null,
            auth_users_total: rpc.auth_users_total ?? null,
            source: 'super_admin_database_usage',
          } as never);
        }
      } catch {
        // Growth stays unavailable; measured size above is unaffected.
      }
    }
  } else {
    metrics.push(
      unavailableMetric({
        key: 'database_size',
        label: 'Database size used',
        unit: 'bytes',
        note: 'Unavailable: the super_admin_database_usage() function (migration 0117) is not installed or the service role is not configured. No size is guessed.',
        verifyHow: 'Supabase dashboard → Database → Database size. To enable in-app measurement, apply migration 0117 (owner approval required) — do not apply it without review.',
      }),
    );
    unavailable.push({
      label: 'Database growth / days until limit',
      note: 'Requires measured snapshots from migration 0117 plus SUPABASE_DATABASE_QUOTA_BYTES.',
      verifyHow: 'Supabase dashboard → Database → Database size history.',
    });
  }

  // --- Storage ---------------------------------------------------------------
  let storageUsed: number | null = null;
  let storageFiles: number | null = null;
  if (rpc && typeof rpc.storage_size_bytes === 'number') {
    storageUsed = rpc.storage_size_bytes;
    storageFiles = rpc.storage_file_count ?? null;
    storageByBucket = (rpc.storage_by_bucket ?? []).map((b) => ({
      bucket: b.bucket,
      fileCount: b.file_count,
      sizeBytes: b.size_bytes,
    }));
    largestFiles = (rpc.largest_files ?? []).map((f) => ({
      bucket: f.bucket,
      name: f.name,
      sizeBytes: f.size_bytes,
      updatedAt: f.updated_at ?? null,
    }));
    metrics.push(
      makeMetric({
        key: 'storage_used',
        label: 'Storage used (all buckets)',
        used: storageUsed,
        limit: storageQuota,
        quality: 'measured',
        unit: 'bytes',
        note: 'Measured from the storage catalog (storage.objects metadata sizes).',
        verifyHow: 'Supabase dashboard → Storage → usage, or Settings → Usage.',
      }),
    );
  } else {
    // Fallback: approximate bucket walk (existing report, capped per bucket).
    try {
      const walk = await getStorageUsageReport();
      if (walk.configured) {
        storageUsed = walk.totalBytes;
        storageFiles = walk.totalFiles;
        storageByBucket = walk.buckets.map((b) => ({
          bucket: b.bucket,
          fileCount: b.fileCount,
          sizeBytes: b.totalBytes,
          truncated: b.truncated,
        }));
        largestFiles = walk.buckets
          .flatMap((b) =>
            b.largestFiles.map((f) => ({
              bucket: b.bucket,
              name: f.name,
              sizeBytes: f.size,
              updatedAt: f.updatedAt,
            })),
          )
          .sort((a, b) => b.sizeBytes - a.sizeBytes)
          .slice(0, 10);
        metrics.push(
          makeMetric({
            key: 'storage_used',
            label: 'Storage used (all buckets)',
            used: storageUsed,
            limit: storageQuota,
            quality: 'estimated',
            unit: 'bytes',
            note: 'Approximate: computed by walking bucket listings (capped per bucket). Apply migration 0117 for catalog-measured totals.',
            verifyHow: 'Supabase dashboard → Storage → usage.',
          }),
        );
      }
    } catch {
      // Storage stays unavailable below.
    }
    if (storageUsed === null) {
      metrics.push(
        unavailableMetric({
          key: 'storage_used',
          label: 'Storage used (all buckets)',
          unit: 'bytes',
          note: 'Unavailable: storage catalog measurement (migration 0117) and the bucket-walk fallback both failed. No size is guessed.',
          verifyHow: 'Supabase dashboard → Storage → usage.',
        }),
      );
    }
  }
  metrics.push(
    makeMetric({
      key: 'storage_files',
      label: 'Number of stored files',
      used: storageFiles,
      limit: null,
      quality: rpc ? 'measured' : 'estimated',
      unit: 'count',
      note: rpc
        ? 'Measured object count from storage.objects.'
        : 'Approximate count from the capped bucket walk; truncated buckets are marked in the bucket table.',
    }),
  );

  // Image vs APK split from the listed files (sample-based estimate).
  const imageRe = /\.(png|jpe?g|webp|svg|gif|avif)$/i;
  const apkRe = /\.apk$/i;
  const listedImage = largestFiles.filter((f) => imageRe.test(f.name)).reduce((s, f) => s + f.sizeBytes, 0);
  const listedApk = largestFiles.filter((f) => apkRe.test(f.name)).reduce((s, f) => s + f.sizeBytes, 0);
  metrics.push(
    makeMetric({
      key: 'storage_images_sample',
      label: 'Image files in largest-files sample',
      used: largestFiles.length ? listedImage : null,
      limit: null,
      quality: 'estimated',
      unit: 'bytes',
      note: 'Sum of image files appearing in the largest-files list only — a sample, not a full inventory. Bucket-wise usage above is the authoritative split (image buckets vs document buckets).',
    }),
  );
  metrics.push(
    makeMetric({
      key: 'storage_apk_sample',
      label: 'APK files in largest-files sample',
      used: largestFiles.length ? listedApk : null,
      limit: null,
      quality: 'estimated',
      unit: 'bytes',
      note: listedApk > 0
        ? 'APK bytes found in the largest-files sample. The app has no APK storage bucket; APKs are distributed via the Android build, not Supabase Storage.'
        : 'No APK files appear in the largest-files sample. The app has no APK storage bucket; APKs are distributed via the Android build, not Supabase Storage.',
    }),
  );

  // --- Bandwidth / API / Realtime (provider-only) ---------------------------
  metrics.push(
    unavailableMetric({
      key: 'bandwidth_egress',
      label: 'Bandwidth / egress used',
      unit: 'bytes',
      note: `Unavailable in-app: egress is metered by Supabase and not exposed to the application database.${bandwidthQuota ? ` Owner-configured quota: ${bandwidthQuota} bytes (remaining cannot be calculated without measured usage).` : ''}`,
      verifyHow: 'Supabase dashboard → Settings → Usage → Bandwidth (egress). Set SUPABASE_BANDWIDTH_QUOTA_BYTES to the official plan limit to enable remaining/percent once usage is entered from the dashboard.',
    }),
  );
  metrics.push(
    unavailableMetric({
      key: 'api_requests',
      label: 'API / REST requests',
      note: `Unavailable in-app: request counts are provider-metered.${apiQuota ? ` Owner-configured quota: ${apiQuota.toLocaleString('en-IN')} requests.` : ''}`,
      verifyHow: 'Supabase dashboard → Settings → Usage → API requests; Supabase dashboard → Logs → API logs for recent request volume.',
    }),
  );
  metrics.push(
    unavailableMetric({
      key: 'realtime_usage',
      label: 'Realtime connections & usage',
      note: `Unavailable in-app: live connection counts are provider-metered.${realtimeQuota ? ` Owner-configured quota: ${realtimeQuota.toLocaleString('en-IN')} connections.` : ''}`,
      verifyHow: 'Supabase dashboard → Realtime → Metrics, and Settings → Usage → Realtime.',
    }),
  );

  // --- Auth -------------------------------------------------------------------
  const profilesTotal = supabase ? await headCount(supabase, 'profiles') : null;
  const profilesActive = supabase ? await countWhere(supabase, 'profiles', 'is_active', true) : null;
  const retailersTotal = supabase ? await headCount(supabase, 'retailers') : null;
  metrics.push(
    makeMetric({
      key: 'auth_users_total',
      label: 'Total registered users (auth)',
      used: rpc?.auth_users_total ?? profilesTotal,
      limit: null,
      quality: rpc ? 'measured' : 'measured',
      unit: 'count',
      note: rpc
        ? 'Measured from auth.users via super_admin_database_usage().'
        : 'Measured from profiles (app account table). auth.users itself is not readable through PostgREST.',
    }),
  );
  metrics.push(
    makeMetric({
      key: 'auth_users_active',
      label: 'Active app accounts',
      used: profilesActive,
      limit: null,
      quality: 'measured',
      unit: 'count',
      note: 'Profiles with is_active = true.',
    }),
  );
  metrics.push(
    makeMetric({
      key: 'auth_users_30d',
      label: 'Users created in last 30 days',
      used: rpc?.auth_users_created_30d ?? null,
      limit: null,
      quality: 'measured',
      unit: 'count',
      note: rpc
        ? 'Measured from auth.users created_at.'
        : 'Unavailable without migration 0117 (auth.users is not PostgREST-readable).',
    }),
  );
  metrics.push(
    makeMetric({
      key: 'retailer_accounts',
      label: 'Retailer accounts',
      used: retailersTotal,
      limit: null,
      quality: 'measured',
      unit: 'count',
      note: 'Measured from the retailers table.',
    }),
  );
  metrics.push(
    unavailableMetric({
      key: 'auth_monthly_active',
      label: 'Monthly active users',
      note: 'Unavailable: the application does not record login events, so MAU cannot be measured honestly.',
      verifyHow: 'Supabase dashboard → Authentication → Users (last sign-in per user), or Settings → Usage → Auth.',
    }),
  );
  metrics.push(
    unavailableMetric({
      key: 'auth_requests',
      label: 'Authentication requests',
      note: 'Unavailable: GoTrue request volume is provider-metered and not stored in the app database.',
      verifyHow: 'Supabase dashboard → Settings → Usage → Auth, and Logs → Auth logs.',
    }),
  );
  metrics.push(
    unavailableMetric({
      key: 'otp_requests',
      label: 'OTP requests',
      note: 'Unavailable: OTP send/verify events are not stored in the app database (notification_logs records delivery attempts, not auth OTPs).',
      verifyHow: 'Supabase dashboard → Logs → Auth logs (filter for OTP events).',
    }),
  );
  metrics.push(
    unavailableMetric({
      key: 'failed_logins',
      label: 'Failed login attempts',
      note: 'Unavailable: failed sign-in attempts are not recorded in the app database.',
      verifyHow: 'Supabase dashboard → Logs → Auth logs (filter for failed sign-ins).',
    }),
  );

  // --- Edge functions / compute / scheduled jobs ------------------------------
  metrics.push(
    unavailableMetric({
      key: 'edge_invocations',
      label: 'Edge Function invocations',
      note: `Unavailable in-app: invocations are provider-metered.${edgeQuota ? ` Owner-configured quota: ${edgeQuota.toLocaleString('en-IN')} invocations.` : ''}`,
      verifyHow: 'Supabase dashboard → Edge Functions → each function → Metrics; Settings → Usage → Edge Functions.',
    }),
  );
  metrics.push(
    unavailableMetric({
      key: 'edge_errors',
      label: 'Edge Function errors',
      note: 'Unavailable in-app: function error counts are provider-metered.',
      verifyHow: 'Supabase dashboard → Edge Functions → Metrics / Logs.',
    }),
  );
  metrics.push(
    unavailableMetric({
      key: 'compute_cpu',
      label: 'CPU / compute usage',
      note: 'Unavailable in-app: compute is provider-metered and not exposed to the application database.',
      verifyHow: 'Supabase dashboard → Settings → Usage → Compute.',
    }),
  );
  metrics.push(
    unavailableMetric({
      key: 'scheduled_jobs',
      label: 'Scheduled jobs (Supabase cron)',
      note: 'Unavailable in-app: pg_cron jobs are not readable through PostgREST. App-level scheduled work runs via Vercel Cron (/api/cron/*) — see the Data Retention page for cleanup schedules.',
      verifyHow: 'Supabase dashboard → Database → Cron (pg_cron), and Vercel dashboard → Cron Jobs for app schedules.',
    }),
  );

  // --- Other Supabase resources ------------------------------------------------
  metrics.push(
    unavailableMetric({
      key: 'backups',
      label: 'Database backups',
      note: 'Unavailable in-app: backup status is provider-managed and not exposed to the application database. The app never claims a backup exists unless the provider reports it.',
      verifyHow: 'Supabase dashboard → Database → Backups (daily backups / PITR status and restore points).',
    }),
  );
  metrics.push(
    unavailableMetric({
      key: 'logs_retention',
      label: 'Logs & log retention',
      note: 'Unavailable in-app: log volume and retention are provider-managed.',
      verifyHow: 'Supabase dashboard → Logs, and Settings → Usage → Log retention.',
    }),
  );
  metrics.push(
    unavailableMetric({
      key: 'vector_storage',
      label: 'Vector storage (pgvector)',
      note: 'Unavailable in-app: vector usage is not measured by the app. Enable only if pgvector tables are in use.',
      verifyHow: 'Supabase dashboard → Database → Extensions (pgvector), and Settings → Usage.',
    }),
  );
  metrics.push(
    unavailableMetric({
      key: 'queues',
      label: 'Queues (pgmq / background jobs)',
      note: 'Unavailable in-app: queue depth is not exposed through PostgREST.',
      verifyHow: 'Supabase dashboard → Database → Queues (if pgmq is enabled).',
    }),
  );

  // --- AI usage -----------------------------------------------------------------
  const aiUsage = await gatherAIUsage(supabase);
  metrics.push(
    makeMetric({
      key: 'ai_requests_30d',
      label: 'AI requests (30 days)',
      used: aiUsage.requests30d,
      limit: null,
      quality: 'measured',
      unit: 'count',
      note: aiUsage.requestsTruncated
        ? 'Measured from ai_audit_logs (capped at the 5,000 most recent rows — older requests are not counted).'
        : 'Measured from ai_audit_logs (chat + tool events, 30 days).',
    }),
  );
  metrics.push(
    makeMetric({
      key: 'ai_tokens_30d',
      label: 'AI tokens (30 days)',
      used: aiUsage.totalTokens,
      limit: readQuota(env, 'AI_USAGE_WARNING_TOKENS_30D'),
      quality: 'measured',
      unit: 'tokens',
      note:
        aiUsage.totalTokens !== null
          ? `Measured from provider-reported token fields on ${aiUsage.tokenRowsReported} audited request(s). Requests without token reporting are excluded, never estimated.`
          : 'Unavailable: the provider did not report token counts for audited requests in this period.',
    }),
  );
  metrics.push(
    makeMetric({
      key: 'ai_error_rate_30d',
      label: 'AI error rate (30 days)',
      used: aiUsage.errorRatePct,
      limit: null,
      quality: 'estimated',
      unit: 'percent',
      note: 'Calculated as failed audited requests ÷ total audited requests (30 days).',
    }),
  );
  metrics.push(
    makeMetric({
      key: 'ai_estimated_cost_30d',
      label: 'Estimated AI cost (30 days)',
      used: aiUsage.estimatedCost,
      limit: null,
      quality: 'estimated',
      unit: 'currency',
      note: aiUsage.costNote,
    }),
  );

  // --- Alerts ---------------------------------------------------------------------
  const alertConfig = await getAlertConfig();
  const activeAlerts = evaluateAlerts(metrics, alertConfig);

  const report: SystemUsageReport = {
    generatedAt,
    configured,
    configNote,
    metrics,
    largestTables,
    storageByBucket,
    largestFiles,
    databaseGrowth,
    aiUsage,
    alertConfig,
    activeAlerts,
    unavailable: unavailable.map((u) => ({ ...u })),
  };

  cache = { report, expiresAt: now + CACHE_TTL_MS };
  return report;
}

/**
 * Evaluate alerts and create de-duplicated in-app notifications for every
 * active Super Admin. Called when the System Usage page is viewed; the
 * cooldown + threshold-escalation rules in metrics.ts prevent spam.
 * Returns the alerts that were actually notified.
 */
export async function evaluateAndNotifyUsageAlerts(
  report: SystemUsageReport,
): Promise<TriggeredAlert[]> {
  const supabase = serviceClient();
  if (!supabase || !report.alertConfig.enabled || report.activeAlerts.length === 0) return [];

  const now = new Date();
  const state = await getAlertState(supabase);
  const toNotify = report.activeAlerts.filter((alert) =>
    shouldAlert(state, alert, now, report.alertConfig.cooldownHours),
  );
  if (toNotify.length === 0) return [];

  const { data: admins } = await supabase
    .from('profiles' as never)
    .select('id')
    .eq('role', 'super_admin')
    .eq('is_active', true);
  const adminIds = ((admins ?? []) as Array<{ id: string }>).map((a) => a.id);
  if (adminIds.length === 0) return [];

  for (const alert of toNotify) {
    const title = `System usage alert: ${alert.metricLabel} at ${alert.percent.toFixed(1)}%`;
    const body = `${alert.metricLabel} has reached ${alert.percent.toFixed(1)}% of its configured limit (threshold ${alert.threshold}%). Review /admin/system-usage. No plan was upgraded automatically.`;
    for (const recipientId of adminIds) {
      try {
        await supabase.from('notifications' as never).insert({
          recipient_id: recipientId,
          title,
          body,
          link_url: '/admin/system-usage',
        } as never);
      } catch {
        // One failed insert must not block the remaining alerts.
      }
    }
  }

  await writePlatformSetting(
    supabase,
    ALERT_STATE_KEY,
    nextAlertState(state, toNotify, now),
    'De-duplication state for system-usage alerts (metric -> last alert time/threshold).',
  );
  return toNotify;
}

/** Invalidate the in-memory cache (used after alert-config changes). */
export function invalidateSystemUsageCache(): void {
  cache = null;
}
