"use client";
import { useState } from "react";
import { Check, Copy, Sparkles, Tag } from "lucide-react";
import type { Coupon } from "@/types/coupon";
import {
  formatCouponDescription,
  formatCouponDiscountBadge,
  formatCouponExpiry,
  formatCouponMaxDiscount,
  formatCouponMinPurchase,
  formatCouponPaymentBadge
} from "@/features/coupons/format";
import { cn } from "@/lib/utils";

export function AvailableOffers({ coupons }: { coupons: Coupon[] }) {
  const [copiedCode, setCopiedCode] = useState<string | null>(null);

  if (coupons.length === 0) return null;

  const handleCopy = (code: string) => {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      void navigator.clipboard.writeText(code).catch(() => undefined);
    }
    setCopiedCode(code);
    setTimeout(() => setCopiedCode((prev) => (prev === code ? null : prev)), 1800);
  };

  return (
    <section
      aria-label="Available online payment coupons"
      className="mt-6 rounded-2xl border border-purple-200/80 bg-gradient-to-br from-white to-purple-50/40 p-5 shadow-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3.5">
        <h3 className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-brand-plum">
          <Tag className="h-4 w-4 text-brand-purple" />
          Online Payment Offers
        </h3>
        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 text-[10px] font-bold text-emerald-700">
          <Sparkles className="h-3 w-3" /> Valid on Online Payment Only
        </span>
      </div>

      <div className="space-y-3">
        {coupons.map((c) => {
          const isCopied = copiedCode === c.code;
          const isPrimary = Boolean(c.primary);
          return (
            <div
              key={c.id}
              className={cn(
                "relative flex items-stretch overflow-hidden rounded-2xl border shadow-xs transition hover:shadow-md",
                isPrimary
                  ? "border-emerald-300 bg-gradient-to-r from-emerald-50/70 via-white to-white"
                  : "border-purple-200/80 bg-white"
              )}
            >
              {/* Left ticket stub */}
              <div
                className={cn(
                  "flex w-20 sm:w-24 shrink-0 flex-col items-center justify-center border-r border-dashed px-2 py-3 text-center",
                  isPrimary
                    ? "border-emerald-300 bg-gradient-to-b from-emerald-600 to-teal-700 text-white"
                    : "border-purple-200 bg-gradient-to-b from-[#3b0744] to-[#581c87] text-white"
                )}
              >
                <span className="text-sm sm:text-base font-extrabold leading-tight">
                  {formatCouponDiscountBadge(c).replace(" OFF", "")}
                </span>
                <span className="text-[9.5px] font-bold uppercase tracking-widest opacity-90">
                  OFF
                </span>
              </div>

              {/* Ticket content */}
              <div className="flex flex-1 flex-wrap items-center justify-between gap-2.5 p-3 min-w-0">
                <div className="space-y-1 min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="rounded-md border border-dashed border-brand-purple/60 bg-purple-50/60 px-2 py-0.5 font-mono text-[11px] font-extrabold text-brand-plum">
                      {c.code}
                    </span>
                    {isPrimary && (
                      <span className="rounded-full bg-amber-100 border border-amber-300/80 px-2 py-0.5 text-[9.5px] font-extrabold uppercase tracking-wider text-amber-900">
                        Auto Apply
                      </span>
                    )}
                    <span className="rounded-full bg-white border border-purple-200 px-2 py-0.5 text-[9.5px] font-semibold text-purple-900">
                      {formatCouponPaymentBadge(c.paymentRestriction)}
                    </span>
                  </div>
                  <p className="text-xs font-bold text-slate-800 leading-snug">
                    {formatCouponDescription(c)}
                  </p>
                  <div className="flex flex-wrap gap-x-2 gap-y-0.5 text-[10.5px] text-slate-500">
                    <span>{formatCouponMinPurchase(c)}</span>
                    <span>·</span>
                    <span>{formatCouponMaxDiscount(c)}</span>
                    <span>·</span>
                    <span>Exp: {formatCouponExpiry(c.expiresAt)}</span>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => handleCopy(c.code)}
                  className={cn(
                    "inline-flex shrink-0 items-center gap-1 rounded-xl border px-3 py-1.5 text-[11px] font-bold transition cursor-pointer",
                    isCopied
                      ? "border-emerald-300 bg-emerald-50 text-emerald-700"
                      : "border-purple-200 bg-white text-brand-plum hover:border-brand-purple hover:bg-purple-50"
                  )}
                >
                  {isCopied ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-emerald-600" /> Copied
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" /> Copy
                    </>
                  )}
                </button>
              </div>
            </div>
          );
        })}
      </div>

      <p className="mt-3 text-[11px] text-purple-900/65">
        Choose Online Payment (UPI, Card, or Net Banking) to apply instantly. Not applicable on Cash on Delivery (COD).
      </p>
    </section>
  );
}
