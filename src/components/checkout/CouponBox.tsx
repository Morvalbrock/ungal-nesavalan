"use client";
import { useCallback, useEffect, useState } from "react";
import { AlertCircle, CheckCircle2, Lock, Sparkles, Ticket } from "lucide-react";
import { useCartTotals } from "@/features/cart/cart.store";
import { useAppliedCouponStore } from "@/features/coupons/applied-coupon.store";
import type { CouponPaymentRestriction, OnlinePaymentMethod } from "@/types/coupon";
import type { CheckoutCouponOffer } from "@/app/api/checkout/coupons/route";
import {
  isCouponCompatibleWithPayment
} from "@/features/coupons/format";
import { formatINR } from "@/lib/utils";

// The checkout no longer accepts manual promo codes or per-offer Apply clicks.
// Admins promote exactly one coupon to Primary (see /admin/coupons); this box
// auto-applies it the moment it becomes eligible for the current subtotal +
// payment selection, and auto-removes it when the customer swaps to a payment
// mode the coupon doesn't allow (e.g. COD on an online-only coupon).
export function CouponBox({
  paymentMode = "prepaid",
  onlineMethod = "upi",
  customerPhone,
  onSelectOnlinePayment
}: {
  paymentMode?: "prepaid" | "cod";
  onlineMethod?: OnlinePaymentMethod;
  customerPhone?: string;
  onSelectOnlinePayment?: (method?: OnlinePaymentMethod) => void;
}) {
  const { subtotal } = useCartTotals();
  const applied = useAppliedCouponStore((s) => s.coupon);
  const apply = useAppliedCouponStore((s) => s.apply);
  const clear = useAppliedCouponStore((s) => s.clear);

  const [primaryOffer, setPrimaryOffer] = useState<CheckoutCouponOffer | null>(null);
  const [onlineOnlyHiddenCount, setOnlineOnlyHiddenCount] = useState(0);
  const [loadingOffer, setLoadingOffer] = useState(true);

  const applyCodeToServer = useCallback(
    async (
      targetCode: string,
      opts?: { overridePaymentMode?: "prepaid" | "cod"; overrideOnlineMethod?: OnlinePaymentMethod }
    ) => {
      const mode = opts?.overridePaymentMode ?? paymentMode;
      const method = opts?.overrideOnlineMethod ?? onlineMethod;
      const res = await fetch("/api/checkout/apply-coupon", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          code: targetCode.trim(),
          subtotalPaise: subtotal,
          paymentMode: mode,
          onlineMethod: mode === "prepaid" ? method : undefined,
          customerPhone
        })
      });
      const data = (await res.json().catch(() => ({}))) as {
        code?: string;
        kind?: "percent" | "fixed";
        value?: number;
        discountPaise?: number;
        paymentRestriction?: CouponPaymentRestriction;
        maxDiscountPaise?: number | null;
        description?: string;
        message?: string;
      };
      if (!res.ok || !data.code || !data.kind || data.discountPaise == null) {
        return { ok: false as const, message: data.message ?? "That coupon code isn't valid." };
      }
      apply({
        code: data.code,
        kind: data.kind,
        value: data.value ?? 0,
        discountPaise: data.discountPaise,
        subtotalPaise: subtotal,
        paymentRestriction: data.paymentRestriction,
        maxDiscountPaise: data.maxDiscountPaise ?? null,
        description: data.description
      });
      const { track } = await import("@/features/analytics/track");
      track.applyCoupon({ code: data.code, discountInr: Math.round(data.discountPaise / 100) });
      return { ok: true as const };
    },
    [apply, customerPhone, onlineMethod, paymentMode, subtotal]
  );

  // Fetch the primary coupon whenever subtotal or payment selection changes.
  // The API returns at most one coupon — the Primary — filtered by COD visibility.
  useEffect(() => {
    let cancelled = false;
    setLoadingOffer(true);
    (async () => {
      try {
        const res = await fetch("/api/checkout/coupons", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            subtotalPaise: subtotal,
            paymentMode,
            onlineMethod: paymentMode === "prepaid" ? onlineMethod : undefined,
            customerPhone
          })
        });
        if (!res.ok) throw new Error("coupons_fetch_failed");
        const data = (await res.json()) as {
          coupons?: CheckoutCouponOffer[];
          onlineOnlyHiddenCount?: number;
        };
        if (!cancelled) {
          setPrimaryOffer(data.coupons?.[0] ?? null);
          setOnlineOnlyHiddenCount(data.onlineOnlyHiddenCount ?? 0);
        }
      } catch {
        if (!cancelled) {
          setPrimaryOffer(null);
          setOnlineOnlyHiddenCount(0);
        }
      } finally {
        if (!cancelled) setLoadingOffer(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [subtotal, paymentMode, onlineMethod, customerPhone]);

  // Clear or revalidate an already-applied coupon when inputs change.
  useEffect(() => {
    if (!applied) return;
    if (!isCouponCompatibleWithPayment(applied.paymentRestriction, paymentMode, onlineMethod)) {
      clear();
      return;
    }
    if (applied.subtotalPaise !== subtotal) {
      let cancelled = false;
      (async () => {
        const result = await applyCodeToServer(applied.code);
        if (!cancelled && !result.ok) {
          clear();
        }
      })();
      return () => {
        cancelled = true;
      };
    }
  }, [applied, clear, onlineMethod, paymentMode, subtotal, applyCodeToServer]);

  // Auto-apply the primary coupon as soon as it becomes eligible. Guard against
  // re-apply loops by only firing when the current applied coupon doesn't
  // already match the primary code + subtotal.
  useEffect(() => {
    if (!primaryOffer) return;
    if (!primaryOffer.eligible) return;
    if (
      applied &&
      applied.code === primaryOffer.code &&
      applied.subtotalPaise === subtotal
    ) {
      return;
    }
    let cancelled = false;
    (async () => {
      const result = await applyCodeToServer(primaryOffer.code);
      if (!cancelled && !result.ok) {
        clear();
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [primaryOffer, applied, subtotal, applyCodeToServer, clear]);

  const renderAppliedBanner = () =>
    applied && (
      <div className="relative overflow-hidden rounded-2xl border border-emerald-300 bg-gradient-to-br from-emerald-50 via-teal-50/40 to-amber-50/40 p-4 shadow-xs">
        <span
          aria-hidden="true"
          className="pointer-events-none absolute -left-2 top-1/2 h-4 w-4 -translate-y-1/2 rounded-full border border-emerald-300/80 bg-white"
        />
        <span
          aria-hidden="true"
          className="pointer-events-none absolute -right-2 top-1/2 h-4 w-4 -translate-y-1/2 rounded-full border border-emerald-300/80 bg-white"
        />
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-dashed border-emerald-300/80">
          <div className="flex items-center gap-1.5">
            <Ticket className="h-4 w-4 text-emerald-700" />
            <span className="text-[10.5px] font-extrabold uppercase tracking-wider text-emerald-900">
              Auto Applied Coupon
            </span>
          </div>
          <span className="rounded-md border border-dashed border-brand-purple/50 bg-white px-2 py-0.5 font-mono text-xs font-extrabold text-brand-plum">
            {applied.code}
          </span>
        </div>
        <div className="mt-2.5 flex items-center justify-between gap-3">
          <div className="flex items-start gap-2 min-w-0">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
            <div>
              <p className="text-sm font-bold text-emerald-950">
                You save {formatINR(applied.discountPaise)} on Online Payment
              </p>
              {applied.description && (
                <p className="text-xs text-emerald-800/85">{applied.description}</p>
              )}
              <p className="mt-0.5 text-[11px] text-emerald-800/70">
                Discount is already applied in your order total.
              </p>
            </div>
          </div>
          <div className="shrink-0 rounded-xl bg-emerald-700 px-3 py-1.5 text-center text-white shadow-xs">
            <span className="block text-[9.5px] font-semibold uppercase tracking-wider text-emerald-100">
              Saved
            </span>
            <span className="text-base font-extrabold leading-tight">
              −{formatINR(applied.discountPaise)}
            </span>
          </div>
        </div>
      </div>
    );

  if (paymentMode === "cod") {
    // On COD we can't apply an online-restricted primary coupon. Surface a
    // one-click switch so customers see what they'd save by paying online.
    return (
      <div className="space-y-4">
        <div className="rounded-2xl border border-amber-200/90 bg-gradient-to-br from-amber-50/70 to-purple-50/40 p-4 text-xs text-slate-700">
          <div className="flex items-start gap-2.5">
            <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-amber-100 text-amber-800">
              <Lock className="h-4 w-4" />
            </span>
            <div className="space-y-2 flex-1">
              <p className="font-bold text-sm text-brand-plum">
                Online payment coupon locked on Cash on Delivery
              </p>
              <p className="text-slate-600 leading-relaxed">
                {onlineOnlyHiddenCount > 0
                  ? "Our primary offer is reserved for online payments. Switch to Online Payment (UPI, Card, or Net Banking) to auto-apply your instant discount."
                  : "Switch to Online Payment (UPI, Card, or Net Banking) to unlock instant coupon discounts."}
              </p>
              {onSelectOnlinePayment && (
                <button
                  type="button"
                  onClick={() => onSelectOnlinePayment("upi")}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-brand-deep to-brand-purple px-3.5 py-2 text-xs font-bold text-white shadow-sm transition hover:shadow-md cursor-pointer"
                >
                  <Sparkles className="h-3.5 w-3.5 text-amber-300" />
                  Switch to Online Payment &amp; Unlock Offer
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    );
  }

  // Online payment path.
  return (
    <div className="space-y-4">
      {renderAppliedBanner()}

      {loadingOffer && !applied ? (
        <div className="h-24 animate-pulse rounded-2xl bg-purple-50" />
      ) : !primaryOffer ? (
        <p className="rounded-xl border border-purple-100 bg-purple-50/30 p-3 text-xs text-purple-900/70">
          No active coupons available right now.
        </p>
      ) : !primaryOffer.eligible ? (
        <div className="rounded-2xl border border-amber-300/80 bg-gradient-to-br from-amber-50/80 to-orange-50/30 p-4 text-xs text-amber-950">
          <div className="flex items-start gap-2.5">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
            <div className="flex-1 space-y-2">
              <div>
                <p className="font-bold text-sm">
                  Offer <span className="font-mono">{primaryOffer.code}</span> is almost unlocked
                </p>
                {primaryOffer.reason && (
                  <p className="mt-0.5 text-amber-800">{primaryOffer.reason}</p>
                )}
              </div>
              {primaryOffer.minSubtotalPaise > 0 && (
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-amber-200/80">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-amber-500 to-emerald-500 transition-all"
                    style={{
                      width: `${Math.min(100, Math.round((subtotal / primaryOffer.minSubtotalPaise) * 100))}%`
                    }}
                  />
                </div>
              )}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
