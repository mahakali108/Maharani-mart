# Media and file storage — audit and plan (no migration performed)

Database storage ≠ file storage. Moving business rows to Neon does **not** move
images, proofs or APK artifacts, and nothing in this branch moves them.

## What exists today

| Bucket / media | Content | Public? | Referenced from |
| --- | --- | --- | --- |
| `product-images` | Product photography | Public read | `products`, `product_images`, `product_packs.image_url`, `product_pack_images` |
| `category-images` | Category tiles | Public read | `categories.image_url` |
| `brand-images` / logos | Brand artwork | Public read | `brands.logo_url`, `brands.cover_url` |
| banner buckets | Homepage banners (`artwork`, drafts, variants) | Public read (published) / private drafts | `banners`, `banner_*` |
| `retailer-documents` | KYC / GST evidence for retailer approval | **Private** | `retailer_documents` |
| delivery proof buckets | Payment/delivery proof images | **Private** | `payment_collections.proof_url`, `order_deliveries` |
| compliance evidence buckets | Supplier/compliance documents | **Private** | `supplier_documents`, `product_compliance_evidence` |
| `app-releases` | Android APK artifacts | Private download via signed URL | `app_releases`, `app_release_uploads` |
| avatars | Profile images | Public read | `profiles.avatar_url` |

(Exact bucket names are asserted by `tests/media-bucket.test.ts` and
`tests/product-media-safety.test.ts` in the existing suite; this document does not
restate them where the tests already own that truth.)

## Decision for this change set

**Do not move media.** Reasons:

1. Neon is a database, not an object store. Images belong in object storage.
2. Public URLs currently embedded in `next.config.mjs` (`*.supabase.co`) and in
   stored rows would break if storage moved.
3. Private documents (KYC, proofs, compliance evidence) have RLS-backed access
   rules that are not reproducible by simply changing a host.

So the Neon schema stores **metadata only**: `image_url` / `logo_url` /
`proof_url` text columns keep pointing at the existing Supabase Storage objects.
`business.product_images` and `business.product_pack_images` copy the same rows
the Supabase tables hold.

## If a media migration is later approved

Recommended shape (not implemented):

1. **Inventory** every stored object per bucket (`storage.objects`), compare with
   the URL columns referenced by business rows; report orphans and dead links.
2. **Choose a host** appropriate to the access class: public CDN/object storage
   for catalogue imagery; private, signed-URL object storage for KYC, proofs and
   compliance evidence.
3. **Copy objects first**, keeping the original paths, and verify checksums.
4. **Dual-write URLs** for a window: new uploads go to both, reads prefer the new
   host with a fallback to Supabase.
5. **Keep `next.config.mjs` `remotePatterns`** for both hosts during the window.
6. **Never make a private bucket public** to simplify the move: KYC documents,
   payment proofs and compliance evidence must stay access-controlled, and the
   public image host must not be able to serve them.
7. **Delete nothing** until the owner has signed off and a backup exists.

## Related risks recorded

* `payment_collections.proof_url` and delivery proofs are evidence: losing them
  loses audit capability. Copy them, do not "regenerate" them.
* Product images are referenced by multiple rows (product, pack, gallery). A URL
  rewrite must be transactional per product, not global find-and-replace.
* `app_releases` artifacts are large; they are classified **C (external service)**
  in `neon/data-migration/plan.json` and are explicitly out of scope.
