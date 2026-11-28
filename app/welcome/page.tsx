import type { Metadata } from 'next';
import { WelcomeExperience } from '@/components/onboarding/welcome-experience';
import { homeForRole, isSupportedRole } from '@/lib/auth/roles';
import { pageTitle } from '@/lib/brand';
import { loadFooterLinks } from '@/lib/site-content/nav';
import { createClient } from '@/lib/supabase/server';

export const metadata: Metadata = {
  title: pageTitle('Welcome'),
};

async function getOptionalHomeHref(): Promise<string | null> {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return null;
    const { data: profile } = await supabase
      .from('profiles')
      .select('role, is_active')
      .eq('id', user.id)
      .maybeSingle<{ role: string; is_active: boolean }>();
    if (!profile?.is_active || !isSupportedRole(profile.role)) return null;
    return homeForRole(profile.role);
  } catch {
    return null;
  }
}

export default async function WelcomePage() {
  const [continueHref, footerLinks] = await Promise.all([
    getOptionalHomeHref(),
    loadFooterLinks(),
  ]);

  return <WelcomeExperience continueHref={continueHref} footerLinks={footerLinks} />;
}
