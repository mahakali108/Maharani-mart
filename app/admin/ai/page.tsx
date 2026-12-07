import { MaharaniAIChat } from '@/components/ai/maharani-ai-chat';
import { AIUsageSummary } from '@/components/ai/ai-usage-summary';
import { requirePagePermission } from '@/lib/admin/guard';

export default async function AdminAIPage() {
  const user = await requirePagePermission('reports.view.all');
  return (
    <>
      {user.role === 'super_admin' ? <AIUsageSummary /> : null}
      <MaharaniAIChat surface="admin" title="✨ Maharani Business Copilot" subtitle="Authorized operational intelligence across products, orders, sales and inventory—grounded in current business data." quickActions={[
    { label: 'Sales Summary', prompt: 'Last 30 days sales summary do.' },
    { label: 'Top Products', prompt: 'Last 30 days ke top products dikhao.' },
    { label: 'Slow Products', prompt: 'Last 30 days ke slow-moving sold products dikhao.' },
    { label: 'Low Stock', prompt: 'Low stock aur out-of-stock products dikhao.' },
    { label: 'Expiring Stock', prompt: 'Agle 30 din mein expiring batches dikhao.' },
    { label: 'Inventory Health', prompt: 'Current inventory health aur stock valuation summary do.' },
    { label: 'Pending Orders', prompt: 'Pending orders ka summary do.' },
    { label: 'Reorder Stock', prompt: 'Configured thresholds ke basis par inventory reorder recommendations do.' },
    { label: 'Demand Forecast', prompt: 'Last 60 days ke data se demand forecast banao, rising demand aur stock-out risk highlights karke.' },
    { label: 'Stock-out Risk', prompt: 'Kaunse products next 7 days mein khatam ho sakte hain? Demand forecast se batao.' },
    { label: 'Inventory Risk', prompt: 'Abhi ka complete inventory risk report do — stock-out, overstock, dead-stock aur expiry risk.' },
    { label: 'Retailer Approvals', prompt: 'Retailer approval queue dikhao — kitne pending hain, kitne overdue hain, aur sabse purane applications kaunse hain?' },
    { label: 'Category Prices', prompt: 'General, Silver aur Gold retailer category prices compare karo aur koi ordering violation batао.' },
    { label: 'Catalogue Classifications', prompt: 'Kaunsi categories abhi tak Cosmetics ya FMCG classify nahi hui hain? Unclassified categories aur unke product counts dikhao, taaki Super Admin unhe classify kar sake.' },
    { label: 'Supabase Usage', prompt: 'Explain my Supabase and database usage: what is measured, what is not available, and how do I verify it?' },
    { label: 'AI Cost', prompt: 'Show my AI usage and estimated cost for the last 30 days, with error rate and configured model.' },
    { label: 'Database Overview', prompt: 'Show the database overview: key tables, exact row counts, and which records are protected from deletion.' },
    { label: 'Pricing & Schemes', prompt: 'Analyze my pricing and schemes from real data: discount totals, coupon usage, unpriced packs, and suggestions.' },
    { label: 'Support Queue', prompt: 'Show the customer support queue: open tickets by status and the oldest tickets.' },
    { label: 'Error Diagnosis', prompt: 'Diagnose recent errors: AI failures and failed notifications in the last 7 days, with likely causes.' },
    { label: 'Growth Plan', prompt: 'Give me business growth recommendations based on last 30 days vs previous 30 days sales, retailers and stock.' },
      ]} />
    </>
  );
}
