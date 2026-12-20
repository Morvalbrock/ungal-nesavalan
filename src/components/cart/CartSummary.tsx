"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { BadgePercent, Tag, Wallet } from "lucide-react";
import { useCartTotals } from "@/features/cart/cart.store";
import { useAppliedCouponStore } from "@/features/coupons/applied-coupon.store";
import { isCouponCompatibleWithPayment } from "@/features/coupons/format";
import type { OnlinePaymentMethod } from "@/types/coupon";
import { formatINR } from "@/lib/utils";
import {
  PaymentMethodModal,
  type PaymentChoice
} from "@/components/checkout/PaymentMethodModal";

export function CartSummary({
  showCheckoutButton = true,
  shippingPaise,
  paymentMode,
  onlineMethod,
  codDepositPaise,
  codDuePaise
}: {
  showCheckoutButton?: boolean;
  // When undefined, the summary renders "Calculated at checkout" and omits
  // shipping from the total — because shipping is state-based and the state
  // isn't known until the customer picks it in checkout step 2.
  shippingPaise?: number;
  paymentMode?: "prepaid" | "cod";
  onlineMethod?: OnlinePaymentMethod;
  // Supplied by ReviewStep once a COD quote comes back; lets the summary render
  // a clean "Product Total → Advance Payment → Remaining COD Amount" breakdown
  // without duplicating the COD computation here.
  codDepositPaise?: number;
  codDuePaise?: number;
}) {
  const router = useRouter();
  const [paymentModalOpen, setPaymentModalOpen] = useState(false);
  const { subtotal, count } = useCartTotals();

  const handlePaymentSelect = (choice: PaymentChoice) => {
    setPaymentModalOpen(false);
    router.push(`/checkout?payment=${choice === "prepaid" ? "online" : "cod"}`);
  };
  const applied = useAppliedCouponStore((s) => s.coupon);
  // Coupons are online-payment only. isCouponCompatibleWithPayment already
  // returns false for COD, but keeping the explicit guard here protects against
  // a stale coupon lingering in the store during the prepaid → cod toggle.
  const paymentOk =
    paymentMode === "cod"
      ? false
      : paymentMode
        ? isCouponCompatibleWithPayment(applied?.paymentRestriction, paymentMode, onlineMethod)
        : true;
  const discount =
    applied && applied.subtotalPaise === subtotal && paymentOk ? applied.discountPaise : 0;
  const shippingKnown = typeof shippingPaise === "number";
  const effectiveShipping = shippingKnown ? shippingPaise : 0;
  const hasDiscount = discount > 0 && Boolean(applied);

  // Order total before any COD advance deduction — used as the common "sticker
  // price" the shopper sees for both modes so the discount / advance delta is
  // obvious on the right side of its own row.
  const orderTotal = Math.max(0, subtotal - discount + effectiveShipping);
  const isCod = paymentMode === "cod";
  const codAdvance = isCod ? codDepositPaise ?? 0 : 0;
  const codRemaining = isCod
    ? codDuePaise ?? Math.max(0, orderTotal - codAdvance)
    : 0;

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
              {formatINR(discount)}
            </p>
          </div>
        )}
      </div>

      <dl className="px-6 pb-5 space-y-2.5 text-sm">
        {/* Row 1: original product total — always the undiscounted sticker so the
            deduction below reads as a right-aligned delta, never as a mystery
            drop in the headline number. */}
        <div className="flex items-baseline justify-between">
          <dt className="text-purple-900/70 font-medium">
            Product Total ({count} item{count === 1 ? "" : "s"})
          </dt>
          <dd className="font-semibold text-slate-800">{formatINR(subtotal)}</dd>
        </div>

        {/* Row 2: coupon deduction (online payment only). Green text, right side. */}
        {hasDiscount && applied && (
          <div className="flex items-baseline justify-between text-emerald-700">
            <dt className="flex items-center gap-1.5 font-medium">
              <Tag className="h-3.5 w-3.5" />
              Coupon Discount{" "}
              <span className="font-mono text-[11px] font-bold text-emerald-900">
                {applied.code}
              </span>
            </dt>
            <dd className="font-semibold">−{formatINR(discount)}</dd>
          </div>
        )}

        {/* Row 3: shipping. */}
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

        {/* Online payment: a single Final Total row. */}
        {!isCod && (
          <div className="flex items-baseline justify-between border-t border-dashed border-purple-200 pt-3 text-base font-bold text-brand-plum font-heritage">
            <dt>Final Total</dt>
            <dd className="text-xl font-bold">{formatINR(orderTotal)}</dd>
          </div>
        )}

        {/* COD: three-stage breakdown — Order Total, Advance Payment (deducted),
            Remaining COD Amount. Mirrors the spec exactly so the customer sees
            what they pay now vs. on delivery, from the original product price. */}
        {isCod && (
          <>
            <div className="flex items-baseline justify-between border-t border-dashed border-purple-200 pt-3 text-sm font-semibold text-slate-800">
              <dt>Order Total</dt>
              <dd className="font-bold">{formatINR(orderTotal)}</dd>
            </div>

            <div className="flex items-baseline justify-between text-emerald-700">
              <dt className="flex items-center gap-1.5 font-medium">
                <Wallet className="h-3.5 w-3.5" />
                Advance Payment (Pay Now)
              </dt>
              <dd className="font-semibold">
                {typeof codDepositPaise !== "number" ? (
                  <span className="text-xs font-medium text-purple-900/60">
                    Calculated next
                  </span>
                ) : codAdvance > 0 ? (
                  `−${formatINR(codAdvance)}`
                ) : (
                  "—"
                )}
              </dd>
            </div>

            <div className="flex items-baseline justify-between border-t border-dashed border-amber-200 pt-3 text-base font-bold text-amber-900 font-heritage">
              <dt>Remaining COD Amount</dt>
              <dd className="text-xl font-bold">{formatINR(codRemaining)}</dd>
            </div>
          </>
        )}

        {isCod && (
          <p className="text-[11px] text-amber-800/90 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
            Coupon offers apply only on Online Payment. Switch to Online Payment to
            unlock savings.
          </p>
        )}
      </dl>

      {hasDiscount && applied && (
        <div className="flex items-center gap-2 border-t border-emerald-100 bg-emerald-50/70 px-6 py-2.5 text-xs font-semibold text-emerald-900">
          <BadgePercent className="h-4 w-4 text-emerald-700" />
          <span>
            You saved <strong>{formatINR(discount)}</strong> with coupon{" "}
            <span className="font-mono">{applied.code}</span>
          </span>
        </div>
      )}

      {showCheckoutButton && (
        <div className="px-6 pb-6">
          <button
            type="button"
            disabled={count === 0}
            onClick={() => setPaymentModalOpen(true)}
            className={`btn-primary mt-4 w-full font-semibold shadow-md shadow-brand-deep/20 ${
              count === 0 ? "pointer-events-none opacity-40" : ""
            }`}
          >
            Proceed to Checkout
          </button>
        </div>
      )}

      <div className="mx-6 mb-6 rounded-xl bg-purple-50/60 p-3 border border-purple-100 text-center text-xs text-purple-900/70">
        100% Weaver Direct · Authentic Handloom · Secure Checkout
      </div>

      {showCheckoutButton && (
        <PaymentMethodModal
          open={paymentModalOpen}
          onClose={() => setPaymentModalOpen(false)}
          onSelect={handlePaymentSelect}
          subtotalPaise={subtotal}
        />
      )}
    </div>
  );
}
