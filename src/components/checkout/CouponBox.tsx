"use client";
import { useCallback, useEffect, useState, useTransition } from "react";
import { AlertCircle, CheckCircle2, Lock, Sparkles, Tag, X } from "lucide-react";
import { useCartTotals } from "@/features/cart/cart.store";
import { useAppliedCouponStore } from "@/features/coupons/applied-coupon.store";
import type { CouponPaymentRestriction, OnlinePaymentMethod } from "@/types/coupon";
import type { CheckoutCouponOffer } from "@/app/api/checkout/coupons/route";
import {
  formatCouponDiscountBadge,
  formatCouponExpiry,
  formatCouponMaxDiscount,
  formatCouponMinPurchase,
  formatCouponPaymentBadge,
  isCouponCompatibleWithPayment
} from "@/features/coupons/format";
import { cn, formatINR } from "@/lib/utils";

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

  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [offers, setOffers] = useState<CheckoutCouponOffer[]>([]);
  const [onlineOnlyHiddenCount, setOnlineOnlyHiddenCount] = useState(0);
  const [loadingOffers, setLoadingOffers] = useState(true);
  const [pending, startTransition] = useTransition();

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

  // Fetch eligible coupons whenever subtotal or payment selection changes.
  useEffect(() => {
    let cancelled = false;
    setLoadingOffers(true);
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
          setOffers(data.coupons ?? []);
          setOnlineOnlyHiddenCount(data.onlineOnlyHiddenCount ?? 0);
        }
      } catch {
        if (!cancelled) {
          setOffers([]);
          setOnlineOnlyHiddenCount(0);
        }
      } finally {
        if (!cancelled) setLoadingOffers(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [subtotal, paymentMode, onlineMethod, customerPhone]);

  // Clear or revalidate applied coupon when payment mode, online method, or subtotal changes.
  useEffect(() => {
    if (!applied) return;
    if (!isCouponCompatibleWithPayment(applied.paymentRestriction, paymentMode, onlineMethod)) {
      const removedCode = applied.code;
      clear();
      setError(null);
      setNotice(
        paymentMode === "cod"
          ? `Coupon ${removedCode} was removed because online payment coupons are not valid with Cash on Delivery.`
          : `Coupon ${removedCode} was removed because it requires ${formatCouponPaymentBadge(applied.paymentRestriction)}.`
      );
      return;
    }
    if (applied.subtotalPaise !== subtotal) {
      let cancelled = false;
      (async () => {
        const result = await applyCodeToServer(applied.code);
        if (!cancelled && !result.ok) {
          clear();
          setNotice(`Coupon ${applied.code} was removed: ${result.message}`);
        }
      })();
      return () => {
        cancelled = true;
      };
    }
  }, [applied, clear, onlineMethod, paymentMode, subtotal, applyCodeToServer]);

  const submitManual = (e: React.FormEvent) => {
    e.preventDefault();
    if (!code.trim()) return;
    setError(null);
    setNotice(null);
    startTransition(async () => {
      const result = await applyCodeToServer(code);
      if (!result.ok) {
        setError(result.message);
        return;
      }
      setCode("");
    });
  };

  const handleApplyOffer = (offer: CheckoutCouponOffer) => {
    setError(null);
    setNotice(null);
    startTransition(async () => {
      const result = await applyCodeToServer(offer.code);
      if (!result.ok) {
        setError(result.message);
      }
    });
  };

  const handleSwitchMethodAndApply = (offer: CheckoutCouponOffer, method: OnlinePaymentMethod) => {
    setError(null);
    setNotice(null);
    onSelectOnlinePayment?.(method);
    startTransition(async () => {
      const result = await applyCodeToServer(offer.code, {
        overridePaymentMode: "prepaid",
        overrideOnlineMethod: method
      });
      if (!result.ok) {
        setError(result.message);
      }
    });
  };

  return (
    <div className="space-y-4">
      {notice && (
        <div className="flex items-start gap-2 rounded-xl border border-amber-300/70 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
          <span className="flex-1">{notice}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="text-amber-700 hover:text-amber-950"
            aria-label="Dismiss notice"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {applied && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-emerald-300 bg-emerald-50/80 px-4 py-3 text-sm text-emerald-950">
          <div className="flex items-start gap-2.5">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
            <div>
              <p className="font-semibold">
                <span className="font-mono text-emerald-900">{applied.code}</span> applied · You save{" "}
                <strong>{formatINR(applied.discountPaise)}</strong>
              </p>
              {applied.description && (
                <p className="text-xs text-emerald-800/80">{applied.description}</p>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              clear();
              setNotice(null);
            }}
            className="inline-flex items-center gap-1 rounded-lg border border-emerald-300 bg-white px-2.5 py-1 text-xs font-semibold text-rose-700 transition hover:bg-rose-50 hover:border-rose-200"
            aria-label="Remove coupon"
          >
            <X className="h-3.5 w-3.5" /> Remove
          </button>
        </div>
      )}

      {/* Manual coupon code entry */}
      <form onSubmit={submitManual} className="space-y-2">
        <div className="flex gap-2">
          <input
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase())}
            placeholder={
              paymentMode === "cod"
                ? "Online payment coupons unavailable on COD"
                : "Enter coupon code (e.g. ONLINE10)"
            }
            className="flex-1 rounded-xl border border-purple-200 bg-purple-50/20 px-3.5 py-2 text-sm text-slate-800 outline-none transition focus:border-brand-purple focus:bg-white focus:ring-2 focus:ring-brand-purple/20"
          />
          <button
            type="submit"
            disabled={pending || !code.trim()}
            className="btn-ghost rounded-xl !border-purple-300 hover:!bg-purple-50 !text-brand-plum text-xs font-semibold px-4"
          >
            {pending ? "Checking…" : "Apply Code"}
          </button>
        </div>
        {error && <p className="text-xs text-rose-600 font-medium">{error}</p>}
      </form>

      {/* Payment-mode-aware available coupon offers */}
      {paymentMode === "cod" ? (
        <div className="rounded-xl border border-slate-200 bg-slate-50/90 p-4 text-xs text-slate-700">
          <div className="flex items-start gap-2.5">
            <Lock className="mt-0.5 h-4 w-4 shrink-0 text-slate-500" />
            <div className="space-y-2 flex-1">
              <p className="font-semibold text-slate-800">
                Online payment coupons are not available with Cash on Delivery
              </p>
              <p className="text-slate-600 leading-relaxed">
                {onlineOnlyHiddenCount > 0
                  ? `${onlineOnlyHiddenCount} online-only offer${onlineOnlyHiddenCount === 1 ? "" : "s"} hidden while COD is selected. Choose Online Payment (UPI, Card, or Net Banking) to view and apply coupons.`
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
      ) : (
        <div className="space-y-2.5">
          <div className="flex items-center justify-between">
            <p className="text-xs font-bold uppercase tracking-wider text-brand-plum flex items-center gap-1.5">
              <Tag className="h-3.5 w-3.5 text-brand-purple" />
              Available Online Payment Offers
            </p>
            <span className="text-[11px] font-medium text-purple-900/60">
              {loadingOffers ? "Checking…" : `${offers.filter((o) => o.eligible).length} eligible`}
            </span>
          </div>

          {loadingOffers && offers.length === 0 ? (
            <div className="space-y-2">
              <div className="h-20 animate-pulse rounded-xl bg-purple-50" />
              <div className="h-20 animate-pulse rounded-xl bg-purple-50" />
            </div>
          ) : offers.length === 0 ? (
            <p className="rounded-xl border border-purple-100 bg-purple-50/30 p-3 text-xs text-purple-900/70">
              No active coupons available right now.
            </p>
          ) : (
            <div className="space-y-2.5">
              {offers.map((offer) => {
                const isApplied = applied?.code === offer.code;
                const methodMismatch =
                  !offer.eligible &&
                  offer.error === "payment_method_mismatch" &&
                  (offer.paymentRestriction === "upi" ||
                    offer.paymentRestriction === "card" ||
                    offer.paymentRestriction === "netbanking");

                return (
                  <div
                    key={offer.id}
                    className={cn(
                      "rounded-xl border p-3.5 transition",
                      isApplied
                        ? "border-emerald-400 bg-emerald-50/50 ring-1 ring-emerald-300/60"
                        : offer.eligible
                          ? "border-purple-200 bg-purple-50/20 hover:border-brand-purple/60"
                          : "border-slate-200 bg-slate-50/60 opacity-85"
                    )}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-1 min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="rounded-md border border-dashed border-brand-purple/60 bg-white px-2 py-0.5 font-mono text-xs font-bold tracking-wide text-brand-plum">
                            {offer.code}
                          </span>
                          <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-900">
                            {formatCouponDiscountBadge(offer)}
                          </span>
                          <span className="rounded-full bg-purple-100 px-2 py-0.5 text-[10px] font-semibold text-brand-purple">
                            {formatCouponPaymentBadge(offer.paymentRestriction)}
                          </span>
                        </div>

                        <p className="text-xs sm:text-sm font-semibold text-slate-800">
                          {offer.description}
                        </p>

                        <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-slate-600">
                          <span>{formatCouponMinPurchase(offer)}</span>
                          <span>·</span>
                          <span>{formatCouponMaxDiscount(offer)}</span>
                          <span>·</span>
                          <span>Expires: {formatCouponExpiry(offer.expiresAt)}</span>
                        </div>

                        {!offer.eligible && offer.reason && (
                          <p className="pt-0.5 text-[11px] font-medium text-amber-800">
                            {offer.reason}
                          </p>
                        )}
                      </div>

                      <div className="shrink-0 flex flex-col items-end gap-1">
                        {isApplied ? (
                          <button
                            type="button"
                            onClick={() => clear()}
                            className="rounded-lg border border-rose-200 bg-white px-3 py-1.5 text-xs font-semibold text-rose-700 transition hover:bg-rose-50"
                          >
                            Remove
                          </button>
                        ) : offer.eligible ? (
                          <button
                            type="button"
                            disabled={pending}
                            onClick={() => handleApplyOffer(offer)}
                            className="rounded-lg bg-brand-purple px-3.5 py-1.5 text-xs font-semibold text-white shadow-xs transition hover:bg-brand-deep disabled:opacity-50"
                          >
                            {pending ? "Applying…" : `Apply · Save ${formatINR(offer.discountPaise)}`}
                          </button>
                        ) : methodMismatch && onSelectOnlinePayment ? (
                          <button
                            type="button"
                            disabled={pending}
                            onClick={() =>
                              handleSwitchMethodAndApply(
                                offer,
                                offer.paymentRestriction as OnlinePaymentMethod
                              )
                            }
                            className="rounded-lg border border-brand-purple bg-white px-3 py-1.5 text-xs font-semibold text-brand-purple transition hover:bg-purple-50 disabled:opacity-50"
                          >
                            Use {offer.paymentRestriction.toUpperCase()} &amp; Apply
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled
                            className="cursor-not-allowed rounded-lg border border-slate-200 bg-slate-100 px-3 py-1.5 text-xs font-semibold text-slate-400"
                          >
                            Not Eligible
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
