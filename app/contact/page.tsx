import type { Metadata } from 'next';
import { ManagedPublicPage, managedMetadata } from '@/components/legal/managed-page';

/**
 * Contact and support. Business name, address, phone, email, grievance officer
 * and support wording are published content managed in Super Admin → Website
 * content, so no contact detail is hardcoded in the application.
 *
 * The platform-role disclosure is rendered by `ManagedPublicPage` for this slug
 * because it is a structural fact of the business model rather than editable
 * copy: it states who operates the platform, that each product is sold by the
 * independent seller named against it, and that the platform collects no
 * payment. It is the natural place for a reader to
 * check "who am I actually dealing with?".
 */
export const dynamic = 'force-dynamic';
export function generateMetadata(): Promise<Metadata> {
  return managedMetadata('contact', 'Contact and support');
}

export default function ContactPage() {
  return <ManagedPublicPage slug="contact" />;
}
