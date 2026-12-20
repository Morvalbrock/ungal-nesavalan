"use client";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import {
  ArrowRight,
  Check,
  CheckCircle2,
  CreditCard,
  Landmark,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Ticket,
  Wallet
} from "lucide-react";
import type { Coupon } from "@/types/coupon";
import type { CheckoutCouponOffer } from "@/app/api/checkout/coupons/route";
import {
  computeCouponDiscountPaise,
  formatCouponDescription,
  formatCouponDiscountBadge,
  formatCouponPaymentBadge
} from "@/features/coupons/format";
import { cn, formatINR } from "@/lib/utils";

export type PaymentChoice = "prepaid" | "cod";

interface DisplayOffer {
  code: string;
  description: string;
  discountBadge: string;
  paymentBadge: string;
  minSubtotalPaise: number;
  discountPaise: number;
  eligible: boolean;
  reason?: string;
}

function fromCoupon(coupon: Coupon, subtotalPaise?: number): DisplayOffer {
  const belowMin =
    typeof subtotalPaise === "number" &&
    coupon.minSubtotalPaise > 0 &&
    subtotalPaise < coupon.minSubtotalPaise;
  const discountPaise =
    typeof subtotalPaise === "number" && subtotalPaise > 0
      ? computeCouponDiscountPaise(coupon, subtotalPaise)
      : 0;
  return {
    code: coupon.code,
    description: formatCouponDescription(coupon),
    discountBadge: formatCouponDiscountBadge(coupon),
    paymentBadge: formatCouponPaymentBadge(coupon.paymentRestriction),
    minSubtotalPaise: coupon.minSubtotalPaise,
    discountPaise,
    eligible: !belowMin,
    reason: belowMin
      ? `Add ${formatINR(coupon.minSubtotalPaise - subtotalPaise)} more to unlock`
      : undefined
  };
}

function fromOffer(offer: CheckoutCouponOffer): DisplayOffer {
  return {
    code: offer.code,
    description: offer.description,
    discountBadge: formatCouponDiscountBadge(offer),
    paymentBadge: formatCouponPaymentBadge(offer.paymentRestriction),
    minSubtotalPaise: offer.minSubtotalPaise,
    discountPaise: offer.discountPaise,
    eligible: offer.eligible,
    reason: offer.reason
  };
}

export function PaymentMethodModal({
  open,
  onSelect,
  primaryCoupon,
  subtotalPaise
}: {
  open: boolean;
  onClose?: () => void;
  onSelect: (choice: PaymentChoice) => void;
  /** Server-provided primary coupon for instant render on PDP. */
  primaryCoupon?: Coupon | null;
  /** Cart/product subtotal in paise; used to compute live savings & fetch primary offer. */
  subtotalPaise?: number;
}) {
  const [mounted, setMounted] = useState(false);
  const [selected, setSelected] = useState<PaymentChoice | null>(null);
  const [fetchedOffer, setFetchedOffer] = useState<CheckoutCouponOffer | null>(null);
  const [loadingOffer, setLoadingOffer] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  // Reset choice each time the modal opens so the customer picks intentionally.
  useEffect(() => {
    if (open) {
      setSelected(null);
    }
  }, [open]);

  // Lock background scroll while the mandatory payment choice modal is open.
  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [open]);

  // When no server-provided primaryCoupon prop is passed (e.g. Cart, MiniCart,
  // or Checkout), fetch the active primary coupon once when the modal opens.
  const shouldFetch =
    open &&
    primaryCoupon === undefined &&
    typeof subtotalPaise === "number" &&
    subtotalPaise > 0;
  useEffect(() => {
    if (!shouldFetch) return;
    let cancelled = false;
    setLoadingOffer(true);
    (async () => {
      try {
        const res = await fetch("/api/checkout/coupons", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            subtotalPaise,
            paymentMode: "prepaid"
          })
        });
        if (!res.ok) throw new Error("coupons_fetch_failed");
        const data = (await res.json()) as { coupons?: CheckoutCouponOffer[] };
        if (!cancelled) setFetchedOffer(data.coupons?.[0] ?? null);
      } catch {
        if (!cancelled) setFetchedOffer(null);
      } finally {
        if (!cancelled) setLoadingOffer(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [shouldFetch, subtotalPaise]);

  if (!open || !mounted) return null;

  const displayOffer: DisplayOffer | null =
    primaryCoupon !== undefined
      ? primaryCoupon
        ? fromCoupon(primaryCoupon, subtotalPaise)
        : null
      : fetchedOffer
        ? fromOffer(fetchedOffer)
        : null;

  const hasSubtotal = typeof subtotalPaise === "number" && subtotalPaise > 0;
  const savingsPaise =
    displayOffer && displayOffer.eligible && displayOffer.discountPaise > 0
      ? displayOffer.discountPaise
      : 0;
  const onlineFinalPaise = hasSubtotal
    ? Math.max(0, subtotalPaise - savingsPaise)
    : null;
  const unlockPct =
    displayOffer &&
    !displayOffer.eligible &&
    hasSubtotal &&
    displayOffer.minSubtotalPaise > 0
      ? Math.min(100, Math.round((subtotalPaise / displayOffer.minSubtotalPaise) * 100))
      : 0;

  const handleConfirm = () => {
    if (!selected) return;
    onSelect(selected);
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[80] flex items-end sm:items-center justify-center bg-[#1f0525]/65 backdrop-blur-sm p-0 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label="Choose Payment Method"
    >
      <div className="flex w-full max-w-md max-h-[92dvh] flex-col overflow-hidden rounded-t-[28px] sm:rounded-3xl bg-white shadow-2xl border-t sm:border border-purple-200/80">
        {/* Plum Header Band */}
        <div className="shrink-0 bg-gradient-to-r from-[#3b0744] via-[#4d0f5a] to-[#3b0744] px-5 pt-2.5 pb-4 sm:pt-4 sm:pb-4 text-white">
          {/* Mobile sheet indicator bar */}
          <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-white/30 sm:hidden" />
          <p className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-[0.18em] text-amber-300">
            <Sparkles className="h-3 w-3" /> Step 1 · Select Payment to Continue
          </p>
          <h2 className="mt-0.5 font-heritage text-2xl font-bold leading-tight !text-white">
            Choose Payment Method
          </h2>
          <p className="mt-1 text-[11.5px] text-purple-100/90">
            Pick one option below to continue to delivery details.
          </p>
        </div>

        {/* Scrollable Options Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-3.5 bg-[#fcf9ff]">
          {/* Online Payment Card */}
          <button
            type="button"
            onClick={() => setSelected("prepaid")}
            aria-pressed={selected === "prepaid"}
            className={cn(
              "group relative w-full text-left rounded-2xl border-2 p-4 transition-all duration-200 active:scale-[0.99] cursor-pointer",
              selected === "prepaid"
                ? "border-emerald-500 bg-gradient-to-br from-white via-white to-emerald-50/70 shadow-lg ring-2 ring-emerald-200"
                : savingsPaise > 0
                  ? "border-emerald-300/90 bg-gradient-to-br from-white via-white to-emerald-50/35 shadow-sm hover:border-emerald-500 hover:shadow-md"
                  : "border-purple-200 bg-white shadow-xs hover:border-brand-purple hover:shadow-md"
            )}
          >
            {/* Top Row */}
            <div className="flex items-start justify-between gap-2.5">
              <div className="flex items-center gap-2.5 text-brand-plum">
                {/* Radio indicator */}
                <span
                  className={cn(
                    "flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 transition",
                    selected === "prepaid"
                      ? "border-emerald-600 bg-emerald-600 text-white"
                      : "border-purple-300 bg-white"
                  )}
                >
                  {selected === "prepaid" && <Check className="h-3 w-3 stroke-[3]" />}
                </span>

                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-brand-deep to-brand-purple text-white shadow-xs">
                  <Smartphone className="h-4 w-4" />
                </span>
                <div className="min-w-0">
                  <span className="block text-[15px] sm:text-base font-bold leading-tight">
                    Online Payment
                  </span>
                  <span className="block text-[10.5px] font-medium text-purple-900/60">
                    Fastest checkout · Priority dispatch
                  </span>
                </div>
              </div>

              {savingsPaise > 0 ? (
                <span className="shrink-0 rounded-full bg-gradient-to-r from-emerald-600 to-teal-600 px-2.5 py-1 text-[10px] font-extrabold text-white shadow-xs">
                  Save {formatINR(savingsPaise)}
                </span>
              ) : displayOffer ? (
                <span className="shrink-0 rounded-full border border-emerald-300 bg-emerald-50 px-2.5 py-0.5 text-[10px] font-bold text-emerald-700">
                  Save More
                </span>
              ) : (
                <span className="shrink-0 rounded-full bg-purple-100 px-2.5 py-0.5 text-[10px] font-bold text-brand-purple">
                  Recommended
                </span>
              )}
            </div>

            {/* Coupon Voucher Ticket */}
            {loadingOffer && !displayOffer ? (
              <div className="mt-3.5 h-28 animate-pulse rounded-2xl bg-emerald-50/80 border border-emerald-100" />
            ) : displayOffer ? (
              <div
                className={cn(
                  "relative mt-3.5 overflow-hidden rounded-2xl border p-3.5",
                  displayOffer.eligible
                    ? "border-emerald-300 bg-gradient-to-br from-emerald-50 via-teal-50/40 to-amber-50/40"
                    : "border-amber-300/80 bg-gradient-to-br from-amber-50/80 to-orange-50/30"
                )}
              >
                {/* Decorative ticket notches */}
                <span
                  aria-hidden="true"
                  className={cn(
                    "pointer-events-none absolute -left-2 top-1/2 h-4 w-4 -translate-y-1/2 rounded-full border bg-white",
                    displayOffer.eligible ? "border-emerald-300/80" : "border-amber-300/80"
                  )}
                />
                <span
                  aria-hidden="true"
                  className={cn(
                    "pointer-events-none absolute -right-2 top-1/2 h-4 w-4 -translate-y-1/2 rounded-full border bg-white",
                    displayOffer.eligible ? "border-emerald-300/80" : "border-amber-300/80"
                  )}
                />

                {/* Top ticket bar */}
                <div
                  className={cn(
                    "flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-dashed",
                    displayOffer.eligible ? "border-emerald-300/70" : "border-amber-300/70"
                  )}
                >
                  <div className="flex items-center gap-1.5">
                    <Ticket
                      className={cn(
                        "h-3.5 w-3.5",
                        displayOffer.eligible ? "text-emerald-700" : "text-amber-700"
                      )}
                    />
                    <span
                      className={cn(
                        "text-[10px] font-extrabold uppercase tracking-wider",
                        displayOffer.eligible ? "text-emerald-900" : "text-amber-900"
                      )}
                    >
                      Auto Apply Coupon
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="rounded-md border border-dashed border-brand-purple/50 bg-white px-2 py-0.5 font-mono text-[10.5px] font-extrabold tracking-wide text-brand-plum">
                      {displayOffer.code}
                    </span>
                    <span
                      className={cn(
                        "rounded-full px-2 py-0.5 text-[10px] font-extrabold",
                        displayOffer.eligible
                          ? "bg-emerald-700 text-white"
                          : "bg-amber-600 text-white"
                      )}
                    >
                      {displayOffer.discountBadge}
                    </span>
                  </div>
                </div>

                {/* Main benefit + live price math */}
                <div className="mt-2.5 flex items-end justify-between gap-3">
                  <div className="min-w-0">
                    <p
                      className={cn(
                        "text-[17px] font-extrabold leading-tight",
                        displayOffer.eligible ? "text-emerald-800" : "text-amber-900"
                      )}
                    >
                      {displayOffer.eligible && savingsPaise > 0
                        ? `Save ${formatINR(savingsPaise)} instantly`
                        : displayOffer.description}
                    </p>
                    <p className="mt-0.5 text-[11px] text-slate-600 leading-snug">
                      {displayOffer.eligible
                        ? `${displayOffer.description} · ${displayOffer.paymentBadge}`
                        : displayOffer.reason ??
                          `Unlock ${displayOffer.discountBadge} with ${displayOffer.paymentBadge}`}
                    </p>
                  </div>

                  {displayOffer.eligible && onlineFinalPaise != null && hasSubtotal && (
                    <div className="shrink-0 text-right">
                      {savingsPaise > 0 && (
                        <span className="block text-[11px] text-slate-400 line-through leading-none">
                          {formatINR(subtotalPaise)}
                        </span>
                      )}
                      <span className="text-xl font-extrabold text-brand-plum leading-tight">
                        {formatINR(onlineFinalPaise)}
                      </span>
                    </div>
                  )}
                </div>

                {/* Status / unlock progress */}
                {displayOffer.eligible ? (
                  <div className="mt-2.5 flex items-center gap-1.5 text-[11px] font-bold text-emerald-800">
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                    <span>Automatically applied at checkout</span>
                  </div>
                ) : (
                  <div className="mt-2.5 space-y-1">
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-amber-200/80">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-amber-500 to-emerald-500 transition-all duration-300"
                        style={{ width: `${unlockPct}%` }}
                      />
                    </div>
                    <p className="text-[10.5px] font-semibold text-amber-800">
                      {unlockPct}% unlocked · {displayOffer.reason}
                    </p>
                  </div>
                )}
              </div>
            ) : (
              <p className="mt-2.5 pl-7 text-xs text-purple-900/70">
                Pay securely with UPI, Cards, or Net Banking for instant confirmation &amp; priority dispatch.
              </p>
            )}

            {/* Payment method chips */}
            <div className="mt-3 flex flex-wrap items-center gap-1.5 text-[10px] font-semibold text-purple-900/70">
              <span className="inline-flex items-center gap-1 rounded-full bg-purple-100/80 px-2 py-0.5">
                <Smartphone className="h-2.5 w-2.5 text-brand-purple" /> UPI
              </span>
              <span className="inline-flex items-center gap-1 rounded-full bg-purple-100/80 px-2 py-0.5">
                <CreditCard className="h-2.5 w-2.5 text-brand-purple" /> Card
              </span>
              <span className="inline-flex items-center gap-1 rounded-full bg-purple-100/80 px-2 py-0.5">
                <Landmark className="h-2.5 w-2.5 text-brand-purple" /> Net Banking
              </span>
            </div>
          </button>

          {/* Cash on Delivery Card */}
          <button
            type="button"
            onClick={() => setSelected("cod")}
            aria-pressed={selected === "cod"}
            className={cn(
              "group w-full text-left rounded-2xl border-2 p-4 transition-all duration-200 active:scale-[0.99] cursor-pointer",
              selected === "cod"
                ? "border-brand-purple bg-purple-50/50 shadow-md ring-2 ring-purple-200"
                : "border-purple-200/90 bg-white shadow-xs hover:border-brand-purple/60 hover:shadow-sm"
            )}
          >
            <div className="flex items-start justify-between gap-2.5">
              <div className="flex items-center gap-2.5 text-brand-plum">
                {/* Radio indicator */}
                <span
                  className={cn(
                    "flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 transition",
                    selected === "cod"
                      ? "border-brand-purple bg-brand-purple text-white"
                      : "border-purple-300 bg-white"
                  )}
                >
                  {selected === "cod" && <Check className="h-3 w-3 stroke-[3]" />}
                </span>

                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-purple-100 text-brand-plum">
                  <Wallet className="h-4 w-4" />
                </span>
                <div>
                  <span className="block text-[15px] sm:text-base font-bold leading-tight">
                    Cash on Delivery
                  </span>
                  <span className="block text-[10.5px] text-purple-900/60">
                    Tamil Nadu addresses only
                  </span>
                </div>
              </div>

              {hasSubtotal && (
                <div className="shrink-0 text-right">
                  <span className="block text-base font-bold text-slate-800 leading-tight">
                    {formatINR(subtotalPaise)}
                  </span>
                  {savingsPaise > 0 && (
                    <span className="text-[10px] font-semibold text-amber-700">
                      +{formatINR(savingsPaise)} vs online
                    </span>
                  )}
                </div>
              )}
            </div>

            <p className="mt-2.5 pl-7 text-[11px] text-slate-500">
              Pay when your order is delivered. Online coupons do not apply.
            </p>
          </button>

          {/* Trust reassurance */}
          <div className="flex items-center justify-center gap-1.5 pt-0.5 text-[10.5px] font-medium text-purple-900/60">
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
            <span>100% Secure Payment · Authentic Elampillai Handloom</span>
          </div>
        </div>

        {/* Sticky Bottom Action Bar */}
        <div className="shrink-0 border-t border-purple-100 bg-white px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] sm:px-5 sm:pb-4 shadow-[0_-6px_20px_-8px_rgba(59,7,68,0.12)]">
          {selected === "prepaid" && savingsPaise > 0 && displayOffer && (
            <p className="mb-2 text-center text-[11px] font-semibold text-emerald-700">
              Saving <strong>{formatINR(savingsPaise)}</strong> automatically with{" "}
              <span className="font-mono font-bold">{displayOffer.code}</span>
            </p>
          )}

          <button
            type="button"
            disabled={!selected}
            onClick={handleConfirm}
            className={cn(
              "flex w-full items-center justify-center gap-2 rounded-2xl px-4 py-3.5 text-sm font-bold transition-all",
              !selected
                ? "cursor-not-allowed bg-slate-200 text-slate-500"
                : selected === "prepaid"
                  ? "cursor-pointer bg-gradient-to-r from-emerald-600 via-teal-600 to-brand-purple text-white shadow-md hover:shadow-lg active:scale-[0.99]"
                  : "cursor-pointer bg-gradient-to-r from-brand-deep to-brand-purple text-white shadow-md hover:shadow-lg active:scale-[0.99]"
            )}
          >
            {!selected ? (
              <span>Select a payment method to continue</span>
            ) : selected === "prepaid" ? (
              <>
                <span>
                  Continue with Online Payment
                  {onlineFinalPaise != null ? ` · ${formatINR(onlineFinalPaise)}` : ""}
                </span>
                <ArrowRight className="h-4 w-4 shrink-0" />
              </>
            ) : (
              <>
                <span>
                  Continue with Cash on Delivery
                  {hasSubtotal ? ` · ${formatINR(subtotalPaise)}` : ""}
                </span>
                <ArrowRight className="h-4 w-4 shrink-0" />
              </>
            )}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
