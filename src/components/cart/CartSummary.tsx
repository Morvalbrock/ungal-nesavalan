"use client";
import Link from "next/link";
import { BadgePercent, Tag } from "lucide-react";
import { useCartTotals } from "@/features/cart/cart.store";
import { useAppliedCouponStore } from "@/features/coupons/applied-coupon.store";
import { isCouponCompatibleWithPayment } from "@/features/coupons/format";
import type { OnlinePaymentMethod } from "@/types/coupon";
import { formatINR } from "@/lib/utils";

export function CartSummary({
  showCheckoutButton = true,
  shippingPaise,
  paymentMode,
  onlineMethod
}: {
  showCheckoutButton?: boolean;
  // When undefined, the summary renders "Calculated at checkout" and omits
  // shipping from the total — because shipping is state-based and the state
  // isn't known until the customer picks it in checkout step 2.
  shippingPaise?: number;
  paymentMode?: "prepaid" | "cod";
  onlineMethod?: OnlinePaymentMethod;
}) {
  const { subtotal, count } = useCartTotals();
  const applied = useAppliedCouponStore((s) => s.coupon);
  // COD never carries a coupon — explicit guard keeps the UI honest even if a
  // stale coupon is still in the store mid-transition.
  const paymentOk =
    paymentMode === "cod"
      ? false
      : paymentMode
        ? isCouponCompatibleWithPayment(applied?.paymentRestriction, paymentMode, onlineMethod)
        : true;
  const discount =
    applied && applied.subtotalPaise === subtotal && paymentOk ? applied.discountPaise : 0;
  const shippingKnown = typeof shippingPaise === "number";
  const total = Math.max(0, subtotal - discount + (shippingKnown ? shippingPaise : 0));
  const hasDiscount = discount > 0 && Boolean(applied);
  const savingsTotal = discount; // shipping excluded; strictly coupon savings

  return (
    <div className="rounded-2xl border border-purple-100 bg-white shadow-xs overflow-hidden">
      {/* Flipkart-style header: title left, live savings pill right */}
      <div className="flex items-start justify-between gap-3 px-6 pt-6 pb-4">
        <h2 className="font-heritage text-2xl font-bold text-brand-plum leading-tight">
          Price Details
        </h2>
        {hasDiscount && (
          <div className="shrink-0 rounded-lg border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-right">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-emerald-800">
              You save
            </p>
            <p className="text-sm font-bold text-emerald-900 leading-tight">
              {formatINR(savingsTotal)}
            </p>
          </div>
        )}
      </div>

      <dl className="px-6 pb-5 space-y-2.5 text-sm">
        <div className="flex items-baseline justify-between">
          <dt className="text-purple-900/70 font-medium">
            Price ({count} item{count === 1 ? "" : "s"})
          </dt>
          <dd className="flex items-baseline gap-2">
            {hasDiscount && (
              <span className="text-xs text-slate-400 line-through font-medium">
                {formatINR(subtotal)}
              </span>
            )}
            <span className="font-semibold text-slate-800">
              {formatINR(hasDiscount ? subtotal - discount : subtotal)}
            </span>
          </dd>
        </div>

        {hasDiscount && applied && (
          <div className="flex items-baseline justify-between text-emerald-700">
            <dt className="flex items-center gap-1.5 font-medium">
              <Tag className="h-3.5 w-3.5" />
              Coupon{" "}
              <span className="font-mono text-[11px] font-bold text-emerald-900">
                {applied.code}
              </span>
            </dt>
            <dd className="font-semibold">−{formatINR(discount)}</dd>
          </div>
        )}

        <div className="flex items-baseline justify-between">
          <dt className="text-purple-900/70 font-medium">Shipping</dt>
          <dd>
            {!shippingKnown ? (
              <span className="text-xs text-purple-900/60 font-medium">
                Calculated at checkout
              </span>
            ) : shippingPaise === 0 ? (
              <span className="text-emerald-700 font-bold">Free</span>
            ) : (
              <span className="font-semibold text-slate-800">
                {formatINR(shippingPaise)}
              </span>
            )}
          </dd>
        </div>

        <div className="flex items-baseline justify-between border-t border-dashed border-purple-200 pt-3 text-base font-bold text-brand-plum font-heritage">
          <dt>Total Payable</dt>
          <dd className="text-xl font-bold">{formatINR(total)}</dd>
        </div>

        {paymentMode === "cod" && (
          <p className="text-[11px] text-amber-800/90 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
            Coupon offers are not applied on Cash on Delivery. Switch to Online Payment to unlock savings.
          </p>
        )}
      </dl>

      {hasDiscount && applied && (
        <div className="flex items-center gap-2 border-t border-emerald-100 bg-emerald-50/70 px-6 py-2.5 text-xs font-semibold text-emerald-900">
          <BadgePercent className="h-4 w-4 text-emerald-700" />
          <span>
            You saved <strong>{formatINR(savingsTotal)}</strong> with coupon{" "}
            <span className="font-mono">{applied.code}</span>
          </span>
        </div>
      )}

      {showCheckoutButton && (
        <div className="px-6 pb-6">
          <Link
            href="/checkout"
            aria-disabled={count === 0}
            className={`btn-primary mt-4 w-full font-semibold shadow-md shadow-brand-deep/20 ${
              count === 0 ? "pointer-events-none opacity-40" : ""
            }`}
          >
            Proceed to Checkout
          </Link>
        </div>
      )}

      <div className="mx-6 mb-6 rounded-xl bg-purple-50/60 p-3 border border-purple-100 text-center text-xs text-purple-900/70">
        100% Weaver Direct · Authentic Handloom · Secure Checkout
      </div>
    </div>
  );
}
