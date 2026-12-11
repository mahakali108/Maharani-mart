/**
 * Complete Supabase database types — Phase 2.
 * Covers all 27 tables defined across:
 *   supabase/migrations/0001_init.sql
 *   supabase/migrations/0002_auth_trigger.sql
 *   supabase/migrations/0003_storage_buckets.sql
 *   supabase/migrations/0004_product_packs.sql
 *
 * Once things stabilize further, this can be replaced with the CLI-generated
 * equivalent:
 *   npx supabase gen types typescript --project-id <ref> > types/database.types.ts
 */

export type UserRoleEnum =
  | 'super_admin'
  | 'admin'
  | 'staff'
  | 'salesman'
  | 'business_admin'
  | 'chartered_accountant'
  | 'retailer';
export type RetailerStatusEnum = 'pending_approval' | 'active' | 'suspended';
export type NotificationChannelEnum = 'whatsapp' | 'sms' | 'push' | 'in_app';
export type NotificationStatusEnum = 'queued' | 'sent' | 'delivered' | 'failed';
export type OrderStatusEnum =
  | 'pending' | 'confirmed' | 'processing' | 'packed' | 'dispatched' | 'delivered' | 'cancelled' | 'returned';
export type StockMovementTypeEnum =
  | 'inward' | 'outward' | 'damage' | 'return' | 'transfer' | 'adjustment'
  // Added by 0017_inventory_batches_fefo_grn.sql:
  | 'opening_stock' | 'grn_receipt' | 'sale' | 'sale_reservation' | 'sale_release'
  | 'expiry' | 'stock_adjustment' | 'transfer_out' | 'transfer_in' | 'manual_correction';
export type ReturnStatusEnum = 'requested' | 'approved' | 'rejected' | 'completed';
export type PriceScopeEnum = 'base' | 'area' | 'retailer' | 'scheme' | 'festival';
export type VisitStatusEnum = 'planned' | 'checked_in' | 'checked_out' | 'skipped';
// Added by 0020_super_admin_control_center.sql:
export type AccessStatusEnum = 'active' | 'expiring_soon' | 'expired' | 'suspended' | 'unlimited';
export type FeatureTargetTypeEnum = 'global' | 'role' | 'user';
export type MaintenanceScopeEnum = 'entire_platform' | 'retailer' | 'salesman' | 'admin' | 'staff' | 'warehouse';
// Added by 0051_coupon_system.sql:
export type CouponDiscountTypeEnum = 'percentage' | 'fixed';

export interface Database {
  public: {
    Tables: {
      storefront_brand_versions: {
        Row: { id: number; stage: 'draft' | 'published'; operation: 'draft' | 'publish' | 'restore'; display_name: string; tagline: string; source_id: number | null; actor: string; created_at: string };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      profiles: {
        Row: {
          id: string;
          role: UserRoleEnum;
          full_name: string;
          phone: string;
          avatar_url: string | null;
          is_active: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id: string;
          role?: UserRoleEnum;
          full_name: string;
          phone: string;
          avatar_url?: string | null;
          is_active?: boolean;
        };
        Update: Partial<Database['public']['Tables']['profiles']['Insert']>;
        Relationships: [];
      };

      areas: {
        Row: {
          id: string;
          name: string;
          district: string;
          is_active: boolean;
          created_at: string;
        };
        Insert: {
          id?: string;
          name: string;
          district?: string;
          is_active?: boolean;
        };
        Update: Partial<Database['public']['Tables']['areas']['Insert']>;
        Relationships: [];
      };

      warehouses: {
        Row: {
          id: string;
          name: string;
          area_id: string | null;
          address: string | null;
          is_active: boolean;
          created_at: string;
        };
        Insert: {
          id?: string;
          name: string;
          area_id?: string | null;
          address?: string | null;
          is_active?: boolean;
        };
        Update: Partial<Database['public']['Tables']['warehouses']['Insert']>;
        Relationships: [
          {
            foreignKeyName: 'warehouses_area_id_fkey';
            columns: ['area_id'];
            isOneToOne: false;
            referencedRelation: 'areas';
            referencedColumns: ['id'];
          }
        ];
      };

      retailers: {
        Row: {
          id: string;
          shop_name: string;
          gstin: string | null;
          area_id: string;
          address: string | null;
          credit_limit: number;
          outstanding_balance: number;
          status: RetailerStatusEnum;
          approved_by: string | null;
          approved_at: string | null;
          assigned_salesman_id: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id: string;
          shop_name: string;
          gstin?: string | null;
          area_id: string;
          address?: string | null;
          credit_limit?: number;
          status?: RetailerStatusEnum;
          approved_by?: string | null;
          approved_at?: string | null;
          assigned_salesman_id?: string | null;
        };
        Update: Partial<Database['public']['Tables']['retailers']['Insert']>;
        Relationships: [
          {
            foreignKeyName: 'retailers_area_id_fkey';
            columns: ['area_id'];
            isOneToOne: false;
            referencedRelation: 'areas';
            referencedColumns: ['id'];
          }
        ];
      };
      retailer_documents: {
        Row: {
          id: string;
          retailer_id: string;
          doc_type: string;
          file_url: string;
          file_name: string;
          uploaded_by: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          retailer_id: string;
          doc_type: string;
          file_url: string;
          file_name: string;
          uploaded_by?: string | null;
        };
        Update: Partial<Database['public']['Tables']['retailer_documents']['Insert']>;
        Relationships: [
          {
            foreignKeyName: 'retailer_documents_retailer_id_fkey';
            columns: ['retailer_id'];
            isOneToOne: false;
            referencedRelation: 'retailers';
            referencedColumns: ['id'];
          }
        ];
      };

      staff_assignments: {
        Row: {
          id: string;
          staff_id: string;
          area_id: string | null;
          warehouse_id: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          staff_id: string;
          area_id?: string | null;
          warehouse_id?: string | null;
        };
        Update: Partial<Database['public']['Tables']['staff_assignments']['Insert']>;
        Relationships: [
          {
            foreignKeyName: 'staff_assignments_area_id_fkey';
            columns: ['area_id'];
            isOneToOne: false;
            referencedRelation: 'areas';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'staff_assignments_warehouse_id_fkey';
            columns: ['warehouse_id'];
            isOneToOne: false;
            referencedRelation: 'warehouses';
            referencedColumns: ['id'];
          }
        ];
      };

      brands: {
        Row: {
          id: string;
          name: string;
          logo_url: string | null;
          is_active: boolean;
          created_at: string;
        };
        Insert: {
          id?: string;
          name: string;
          logo_url?: string | null;
          is_active?: boolean;
        };
        Update: Partial<Database['public']['Tables']['brands']['Insert']>;
        Relationships: [];
      };

      categories: {
        Row: {
          id: string;
          name: string;
          parent_id: string | null;
          image_url: string | null;
          sort_order: number;
          is_active: boolean;
          created_at: string;
          /** Added by 0086_product_compliance_reviews.sql — only 'cosmetics' | 'fmcg' may hold products. */
          compliance_scope: 'cosmetics' | 'fmcg' | 'food_blocked' | 'unapproved';
          compliance_scope_reason: string | null;
          compliance_scope_reviewed_by: string | null;
          compliance_scope_reviewed_at: string | null;
        };
        Insert: {
          id?: string;
          name: string;
          parent_id?: string | null;
          image_url?: string | null;
          sort_order?: number;
          is_active?: boolean;
          /** Super Admin decision (0086 trigger); defaults to 'unapproved'. */
          compliance_scope?: 'cosmetics' | 'fmcg' | 'food_blocked' | 'unapproved';
          compliance_scope_reason?: string | null;
          compliance_scope_reviewed_by?: string | null;
          compliance_scope_reviewed_at?: string | null;
        };
        Update: Partial<Database['public']['Tables']['categories']['Insert']>;
        Relationships: [
          {
            foreignKeyName: 'categories_parent_id_fkey';
            columns: ['parent_id'];
            isOneToOne: false;
            referencedRelation: 'categories';
            referencedColumns: ['id'];
          }
        ];
      };

      products: {
        Row: {
          id: string;
          sku_code: string;
          name: string;
          brand_id: string | null;
          category_id: string | null;
          unit: string;
          units_per_case: number;
          base_price: number;
          cost_price: number | null;
          gst_percent: number;
          hsn_code: string | null;
          lead_time_days: number;
          is_new_launch: boolean;
          is_active: boolean;
          barcode: string | null;
          min_stock: number;
          reorder_level: number;
          max_stock: number;
          created_by: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          /**
           * Legacy internal identifier. Removed from the product workflow in
           * migration 0023 — optional on insert, where the database fills in a
           * generated default. Never collected from or shown to a user.
           */
          sku_code?: string;
          name: string;
          brand_id?: string | null;
          category_id?: string | null;
          unit: string;
          units_per_case?: number;
          base_price: number;
          cost_price?: number | null;
          gst_percent?: number;
          hsn_code?: string | null;
          lead_time_days?: number;
          is_new_launch?: boolean;
          is_active?: boolean;
          barcode?: string | null;
          min_stock?: number;
          reorder_level?: number;
          max_stock?: number;
          created_by?: string | null;
        };
        Update: Partial<Database['public']['Tables']['products']['Insert']>;
        Relationships: [
          {
            foreignKeyName: 'products_brand_id_fkey';
            columns: ['brand_id'];
            isOneToOne: false;
            referencedRelation: 'brands';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'products_category_id_fkey';
            columns: ['category_id'];
            isOneToOne: false;
            referencedRelation: 'categories';
            referencedColumns: ['id'];
          }
        ];
      };

      product_images: {
        Row: {
          id: string;
          product_id: string;
          image_url: string;
          sort_order: number;
          created_at: string;
        };
        Insert: {
          id?: string;
          product_id: string;
          image_url: string;
          sort_order?: number;
        };
        Update: Partial<Database['public']['Tables']['product_images']['Insert']>;
        Relationships: [
          {
            foreignKeyName: 'product_images_product_id_fkey';
            columns: ['product_id'];
            isOneToOne: false;
            referencedRelation: 'products';
            referencedColumns: ['id'];
          }
        ];
      };

      product_pack_images: {
        Row: {
          id: string;
          product_pack_id: string;
          image_url: string;
          sort_order: number;
          created_at: string;
        };
        Insert: {
          id?: string;
          product_pack_id: string;
          image_url: string;
          sort_order?: number;
        };
        Update: Partial<Database['public']['Tables']['product_pack_images']['Insert']>;
        Relationships: [
          {
            foreignKeyName: 'product_pack_images_product_pack_id_fkey';
            columns: ['product_pack_id'];
            isOneToOne: false;
            referencedRelation: 'product_packs';
            referencedColumns: ['id'];
          }
        ];
      };

      // Added by 0130_product_drafts.sql — Business Admin proposals (owner
      // decision D-07). A draft is never a product: only approve_product_draft(),
      // Super-Admin-only, writes products/product_packs, and it creates the
      // product inactive because 0086 still requires a compliance review.
      product_drafts: {
        Row: {
          id: string;
          status: 'draft' | 'submitted' | 'approved' | 'rejected';
          name: string;
          brand_id: string | null;
          category_id: string | null;
          unit: string;
          description: string | null;
          pack_notes: string | null;
          image_urls: string[];
          /** Proposal only — never copied onto products.hsn_code automatically. */
          proposed_hsn_code: string | null;
          /** Proposal only — never copied onto product_packs.mrp automatically. */
          proposed_mrp: number | null;
          created_by: string;
          created_at: string;
          updated_at: string;
          submitted_at: string | null;
          reviewed_by: string | null;
          reviewed_at: string | null;
          review_note: string | null;
          published_product_id: string | null;
        };
        Insert: {
          id?: string;
          /** Forced to 'draft' by the write guard on insert. */
          status?: 'draft' | 'submitted' | 'approved' | 'rejected';
          name: string;
          brand_id?: string | null;
          category_id?: string | null;
          unit?: string;
          description?: string | null;
          pack_notes?: string | null;
          image_urls?: string[];
          proposed_hsn_code?: string | null;
          proposed_mrp?: number | null;
          created_by?: string;
          submitted_at?: string | null;
          reviewed_by?: string | null;
          reviewed_at?: string | null;
          review_note?: string | null;
          published_product_id?: string | null;
        };
        Update: {
          status?: 'draft' | 'submitted' | 'approved' | 'rejected';
          name?: string;
          brand_id?: string | null;
          category_id?: string | null;
          unit?: string;
          description?: string | null;
          pack_notes?: string | null;
          image_urls?: string[];
          proposed_hsn_code?: string | null;
          proposed_mrp?: number | null;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'product_drafts_category_id_fkey';
            columns: ['category_id'];
            isOneToOne: false;
            referencedRelation: 'categories';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'product_drafts_brand_id_fkey';
            columns: ['brand_id'];
            isOneToOne: false;
            referencedRelation: 'brands';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'product_drafts_published_product_id_fkey';
            columns: ['published_product_id'];
            isOneToOne: false;
            referencedRelation: 'products';
            referencedColumns: ['id'];
          }
        ];
      };

      product_packs: {
        Row: {
          id: string;
          product_id: string;
          pack_name: string;
          pack_sku_code: string;
          units_per_case: number;
          base_price: number;
          cost_price: number | null;
          mrp: number | null;
          ptr: number | null;
          wholesale_price: number | null;
          case_price: number;
          barcode: string | null;
          image_url: string | null;
          moq: number;
          /** 0026: false = whole cases only, never a loose remainder. */
          allow_loose_pieces: boolean;
          is_active: boolean;
          sort_order: number;
          /** 0054: Admin-managed piece count for this sellable pack. */
          stock_quantity: number;
          created_by: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          product_id: string;
          pack_name: string;
          pack_sku_code: string;
          units_per_case?: number;
          base_price: number;
          cost_price?: number | null;
          mrp?: number | null;
          ptr?: number | null;
          wholesale_price?: number | null;
          case_price: number;
          barcode?: string | null;
          image_url?: string | null;
          moq?: number;
          /** 0026: false = whole cases only, never a loose remainder. */
          allow_loose_pieces?: boolean;
          is_active?: boolean;
          sort_order?: number;
          stock_quantity?: number;
          created_by?: string | null;
        };
        Update: Partial<Database['public']['Tables']['product_packs']['Insert']>;
        Relationships: [
          {
            foreignKeyName: 'product_packs_product_id_fkey';
            columns: ['product_id'];
            isOneToOne: false;
            referencedRelation: 'products';
            referencedColumns: ['id'];
          }
        ];
      };

      product_pricing_tiers: {
        Row: {
          id: string;
          product_pack_id: string;
          min_quantity: number;
          max_quantity: number | null;
          price_per_piece: number;
          /** 'loose' = 0026 loose-piece slab; the others are pre-0026 slabs. */
          rule_type: 'default' | 'case' | 'bulk' | 'loose';
          label: string | null;
          is_active: boolean;
          created_by: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          product_pack_id: string;
          min_quantity: number;
          max_quantity?: number | null;
          price_per_piece: number;
          rule_type?: 'default' | 'case' | 'bulk' | 'loose';
          label?: string | null;
          is_active?: boolean;
          created_by?: string | null;
        };
        Update: Partial<Database['public']['Tables']['product_pricing_tiers']['Insert']>;
        Relationships: [
          {
            foreignKeyName: 'product_pricing_tiers_product_pack_id_fkey';
            columns: ['product_pack_id'];
            isOneToOne: false;
            referencedRelation: 'product_packs';
            referencedColumns: ['id'];
          }
        ];
      };

      banners: {
        Row: {
          id: string;
          title: string;
          subtitle?: string | null;
          cta_label?: string | null;
          image_url: string;
          /** Optional 4:3 mobile rendition; falls back to image_url. */
          image_url_mobile: string | null;
          /** Private draft or merchant-published banner (0074). */
          status: 'draft' | 'published';
          link_url: string | null;
          area_id: string | null;
          sort_order: number;
          is_active: boolean;
          starts_at: string | null;
          ends_at: string | null;
          created_by: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          title: string;
          subtitle?: string | null;
          cta_label?: string | null;
          image_url: string;
          image_url_mobile?: string | null;
          status?: 'draft' | 'published';
          link_url?: string | null;
          area_id?: string | null;
          sort_order?: number;
          is_active?: boolean;
          starts_at?: string | null;
          ends_at?: string | null;
          created_by?: string | null;
        };
        Update: Partial<Database['public']['Tables']['banners']['Insert']>;
        Relationships: [
          {
            foreignKeyName: 'banners_area_id_fkey';
            columns: ['area_id'];
            isOneToOne: false;
            referencedRelation: 'areas';
            referencedColumns: ['id'];
          }
        ];
      };

      schemes: {
        Row: {
          id: string;
          name: string;
          description: string | null;
          is_festival: boolean;
          starts_at: string;
          ends_at: string;
          is_active: boolean;
          created_by: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          name: string;
          description?: string | null;
          is_festival?: boolean;
          starts_at: string;
          ends_at: string;
          is_active?: boolean;
          created_by?: string | null;
        };
        Update: Partial<Database['public']['Tables']['schemes']['Insert']>;
        Relationships: [];
      };

      price_lists: {
        Row: {
          id: string;
          product_id: string;
          scope: PriceScopeEnum;
          area_id: string | null;
          retailer_id: string | null;
          scheme_id: string | null;
          price: number;
          priority: number;
          valid_from: string;
          valid_to: string | null;
          is_active: boolean;
          created_by: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          product_id: string;
          scope: PriceScopeEnum;
          area_id?: string | null;
          retailer_id?: string | null;
          scheme_id?: string | null;
          price: number;
          priority?: number;
          valid_from?: string;
          valid_to?: string | null;
          is_active?: boolean;
          created_by?: string | null;
        };
        Update: Partial<Database['public']['Tables']['price_lists']['Insert']>;
        Relationships: [
          {
            foreignKeyName: 'price_lists_product_id_fkey';
            columns: ['product_id'];
            isOneToOne: false;
            referencedRelation: 'products';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'price_lists_area_id_fkey';
            columns: ['area_id'];
            isOneToOne: false;
            referencedRelation: 'areas';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'price_lists_retailer_id_fkey';
            columns: ['retailer_id'];
            isOneToOne: false;
            referencedRelation: 'retailers';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'price_lists_scheme_id_fkey';
            columns: ['scheme_id'];
            isOneToOne: false;
            referencedRelation: 'schemes';
            referencedColumns: ['id'];
          }
        ];
      };

      inventory_stock: {
        Row: {
          id: string;
          product_id: string;
          warehouse_id: string;
          quantity: number;
          reserved_quantity: number;
          updated_at: string;
        };
        Insert: {
          id?: string;
          product_id: string;
          warehouse_id: string;
          quantity?: number;
          reserved_quantity?: number;
        };
        Update: Partial<Database['public']['Tables']['inventory_stock']['Insert']>;
        Relationships: [
          {
            foreignKeyName: 'inventory_stock_product_id_fkey';
            columns: ['product_id'];
            isOneToOne: false;
            referencedRelation: 'products';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'inventory_stock_warehouse_id_fkey';
            columns: ['warehouse_id'];
            isOneToOne: false;
            referencedRelation: 'warehouses';
            referencedColumns: ['id'];
          }
        ];
      };

      stock_movements: {
        Row: {
          id: string;
          product_id: string;
          warehouse_id: string;
          movement_type: StockMovementTypeEnum;
          quantity: number;
          reference_order_id: string | null;
          reason: string | null;
          performed_by: string;
          created_at: string;
          // Added by 0017_inventory_batches_fefo_grn.sql:
          batch_id: string | null;
          reference_type: string | null;
          reference_id: string | null;
          previous_quantity: number | null;
          new_quantity: number | null;
          direction: 'in' | 'out' | null;
          releases_reserved: number;
          seq: number;
        };
        Insert: {
          id?: string;
          product_id: string;
          warehouse_id: string;
          movement_type: StockMovementTypeEnum;
          quantity: number;
          reference_order_id?: string | null;
          reason?: string | null;
          performed_by: string;
          // Added by 0017_inventory_batches_fefo_grn.sql:
          batch_id?: string | null;
          reference_type?: string | null;
          reference_id?: string | null;
          previous_quantity?: number | null;
          new_quantity?: number | null;
          direction?: 'in' | 'out' | null;
          releases_reserved?: number;
          seq?: number;
        };
        Update: Partial<Database['public']['Tables']['stock_movements']['Insert']>;
        Relationships: [
          {
            foreignKeyName: 'stock_movements_product_id_fkey';
            columns: ['product_id'];
            isOneToOne: false;
            referencedRelation: 'products';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'stock_movements_warehouse_id_fkey';
            columns: ['warehouse_id'];
            isOneToOne: false;
            referencedRelation: 'warehouses';
            referencedColumns: ['id'];
          }
        ];
      };

      cart_items: {
        Row: {
          id: string;
          retailer_id: string;
          product_id: string;
          pack_id: string;
          quantity: number;
          updated_at: string;
        };
        Insert: {
          id?: string;
          retailer_id: string;
          product_id?: string;
          pack_id: string;
          quantity: number;
        };
        Update: Partial<Database['public']['Tables']['cart_items']['Insert']>;
        Relationships: [
          {
            foreignKeyName: 'cart_items_product_id_fkey';
            columns: ['product_id'];
            isOneToOne: false;
            referencedRelation: 'products';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'cart_items_pack_id_fkey';
            columns: ['pack_id'];
            isOneToOne: false;
            referencedRelation: 'product_packs';
            referencedColumns: ['id'];
          }
        ];
      };

      // ─── 0055_data_retention_cleanup.sql ───
      data_retention_rules: {
        Row: {
          target_key: string;
          category: 'temporary_90' | 'business_120';
          table_name: string;
          retention_days: number;
          cutoff_column: string;
          deletion_order: number;
          enabled: boolean;
          description: string;
        };
        Insert: {
          target_key: string;
          category: 'temporary_90' | 'business_120';
          table_name: string;
          retention_days: number;
          cutoff_column: string;
          deletion_order: number;
          enabled?: boolean;
          description: string;
        };
        Update: Partial<Database['public']['Tables']['data_retention_rules']['Insert']>;
        Relationships: [];
      };
      cleanup_runs: {
        Row: {
          id: string;
          run_id: string;
          dry_run: boolean;
          triggered_by: 'cron' | 'manual' | 'test';
          status: 'running' | 'completed' | 'completed_with_errors' | 'failed';
          batch_size: number;
          max_rows_per_target: number;
          started_at: string;
          completed_at: string | null;
          summary: Record<string, unknown>;
          errors: unknown[];
        };
        Insert: {
          id?: string;
          run_id: string;
          dry_run?: boolean;
          triggered_by: 'cron' | 'manual' | 'test';
          status: 'running' | 'completed' | 'completed_with_errors' | 'failed';
          batch_size: number;
          max_rows_per_target: number;
          started_at?: string;
          completed_at?: string | null;
          summary?: Record<string, unknown>;
          errors?: unknown[];
        };
        Update: Partial<Database['public']['Tables']['cleanup_runs']['Insert']>;
        Relationships: [];
      };

      retailer_favorites: {
        Row: {
          id: string;
          retailer_id: string;
          product_id: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          retailer_id: string;
          product_id: string;
        };
        Update: Partial<Database['public']['Tables']['retailer_favorites']['Insert']>;
        Relationships: [
          {
            foreignKeyName: 'retailer_favorites_retailer_id_fkey';
            columns: ['retailer_id'];
            isOneToOne: false;
            referencedRelation: 'retailers';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'retailer_favorites_product_id_fkey';
            columns: ['product_id'];
            isOneToOne: false;
            referencedRelation: 'products';
            referencedColumns: ['id'];
          }
        ];
      };

      // ─── 0032_retailer_address_book.sql ───
      retailer_addresses: {
        Row: {
          id: string;
          retailer_id: string;
          label: string;
          receiver_name: string;
          phone: string;
          line1: string;
          line2: string | null;
          landmark: string | null;
          city: string;
          district: string | null;
          state: string;
          pincode: string;
          is_default: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          retailer_id: string;
          label?: string;
          receiver_name: string;
          phone: string;
          line1: string;
          line2?: string | null;
          landmark?: string | null;
          city: string;
          district?: string | null;
          state?: string;
          pincode: string;
          is_default?: boolean;
        };
        Update: Partial<Database['public']['Tables']['retailer_addresses']['Insert']>;
        Relationships: [
          {
            foreignKeyName: 'retailer_addresses_retailer_id_fkey';
            columns: ['retailer_id'];
            isOneToOne: false;
            referencedRelation: 'retailers';
            referencedColumns: ['id'];
          }
        ];
      };

      // ─── 0033_retailer_saved_carts.sql ───
      retailer_saved_carts: {
        Row: {
          id: string;
          retailer_id: string;
          name: string;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          retailer_id: string;
          name: string;
        };
        Update: Partial<Database['public']['Tables']['retailer_saved_carts']['Insert']>;
        Relationships: [
          {
            foreignKeyName: 'retailer_saved_carts_retailer_id_fkey';
            columns: ['retailer_id'];
            isOneToOne: false;
            referencedRelation: 'retailers';
            referencedColumns: ['id'];
          }
        ];
      };

      retailer_saved_cart_items: {
        Row: {
          id: string;
          saved_cart_id: string;
          retailer_id: string;
          product_id: string;
          pack_id: string;
          quantity: number;
          created_at: string;
        };
        Insert: {
          id?: string;
          saved_cart_id: string;
          retailer_id: string;
          product_id: string;
          pack_id: string;
          quantity: number;
        };
        Update: Partial<Database['public']['Tables']['retailer_saved_cart_items']['Insert']>;
        Relationships: [
          {
            foreignKeyName: 'retailer_saved_cart_items_saved_cart_id_fkey';
            columns: ['saved_cart_id'];
            isOneToOne: false;
            referencedRelation: 'retailer_saved_carts';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'retailer_saved_cart_items_retailer_id_fkey';
            columns: ['retailer_id'];
            isOneToOne: false;
            referencedRelation: 'retailers';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'retailer_saved_cart_items_product_id_fkey';
            columns: ['product_id'];
            isOneToOne: false;
            referencedRelation: 'products';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'retailer_saved_cart_items_pack_id_fkey';
            columns: ['pack_id'];
            isOneToOne: false;
            referencedRelation: 'product_packs';
            referencedColumns: ['id'];
          }
        ];
      };

      // ─── 0034_retailer_product_feedback.sql ───
      retailer_product_issues: {
        Row: {
          id: string;
          retailer_id: string;
          product_id: string;
          pack_id: string | null;
          issue_type: 'wrong_information' | 'image_problem' | 'pricing_problem' | 'stock_problem' | 'other';
          message: string;
          status: 'open' | 'reviewing' | 'resolved';
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          retailer_id: string;
          product_id: string;
          pack_id?: string | null;
          issue_type: 'wrong_information' | 'image_problem' | 'pricing_problem' | 'stock_problem' | 'other';
          message: string;
        };
        Update: Partial<Database['public']['Tables']['retailer_product_issues']['Insert']>;
        Relationships: [
          {
            foreignKeyName: 'retailer_product_issues_retailer_id_fkey';
            columns: ['retailer_id'];
            isOneToOne: false;
            referencedRelation: 'retailers';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'retailer_product_issues_product_id_fkey';
            columns: ['product_id'];
            isOneToOne: false;
            referencedRelation: 'products';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'retailer_product_issues_pack_id_fkey';
            columns: ['pack_id'];
            isOneToOne: false;
            referencedRelation: 'product_packs';
            referencedColumns: ['id'];
          }
        ];
      };

      retailer_stock_alerts: {
        Row: {
          retailer_id: string;
          pack_id: string;
          created_at: string;
        };
        Insert: {
          retailer_id: string;
          pack_id: string;
        };
        Update: Partial<Database['public']['Tables']['retailer_stock_alerts']['Insert']>;
        Relationships: [
          {
            foreignKeyName: 'retailer_stock_alerts_retailer_id_fkey';
            columns: ['retailer_id'];
            isOneToOne: false;
            referencedRelation: 'retailers';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'retailer_stock_alerts_pack_id_fkey';
            columns: ['pack_id'];
            isOneToOne: false;
            referencedRelation: 'product_packs';
            referencedColumns: ['id'];
          }
        ];
      };

      // ─── 0035_retailer_profile_rpc_prefs_requests.sql ───
      retailer_notification_prefs: {
        Row: {
          retailer_id: string;
          order_updates: boolean;
          payment_updates: boolean;
          wallet_updates: boolean;
          offer_updates: boolean;
          updated_at: string;
        };
        Insert: {
          retailer_id: string;
          order_updates?: boolean;
          payment_updates?: boolean;
          wallet_updates?: boolean;
          offer_updates?: boolean;
        };
        Update: Partial<Database['public']['Tables']['retailer_notification_prefs']['Insert']>;
        Relationships: [
          {
            foreignKeyName: 'retailer_notification_prefs_retailer_id_fkey';
            columns: ['retailer_id'];
            isOneToOne: false;
            referencedRelation: 'retailers';
            referencedColumns: ['id'];
          }
        ];
      };

      retailer_account_requests: {
        Row: {
          id: string;
          retailer_id: string;
          request_type: 'account_deletion' | 'data_export';
          note: string | null;
          status: 'submitted' | 'reviewing' | 'completed' | 'rejected';
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          retailer_id: string;
          request_type: 'account_deletion' | 'data_export';
          note?: string | null;
        };
        Update: Partial<Database['public']['Tables']['retailer_account_requests']['Insert']>;
        Relationships: [
          {
            foreignKeyName: 'retailer_account_requests_retailer_id_fkey';
            columns: ['retailer_id'];
            isOneToOne: false;
            referencedRelation: 'retailers';
            referencedColumns: ['id'];
          }
        ];
      };

      orders: {
        Row: {
          id: string;
          order_number: string;
          retailer_id: string;
          warehouse_id: string | null;
          /** 0054: true only for orders created against product-pack counts. */
          simple_stock_mode: boolean;
          /** 0054: optional retry key for internal salesman order capture. */
          request_key: string | null;
          /** 0054: non-null only after order-side effects have completed. */
          request_completed_at: string | null;
          /** 0056: SHA-256 of canonical order intent for idempotency-key reuse checks. */
          request_fingerprint: string | null;
          /** 0056: wallet balance in paise immediately after the order Coins debit; NULL for historical orders. */
          coins_balance_after_paise: number | null;
          /** 0125: durable exact Coins redemption snapshot; NULL for legacy orders. */
          coins_used_paise: number | null;
          status: OrderStatusEnum;
          collected_by: string | null;
          subtotal: number;
          discount_total: number;
          gst_total: number;
          grand_total: number;
          notes: string | null;
          cancelled_reason: string | null;
          dispatched_by: string | null;
          dispatched_at: string | null;
          delivered_at: string | null;
          placed_at: string;
          updated_at: string;
          /** 0036: server-side snapshot of the delivery address chosen at checkout. */
          shipping_address: { line: string; label?: string; receiverName?: string; phone?: string } | null;
          /** 0051: coupon snapshot frozen onto the order at placement. */
          coupon_id: string | null;
          coupon_code: string | null;
          coupon_discount: number;
        };
        Insert: {
          id?: string;
          order_number?: string;
          retailer_id: string;
          warehouse_id?: string | null;
          simple_stock_mode?: boolean;
          request_key?: string | null;
          request_completed_at?: string | null;
          request_fingerprint?: string | null;
          coins_balance_after_paise?: number | null;
          coins_used_paise?: number | null;
          status?: OrderStatusEnum;
          collected_by?: string | null;
          subtotal?: number;
          discount_total?: number;
          gst_total?: number;
          grand_total?: number;
          notes?: string | null;
          cancelled_reason?: string | null;
          dispatched_by?: string | null;
          dispatched_at?: string | null;
          delivered_at?: string | null;
          shipping_address?: { line: string; label?: string; receiverName?: string; phone?: string } | null;
          coupon_id?: string | null;
          coupon_code?: string | null;
          coupon_discount?: number;
        };
        Update: Partial<Database['public']['Tables']['orders']['Insert']>;
        Relationships: [
          {
            foreignKeyName: 'orders_retailer_id_fkey';
            columns: ['retailer_id'];
            isOneToOne: false;
            referencedRelation: 'retailers';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'orders_warehouse_id_fkey';
            columns: ['warehouse_id'];
            isOneToOne: false;
            referencedRelation: 'warehouses';
            referencedColumns: ['id'];
          }
        ];
      };

      order_items: {
        Row: {
          id: string;
          order_id: string;
          product_id: string;
          pack_id: string | null;
          quantity: number;
          unit_price: number;
          gst_percent: number;
          line_total: number;
          /**
           * 0026. 'packs' = every row written before case+loose pricing (quantity
           * was a case count). New mixed lines are stored as a 'cases' row plus a
           * 'pieces' row so unit_price × quantity === line_total stays exact.
           */
          quantity_unit: 'packs' | 'cases' | 'pieces';
          /** Pieces this line covers (snapshot; never re-derived later). */
          quantity_pieces: number | null;
          /** Pack case size at order time (snapshot). */
          units_per_case: number | null;
          /** 0054: database-written pack stock counters. */
          stock_deducted_quantity: number;
          stock_restored_quantity: number;
        };
        Insert: {
          id?: string;
          order_id: string;
          product_id: string;
          pack_id?: string | null;
          quantity: number;
          unit_price: number;
          gst_percent?: number;
          line_total: number;
          quantity_unit?: 'packs' | 'cases' | 'pieces';
          quantity_pieces?: number | null;
          units_per_case?: number | null;
          stock_deducted_quantity?: number;
          stock_restored_quantity?: number;
        };
        Update: Partial<Database['public']['Tables']['order_items']['Insert']>;
        Relationships: [
          {
            foreignKeyName: 'order_items_order_id_fkey';
            columns: ['order_id'];
            isOneToOne: false;
            referencedRelation: 'orders';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'order_items_product_id_fkey';
            columns: ['product_id'];
            isOneToOne: false;
            referencedRelation: 'products';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'order_items_pack_id_fkey';
            columns: ['pack_id'];
            isOneToOne: false;
            referencedRelation: 'product_packs';
            referencedColumns: ['id'];
          }
        ];
      };

      order_status_history: {
        Row: {
          id: string;
          order_id: string;
          status: OrderStatusEnum;
          changed_by: string | null;
          note: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          order_id: string;
          status: OrderStatusEnum;
          changed_by?: string | null;
          note?: string | null;
        };
        Update: Partial<Database['public']['Tables']['order_status_history']['Insert']>;
        Relationships: [
          {
            foreignKeyName: 'order_status_history_order_id_fkey';
            columns: ['order_id'];
            isOneToOne: false;
            referencedRelation: 'orders';
            referencedColumns: ['id'];
          }
        ];
      };
      return_requests: {
        Row: {
          id: string;
          order_id: string;
          order_item_id: string | null;
          retailer_id: string;
          reason: string;
          status: ReturnStatusEnum;
          requested_at: string;
          resolved_by: string | null;
          resolved_at: string | null;
          resolution_note: string | null;
        };
        Insert: {
          id?: string;
          order_id: string;
          order_item_id?: string | null;
          retailer_id: string;
          reason: string;
          status?: ReturnStatusEnum;
          resolved_by?: string | null;
          resolved_at?: string | null;
          resolution_note?: string | null;
        };
        Update: Partial<Database['public']['Tables']['return_requests']['Insert']>;
        Relationships: [
          {
            foreignKeyName: 'return_requests_order_id_fkey';
            columns: ['order_id'];
            isOneToOne: false;
            referencedRelation: 'orders';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'return_requests_order_item_id_fkey';
            columns: ['order_item_id'];
            isOneToOne: false;
            referencedRelation: 'order_items';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'return_requests_retailer_id_fkey';
            columns: ['retailer_id'];
            isOneToOne: false;
            referencedRelation: 'retailers';
            referencedColumns: ['id'];
          }
        ];
      };

      routes: {
        Row: {
          id: string;
          name: string;
          salesman_id: string;
          area_id: string | null;
          is_active: boolean;
          created_at: string;
        };
        Insert: {
          id?: string;
          name: string;
          salesman_id: string;
          area_id?: string | null;
          is_active?: boolean;
        };
        Update: Partial<Database['public']['Tables']['routes']['Insert']>;
        Relationships: [
          {
            foreignKeyName: 'routes_area_id_fkey';
            columns: ['area_id'];
            isOneToOne: false;
            referencedRelation: 'areas';
            referencedColumns: ['id'];
          }
        ];
      };

      route_customers: {
        Row: {
          id: string;
          route_id: string;
          retailer_id: string;
          visit_day: number | null;
          sort_order: number;
        };
        Insert: {
          id?: string;
          route_id: string;
          retailer_id: string;
          visit_day?: number | null;
          sort_order?: number;
        };
        Update: Partial<Database['public']['Tables']['route_customers']['Insert']>;
        Relationships: [
          {
            foreignKeyName: 'route_customers_route_id_fkey';
            columns: ['route_id'];
            isOneToOne: false;
            referencedRelation: 'routes';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'route_customers_retailer_id_fkey';
            columns: ['retailer_id'];
            isOneToOne: false;
            referencedRelation: 'retailers';
            referencedColumns: ['id'];
          }
        ];
      };

      visits: {
        Row: {
          id: string;
          salesman_id: string;
          retailer_id: string;
          status: VisitStatusEnum;
          check_in_at: string | null;
          check_in_lat: number | null;
          check_in_lng: number | null;
          check_out_at: string | null;
          order_id: string | null;
          notes: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          salesman_id: string;
          retailer_id: string;
          status?: VisitStatusEnum;
          check_in_at?: string | null;
          check_in_lat?: number | null;
          check_in_lng?: number | null;
          check_out_at?: string | null;
          order_id?: string | null;
          notes?: string | null;
        };
        Update: Partial<Database['public']['Tables']['visits']['Insert']>;
        Relationships: [
          {
            foreignKeyName: 'visits_retailer_id_fkey';
            columns: ['retailer_id'];
            isOneToOne: false;
            referencedRelation: 'retailers';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'visits_order_id_fkey';
            columns: ['order_id'];
            isOneToOne: false;
            referencedRelation: 'orders';
            referencedColumns: ['id'];
          }
        ];
      };

      attendance: {
        Row: {
          id: string;
          user_id: string;
          punch_in_at: string;
          punch_in_lat: number | null;
          punch_in_lng: number | null;
          punch_out_at: string | null;
          punch_out_lat: number | null;
          punch_out_lng: number | null;
          work_date: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          punch_in_at: string;
          punch_in_lat?: number | null;
          punch_in_lng?: number | null;
          punch_out_at?: string | null;
          punch_out_lat?: number | null;
          punch_out_lng?: number | null;
          work_date?: string;
        };
        Update: Partial<Database['public']['Tables']['attendance']['Insert']>;
        Relationships: [];
      };

      notifications: {
        Row: {
          id: string;
          recipient_id: string;
          title: string;
          body: string;
          link_url: string | null;
          is_read: boolean;
          created_at: string;
        };
        Insert: {
          id?: string;
          recipient_id: string;
          title: string;
          body: string;
          link_url?: string | null;
          is_read?: boolean;
        };
        Update: Partial<Database['public']['Tables']['notifications']['Insert']>;
        Relationships: [];
      };

      notification_logs: {
        Row: {
          id: string;
          recipient_id: string | null;
          channel: NotificationChannelEnum;
          status: NotificationStatusEnum;
          provider_message_id: string | null;
          payload: Record<string, unknown> | null;
          error: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          recipient_id?: string | null;
          channel: NotificationChannelEnum;
          status?: NotificationStatusEnum;
          provider_message_id?: string | null;
          payload?: Record<string, unknown> | null;
          error?: string | null;
        };
        Update: Partial<Database['public']['Tables']['notification_logs']['Insert']>;
        Relationships: [];
      };

      ai_predictions: {
        Row: {
          id: string;
          prediction_type: string;
          scope_id: string | null;
          payload: Record<string, unknown>;
          confidence: number | null;
          computed_at: string;
        };
        Insert: {
          id?: string;
          prediction_type: string;
          scope_id?: string | null;
          payload: Record<string, unknown>;
          confidence?: number | null;
        };
        Update: Partial<Database['public']['Tables']['ai_predictions']['Insert']>;
        Relationships: [];
      };

      retailer_insights: {
        Row: {
          retailer_id: string;
          recency_score: number | null;
          frequency_score: number | null;
          monetary_score: number | null;
          last_order_at: string | null;
          avg_order_value: number | null;
          updated_at: string;
        };
        Insert: {
          retailer_id: string;
          recency_score?: number | null;
          frequency_score?: number | null;
          monetary_score?: number | null;
          last_order_at?: string | null;
          avg_order_value?: number | null;
        };
        Update: Partial<Database['public']['Tables']['retailer_insights']['Insert']>;
        Relationships: [
          {
            foreignKeyName: 'retailer_insights_retailer_id_fkey';
            columns: ['retailer_id'];
            isOneToOne: true;
            referencedRelation: 'retailers';
            referencedColumns: ['id'];
          }
        ];
      };

      audit_logs: {
        Row: {
          id: string;
          table_name: string;
          record_id: string;
          action: string;
          changed_by: string | null;
          old_data: Record<string, unknown> | null;
          new_data: Record<string, unknown> | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          table_name: string;
          record_id: string;
          action: string;
          changed_by?: string | null;
          old_data?: Record<string, unknown> | null;
          new_data?: Record<string, unknown> | null;
        };
        Update: Partial<Database['public']['Tables']['audit_logs']['Insert']>;
        Relationships: [];
      };
      ai_business_memory: {
        Row: { id: string; user_id: string; memory_key: string; memory_value: string; source: string; created_at: string; updated_at: string };
        Insert: { id?: string; user_id: string; memory_key: string; memory_value: string; source?: string };
        Update: Partial<Database['public']['Tables']['ai_business_memory']['Insert']>;
        Relationships: [];
      };
      ai_audit_logs: {
        Row: { id: number; request_id: string; user_id: string; surface: string; provider: string | null; model: string | null; request_type: string; tool_name: string | null; duration_ms: number; success: boolean; error_code: string | null; input_tokens: number | null; output_tokens: number | null; total_tokens: number | null; created_at: string };
        Insert: { request_id: string; user_id: string; surface: string; provider?: string | null; model?: string | null; request_type: string; tool_name?: string | null; duration_ms?: number; success: boolean; error_code?: string | null; input_tokens?: number | null; output_tokens?: number | null; total_tokens?: number | null };
        Update: never;
        Relationships: [];
      };
      ai_rate_limit_windows: {
        Row: { user_id: string; bucket: string; window_started_at: string; request_count: number };
        Insert: { user_id: string; bucket: string; window_started_at: string; request_count?: number };
        Update: Partial<Database['public']['Tables']['ai_rate_limit_windows']['Insert']>;
        Relationships: [];
      };
      ai_confirmed_actions: {
        Row: { nonce: string; user_id: string; consumed_at: string };
        Insert: { nonce: string; user_id: string };
        Update: never;
        Relationships: [];
      };
      ai_demand_forecasts: {
        Row: {
          id: string;
          product_id: string;
          snapshot_days: number;
          demand_7_day: number | null;
          demand_30_day: number | null;
          direction: 'rising' | 'stable' | 'falling';
          trend_change_percent: number | null;
          confidence: number | null;
          confidence_label: 'High' | 'Medium' | 'Low' | 'Insufficient' | null;
          available_stock: number | null;
          stockout_days: number | null;
          stockout_date: string | null;
          stockout_risk: 'none' | 'low' | 'medium' | 'high' | 'critical' | null;
          reorder_quantity: number | null;
          overstock_warning: boolean;
          dead_stock_warning: boolean;
          data_basis: string | null;
          method: string | null;
          created_by: string | null;
          computed_at: string;
        };
        Insert: {
          id?: string;
          product_id: string;
          snapshot_days: number;
          demand_7_day?: number | null;
          demand_30_day?: number | null;
          direction: 'rising' | 'stable' | 'falling';
          trend_change_percent?: number | null;
          confidence?: number | null;
          confidence_label?: 'High' | 'Medium' | 'Low' | 'Insufficient' | null;
          available_stock?: number | null;
          stockout_days?: number | null;
          stockout_date?: string | null;
          stockout_risk?: 'none' | 'low' | 'medium' | 'high' | 'critical' | null;
          reorder_quantity?: number | null;
          overstock_warning?: boolean;
          dead_stock_warning?: boolean;
          data_basis?: string | null;
          method?: string | null;
          created_by?: string | null;
          computed_at?: string;
        };
        Update: Partial<Database['public']['Tables']['ai_demand_forecasts']['Insert']>;
        Relationships: [
          {
            foreignKeyName: 'ai_demand_forecasts_product_id_fkey';
            columns: ['product_id'];
            isOneToOne: false;
            referencedRelation: 'products';
            referencedColumns: ['id'];
          }
        ];
      };

      // Added by 0020_super_admin_control_center.sql
      platform_features: {
        Row: {
          id: string;
          key: string;
          name: string;
          description: string | null;
          icon: string | null;
          route: string | null;
          is_enabled: boolean;
          is_implemented: boolean;
          target_type: FeatureTargetTypeEnum;
          target_roles: string[] | null;
          target_user_id: string | null;
          expires_at: string | null;
          sort_order: number;
          created_by: string | null;
          updated_by: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          key: string;
          name: string;
          description?: string | null;
          icon?: string | null;
          route?: string | null;
          is_enabled?: boolean;
          is_implemented?: boolean;
          target_type?: FeatureTargetTypeEnum;
          target_roles?: string[] | null;
          target_user_id?: string | null;
          expires_at?: string | null;
          sort_order?: number;
          created_by?: string | null;
          updated_by?: string | null;
        };
        Update: Partial<Database['public']['Tables']['platform_features']['Insert']>;
        Relationships: [];
      };

      user_feature_overrides: {
        Row: {
          id: string;
          user_id: string;
          feature_key: string;
          is_enabled: boolean;
          expires_at: string | null;
          reason: string | null;
          created_by: string | null;
          updated_by: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          feature_key: string;
          is_enabled: boolean;
          expires_at?: string | null;
          reason?: string | null;
          created_by?: string | null;
          updated_by?: string | null;
        };
        Update: Partial<Database['public']['Tables']['user_feature_overrides']['Insert']>;
        Relationships: [];
      };

      user_access_periods: {
        Row: {
          id: string;
          user_id: string;
          role: UserRoleEnum;
          status: AccessStatusEnum;
          started_at: string;
          expires_at: string | null;
          created_by: string | null;
          updated_by: string | null;
          reason: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          role: UserRoleEnum;
          status?: AccessStatusEnum;
          started_at?: string;
          expires_at?: string | null;
          created_by?: string | null;
          updated_by?: string | null;
          reason?: string | null;
        };
        Update: Partial<Database['public']['Tables']['user_access_periods']['Insert']>;
        Relationships: [];
      };

      platform_settings: {
        Row: {
          id: string;
          key: string;
          value: Record<string, unknown>;
          description: string | null;
          updated_by: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          key: string;
          value: Record<string, unknown>;
          description?: string | null;
          updated_by?: string | null;
        };
        Update: Partial<Database['public']['Tables']['platform_settings']['Insert']>;
        Relationships: [];
      };

      super_admin_audit_logs: {
        Row: {
          id: string;
          actor_id: string;
          target_id: string | null;
          action: string;
          before_data: Record<string, unknown> | null;
          after_data: Record<string, unknown> | null;
          reason: string | null;
          ip_address: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          actor_id: string;
          target_id?: string | null;
          action: string;
          before_data?: Record<string, unknown> | null;
          after_data?: Record<string, unknown> | null;
          reason?: string | null;
          ip_address?: string | null;
        };
        Update: Partial<Database['public']['Tables']['super_admin_audit_logs']['Insert']>;
        Relationships: [];
      };
      // Added by 0038_staff_targets_commissions.sql
      staff_targets: {
        Row: {
          id: string;
          user_id: string;
          period_type: string;
          period_start: string;
          period_end: string;
          metric: string;
          target_value: number;
          is_active: boolean;
          created_by: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          period_type: string;
          period_start: string;
          period_end: string;
          metric: string;
          target_value: number;
          is_active?: boolean;
          created_by?: string | null;
        };
        Update: Partial<Database['public']['Tables']['staff_targets']['Insert']>;
        Relationships: [];
      };

      staff_commissions: {
        Row: {
          id: string;
          user_id: string;
          period_start: string;
          period_end: string;
          basis: string;
          rate_percent: number;
          basis_amount_paise: number;
          computed_amount_paise: number;
          status: string;
          notes: string | null;
          created_by: string | null;
          approved_by: string | null;
          approved_at: string | null;
          paid_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          period_start: string;
          period_end: string;
          basis: string;
          rate_percent: number;
          basis_amount_paise?: number;
          computed_amount_paise?: number;
          status?: string;
          notes?: string | null;
          created_by?: string | null;
          approved_by?: string | null;
          approved_at?: string | null;
          paid_at?: string | null;
        };
        Update: Partial<Database['public']['Tables']['staff_commissions']['Insert']>;
        Relationships: [];
      };

      // Added by 0039_follow_ups.sql
      follow_ups: {
        Row: {
          id: string;
          retailer_id: string;
          owner_id: string;
          due_date: string;
          note: string;
          status: string;
          visit_id: string | null;
          order_id: string | null;
          completed_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          retailer_id: string;
          owner_id: string;
          due_date: string;
          note: string;
          status?: string;
          visit_id?: string | null;
          order_id?: string | null;
          completed_at?: string | null;
        };
        Update: Partial<Database['public']['Tables']['follow_ups']['Insert']>;
        Relationships: [];
      };

      // Added by 0043_deliveries_module.sql
      order_deliveries: {
        Row: {
          id: string;
          order_id: string;
          delivery_status: string;
          assigned_staff_id: string | null;
          assigned_at: string | null;
          assigned_by: string | null;
          dispatched_at: string | null;
          in_progress_at: string | null;
          delivered_at: string | null;
          receiver_name: string | null;
          otp_hash: string | null;
          otp_verified_at: string | null;
          otp_attempts: number;
          signature_url: string | null;
          photo_url: string | null;
          delivery_notes: string | null;
          failure_reason: string | null;
          return_window_days: number | null;
          return_deadline: string | null;
          completed_by: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          order_id: string;
          delivery_status?: string;
          assigned_staff_id?: string | null;
          assigned_at?: string | null;
          assigned_by?: string | null;
          dispatched_at?: string | null;
          in_progress_at?: string | null;
          delivered_at?: string | null;
          receiver_name?: string | null;
          otp_hash?: string | null;
          otp_verified_at?: string | null;
          otp_attempts?: number;
          signature_url?: string | null;
          photo_url?: string | null;
          delivery_notes?: string | null;
          failure_reason?: string | null;
          return_window_days?: number | null;
          return_deadline?: string | null;
          completed_by?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<Database['public']['Tables']['order_deliveries']['Insert']>;
        Relationships: [];
      };

      order_delivery_items: {
        Row: {
          id: string;
          delivery_id: string;
          order_item_id: string;
          quantity_ordered: number;
          quantity_delivered: number;
          quantity_missing: number;
          quantity_damaged: number;
          created_at: string;
        };
        Insert: {
          id?: string;
          delivery_id: string;
          order_item_id: string;
          quantity_ordered: number;
          quantity_delivered?: number;
          quantity_missing?: number;
          quantity_damaged?: number;
          created_at?: string;
        };
        Update: Partial<Database['public']['Tables']['order_delivery_items']['Insert']>;
        Relationships: [];
      };

      // Added by 0044_payment_collections.sql
      payment_collections: {
        Row: {
          id: string;
          retailer_id: string;
          order_id: string | null;
          collected_by: string;
          amount_paise: number;
          method: string;
          reference_number: string | null;
          proof_url: string | null;
          notes: string | null;
          status: string;
          verified_by: string | null;
          verified_at: string | null;
          ledger_entry_id: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          retailer_id: string;
          order_id?: string | null;
          collected_by: string;
          amount_paise: number;
          method: string;
          reference_number?: string | null;
          proof_url?: string | null;
          notes?: string | null;
          status?: string;
          verified_by?: string | null;
          verified_at?: string | null;
          ledger_entry_id?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<Database['public']['Tables']['payment_collections']['Insert']>;
        Relationships: [];
      };

      // Added by 0048_support_tickets.sql
      support_tickets: {
        Row: {
          id: string;
          ticket_number: string;
          retailer_id: string;
          subject: string;
          topic: string;
          priority: string;
          order_id: string | null;
          status: string;
          created_at: string;
          updated_at: string;
          resolved_at: string | null;
          closed_at: string | null;
        };
        Insert: {
          id?: string;
          ticket_number: string;
          retailer_id: string;
          subject: string;
          topic: string;
          priority?: string;
          order_id?: string | null;
          status?: string;
          created_at?: string;
          updated_at?: string;
          resolved_at?: string | null;
          closed_at?: string | null;
        };
        Update: Partial<Database['public']['Tables']['support_tickets']['Insert']>;
        Relationships: [];
      };

      support_ticket_messages: {
        Row: {
          id: string;
          ticket_id: string;
          author_id: string;
          author_role: string;
          body: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          ticket_id: string;
          author_id: string;
          author_role: string;
          body: string;
          created_at?: string;
        };
        Update: Partial<Database['public']['Tables']['support_ticket_messages']['Insert']>;
        Relationships: [];
      };

      // Added by 0051_coupon_system.sql — B2B coupon / promo code system.
      coupons: {
        Row: {
          id: string;
          code: string;
          title: string;
          description: string | null;
          discount_type: CouponDiscountTypeEnum;
          discount_value: number;
          minimum_order_value: number;
          maximum_discount: number | null;
          usage_limit: number | null;
          per_retailer_limit: number;
          used_count: number;
          starts_at: string;
          expires_at: string;
          is_active: boolean;
          first_order_only: boolean;
          retailer_id: string | null;
          category_id: string | null;
          brand_id: string | null;
          product_id: string | null;
          created_by: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          code: string;
          title: string;
          description?: string | null;
          discount_type: CouponDiscountTypeEnum;
          discount_value: number;
          minimum_order_value?: number;
          maximum_discount?: number | null;
          usage_limit?: number | null;
          per_retailer_limit?: number;
          used_count?: number;
          starts_at?: string;
          expires_at: string;
          is_active?: boolean;
          first_order_only?: boolean;
          retailer_id?: string | null;
          category_id?: string | null;
          brand_id?: string | null;
          product_id?: string | null;
          created_by?: string | null;
        };
        Update: Partial<Database['public']['Tables']['coupons']['Insert']>;
        Relationships: [
          { foreignKeyName: 'coupons_retailer_id_fkey'; columns: ['retailer_id']; isOneToOne: false; referencedRelation: 'retailers'; referencedColumns: ['id'] },
          { foreignKeyName: 'coupons_category_id_fkey'; columns: ['category_id']; isOneToOne: false; referencedRelation: 'categories'; referencedColumns: ['id'] },
          { foreignKeyName: 'coupons_brand_id_fkey'; columns: ['brand_id']; isOneToOne: false; referencedRelation: 'brands'; referencedColumns: ['id'] },
          { foreignKeyName: 'coupons_product_id_fkey'; columns: ['product_id']; isOneToOne: false; referencedRelation: 'products'; referencedColumns: ['id'] },
        ];
      };
      coupon_redemptions: {
        Row: {
          id: string;
          coupon_id: string;
          retailer_id: string;
          order_id: string;
          discount_amount: number;
          redeemed_at: string;
        };
        Insert: {
          id?: string;
          coupon_id: string;
          retailer_id: string;
          order_id: string;
          discount_amount: number;
          redeemed_at?: string;
        };
        Update: Partial<Database['public']['Tables']['coupon_redemptions']['Insert']>;
        Relationships: [
          { foreignKeyName: 'coupon_redemptions_coupon_id_fkey'; columns: ['coupon_id']; isOneToOne: false; referencedRelation: 'coupons'; referencedColumns: ['id'] },
          { foreignKeyName: 'coupon_redemptions_retailer_id_fkey'; columns: ['retailer_id']; isOneToOne: false; referencedRelation: 'retailers'; referencedColumns: ['id'] },
          { foreignKeyName: 'coupon_redemptions_order_id_fkey'; columns: ['order_id']; isOneToOne: false; referencedRelation: 'orders'; referencedColumns: ['id'] },
        ];
      };
      retailer_active_coupons: {
        Row: {
          id: string;
          retailer_id: string;
          coupon_id: string;
          applied_at: string;
        };
        Insert: {
          id?: string;
          retailer_id: string;
          coupon_id: string;
          applied_at?: string;
        };
        Update: Partial<Database['public']['Tables']['retailer_active_coupons']['Insert']>;
        Relationships: [
          { foreignKeyName: 'retailer_active_coupons_retailer_id_fkey'; columns: ['retailer_id']; isOneToOne: false; referencedRelation: 'retailers'; referencedColumns: ['id'] },
          { foreignKeyName: 'retailer_active_coupons_coupon_id_fkey'; columns: ['coupon_id']; isOneToOne: false; referencedRelation: 'coupons'; referencedColumns: ['id'] },
        ];
      };
    };

    Views: {
      // Added by 0041_area_stock_view.sql
      inventory_area_totals: {
        Row: {
          area_id: string;
          area_name: string;
          product_id: string;
          product_name: string;
          sku_code: string | null;
          quantity_on_hand: number;
          quantity_reserved: number;
          updated_at: string;
        };
        Relationships: [];
      };
      // Added by 0017_inventory_batches_fefo_grn.sql
      inventory_product_totals: {
        Row: {
          product_id: string;
          product_name: string;
          sku_code: string;
          quantity_on_hand: number;
          reserved_quantity: number;
          available_quantity: number;
          batch_quantity: number;
          estimated_value: number;
          min_stock: number;
          reorder_level: number;
          max_stock: number;
          stock_status: 'healthy' | 'low_stock' | 'out_of_stock';
          warehouse_count: number | null;
        };
        Relationships: [];
      };
      inventory_expiry_report: {
        Row: {
          batch_id: string;
          product_id: string;
          product_name: string;
          sku_code: string;
          warehouse_id: string;
          warehouse_name: string;
          batch_number: string;
          manufacturing_date: string | null;
          expiry_date: string | null;
          current_quantity: number;
          reserved_quantity: number;
          available_quantity: number;
          estimated_value: number;
          days_remaining: number | null;
          expiry_status: 'expired' | 'critical' | 'warning' | 'healthy';
        };
        Relationships: [];
      };
      ai_product_demand_daily: {
        Row: {
          product_id: string;
          demand_date: string;
          quantity: number;
          order_count: number;
          cancelled_units: number;
          return_units: number;
        };
        Relationships: [];
      };
    };
    Functions: {
      published_storefront_brand: { Args: Record<string, never>; Returns: { display_name: string; tagline: string }[] };
      record_storefront_brand: { Args: { p_name: string; p_tagline: string; p_source: number | null; p_expected?: number | null }; Returns: undefined };
      // 0035: retailer self-service shop profile update (name + address only).
      // SECURITY DEFINER; validates scope server-side and updates only
      // retailers.shop_name / retailers.address for auth.uid().
      update_my_shop_profile: {
        Args: { p_shop_name: string; p_address: string };
        Returns: undefined;
      };
      consume_ai_rate_limit: {
        Args: { p_bucket: string; p_limit: number; p_window_seconds: number };
        Returns: { allowed: boolean; remaining: number; retry_after_seconds: number };
      };
      consume_ai_confirmation: {
        Args: { p_nonce: string };
        Returns: boolean;
      };
      get_retailer_product_availability: {
        Args: { p_product_ids: string[] };
        Returns: { product_id: string; stock_status: string }[];
      };
      complete_order_request: {
        Args: { p_order_id: string; p_request_key: string; p_actor_id: string };
        Returns: boolean;
      };
      // 0056_mobile_checkout_atomic.sql — caller-owned persistent cart and
      // server-only atomic order transaction.
      get_retailer_cart_lines: {
        Args: Record<PropertyKey, never>;
        Returns: {
          cart_item_id: string;
          pack_id: string;
          quantity: number;
          product_id: string | null;
          product_name: string | null;
          pack_name: string | null;
          units_per_case: number | null;
          moq: number | null;
          pack_active: boolean | null;
          product_active: boolean | null;
        }[];
      };
      mutate_retailer_cart_line: {
        Args: {
          p_pack_id: string;
          p_cart_item_id: string | null;
          p_expected_quantity: number;
          p_quantity: number;
        };
        Returns: number;
      };
      create_order_atomic: {
        Args: {
          p_retailer_id: string;
          p_collected_by: string | null;
          p_request_key: string;
          p_request_fingerprint: string;
          p_notes: string | null;
          p_shipping_address: { line: string; label?: string; receiverName?: string; phone?: string } | null;
          p_subtotal: number;
          p_gst_total: number;
          p_discount_total: number;
          p_grand_total: number;
          p_coupon_id: string | null;
          p_coupon_code: string | null;
          p_coupon_discount: number;
          p_expected_coins_used_paise: number;
          p_order_items: { pack_id: string; quantity: number; unit_price: number; gst_percent: number; line_total: number }[];
          p_clear_cart_after_order?: boolean;
        };
        Returns: Record<string, unknown>;
      };
      get_retailer_pack_availability: {
        Args: { p_pack_ids: string[] };
        Returns: { pack_id: string; stock_status: string }[];
      };
      admin_product_pack_stock: {
        Args: { p_product_ids: string[] };
        Returns: { product_id: string; pack_id: string; stock_quantity: number }[];
      };
      admin_set_product_pack_stock: {
        Args: { p_pack_id: string; p_quantity: number };
        Returns: number;
      };
      // 0055_data_retention_cleanup.sql — service-role-only cleanup engine.
      run_data_cleanup: {
        Args: {
          p_dry_run?: boolean;
          p_triggered_by?: string;
          p_batch_size?: number;
          p_max_rows_per_target?: number;
        };
        Returns: Record<string, unknown>;
      };
      get_effective_price: {
        Args: { p_product_id: string; p_retailer_id: string };
        Returns: number;
      };
      // Admin-only purchase-cost accessors (0025_cost_price_column_lockdown.sql).
      // Direct SELECT on products.cost_price / product_packs.cost_price is
      // revoked from anon + authenticated, so cost is read through these
      // SECURITY DEFINER functions, which re-check is_admin_or_above() and
      // return NULL for anyone below admin.
      admin_product_cost: {
        Args: { p_product_id: string };
        Returns: number | null;
      };
      admin_pack_cost: {
        Args: { p_pack_id: string };
        Returns: number | null;
      };
      admin_pack_costs: {
        Args: { p_product_id: string };
        Returns: { pack_id: string; cost_price: number | null }[];
      };
      is_phone_registered: {
        Args: { p_phone: string };
        Returns: boolean;
      };
      // Inventory RPCs (0017_inventory_batches_fefo_grn.sql) — all jsonb:
      reserve_order_stock: {
        Args: { p_order_id: string };
        Returns: Record<string, unknown>;
      };
      release_order_stock: {
        Args: { p_order_id: string };
        Returns: Record<string, unknown>;
      };
      consume_order_stock: {
        Args: { p_order_id: string };
        Returns: Record<string, unknown>;
      };
      confirm_grn: {
        Args: { p_grn_id: string };
        Returns: Record<string, unknown>;
      };
      cancel_grn: {
        Args: { p_grn_id: string; p_reason?: string | null };
        Returns: Record<string, unknown>;
      };
      execute_stock_transfer: {
        Args: { p_transfer_id: string };
        Returns: Record<string, unknown>;
      };
      cancel_stock_transfer: {
        Args: { p_transfer_id: string; p_reason?: string | null };
        Returns: Record<string, unknown>;
      };
      record_batch_loss: {
        Args: { p_batch_id: string; p_quantity: number; p_loss_type: string; p_reason: string | null };
        Returns: Record<string, unknown>;
      };
      adjust_product_stock: {
        Args: {
          p_product_id: string;
          p_warehouse_id: string;
          p_quantity: number;
          p_reason: string;
          p_batch_id?: string | null;
        };
        Returns: Record<string, unknown>;
      };
      return_order_stock: {
        Args: { p_order_id: string; p_order_item_id?: string | null };
        Returns: Record<string, unknown>;
      };
      // Added by 0020_super_admin_control_center.sql
      is_user_access_valid: {
        Args: { p_user_id: string };
        Returns: boolean;
      };
      get_active_access: {
        Args: { p_user_id: string };
        Returns: { status: string; started_at: string; expires_at: string | null }[];
      };
      is_feature_enabled_for_user: {
        Args: { p_user_id: string; p_feature_key: string };
        Returns: boolean;
      };
      // Added by 0051_coupon_system.sql — atomic coupon redemption / release
      // (security definer, auth-checked; the only writers of coupon_redemptions).
      redeem_coupon: {
        Args: {
          p_coupon_id: string;
          p_retailer_id: string;
          p_order_id: string;
          p_discount: number;
        };
        Returns: boolean;
      };
      release_coupon: {
        Args: { p_order_id: string };
        Returns: undefined;
      };
      // Added by 0130_product_drafts.sql (D-07). submit is Business-Admin work;
      // approve/reject assert is_super_admin() inside the database.
      submit_product_draft: {
        Args: { p_draft_id: string };
        Returns: { id: string; status: string };
      };
      approve_product_draft: {
        Args: {
          p_draft_id: string;
          p_sku_code: string;
          p_base_price: number;
          p_gst_percent: number;
          p_hsn_code: string | null;
          p_cost_price: number | null;
          p_packs: Record<string, unknown>[];
        };
        Returns: { draftId: string; productId: string; packs: number; active: boolean; note: string };
      };
      reject_product_draft: {
        Args: { p_draft_id: string; p_note: string | null };
        Returns: { id: string; status: string };
      };
    };
    Enums: {
      user_role: UserRoleEnum;
      retailer_status: RetailerStatusEnum;
      notification_channel: NotificationChannelEnum;
      notification_status: NotificationStatusEnum;
      order_status: OrderStatusEnum;
      stock_movement_type: StockMovementTypeEnum;
      price_scope: PriceScopeEnum;
      visit_status: VisitStatusEnum;
      return_status: ReturnStatusEnum;
      // Added by 0020_super_admin_control_center.sql
      access_status: AccessStatusEnum;
      feature_target_type: FeatureTargetTypeEnum;
      maintenance_scope: MaintenanceScopeEnum;
      // Added by 0051_coupon_system.sql
      coupon_discount_type: CouponDiscountTypeEnum;
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
}
