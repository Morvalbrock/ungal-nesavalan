"use client";
import { useEffect, useMemo, useState } from "react";
import { CreditCard, Landmark, Smartphone, Sparkles } from "lucide-react";
import { CartLine } from "@/components/cart/CartLine";
import { CartSummary } from "@/components/cart/CartSummary";
import { useCartStore, useCartTotals } from "@/features/cart/cart.store";
import { useAppliedCouponStore } from "@/features/coupons/applied-coupon.store";
import type { AddressForm } from "@/features/checkout/checkout.schema";
import type { ShippingCharge, ShippingDefaults } from "@/types/shipping-charge";
import type { CouponPaymentRestriction, OnlinePaymentMethod } from "@/types/coupon";
import type { CheckoutCouponOffer } from "@/app/api/checkout/coupons/route";
import {
  ONLINE_PAYMENT_METHODS,
  isCouponCompatibleWithPayment
} from "@/features/coupons/format";
import { shippingEta, estimatedDeliveryLabel } from "@/features/shipping/calculate";
import { computeShipping } from "@/features/shipping/compute-shipping";
import { RECOMMENDED_COURIERS, isRecommendedCourier } from "@/features/shipping/couriers";
import { cn, formatINR } from "@/lib/utils";
import { CouponBox } from "./CouponBox";
import { PayButton } from "./PayButton";

interface CodQuoteResponse {
  eligible: boolean;
  depositPaise: number;
  dueOnDeliveryPaise: number;
  minOrderPaise: number;
}

function isTamilNaduPincode(pincode: string | undefined): boolean {
  const p = (pincode ?? "").trim();
  if (!/^\d{6}$/.test(p)) return false;
  const n = parseInt(p, 10);
  if (n < 600001 || n > 643999) return false;
  const prefix = p.slice(0, 3);
  // Puducherry UT pockets within the 6xx series
  if (prefix === "605" || prefix === "607" || prefix === "609") return false;
  return true;
}

function isTamilNaduState(state: string | undefined): boolean {
  const s = (state ?? "").trim().toLowerCase();
  return s === "tamil nadu" || s === "tamilnadu" || s === "tn";
}

function isTamilNaduAddress(address: { state?: string; pincode?: string }): boolean {
  return isTamilNaduPincode(address.pincode) || isTamilNaduState(address.state);
}

export function ReviewStep({
  address,
  onEdit,
  preferredCourier,
  onPreferredCourierChange,
  paymentMode,
  onPaymentModeChange,
  onlineMethod,
  onOnlineMethodChange,
  shippingCharges,
  shippingDefaults
}: {
  address: AddressForm;
  onEdit: () => void;
  preferredCourier: string;
  onPreferredCourierChange: (value: string) => void;
  paymentMode: "prepaid" | "cod";
  onPaymentModeChange: (value: "prepaid" | "cod") => void;
  onlineMethod: OnlinePaymentMethod;
  onOnlineMethodChange: (value: OnlinePaymentMethod) => void;
  shippingCharges: ShippingCharge[];
  shippingDefaults: ShippingDefaults;
}) {
  const items = useCartStore((s) => s.items);
  const totals = useCartTotals();
  const applied = useAppliedCouponStore((s) => s.coupon);
  const isAppliedValidForPayment = applied
    ? isCouponCompatibleWithPayment(applied.paymentRestriction, paymentMode, onlineMethod)
    : false;
  const discount =
    applied && applied.subtotalPaise === totals.subtotal && isAppliedValidForPayment
      ? applied.discountPaise
      : 0;

  const shipping = useMemo(
    () =>
      computeShipping({
        state: address.state,
        subtotalPaise: totals.subtotal,
        charges: shippingCharges,
        defaults: shippingDefaults
      }),
    [address.state, totals.subtotal, shippingCharges, shippingDefaults]
  );
  const eta = useMemo(() => shippingEta({ pincode: address.pincode }), [address.pincode]);
  const payable = Math.max(0, totals.subtotal - discount + shipping.shippingPaise);

  // Side-by-side comparison for the Payment Options card. We pull the primary
  // coupon straight from the server (not the applied-coupon store) because the
  // applied coupon gets cleared when the shopper switches to COD — and we still
  // want to show "you'd save ₹X by paying online" on that view.
  const [primaryOffer, setPrimaryOffer] = useState<CheckoutCouponOffer | null>(null);
  useEffect(() => {
    if (totals.subtotal <= 0) {
      setPrimaryOffer(null);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/checkout/coupons", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            subtotalPaise: totals.subtotal,
            paymentMode: "prepaid",
            onlineMethod,
            customerPhone: address.phone
          })
        });
        if (!res.ok) throw new Error("coupons_fetch_failed");
        const data = (await res.json()) as { coupons?: CheckoutCouponOffer[] };
        if (!cancelled) setPrimaryOffer(data.coupons?.[0] ?? null);
      } catch {
        if (!cancelled) setPrimaryOffer(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [totals.subtotal, onlineMethod, address.phone]);

  const primaryRestriction: CouponPaymentRestriction | undefined =
    primaryOffer?.paymentRestriction;
  const primaryDiscountPaise =
    primaryOffer && primaryOffer.eligible ? primaryOffer.discountPaise : 0;
  const discountIfOnline = isCouponCompatibleWithPayment(
    primaryRestriction,
    "prepaid",
    onlineMethod
  )
    ? primaryDiscountPaise
    : 0;
  const discountIfCod = isCouponCompatibleWithPayment(primaryRestriction, "cod")
    ? primaryDiscountPaise
    : 0;
  const onlineTotalPaise = Math.max(0, totals.subtotal - discountIfOnline + shipping.shippingPaise);
  const codTotalPaise = Math.max(0, totals.subtotal - discountIfCod + shipping.shippingPaise);
  const codExtraPaise = Math.max(0, codTotalPaise - onlineTotalPaise);

  useEffect(() => {
    if (!preferredCourier || !isRecommendedCourier(preferredCourier)) {
      onPreferredCourierChange(RECOMMENDED_COURIERS[0]);
    }
  }, [preferredCourier, onPreferredCourierChange]);

  // Payment method handling — fetch category-aware COD quote from the server.
  const isTnAddress = isTamilNaduAddress({ state: address.state, pincode: address.pincode });
  const [codQuote, setCodQuote] = useState<CodQuoteResponse | null>(null);

  const codRequestKey = useMemo(
    () =>
      JSON.stringify({
        payable,
        items: items.map((i) => ({
          productId: i.productId,
          quantity: i.quantity,
          unitPricePaise: i.unitPricePaise
        }))
      }),
    [payable, items]
  );

  useEffect(() => {
    if (items.length === 0 || payable <= 0) {
      setCodQuote(null);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/checkout/cod-quote", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            payablePaise: payable,
            items: items.map((i) => ({
              productId: i.productId,
              quantity: i.quantity,
              unitPricePaise: i.unitPricePaise
            }))
          })
        });
        if (!res.ok) throw new Error("cod_quote_failed");
        const data = (await res.json()) as CodQuoteResponse;
        if (!cancelled) setCodQuote(data);
      } catch {
        if (!cancelled) setCodQuote(null);
      }
    })();
    return () => {
      cancelled = true;
    };
    // codRequestKey captures items + payable; linter needs the raw deps too.
  }, [codRequestKey, items, payable]);

  const canUseCod = isTnAddress && (codQuote?.eligible ?? false);
  const codDeposit = codQuote?.depositPaise ?? 0;
  const codDue = codQuote?.dueOnDeliveryPaise ?? Math.max(0, payable - codDeposit);
  const codMinOrderPaise = codQuote?.minOrderPaise ?? 0;

  useEffect(() => {
    if (!canUseCod && paymentMode === "cod") {
      onPaymentModeChange("prepaid");
    }
  }, [canUseCod, paymentMode, onPaymentModeChange]);

  const chargeNowPaise = paymentMode === "cod" ? codDeposit : payable;

  return (
    <div className="grid gap-8 lg:grid-cols-[1fr_380px] items-start">
      <div className="space-y-6">
        {/* Shipping address card */}
        <section className="rounded-2xl border border-purple-100 bg-white p-5 sm:p-6 shadow-xs">
          <div className="flex items-center justify-between">
            <h2 className="font-heritage text-xl font-bold text-brand-plum">Delivery Destination</h2>
            <button type="button" onClick={onEdit} className="text-xs font-semibold text-brand-purple hover:underline">
              Edit Address
            </button>
          </div>
          <div className="mt-3 rounded-xl border border-purple-100 bg-purple-50/20 p-4 text-xs sm:text-sm leading-relaxed text-slate-700">
            <p className="font-bold text-brand-plum">{address.fullName}</p>
            <p>{address.line1}{address.line2 ? `, ${address.line2}` : ""}</p>
            <p>{address.city}, {address.state} {address.pincode}</p>
            <p>{address.country} · {address.phone}</p>
            {address.email && <p className="text-purple-900/60">{address.email}</p>}
            {address.notes && <p className="mt-2 text-purple-950 font-medium bg-purple-50 p-2 rounded-lg">Note: {address.notes}</p>}
          </div>
          <div className="mt-3 rounded-xl bg-purple-50/60 border border-purple-100 p-3 text-xs text-purple-950">
            <p>
              <span className="text-purple-900/60 font-medium">Shipping Charge:</span>{" "}
              {shipping.shippingPaise === 0 ? (
                <span className="font-bold text-emerald-700">Free</span>
              ) : (
                <span className="font-semibold">{formatINR(shipping.shippingPaise)}</span>
              )}
              {" · "}
              <span className="text-purple-900/60 font-medium">Estimated Arrival:</span> {estimatedDeliveryLabel(eta)}
            </p>
          </div>
          {shipping.usedFallback && (
            <div className="mt-2 rounded-xl border border-amber-500/40 bg-amber-50 p-3 text-xs text-amber-900">
              Shipping to <strong>{address.state}</strong> uses our standard handloom courier rate.
            </div>
          )}
        </section>

        {/* Preferred Courier */}
        <section className="rounded-2xl border border-purple-100 bg-white p-5 sm:p-6 shadow-xs">
          <h2 className="font-heritage text-xl font-bold text-brand-plum">Preferred Courier Partner</h2>
          <p className="mt-1 text-xs text-purple-900/60">
            All dispatches are tracked directly from Salem/Elampillai hub.
          </p>
          <div className="mt-3.5 grid gap-2.5 sm:grid-cols-2">
            {RECOMMENDED_COURIERS.map((c) => {
              const selected = preferredCourier === c;
              return (
                <label
                  key={c}
                  className={cn(
                    "flex cursor-pointer items-center gap-3 rounded-xl border p-3 text-sm transition",
                    selected
                      ? "border-brand-purple bg-purple-50/70 font-semibold text-brand-plum ring-1 ring-brand-purple/30"
                      : "border-purple-200/80 bg-white hover:border-brand-purple/50 text-slate-700"
                  )}
                >
                  <input
                    type="radio"
                    name="preferredCourier"
                    checked={selected}
                    onChange={() => onPreferredCourierChange(c)}
                    className="accent-purple-800"
                  />
                  <span>{c}</span>
                </label>
              );
            })}
          </div>
        </section>

        {/* Payment mode */}
        <section className="rounded-2xl border border-purple-100 bg-white p-5 sm:p-6 shadow-xs">
          <h2 className="font-heritage text-xl font-bold text-brand-plum">Payment Options</h2>
          <div className="mt-3.5 space-y-2.5">
            <div
              className={cn(
                "rounded-xl border p-3.5 text-sm transition",
                paymentMode === "prepaid"
                  ? "border-brand-purple bg-purple-50/40 ring-1 ring-brand-purple/20"
                  : "border-purple-200/80 bg-purple-50/20 hover:border-brand-purple"
              )}
            >
              <label className="flex cursor-pointer items-start gap-3">
                <input
                  type="radio"
                  name="paymentMode"
                  checked={paymentMode === "prepaid"}
                  onChange={() => onPaymentModeChange("prepaid")}
                  className="mt-0.5 accent-purple-800"
                />
                <div className="flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="font-bold text-brand-plum">
                      Online Payment (UPI, Credit/Debit Card, Net Banking)
                    </p>
                    <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-900">
                      <Sparkles className="h-3 w-3" /> Coupon Offers Available
                    </span>
                  </div>
                  <p className="text-xs text-purple-900/60 mt-0.5">
                    Instant verification · Priority dispatch from loom within 24 hours.
                  </p>
                  <div className="mt-2 flex flex-wrap items-baseline gap-x-2">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-emerald-700">
                      You pay
                    </span>
                    <span className="text-lg font-bold text-emerald-800">
                      {formatINR(onlineTotalPaise)}
                    </span>
                  </div>
                </div>
                {codExtraPaise > 0 && (
                  <div className="shrink-0 self-start text-right">
                    <div className="rounded-xl border border-emerald-300 bg-emerald-100 px-3 py-1.5">
                      <p className="text-[10px] font-semibold uppercase tracking-wider text-emerald-800">
                        You save
                      </p>
                      <p className="text-base font-bold text-emerald-900 leading-tight">
                        {formatINR(codExtraPaise)}
                      </p>
                    </div>
                  </div>
                )}
              </label>

              {paymentMode === "prepaid" && (
                <div className="mt-3 ml-6 grid gap-2 sm:grid-cols-3">
                  {ONLINE_PAYMENT_METHODS.map((m) => {
                    const selected = onlineMethod === m.id;
                    const Icon =
                      m.id === "upi" ? Smartphone : m.id === "card" ? CreditCard : Landmark;
                    return (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => onOnlineMethodChange(m.id)}
                        className={cn(
                          "flex items-start gap-2.5 rounded-xl border p-2.5 text-left transition",
                          selected
                            ? "border-brand-purple bg-white text-brand-plum ring-1 ring-brand-purple/30 shadow-xs"
                            : "border-purple-200/70 bg-white/70 text-slate-700 hover:border-brand-purple/50"
                        )}
                      >
                        <Icon
                          className={cn(
                            "mt-0.5 h-4 w-4 shrink-0",
                            selected ? "text-brand-purple" : "text-slate-400"
                          )}
                        />
                        <div>
                          <p className="text-xs font-bold leading-tight">{m.label}</p>
                          <p className="text-[10px] text-slate-500 mt-0.5">{m.subtitle}</p>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            <label
              className={`flex items-start gap-3 rounded-xl border p-3.5 text-sm transition ${
                canUseCod
                  ? paymentMode === "cod"
                    ? "cursor-pointer border-brand-purple bg-purple-50/40 ring-1 ring-brand-purple/20"
                    : "cursor-pointer border-purple-200/80 hover:border-brand-purple bg-purple-50/20"
                  : "cursor-not-allowed border-purple-100 bg-slate-50 opacity-60"
              }`}
            >
              <input
                type="radio"
                name="paymentMode"
                checked={paymentMode === "cod"}
                onChange={() => canUseCod && onPaymentModeChange("cod")}
                disabled={!canUseCod}
                className="mt-0.5 accent-purple-800"
              />
              <div className="flex-1">
                <p className="font-bold text-brand-plum">Cash on Delivery (Tamil Nadu Exclusive)</p>
                {canUseCod ? (
                  <>
                    <p className="text-xs text-purple-900/70">
                      Pay <strong>{formatINR(codDeposit)}</strong> deposit now to confirm loom booking · {formatINR(codDue)} cash upon delivery. Online payment coupons do not apply.
                    </p>
                    <div className="mt-2 flex flex-wrap items-baseline gap-x-2">
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-amber-800">
                        You pay
                      </span>
                      <span className="text-lg font-bold text-amber-900">
                        {formatINR(codTotalPaise)}
                      </span>
                    </div>
                  </>
                ) : !isTnAddress ? (
                  <p className="text-xs text-purple-900/60">
                    Cash on Delivery is available across Tamil Nadu (pincodes 600001–643999).
                  </p>
                ) : (
                  <p className="text-xs text-purple-900/60">
                    {codMinOrderPaise > 0
                      ? `Available on orders of ${formatINR(codMinOrderPaise)} and above`
                      : "Checking eligibility…"}
                  </p>
                )}
              </div>
              {canUseCod && codExtraPaise > 0 && (
                <div className="shrink-0 self-start text-right">
                  <div className="rounded-xl border border-amber-300 bg-amber-100 px-3 py-1.5">
                    <p className="text-[10px] font-semibold uppercase tracking-wider text-amber-800">
                      Extra vs online
                    </p>
                    <p className="text-base font-bold text-amber-900 leading-tight">
                      +{formatINR(codExtraPaise)}
                    </p>
                  </div>
                </div>
              )}
            </label>
          </div>
        </section>

        {/* Coupon Offers */}
        <section className="rounded-2xl border border-purple-100 bg-white p-5 sm:p-6 shadow-xs">
          <h2 className="font-heritage text-xl font-bold text-brand-plum mb-3">
            Coupon Offers &amp; Promo Code
          </h2>
          <CouponBox
            paymentMode={paymentMode}
            onlineMethod={onlineMethod}
            customerPhone={address.phone}
            onSelectOnlinePayment={(method) => {
              onPaymentModeChange("prepaid");
              if (method) onOnlineMethodChange(method);
            }}
          />
        </section>

        {/* Order items */}
        <section className="rounded-2xl border border-purple-100 bg-white p-5 sm:p-6 shadow-xs">
          <div className="flex items-start justify-between gap-3">
            <h2 className="font-heritage text-xl font-bold text-brand-plum">
              Selected Sarees ({items.length})
            </h2>
            {paymentMode === "prepaid" && discount > 0 && applied && (
              <div className="shrink-0 rounded-lg border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-right">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-emerald-800">
                  Coupon savings
                </p>
                <p className="text-sm font-bold text-emerald-900 leading-tight">
                  −{formatINR(discount)}
                </p>
                <p className="text-[10px] font-mono text-emerald-800/80 leading-tight">
                  {applied.code}
                </p>
              </div>
            )}
          </div>
          {paymentMode === "prepaid" && discount > 0 && (
            <p className="mt-1 text-xs text-emerald-800/80">
              Original <span className="line-through">{formatINR(totals.subtotal)}</span>{" "}
              · Now{" "}
              <strong className="text-emerald-900">
                {formatINR(totals.subtotal - discount)}
              </strong>
            </p>
          )}
          <div className="mt-3">
            {items.map((i) => <CartLine key={i.lineKey} item={i} compact />)}
          </div>
        </section>

        <PayButton
          address={address}
          amountPaise={chargeNowPaise}
          couponCode={isAppliedValidForPayment ? applied?.code : undefined}
          preferredCourier={preferredCourier || undefined}
          paymentMode={paymentMode}
          onlineMethod={paymentMode === "prepaid" ? onlineMethod : undefined}
          dueOnDeliveryPaise={paymentMode === "cod" ? codDue : 0}
          disabled={items.length === 0}
        />
      </div>

      <div>
        <CartSummary
          showCheckoutButton={false}
          shippingPaise={shipping.shippingPaise}
          paymentMode={paymentMode}
          onlineMethod={onlineMethod}
          codDepositPaise={paymentMode === "cod" ? codDeposit : undefined}
          codDuePaise={paymentMode === "cod" ? codDue : undefined}
        />
      </div>
    </div>
  );
}
