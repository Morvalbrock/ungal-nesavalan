"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireAdmin, requireSuperAdmin } from "./guard";
import {
  abandonedCartRepo,
  catalogRepo,
  categoryRepo,
  couponRepo,
  heroSlideRepo,
  orderRepo,
  paymentRepo,
  postRepo,
  productRepo,
  questionRepo,
  returnRepo,
  shippingChargesRepo,
  userRepo,
  announcementRepo,
  pageBannerRepo,
  policyRepo
} from "@/server/repositories";
import { INDIAN_STATES } from "@/features/checkout/checkout.schema";
import { getPaymentProvider } from "@/features/payments";
import { getMailProvider } from "@/features/mail";
import { deliveredEmail, returnDecisionEmail, shippedEmail } from "@/features/mail/templates";
import { VALID_ORDER_TRANSITIONS, type OrderStatus } from "@/types/order";
import type { Fabric, Occasion, Product, ProductImage, ProductSize, Variant } from "@/types/product";
import { FABRICS, OCCASIONS } from "@/features/products/filters";
import { newId, readCollection } from "@/server/db/json-store";
import { slugify } from "@/lib/utils";

const productSchema = z.object({
  id: z.string().optional(),
  slug: z.string().trim().optional(),
  name: z.string().trim().min(2),
  description: z.string().trim().min(1),
  basePrice: z.coerce.number().int().min(0),
  salePrice: z
    .union([z.coerce.number().int().min(0), z.literal("").transform(() => undefined)])
    .optional(),
  // Product-level stock used when the admin doesn't define colour variants.
  // Server-side, an empty variants[] + a positive stock produces one implicit
  // "Default" variant so the rest of the system (checkout, adjustStock, orders)
  // keeps operating on the variant layer unchanged.
  stock: z
    .union([z.coerce.number().int().min(0), z.literal("").transform(() => undefined)])
    .optional(),
  fabric: z.enum(FABRICS as unknown as [Fabric, ...Fabric[]]),
  // Catalog (previously "Weave") — accepts any slug managed via /admin/catalogs,
  // so adding new catalogs doesn't require a redeploy.
  weave: z.string().trim().min(1, "Choose a catalog"),
  occasion: z.array(z.enum(OCCASIONS as unknown as [Occasion, ...Occasion[]])).min(1),
  lengthMeters: z.coerce.number().min(0),
  blousePieceIncluded: z.boolean().default(false),
  careInstructions: z.string().trim().min(1),
  categoryId: z.string().min(1),
  images: z
    .array(
      z.object({
        id: z.string().optional(),
        url: z
          .string()
          .trim()
          .refine((v) => /^https?:\/\//.test(v) || v.startsWith("/"), {
            message: "Upload or paste a valid image URL"
          }),
        alt: z.string().trim().default(""),
        sort: z.coerce.number().default(0)
      })
    )
    .min(1, "Add at least one image"),
  variants: z
    .array(
      z.object({
        id: z.string().optional(),
        color: z.string().trim().min(1),
        colorHex: z.string().trim().regex(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i, "Hex like #a1b2c3"),
        sku: z.string().trim().min(1),
        stock: z.coerce.number().int().min(0),
        priceOverride: z
          .union([z.coerce.number().int().min(0), z.literal("").transform(() => undefined)])
          .optional(),
        imageUrl: z
          .union([
            z.string().trim().refine((v) => /^https?:\/\//.test(v) || v.startsWith("/"), {
              message: "Upload or paste a valid image URL"
            }),
            z.literal("").transform(() => undefined)
          ])
          .optional(),
        imageAlt: z.string().trim().optional()
      })
    )
    .default([]),
  sizes: z
    .array(
      z.object({
        label: z.string().trim().min(1, "Size label is required").max(20, "Size label too long"),
        enabled: z.boolean().default(true)
      })
    )
    .default([]),
  featured: z.boolean().default(false),
  published: z.boolean().default(true)
});

export type ProductFormValues = z.input<typeof productSchema>;

export type ActionResult<T = void> =
  | { ok: true; data?: T }
  | { ok: false; error: string; issues?: Record<string, string[]> };

export async function upsertProduct(values: ProductFormValues): Promise<ActionResult<{ slug: string }>> {
  try {
    await requireAdmin();
    const parsed = productSchema.safeParse(values);
    if (!parsed.success) {
      return {
        ok: false,
        error: "invalid_input",
        issues: parsed.error.flatten().fieldErrors as Record<string, string[]>
      };
    }
    const data = parsed.data;
    const productId = data.id ?? newId("prd");
    let slug = data.slug?.trim() ? slugify(data.slug) : slugify(data.name);
    if (!slug) slug = `product-${Date.now().toString(36)}`;

    // Ensure slug uniqueness across products (excluding self if editing)
    const allProducts = await readCollection<Product>("products");
    const baseSlug = slug;
    let counter = 1;
    while (allProducts.some((p) => p.id !== productId && p.slug === slug)) {
      if (counter === 1 && data.variants?.[0]?.color) {
        const colorPart = slugify(data.variants[0].color);
        if (colorPart && !slug.endsWith(colorPart)) {
          slug = `${baseSlug}-${colorPart}`;
          counter++;
          continue;
        }
      }
      slug = `${baseSlug}-${counter}`;
      counter++;
      if (counter > 100) {
        slug = `${baseSlug}-${Date.now().toString(36)}`;
        break;
      }
    }
    const images: ProductImage[] = data.images.map((img, i) => ({
      id: img.id ?? newId("img"),
      url: img.url,
      alt: img.alt || data.name,
      sort: img.sort ?? i
    }));

    // When the admin set a top-level stock and added no colour variants, keep the
    // persisted shape variant-based by synthesising a single "Default" variant.
    // Preserve its id on edit (via existing variants[0]) so stock adjustments stay
    // attached to the same row across saves.
    let variantsInput = data.variants;
    if (!variantsInput || variantsInput.length === 0) {
      const existing = data.id
        ? (await productRepo.findById(data.id))?.variants.find((v) => v.color === "Default")
        : undefined;
      variantsInput = [
        {
          id: existing?.id,
          color: "Default",
          colorHex: "#000000",
          sku: existing?.sku ?? `${slug}-default`.toUpperCase(),
          stock: data.stock ?? 0,
          priceOverride: undefined,
          imageUrl: undefined,
          imageAlt: undefined
        }
      ];
    }
    const variants: Variant[] = variantsInput.map((v) => ({
      id: v.id ?? newId("var"),
      productId,
      color: v.color,
      colorHex: v.colorHex.toLowerCase(),
      sku: v.sku,
      stock: v.stock,
      priceOverride: v.priceOverride,
      images: v.imageUrl
        ? [{ id: newId("img"), url: v.imageUrl, alt: v.imageAlt || v.color || data.name, sort: 0 }]
        : []
    }));

    // Normalise sizes: trim labels, drop empties, dedupe by case-insensitive label
    // so admins can't accidentally save "M" and "m" as separate sizes.
    const seenSize = new Set<string>();
    const sizes: ProductSize[] = [];
    for (const s of data.sizes ?? []) {
      const label = s.label.trim();
      if (!label) continue;
      const key = label.toLowerCase();
      if (seenSize.has(key)) continue;
      seenSize.add(key);
      sizes.push({ label, enabled: s.enabled });
    }

    const payload: Omit<Product, "createdAt" | "updatedAt"> = {
      id: productId,
      slug,
      name: data.name,
      description: data.description,
      basePrice: data.basePrice,
      salePrice: data.salePrice,
      fabric: data.fabric,
      weave: data.weave,
      occasion: data.occasion,
      lengthMeters: data.lengthMeters,
      blousePieceIncluded: data.blousePieceIncluded,
      careInstructions: data.careInstructions,
      categoryId: data.categoryId,
      images,
      variants,
      sizes: sizes.length > 0 ? sizes : undefined,
      featured: data.featured,
      published: data.published
    };

    if (data.id) {
      const updated = await productRepo.update(data.id, payload);
      if (!updated) {
        // Fallback: if record was not found by update, create it with this ID
        await productRepo.create({ ...payload, id: data.id });
      }
    } else {
      await productRepo.create(payload);
    }

    try {
      revalidatePath("/admin/products");
      revalidatePath("/products");
      revalidatePath(`/products/${slug}`);
      revalidatePath("/");
    } catch {
      // Ignore revalidation error so save succeeds
    }
    return { ok: true, data: { slug } };
  } catch (err) {
    console.error("[upsertProduct] Error:", err);
    return { ok: false, error: (err as Error).message || "Failed to save product" };
  }
}

export async function deleteProduct(id: string): Promise<ActionResult> {
  try {
    await requireSuperAdmin();
    const removed = await productRepo.remove(id);
    if (!removed) return { ok: false, error: "not_found" };
    try {
      revalidatePath("/admin/products");
      revalidatePath("/products");
    } catch {
      // Ignore revalidation error
    }
    return { ok: true };
  } catch (err) {
    console.error("[deleteProduct] Error:", err);
    return { ok: false, error: (err as Error).message || "Failed to delete product" };
  }
}

// Persist the admin-chosen display order for products within a catalog (weave).
// Writes sequential `sort` values (10, 20, 30…) so later single-row nudges can slot
// in-between without rewriting every row.
export async function reorderCatalogProducts(
  catalogSlug: string,
  orderedIds: string[]
): Promise<ActionResult<{ updated: number }>> {
  await requireAdmin();
  if (!catalogSlug) return { ok: false, error: "missing_catalog" };
  let updated = 0;
  for (let i = 0; i < orderedIds.length; i++) {
    const res = await productRepo.update(orderedIds[i], { sort: (i + 1) * 10 });
    if (res) updated++;
  }
  revalidatePath("/admin/products");
  revalidatePath("/admin/products/reorder");
  revalidatePath("/products");
  return { ok: true, data: { updated } };
}

// Duplicate an existing product into a new draft. Appends "(Copy)" to the name,
// generates a unique slug, clears featured flag, and zeroes variant stock so the
// clone can't accidentally be listed with real inventory before the admin reviews it.
export async function duplicateProduct(id: string): Promise<ActionResult<{ id: string; slug: string }>> {
  try {
    await requireAdmin();
    const source = await productRepo.findById(id);
    if (!source) return { ok: false, error: "not_found" };

    const newProductId = newId("prd");
    const baseSlug = `${source.slug}-copy`;
    let slug = `${baseSlug}-${Date.now().toString(36)}`;

    // Ensure slug uniqueness across products
    const allProducts = await readCollection<Product>("products");
    let counter = 1;
    while (allProducts.some((p) => p.slug === slug)) {
      slug = `${baseSlug}-${Date.now().toString(36)}-${counter}`;
      counter++;
      if (counter > 100) break;
    }

    const images: ProductImage[] = (source.images || []).map((img, i) => ({
      id: newId("img"),
      url: img.url,
      alt: img.alt || `${source.name} (Copy)`,
      sort: img.sort ?? i
    }));

    const sourceVariants =
      source.variants && source.variants.length > 0
        ? source.variants
        : [
            {
              id: newId("var"),
              productId: newProductId,
              color: "Default",
              colorHex: "#000000",
              sku: `${slug}-DEFAULT`.toUpperCase(),
              stock: 0,
              images: []
            }
          ];

    const variants: Variant[] = sourceVariants.map((v) => ({
      id: newId("var"),
      productId: newProductId,
      color: v.color || "Default",
      colorHex: v.colorHex || "#000000",
      sku: `${v.sku || slug}-copy-${Date.now().toString(36).slice(-4)}`,
      stock: 0,
      priceOverride: v.priceOverride,
      images: (v.images || []).map((img, i) => ({
        id: newId("img"),
        url: img.url,
        alt: img.alt || v.color || "",
        sort: img.sort ?? i
      }))
    }));

    const payload: Omit<Product, "createdAt" | "updatedAt"> & { id: string } = {
      id: newProductId,
      slug,
      name: `${source.name} (Copy)`,
      description: source.description,
      basePrice: source.basePrice,
      salePrice: source.salePrice,
      fabric: source.fabric,
      weave: source.weave,
      occasion: source.occasion,
      lengthMeters: source.lengthMeters,
      blousePieceIncluded: source.blousePieceIncluded,
      careInstructions: source.careInstructions,
      categoryId: source.categoryId,
      images,
      variants,
      featured: false,
      published: false
    };

    const created = await productRepo.create(payload);
    try {
      revalidatePath("/admin/products");
    } catch {
      // Ignore revalidation error
    }
    return { ok: true, data: { id: created.id, slug: created.slug } };
  } catch (err) {
    console.error("[duplicateProduct] Error:", err);
    return { ok: false, error: (err as Error).message || "Failed to duplicate product" };
  }
}

export async function toggleProductPublished(id: string, published: boolean): Promise<ActionResult> {
  await requireAdmin();
  const updated = await productRepo.update(id, { published });
  if (!updated) return { ok: false, error: "not_found" };
  revalidatePath("/admin/products");
  revalidatePath("/products");
  revalidatePath(`/products/${updated.slug}`);
  return { ok: true };
}

export async function toggleProductFeatured(id: string, featured: boolean): Promise<ActionResult> {
  await requireAdmin();
  const updated = await productRepo.update(id, { featured });
  if (!updated) return { ok: false, error: "not_found" };
  revalidatePath("/admin/products");
  revalidatePath("/");
  revalidatePath("/products");
  return { ok: true };
}

// Role management is ALWAYS super_admin only. Guards: can't change your own role,
// can't demote the last super_admin, can't demote the last admin.
export async function setUserRole(
  userId: string,
  role: "customer" | "admin" | "super_admin"
): Promise<ActionResult> {
  const session = await requireSuperAdmin();
  if (userId === session.userId) {
    return { ok: false, error: "cannot_change_own_role" };
  }
  const users = await userRepo.list();
  const target = users.find((u) => u.id === userId);
  if (!target) return { ok: false, error: "not_found" };

  // Protect against locking out the admin surface
  if (target.role === "super_admin" && role !== "super_admin") {
    const supers = users.filter((u) => u.role === "super_admin");
    if (supers.length <= 1) {
      return { ok: false, error: "cannot_demote_last_super_admin" };
    }
  }
  if (target.role === "admin" && role === "customer") {
    const admins = users.filter((u) => u.role === "admin" || u.role === "super_admin");
    if (admins.length <= 1) {
      return { ok: false, error: "cannot_demote_last_admin" };
    }
  }

  const updated = await userRepo.update(userId, { role });
  if (!updated) return { ok: false, error: "not_found" };
  revalidatePath("/admin/customers");
  return { ok: true };
}

const categorySchema = z
  .object({
    id: z.string().optional(),
    name: z.string().trim().min(2),
    slug: z.string().trim().optional(),
    description: z.string().trim().optional(),
    image: z.string().optional(),
    headerImage: z.string().optional(),
    sort: z.coerce.number().default(0),
    codAdvanceType: z.enum(["percent", "fixed"]).optional(),
    codAdvanceValue: z.coerce.number().min(0).optional(),
    codMinOrderPaise: z.coerce.number().int().min(0).optional()
  })
  .refine(
    (d) =>
      d.codAdvanceType !== "percent" ||
      d.codAdvanceValue === undefined ||
      d.codAdvanceValue <= 100,
    { path: ["codAdvanceValue"], message: "Percent must be between 0 and 100" }
  );

export async function upsertCategory(values: z.input<typeof categorySchema>): Promise<ActionResult> {
  await requireAdmin();
  const parsed = categorySchema.safeParse(values);
  if (!parsed.success) {
    return {
      ok: false,
      error: "invalid_input",
      issues: parsed.error.flatten().fieldErrors as Record<string, string[]>
    };
  }
  const d = parsed.data;
  const slug = d.slug?.trim() ? slugify(d.slug) : slugify(d.name);
  const codConfigProvided =
    d.codAdvanceType !== undefined || d.codAdvanceValue !== undefined;
  const payload = {
    slug,
    name: d.name,
    description: d.description || undefined,
    image: d.image || undefined,
    headerImage: d.headerImage || undefined,
    sort: d.sort,
    codAdvanceType: codConfigProvided ? d.codAdvanceType ?? "percent" : undefined,
    codAdvanceValue: codConfigProvided ? d.codAdvanceValue : undefined,
    codMinOrderPaise: d.codMinOrderPaise
  };
  if (d.id) {
    const updated = await categoryRepo.update(d.id, payload);
    if (!updated) return { ok: false, error: "not_found" };
  } else {
    await categoryRepo.create(payload);
  }
  revalidatePath("/admin/categories");
  revalidatePath("/");
  revalidatePath("/products");
  revalidatePath(`/category/${slug}`);
  return { ok: true };
}

export async function deleteCategory(id: string): Promise<ActionResult> {
  await requireSuperAdmin();
  const removed = await categoryRepo.remove(id);
  if (!removed) return { ok: false, error: "not_found" };
  revalidatePath("/admin/categories");
  revalidatePath("/");
  revalidatePath("/products");
  return { ok: true };
}

const catalogSchema = z.object({
  id: z.string().optional(),
  name: z.string().trim().min(2, "Name is required"),
  slug: z.string().trim().optional(),
  sort: z.coerce.number().default(0),
  imageUrl: z
    .string()
    .trim()
    .refine((v) => v === "" || /^https?:\/\//.test(v) || v.startsWith("/"), {
      message: "Upload an image or paste a valid URL"
    })
    .optional()
    .transform((v) => (v === "" ? undefined : v))
});

export async function upsertCatalog(values: z.input<typeof catalogSchema>): Promise<ActionResult> {
  await requireAdmin();
  const parsed = catalogSchema.safeParse(values);
  if (!parsed.success) {
    return {
      ok: false,
      error: "invalid_input",
      issues: parsed.error.flatten().fieldErrors as Record<string, string[]>
    };
  }
  const d = parsed.data;
  const slug = d.slug?.trim() ? slugify(d.slug) : slugify(d.name);
  const payload = { slug, name: d.name, sort: d.sort, imageUrl: d.imageUrl };
  if (d.id) {
    const updated = await catalogRepo.update(d.id, payload);
    if (!updated) return { ok: false, error: "not_found" };
  } else {
    await catalogRepo.create(payload);
  }
  revalidatePath("/admin/catalogs");
  revalidatePath("/admin/products");
  revalidatePath("/products");
  revalidatePath("/", "layout");
  return { ok: true };
}

export async function deleteCatalog(id: string): Promise<ActionResult> {
  await requireSuperAdmin();
  const removed = await catalogRepo.remove(id);
  if (!removed) return { ok: false, error: "not_found" };
  revalidatePath("/admin/catalogs");
  revalidatePath("/admin/products");
  revalidatePath("/products");
  revalidatePath("/", "layout");
  return { ok: true };
}

const pageBannerSchema = z.object({
  id: z.string().trim().min(1),
  page: z.string().trim().min(1),
  title: z.string().trim().min(1),
  subtitle: z.string().trim().optional(),
  imageUrl: z.string().optional()
});

export async function upsertPageBanner(values: z.input<typeof pageBannerSchema>): Promise<ActionResult> {
  await requireAdmin();
  const parsed = pageBannerSchema.safeParse(values);
  if (!parsed.success) {
    return {
      ok: false,
      error: "invalid_input",
      issues: parsed.error.flatten().fieldErrors as Record<string, string[]>
    };
  }
  const d = parsed.data;
  await pageBannerRepo.upsert({
    id: d.id,
    page: d.page,
    title: d.title,
    subtitle: d.subtitle || undefined,
    imageUrl: d.imageUrl || undefined
  });
  revalidatePath("/admin/categories");
  revalidatePath(d.page);
  return { ok: true };
}

const ORDER_STATUSES: OrderStatus[] = [
  "pending",
  "paid",
  "packed",
  "shipped",
  "delivered",
  "return_requested",
  "cancelled",
  "refunded"
];

export async function updateOrderStatus(
  orderId: string,
  status: OrderStatus,
  shipping?: { trackingId?: string; courier?: string }
): Promise<ActionResult> {
  await requireAdmin();
  if (!ORDER_STATUSES.includes(status)) return { ok: false, error: "invalid_status" };

  const currentOrder = await orderRepo.findById(orderId);
  if (!currentOrder) return { ok: false, error: "not_found" };

  // Enforce step-by-step status progression if status is changing
  if (status !== currentOrder.status) {
    if (currentOrder.status === "pending") {
      if (status !== "cancelled") {
        return {
          ok: false,
          error: "Payment is pending. Order cannot be advanced until payment is completed."
        };
      }
    } else {
      const allowed = VALID_ORDER_TRANSITIONS[currentOrder.status] ?? [];
      if (!allowed.includes(status)) {
        return {
          ok: false,
          error: `Invalid status transition from "${currentOrder.status}" to "${status}". Orders must progress step-by-step: Paid → Packed → Shipped → Delivered.`
        };
      }
    }
  }

  let updated = await orderRepo.updateStatus(orderId, status);
  if (!updated) return { ok: false, error: "not_found" };

  if (shipping) {
    const withShipping = await orderRepo.updateShipping(orderId, shipping);
    if (withShipping) updated = withShipping;
  }

  if (status === "shipped" || status === "delivered") {
    void sendStatusEmail(updated, status).catch((err) =>
      console.error("[status] email failed:", (err as Error).message)
    );
  }

  revalidatePath("/admin/orders");
  revalidatePath(`/admin/orders/${orderId}`);
  revalidatePath(`/account/orders/${orderId}`);
  revalidatePath("/account/orders");
  return { ok: true };
}

async function sendStatusEmail(order: Awaited<ReturnType<typeof orderRepo.findById>>, status: "shipped" | "delivered") {
  if (!order) return;
  const user = await userRepo.findById(order.userId);
  if (!user) return;
  const { subject, html } =
    status === "shipped"
      ? shippedEmail(order, { trackingId: order.trackingId, courier: order.courier })
      : deliveredEmail(order);
  await getMailProvider().send({
    to: user.email,
    subject,
    html,
    tags: { orderId: order.id, orderNumber: order.orderNumber, event: status }
  });
}

const couponSchema = z.object({
  id: z.string().optional(),
  code: z.string().trim().min(2).max(64),
  kind: z.enum(["percent", "fixed"]),
  value: z.coerce.number().min(1),
  minSubtotalPaise: z.coerce.number().int().min(0).default(0),
  maxDiscountPaise: z
    .union([z.coerce.number().int().min(1), z.literal("").transform(() => null)])
    .nullable()
    .optional(),
  description: z.string().trim().max(240).optional(),
  paymentRestriction: z.enum(["all", "online", "upi", "card", "netbanking"]).default("online"),
  firstOrderOnly: z.boolean().default(false),
  maxRedemptions: z
    .union([z.coerce.number().int().min(1), z.literal("").transform(() => null)])
    .nullable()
    .optional(),
  perUserLimit: z.coerce.number().int().min(0).default(1),
  expiresAt: z
    .union([z.string().trim().min(1), z.literal("").transform(() => null)])
    .nullable()
    .optional(),
  active: z.boolean().default(true),
  primary: z.boolean().default(false)
});

export type CouponFormValues = z.input<typeof couponSchema>;

export async function upsertCoupon(values: CouponFormValues): Promise<ActionResult> {
  await requireAdmin();
  const parsed = couponSchema.safeParse(values);
  if (!parsed.success) {
    return {
      ok: false,
      error: "invalid_input",
      issues: parsed.error.flatten().fieldErrors as Record<string, string[]>
    };
  }
  const d = parsed.data;
  if (d.kind === "percent" && d.value > 100) {
    return { ok: false, error: "invalid_input", issues: { value: ["Percent must be ≤ 100"] } };
  }

  const payload = {
    code: d.code,
    kind: d.kind,
    value: d.value,
    minSubtotalPaise: d.minSubtotalPaise,
    maxDiscountPaise: d.maxDiscountPaise ?? null,
    description: d.description?.trim() || undefined,
    paymentRestriction: d.paymentRestriction,
    firstOrderOnly: d.firstOrderOnly,
    maxRedemptions: d.maxRedemptions ?? null,
    perUserLimit: d.perUserLimit,
    expiresAt: d.expiresAt ? new Date(d.expiresAt).toISOString() : null,
    active: d.active,
    primary: d.primary
  };

  try {
    // Single-primary invariant: before persisting a primary=true coupon, demote
    // every other coupon so the checkout never sees two primaries.
    if (d.primary) {
      const all = await couponRepo.list();
      await Promise.all(
        all
          .filter((c) => c.id !== d.id && c.primary)
          .map((c) => couponRepo.update(c.id, { primary: false }))
      );
    }
    if (d.id) {
      const updated = await couponRepo.update(d.id, payload);
      if (!updated) return { ok: false, error: "not_found" };
    } else {
      await couponRepo.create(payload);
    }
  } catch (err) {
    if ((err as Error).message === "duplicate_code") {
      return { ok: false, error: "invalid_input", issues: { code: ["That code already exists"] } };
    }
    throw err;
  }
  revalidatePath("/admin/coupons");
  return { ok: true };
}

// Promote one coupon to Primary from the list view with a single click. Demotes
// every other coupon in the same transaction window so only one primary exists.
export async function setCouponPrimary(id: string): Promise<ActionResult> {
  await requireAdmin();
  const target = await couponRepo.findById(id);
  if (!target) return { ok: false, error: "not_found" };
  const all = await couponRepo.list();
  await Promise.all(
    all
      .filter((c) => c.id !== id && c.primary)
      .map((c) => couponRepo.update(c.id, { primary: false }))
  );
  const updated = await couponRepo.update(id, { primary: true });
  if (!updated) return { ok: false, error: "not_found" };
  revalidatePath("/admin/coupons");
  return { ok: true };
}

export async function toggleCouponActive(id: string, active: boolean): Promise<ActionResult> {
  await requireAdmin();
  const updated = await couponRepo.update(id, { active });
  if (!updated) return { ok: false, error: "not_found" };
  revalidatePath("/admin/coupons");
  return { ok: true };
}

export async function deleteCoupon(id: string): Promise<ActionResult> {
  await requireSuperAdmin();
  const removed = await couponRepo.remove(id);
  if (!removed) return { ok: false, error: "not_found" };
  revalidatePath("/admin/coupons");
  return { ok: true };
}

export async function deleteQuestion(id: string): Promise<ActionResult> {
  await requireAdmin();
  const removed = await questionRepo.remove(id);
  if (!removed) return { ok: false, error: "not_found" };
  revalidatePath("/admin/questions");
  return { ok: true };
}

// --- Bulk actions ------------------------------------------------------------

export async function bulkDeleteProducts(ids: string[]): Promise<ActionResult<{ deleted: number }>> {
  await requireSuperAdmin();
  if (ids.length === 0) return { ok: true, data: { deleted: 0 } };
  let deleted = 0;
  for (const id of ids) {
    if (await productRepo.remove(id)) deleted++;
  }
  revalidatePath("/admin/products");
  revalidatePath("/products");
  return { ok: true, data: { deleted } };
}

export async function bulkSetProductPublished(
  ids: string[],
  published: boolean
): Promise<ActionResult<{ updated: number }>> {
  await requireAdmin();
  if (ids.length === 0) return { ok: true, data: { updated: 0 } };
  let updated = 0;
  for (const id of ids) {
    const res = await productRepo.update(id, { published });
    if (res) updated++;
  }
  revalidatePath("/admin/products");
  revalidatePath("/products");
  return { ok: true, data: { updated } };
}

export async function bulkSetProductFeatured(
  ids: string[],
  featured: boolean
): Promise<ActionResult<{ updated: number }>> {
  await requireAdmin();
  if (ids.length === 0) return { ok: true, data: { updated: 0 } };
  let updated = 0;
  for (const id of ids) {
    const res = await productRepo.update(id, { featured });
    if (res) updated++;
  }
  revalidatePath("/admin/products");
  revalidatePath("/");
  return { ok: true, data: { updated } };
}

export async function dismissAbandonedCart(cartId: string): Promise<ActionResult> {
  await requireAdmin();
  const removed = await abandonedCartRepo.remove(cartId);
  if (!removed) return { ok: false, error: "not_found" };
  revalidatePath("/admin/abandoned-carts");
  return { ok: true };
}

export async function markCodCollected(orderId: string): Promise<ActionResult> {
  await requireAdmin();
  const order = await orderRepo.findById(orderId);
  if (!order) return { ok: false, error: "not_found" };
  if (order.paymentMode !== "cod") return { ok: false, error: "not_a_cod_order" };
  if ((order.amountDuePaise ?? 0) <= 0) return { ok: false, error: "nothing_due" };
  const updated = await orderRepo.markCodCollected(orderId);
  if (!updated) return { ok: false, error: "not_found" };
  revalidatePath("/admin/orders");
  revalidatePath(`/admin/orders/${orderId}`);
  revalidatePath(`/account/orders/${orderId}`);
  return { ok: true };
}

export async function bulkUpdateOrderStatus(
  orderIds: string[],
  status: OrderStatus
): Promise<ActionResult<{ updated: number }>> {
  await requireAdmin();
  if (orderIds.length === 0) return { ok: true, data: { updated: 0 } };
  let updated = 0;
  for (const id of orderIds) {
    const res = await updateOrderStatus(id, status);
    if (res.ok) updated++;
  }
  return { ok: true, data: { updated } };
}

export async function decideReturn(
  id: string,
  decision: "approved" | "rejected",
  adminNote: string
): Promise<ActionResult> {
  await requireAdmin();
  const ret = await returnRepo.findById(id);
  if (!ret) return { ok: false, error: "not_found" };
  if (ret.decision) return { ok: false, error: "already_decided" };

  const order = await orderRepo.findById(ret.orderId);
  if (!order) return { ok: false, error: "not_found" };

  let refundId: string | undefined;
  if (decision === "approved") {
    if (order.paymentId) {
      const payment = await paymentRepo.findById(order.paymentId);
      if (payment?.providerPaymentId) {
        try {
          const provider = getPaymentProvider();
          const refundablePaise =
            order.paymentMode === "cod"
              ? Math.min(order.amountPaidPaise ?? 0, payment.amountPaise)
              : order.totalPaise;
          if (refundablePaise > 0) {
            const refund = await provider.refund({
              providerPaymentId: payment.providerPaymentId,
              amountPaise: refundablePaise,
              notes: { orderId: order.id, returnId: ret.id }
            });
            refundId = refund.refundId;
          }
        } catch (err) {
          return { ok: false, error: `refund_failed:${(err as Error).message}` };
        }
      }
    }
    await orderRepo.updateStatus(ret.orderId, "refunded");
  } else {
    await orderRepo.updateStatus(ret.orderId, "delivered");
  }

  await returnRepo.decide(id, decision, adminNote, refundId);

  try {
    const user = await userRepo.findById(ret.userId);
    if (user) {
      const { subject, html } = returnDecisionEmail({
        customerName: user.name,
        orderNumber: order.orderNumber,
        decision,
        note: adminNote,
        refundId
      });
      await getMailProvider().send({
        to: user.email,
        subject,
        html,
        tags: { orderId: order.id, returnId: id, decision }
      });
    }
  } catch (err) {
    console.error("[return] decision email failed:", (err as Error).message);
  }

  revalidatePath("/admin/returns");
  revalidatePath(`/admin/orders/${ret.orderId}`);
  revalidatePath(`/account/orders/${ret.orderId}`);
  return { ok: true };
}

const imageRef = z
  .string()
  .trim()
  .refine((v) => /^https?:\/\//.test(v) || v.startsWith("/"), {
    message: "Upload an image or paste a full URL"
  });

const heroSlideSchema = z.object({
  id: z.string().optional(),
  imageUrl: imageRef,
  imageAlt: z.string().trim().min(1, "Alt text is required"),
  eyebrow: z.string().trim().default(""),
  headline: z.string().trim().min(1, "Headline is required"),
  headlineItalic: z.string().trim().default(""),
  subheadline: z.string().trim().default(""),
  ctaPrimaryLabel: z.string().trim().default(""),
  ctaPrimaryHref: z.string().trim().default(""),
  ctaSecondaryLabel: z.string().trim().default(""),
  ctaSecondaryHref: z.string().trim().default(""),
  featureImageUrl: z.union([imageRef, z.literal("")]).default(""),
  featureImageAlt: z.string().trim().default(""),
  featureEyebrow: z.string().trim().default(""),
  featureTitle: z.string().trim().default(""),
  featureSubtitle: z.string().trim().default(""),
  // Slug of a real published product to feature in the hero quick-view modal.
  // Empty string = no linked product (quick-view falls back to navigation).
  featureProductSlug: z.string().trim().default(""),
  sort: z.coerce.number().int().default(0),
  active: z.boolean().default(true)
});

export type HeroSlideFormValues = z.input<typeof heroSlideSchema>;

export async function upsertHeroSlide(values: HeroSlideFormValues): Promise<ActionResult> {
  await requireAdmin();
  const parsed = heroSlideSchema.safeParse(values);
  if (!parsed.success) {
    return {
      ok: false,
      error: "invalid_input",
      issues: parsed.error.flatten().fieldErrors as Record<string, string[]>
    };
  }
  const { id, ...payload } = parsed.data;
  if (id) {
    const updated = await heroSlideRepo.update(id, payload);
    if (!updated) return { ok: false, error: "not_found" };
  } else {
    await heroSlideRepo.create(payload);
  }
  revalidatePath("/admin/hero-slides");
  revalidatePath("/");
  return { ok: true };
}

export async function deleteHeroSlide(id: string): Promise<ActionResult> {
  await requireAdmin();
  const removed = await heroSlideRepo.remove(id);
  if (!removed) return { ok: false, error: "not_found" };
  revalidatePath("/admin/hero-slides");
  revalidatePath("/");
  return { ok: true };
}

export async function toggleHeroSlideActive(id: string, active: boolean): Promise<ActionResult> {
  await requireAdmin();
  const updated = await heroSlideRepo.update(id, { active });
  if (!updated) return { ok: false, error: "not_found" };
  revalidatePath("/admin/hero-slides");
  revalidatePath("/");
  return { ok: true };
}

const announcementSchema = z.object({
  id: z.string().optional(),
  text: z.string().trim().min(1, "Text is required"),
  link: z.string().trim().default(""),
  sort: z.coerce.number().int().default(0),
  active: z.boolean().default(true)
});

export type AnnouncementFormValues = z.input<typeof announcementSchema>;

export async function upsertAnnouncement(values: AnnouncementFormValues): Promise<ActionResult> {
  await requireAdmin();
  const parsed = announcementSchema.safeParse(values);
  if (!parsed.success) {
    return {
      ok: false,
      error: "invalid_input",
      issues: parsed.error.flatten().fieldErrors as Record<string, string[]>
    };
  }
  const { id, ...payload } = parsed.data;
  if (id) {
    const updated = await announcementRepo.update(id, payload);
    if (!updated) return { ok: false, error: "not_found" };
  } else {
    await announcementRepo.create(payload);
  }
  revalidatePath("/admin/announcements");
  revalidatePath("/", "layout");
  return { ok: true };
}

export async function deleteAnnouncement(id: string): Promise<ActionResult> {
  await requireAdmin();
  const removed = await announcementRepo.remove(id);
  if (!removed) return { ok: false, error: "not_found" };
  revalidatePath("/admin/announcements");
  revalidatePath("/", "layout");
  return { ok: true };
}

export async function toggleAnnouncementActive(id: string, active: boolean): Promise<ActionResult> {
  await requireAdmin();
  const updated = await announcementRepo.update(id, { active });
  if (!updated) return { ok: false, error: "not_found" };
  revalidatePath("/admin/announcements");
  revalidatePath("/", "layout");
  return { ok: true };
}

const journalPostSchema = z.object({
  id: z.string().optional(),
  slug: z.string().trim().optional(),
  title: z.string().trim().min(2, "Title is required"),
  excerpt: z.string().trim().min(1, "Excerpt is required"),
  heroImage: z
    .union([
      z.string().trim().refine((v) => /^https?:\/\//.test(v) || v.startsWith("/"), {
        message: "Upload or paste a valid image URL"
      }),
      z.literal("").transform(() => undefined)
    ])
    .optional(),
  publishedAt: z.string().trim().min(1, "Published date is required"),
  tags: z.array(z.string().trim().min(1)).default([]),
  relatedProductSlugs: z.array(z.string().trim().min(1)).default([]),
  draft: z.boolean().default(false),
  content: z.string().trim().min(1, "Article body is required")
});

export type JournalPostFormValues = z.input<typeof journalPostSchema>;

export async function upsertJournalPost(
  values: JournalPostFormValues
): Promise<ActionResult<{ slug: string }>> {
  await requireAdmin();
  const parsed = journalPostSchema.safeParse(values);
  if (!parsed.success) {
    return {
      ok: false,
      error: "invalid_input",
      issues: parsed.error.flatten().fieldErrors as Record<string, string[]>
    };
  }
  const d = parsed.data;
  const slug = d.slug?.trim() ? slugify(d.slug) : slugify(d.title);

  const payload = {
    slug,
    title: d.title,
    excerpt: d.excerpt,
    heroImage: d.heroImage,
    publishedAt: d.publishedAt,
    tags: d.tags,
    relatedProductSlugs: d.relatedProductSlugs,
    draft: d.draft,
    content: d.content
  };

  if (d.id) {
    const updated = await postRepo.update(d.id, payload);
    if (!updated) return { ok: false, error: "not_found" };
  } else {
    await postRepo.create(payload);
  }

  revalidatePath("/admin/journal");
  revalidatePath("/journal");
  revalidatePath(`/journal/${slug}`);
  return { ok: true, data: { slug } };
}

export async function deleteJournalPost(id: string): Promise<ActionResult> {
  await requireSuperAdmin();
  const removed = await postRepo.remove(id);
  if (!removed) return { ok: false, error: "not_found" };
  revalidatePath("/admin/journal");
  revalidatePath("/journal");
  return { ok: true };
}

// --- Shipping charges --------------------------------------------------------

const shippingRowSchema = z.object({
  state: z.enum(INDIAN_STATES, { message: "Unknown state" }),
  chargePaise: z.coerce.number().int().min(0, "Charge cannot be negative"),
  freeAbovePaise: z
    .union([z.coerce.number().int().min(0), z.literal("").transform(() => null), z.null()])
    .nullable()
    .default(null),
  active: z.boolean().default(true)
});

const shippingChargesSchema = z.object({
  defaults: z.object({
    defaultChargePaise: z.coerce.number().int().min(0, "Default charge cannot be negative"),
    defaultFreeAbovePaise: z
      .union([z.coerce.number().int().min(0), z.literal("").transform(() => null), z.null()])
      .nullable()
      .default(null)
  }),
  rows: z.array(shippingRowSchema)
});

export type ShippingChargesFormValues = z.input<typeof shippingChargesSchema>;

export async function bulkUpsertShippingCharges(
  values: ShippingChargesFormValues
): Promise<ActionResult> {
  await requireAdmin();
  const parsed = shippingChargesSchema.safeParse(values);
  if (!parsed.success) {
    return {
      ok: false,
      error: "invalid_input",
      issues: parsed.error.flatten().fieldErrors as Record<string, string[]>
    };
  }
  const d = parsed.data;
  await shippingChargesRepo.setDefaults({
    defaultChargePaise: d.defaults.defaultChargePaise,
    defaultFreeAbovePaise: d.defaults.defaultFreeAbovePaise
  });
  await shippingChargesRepo.bulkUpsert(
    d.rows.map((r) => ({
      state: r.state,
      chargePaise: r.chargePaise,
      freeAbovePaise: r.freeAbovePaise,
      active: r.active
    }))
  );
  revalidatePath("/admin/shipping-charges");
  revalidatePath("/checkout");
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Policies & Legal Pages (Privacy Policy, Terms of Service, etc.)
// ---------------------------------------------------------------------------

const policySchema = z.object({
  id: z.string().optional(),
  slug: z
    .string()
    .trim()
    .min(2, "Slug must be at least 2 characters")
    .regex(/^[a-z0-9-]+$/, "Slug can only contain lowercase letters, numbers, and hyphens"),
  title: z.string().trim().min(2, "Title is required"),
  kicker: z.string().trim().default("Legal"),
  effectiveDate: z.string().trim().default(""),
  lede: z.string().trim().default(""),
  content: z.string().trim().min(1, "Content is required")
});

export type PolicyFormValues = z.input<typeof policySchema>;

export async function upsertPolicy(values: PolicyFormValues) {
  await requireAdmin();
  const parsed = policySchema.safeParse(values);
  if (!parsed.success) {
    return {
      ok: false,
      error: "invalid_input",
      issues: parsed.error.flatten().fieldErrors as Record<string, string[]>
    };
  }

  const saved = await policyRepo.upsert(parsed.data);
  revalidatePath("/admin/policies");
  revalidatePath(`/${saved.slug}`);
  revalidatePath("/privacy");
  revalidatePath("/terms");
  revalidatePath("/shipping-returns");
  return { ok: true, policy: saved };
}

export async function deletePolicy(id: string) {
  await requireAdmin();
  const existing = await policyRepo.findById(id);
  const removed = await policyRepo.remove(id);
  if (removed && existing) {
    revalidatePath("/admin/policies");
    revalidatePath(`/${existing.slug}`);
    revalidatePath("/privacy");
    revalidatePath("/terms");
    revalidatePath("/shipping-returns");
  }
  return { ok: removed };
}

