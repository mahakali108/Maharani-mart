'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { requireSuperAdmin } from '@/lib/admin/control-center/guard';
import { createClient } from '@/lib/supabase/server';
import { HOME_SECTION_KEYS } from '@/lib/storefront/experience';

export interface StorefrontActionResult {
  ok: boolean;
  message: string;
}

const sectionSchema = z.object({
  sectionKey: z.enum(HOME_SECTION_KEYS),
  titleEn: z.string().trim().min(1).max(80),
  titleHi: z.string().trim().min(1).max(120),
  displayOrder: z.coerce.number().int().min(1).max(100),
  isEnabled: z.boolean(),
});

const appearanceSchema = z.object({
  defaultThemeMode: z.enum(['light', 'dark', 'system']),
  defaultLocale: z.enum(['en', 'hi']),
  bilingualEnabled: z.boolean(),
  beautyZoneEnabled: z.boolean(),
  logoAssetPath: z.string().trim().max(300).optional().nullable(),
  splashLightAssetPath: z.string().trim().max(300).optional().nullable(),
  splashDarkAssetPath: z.string().trim().max(300).optional().nullable(),
  splashHeadlineEn: z.string().trim().min(1).max(80),
  splashHeadlineHi: z.string().trim().min(1).max(120),
  splashTaglineEn: z.string().trim().min(1).max(140),
  splashTaglineHi: z.string().trim().min(1).max(180),
});

const translationSchema = z.object({
  translationKey: z
    .string()
    .trim()
    .min(3)
    .max(96)
    .regex(/^[a-zA-Z0-9_]+(\.[a-zA-Z0-9_]+)+$/, 'Key must follow section.field format (e.g. home.heroTitle)'),
  valueEn: z.string().trim().min(1).max(300),
  valueHi: z.string().trim().min(1).max(400),
});

type UntypedRpcFn = (
  fn: string,
  args: Record<string, unknown>,
) => Promise<{ error: { message: string } | null }>;

export async function saveStorefrontSectionAction(
  input: z.input<typeof sectionSchema>,
): Promise<StorefrontActionResult> {
  await requireSuperAdmin();
  const parsed = sectionSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, message: parsed.error.issues[0]?.message ?? 'Invalid section configuration.' };
  }

  const supabase = await createClient();
  const callRpc = supabase.rpc.bind(supabase) as unknown as UntypedRpcFn;
  const { error } = await callRpc('admin_save_storefront_section', {
    p_section_key: parsed.data.sectionKey,
    p_title_en: parsed.data.titleEn,
    p_title_hi: parsed.data.titleHi,
    p_display_order: parsed.data.displayOrder,
    p_is_enabled: parsed.data.isEnabled,
  });

  if (error) {
    return { ok: false, message: error.message };
  }

  revalidatePath('/retailer/home');
  revalidatePath('/admin/storefront');
  return { ok: true, message: 'Homepage section saved and recorded in audit log.' };
}

export async function saveStorefrontAppearanceAction(
  input: z.input<typeof appearanceSchema>,
): Promise<StorefrontActionResult> {
  await requireSuperAdmin();
  const parsed = appearanceSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, message: parsed.error.issues[0]?.message ?? 'Invalid appearance settings.' };
  }

  const supabase = await createClient();
  const callRpc = supabase.rpc.bind(supabase) as unknown as UntypedRpcFn;
  const { error } = await callRpc('admin_save_storefront_appearance', {
    p_default_theme_mode: parsed.data.defaultThemeMode,
    p_default_locale: parsed.data.defaultLocale,
    p_bilingual_enabled: parsed.data.bilingualEnabled,
    p_beauty_zone_enabled: parsed.data.beautyZoneEnabled,
    p_logo_asset_path: parsed.data.logoAssetPath ?? null,
    p_splash_light_asset_path: parsed.data.splashLightAssetPath ?? null,
    p_splash_dark_asset_path: parsed.data.splashDarkAssetPath ?? null,
    p_splash_headline_en: parsed.data.splashHeadlineEn,
    p_splash_headline_hi: parsed.data.splashHeadlineHi,
    p_splash_tagline_en: parsed.data.splashTaglineEn,
    p_splash_tagline_hi: parsed.data.splashTaglineHi,
  });

  if (error) {
    return { ok: false, message: error.message };
  }

  revalidatePath('/retailer/home');
  revalidatePath('/retailer/beauty-zone');
  revalidatePath('/welcome');
  revalidatePath('/admin/storefront');
  return { ok: true, message: 'Appearance, splash, and localization defaults saved.' };
}

export async function upsertStorefrontTranslationAction(
  input: z.input<typeof translationSchema>,
): Promise<StorefrontActionResult> {
  await requireSuperAdmin();
  const parsed = translationSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, message: parsed.error.issues[0]?.message ?? 'Invalid translation entry.' };
  }

  const supabase = await createClient();
  const callRpc = supabase.rpc.bind(supabase) as unknown as UntypedRpcFn;
  const { error } = await callRpc('admin_upsert_storefront_translation', {
    p_translation_key: parsed.data.translationKey,
    p_value_en: parsed.data.valueEn,
    p_value_hi: parsed.data.valueHi,
  });

  if (error) {
    return { ok: false, message: error.message };
  }

  revalidatePath('/retailer/home');
  revalidatePath('/admin/storefront');
  return { ok: true, message: `Saved EN/HI translation for ${parsed.data.translationKey}.` };
}
