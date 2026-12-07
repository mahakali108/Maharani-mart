import { notFound } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { throwIfReadFailed } from '@/lib/supabase/read-guard';
import { requireUser } from '@/lib/auth/session';
import { Card, CardHeader, CardTitle } from '@/components/ui/card';
import { CategoryEditForm } from '@/components/admin/category-edit-form';
import { CategoryComplianceScopeForm } from '@/components/admin/category-compliance-scope-form';
import { CATEGORY_SCOPE_HINTS, type CategoryScopeDecision } from '@/lib/compliance/catalog-compliance';

interface CategoryDetail {
  id: string;
  name: string;
  parent_id: string | null;
  image_url: string | null;
  compliance_scope: string | null;
  compliance_scope_reason: string | null;
  is_active: boolean;
}

export default async function EditCategoryPage({ params: paramsPromise }: { params: Promise<{ id: string }> }) {
  const params = await paramsPromise;
  const supabase = (await createClient());
  const viewer = await requireUser();

  const [{ data: category, error: categoryError }, { data: categoryData }] = await Promise.all([
    supabase
      .from('categories')
      .select('id, name, parent_id, image_url, compliance_scope, compliance_scope_reason, is_active')
      .eq('id', params.id)
      .single<CategoryDetail>(),
    supabase.from('categories').select('id, name').order('name'),
  ]);

  throwIfReadFailed(categoryError, 'Category');
  if (!category) notFound();

  const currentScope = (category!.compliance_scope ?? 'unapproved') as CategoryScopeDecision;
  const scopeHint = CATEGORY_SCOPE_HINTS[currentScope] ?? CATEGORY_SCOPE_HINTS.unapproved;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-ink-950">Edit category</h1>
        <p className="mt-1 text-sm text-ink-500">{category!.name}</p>
      </div>
      <Card>
        <CardHeader>
          <CardTitle>Category details</CardTitle>
        </CardHeader>
        <CategoryEditForm
          categoryId={category!.id}
          name={category!.name}
          parentId={category!.parent_id}
          categories={categoryData ?? []}
          imageUrl={category!.image_url}
        />
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Compliance classification</CardTitle>
        </CardHeader>
        <div className="space-y-3 p-1">
          <p className="text-sm text-ink-600">
            A category name is not a legal classification. This value decides whether products may exist in
            the category at all; the 0086 database trigger accepts a change only from a Super Admin with a
            recorded reason.
          </p>
          <p className="rounded-xl border border-ink-200 bg-ink-50 px-3 py-2 text-xs text-ink-700">
            <span className="font-semibold text-ink-900">Current: </span>
            {scopeHint}
          </p>
          {viewer.role === 'super_admin' ? (
            <CategoryComplianceScopeForm
              categoryId={category!.id}
              currentScope={category!.compliance_scope}
              currentReason={category!.compliance_scope_reason}
            />
          ) : (
            <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
              Only a Super Admin can change this classification. Ask the Super Admin to classify this
              category before adding products to it.
            </p>
          )}
        </div>
      </Card>
    </div>
  );
}
