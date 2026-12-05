import { MaharaniAIChat } from '@/components/ai/maharani-ai-chat';
import { requireUser } from '@/lib/auth/session';

export default async function RetailerAIPage() {
  await requireUser();
  return <MaharaniAIChat surface="retailer" title="Ask Maharani" subtitle="Your shopping assistant. Ask about products, pricing, orders and coins. Verify the details before placing your order." quickActions={[
    { label: 'Search Products', prompt: 'Mujhe products search karne hain.' },
    { label: 'Best Deals', prompt: 'Mere liye current eligible best deals dikhao.' },
    { label: 'My Reorder', prompt: 'Mere purchase history se reorder suggestions do.' },
    { label: 'My Orders', prompt: 'Mere recent orders dikhao.' },
    { label: 'My Cart', prompt: 'Mera current cart aur order total dikhao.' },
    { label: 'Best Schemes', prompt: 'Mere liye eligible active schemes kaunsi hain?' },
    { label: 'My Coins', prompt: 'Mere paas kitne coins hain?' },
  ]} />;
}
