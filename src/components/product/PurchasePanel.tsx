"use client";
import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, ShoppingBag, Zap } from "lucide-react";
import type { Product } from "@/types/product";
import type { Coupon } from "@/types/coupon";
import { useCartStore } from "@/features/cart/cart.store";
import { makeCartLineKey } from "@/features/cart/cart.types";
import { useSelectedVariantStore } from "@/features/products/selected-variant.store";
import { track } from "@/features/analytics/track";
import { cn, formatINR } from "@/lib/utils";
import { WishlistButton } from "./WishlistButton";
import {
  PaymentMethodModal,
  type PaymentChoice
} from "@/components/checkout/PaymentMethodModal";

const MAX_PURCHASE_LIMIT = 30;

export function PurchasePanel({
  product,
  coupons = []
}: {
  product: Product;
  coupons?: Coupon[];
}) {
  const firstInStock = useMemo(
    () => product.variants.find((v) => v.stock > 0) ?? product.variants[0],
    [product.variants]
  );
  const [quantity, setQuantity] = useState(1);
  const [typedQty, setTypedQty] = useState("1");
  const [justAdded, setJustAdded] = useState(false);
  const [buyingNow, setBuyingNow] = useState(false);
  const [paymentModalOpen, setPaymentModalOpen] = useState(false);
  const addItem = useCartStore((s) => s.addItem);
  const storeVariantId = useSelectedVariantStore((s) =>
    s.productId === product.id ? s.variantId : null
  );
  const resetSelectedVariant = useSelectedVariantStore((s) => s.reset);
  const router = useRouter();

  // The store is the single source of truth for the active variant.
  // Fallback to firstInStock on first render before anyone has selected one.
  // This replaces the previous bi-directional useEffect sync, which created an
  // infinite update loop whenever the store and local state briefly disagreed.
  const variantId = storeVariantId ?? firstInStock?.id ?? "";
  const variant = product.variants.find((v) => v.id === variantId) ?? firstInStock;

  // Reset quantity whenever the chosen variant changes.
  useEffect(() => {
    setQuantity(1);
    setTypedQty("1");
  }, [variantId]);

  // Enabled sizes drive the size selector; an empty list hides it entirely.
  const availableSizes = useMemo(
    () => (product.sizes ?? []).filter((s) => s.enabled && s.label.trim().length > 0),
    [product.sizes]
  );
  const hasSizes = availableSizes.length > 0;
  const [selectedSize, setSelectedSize] = useState<string | null>(null);

  // Reset the size whenever the colour-variant changes so a stale size can't
  // silently follow onto a different variant row.
  useEffect(() => {
    setSelectedSize(null);
  }, [variantId]);
  // If the admin trimmed the size list after the shopper picked one, un-pick it.
  useEffect(() => {
    if (selectedSize && !availableSizes.some((s) => s.label === selectedSize)) {
      setSelectedSize(null);
    }
  }, [availableSizes, selectedSize]);

  // Clear the shared store on unmount so another product page starts clean.
  useEffect(() => {
    return () => resetSelectedVariant();
  }, [resetSelectedVariant]);
  const unitPrice = variant?.priceOverride ?? product.salePrice ?? product.basePrice;
  const outOfStock = !variant || variant.stock === 0;
  const maxQty = Math.max(1, Math.min(MAX_PURCHASE_LIMIT, variant?.stock ?? 1));

  const handleStep = (delta: number) => {
    if (outOfStock) return;
    const current = parseInt(typedQty, 10) || quantity;
    const next = Math.max(1, Math.min(maxQty, current + delta));
    setQuantity(next);
    setTypedQty(String(next));
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value;
    if (val === "") {
      setTypedQty("");
      return;
    }
    const clean = val.replace(/\D/g, "");
    if (clean === "") {
      setTypedQty("");
      return;
    }
    const num = parseInt(clean, 10);
    if (isNaN(num)) {
      setTypedQty("");
      return;
    }
    if (num > maxQty) {
      setQuantity(maxQty);
      setTypedQty(String(maxQty));
    } else {
      setQuantity(num);
      setTypedQty(clean);
    }
  };

  const handleInputBlur = () => {
    const parsed = parseInt(typedQty, 10);
    if (!typedQty || isNaN(parsed) || parsed < 1) {
      setQuantity(1);
      setTypedQty("1");
    } else {
      const clamped = Math.max(1, Math.min(maxQty, parsed));
      setQuantity(clamped);
      setTypedQty(String(clamped));
    }
  };

  const effectiveQty = Math.max(1, Math.min(maxQty, parseInt(typedQty, 10) || quantity || 1));

  const addToCart = () => {
    if (!variant || outOfStock) return false;
    if (hasSizes && !selectedSize) return false;
    setQuantity(effectiveQty);
    setTypedQty(String(effectiveQty));
    const size = hasSizes ? selectedSize ?? undefined : undefined;
    addItem({
      productId: product.id,
      variantId: variant.id,
      size,
      lineKey: makeCartLineKey(variant.id, size),
      slug: product.slug,
      name: product.name,
      // "Default" is the sentinel for products with no colour options — don't
      // surface it to customers in cart / checkout / order summaries.
      variantLabel: variant.color === "Default" ? "" : variant.color,
      // Prefer the chosen variant's first image — the cart should show the colour
      // the customer picked, not the product-level default.
      image: variant.images?.[0]?.url ?? product.images[0]?.url ?? "",
      unitPricePaise: unitPrice,
      quantity: effectiveQty,
      maxStock: Math.min(MAX_PURCHASE_LIMIT, variant.stock)
    });
    track.addToCart({
      productId: product.id,
      variantId: variant.id,
      priceInr: Math.round(unitPrice / 100)
    });
    return true;
  };

  const handleAdd = () => {
    if (!addToCart()) return;
    setJustAdded(true);
    setTimeout(() => setJustAdded(false), 1600);
  };

  const handleBuyNow = () => {
    if (!variant || outOfStock) return;
    if (hasSizes && !selectedSize) return;
    setPaymentModalOpen(true);
  };

  const handlePaymentChoice = (choice: PaymentChoice) => {
    if (!addToCart()) {
      setPaymentModalOpen(false);
      return;
    }
    setPaymentModalOpen(false);
    setBuyingNow(true);
    router.push(`/checkout?payment=${choice === "prepaid" ? "online" : "cod"}`);
  };

  // Match /api/checkout/coupons: only a coupon promoted to primary auto-applies.
  const primaryCoupon = coupons.find((c) => c.primary) ?? null;

  // A single "Default" variant signals a product with no colour options
  // (set via the admin Basics → Stock field). Hide the colour label entirely.
  const isDefaultOnly =
    product.variants.length === 1 && product.variants[0].color === "Default";

  const sizeRequiredButMissing = hasSizes && !selectedSize;

  return (
    <div className="space-y-6">
      {!isDefaultOnly && (
        <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-brand-plum">
          Colour · <span className="text-purple-700 font-bold">{variant?.color ?? "—"}</span>
        </p>
      )}

      {hasSizes && (
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-brand-plum">
            Size · <span className="text-purple-700 font-bold">{selectedSize ?? "Choose one"}</span>
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            {availableSizes.map((s) => {
              const active = selectedSize === s.label;
              return (
                <button
                  key={s.label}
                  type="button"
                  onClick={() => setSelectedSize(s.label)}
                  className={cn(
                    "min-w-11 rounded-xl border px-3 py-2 text-sm font-semibold transition",
                    active
                      ? "border-brand-purple bg-brand-purple text-white shadow-sm"
                      : "border-purple-200 bg-white text-brand-plum hover:border-brand-purple hover:bg-purple-50"
                  )}
                  aria-pressed={active}
                >
                  {s.label}
                </button>
              );
            })}
          </div>
          {sizeRequiredButMissing && (
            <p className="mt-2 text-[11px] font-medium text-rose-600">
              Please select a size before adding to cart.
            </p>
          )}
        </div>
      )}

      <div className="flex items-center gap-4">
        <div className="inline-flex items-center rounded-xl border border-purple-200 bg-white shadow-xs overflow-hidden">
          <button
            type="button"
            onClick={() => handleStep(-1)}
            className="flex h-10 w-10 items-center justify-center text-lg text-purple-800 transition hover:text-brand-plum hover:bg-purple-50 disabled:opacity-30 disabled:cursor-not-allowed"
            disabled={effectiveQty <= 1 || outOfStock}
            aria-label="Decrease quantity"
          >
            −
          </button>
          <input
            type="text"
            inputMode="numeric"
            pattern="[0-9]*"
            value={typedQty}
            onChange={handleInputChange}
            onBlur={handleInputBlur}
            disabled={outOfStock}
            className="h-10 w-12 border-x border-purple-100 bg-transparent text-center text-sm font-semibold text-brand-plum focus:bg-purple-50/50 focus:outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
            aria-label="Quantity"
          />
          <button
            type="button"
            onClick={() => handleStep(1)}
            className="flex h-10 w-10 items-center justify-center text-lg text-purple-800 transition hover:text-brand-plum hover:bg-purple-50 disabled:opacity-30 disabled:cursor-not-allowed"
            disabled={effectiveQty >= maxQty || outOfStock}
            aria-label="Increase quantity"
          >
            +
          </button>
        </div>
        <div className="flex flex-col">
          <span className="text-sm font-medium text-purple-900/80">
            {outOfStock ? "Out of stock" : `${variant?.stock} sarees left in loom`}
          </span>
          {!outOfStock && variant && variant.stock > MAX_PURCHASE_LIMIT && (
            <span className="text-[11px] text-purple-900/60">Max 30 per order</span>
          )}
        </div>
      </div>

      <div className="flex flex-col gap-3 sm:flex-row">
        <button
          type="button"
          onClick={handleAdd}
          disabled={outOfStock || buyingNow || sizeRequiredButMissing}
          title={sizeRequiredButMissing ? "Select a size to continue" : undefined}
          className={cn(
            "btn-ghost flex-1 !border-purple-300 hover:!bg-purple-50 !text-brand-plum font-semibold rounded-xl py-3.5 transition",
            justAdded && "!border-brand-purple !bg-brand-purple !text-white"
          )}
        >
          {justAdded ? (
            <>
              <Check className="h-4 w-4" /> Added to cart
            </>
          ) : outOfStock ? (
            "Sold out"
          ) : sizeRequiredButMissing ? (
            "Select a size"
          ) : (
            <>
              <ShoppingBag className="h-4 w-4" /> Add to cart
            </>
          )}
        </button>
        <button
          type="button"
          onClick={handleBuyNow}
          disabled={outOfStock || buyingNow || sizeRequiredButMissing}
          title={sizeRequiredButMissing ? "Select a size to continue" : undefined}
          className="btn-primary flex-1 font-semibold rounded-xl py-3.5 transition shadow-md shadow-brand-deep/20"
        >
          <Zap className="h-4 w-4 text-amber-300 fill-amber-300" />
          {buyingNow
            ? "Redirecting to Checkout…"
            : outOfStock
              ? "Sold out"
              : sizeRequiredButMissing
                ? "Select a size"
                : `Direct Buy Now · ${formatINR(unitPrice * effectiveQty)}`}
        </button>
      </div>

      <WishlistButton productId={product.id} variant="full" />

      <div className="rounded-xl border border-purple-200/80 bg-gradient-to-r from-purple-50 to-amber-50/40 p-3 text-xs text-purple-950 flex items-center gap-2.5">
        <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse shrink-0"></span>
        <span>
          <strong>Loom Direct Guarantee:</strong> 100% Authentic Handloom · Free shipping in Tamil Nadu &amp; India · 7-day hassle-free return
        </span>
      </div>

      <PaymentMethodModal
        open={paymentModalOpen}
        onClose={() => setPaymentModalOpen(false)}
        onSelect={handlePaymentChoice}
        primaryCoupon={primaryCoupon}
        subtotalPaise={unitPrice * effectiveQty}
      />
    </div>
  );
}
