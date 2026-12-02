"use client";
import { useCallback, useEffect, useState } from "react";
import { AlertCircle, CheckCircle2, Lock, Sparkles } from "lucide-react";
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
      <div className="flex items-start gap-2.5 rounded-xl border border-emerald-300 bg-emerald-50/80 px-4 py-3 text-sm text-emerald-950">
        <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
        <div className="flex-1">
          <p className="font-semibold">
            Primary offer <span className="font-mono text-emerald-900">{applied.code}</span> auto-applied · You save{" "}
            <strong>{formatINR(applied.discountPaise)}</strong>
          </p>
          {applied.description && (
            <p className="text-xs text-emerald-800/80">{applied.description}</p>
          )}
          <p className="mt-1 text-[11px] text-emerald-800/70">
            The discount is already reflected in your order total below.
          </p>
        </div>
      </div>
    );

  if (paymentMode === "cod") {
    // On COD we can't apply an online-restricted primary coupon. Surface a
    // one-click switch so customers see what they'd save by paying online.
    return (
      <div className="space-y-4">
        <div className="rounded-xl border border-slate-200 bg-slate-50/90 p-4 text-xs text-slate-700">
          <div className="flex items-start gap-2.5">
            <Lock className="mt-0.5 h-4 w-4 shrink-0 text-slate-500" />
            <div className="space-y-2 flex-1">
              <p className="font-semibold text-slate-800">
                Online payment coupons are not available with Cash on Delivery
              </p>
              <p className="text-slate-600 leading-relaxed">
                {onlineOnlyHiddenCount > 0
                  ? `Our primary offer is reserved for online payments. Switch to Online Payment (UPI, Card, or Net Banking) to apply it automatically.`
                  : "Switch to Online Payment (UPI, Card, or Net Banking) to unlock instant coupon discounts."}
              </p>
              {onSelectOnlinePayment && (
                <button
                  type="button"
                  onClick={() => onSelectOnlinePayment("upi")}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-brand-purple px-3 py-1.5 text-xs font-semibold text-white shadow-xs transition hover:bg-brand-deep"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  Switch to Online Payment to Unlock Coupons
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
        <div className="h-20 animate-pulse rounded-xl bg-purple-50" />
      ) : !primaryOffer ? (
        <p className="rounded-xl border border-purple-100 bg-purple-50/30 p-3 text-xs text-purple-900/70">
          No active coupons available right now.
        </p>
      ) : !primaryOffer.eligible ? (
        <div className="flex items-start gap-2.5 rounded-xl border border-amber-300/70 bg-amber-50/70 p-3.5 text-xs text-amber-950">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
          <div className="flex-1">
            <p className="font-semibold">
              Primary offer <span className="font-mono">{primaryOffer.code}</span> can't be applied yet
            </p>
            {primaryOffer.reason && (
              <p className="mt-0.5 text-amber-800">{primaryOffer.reason}</p>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
