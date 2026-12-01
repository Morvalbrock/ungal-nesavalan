"use client";
import { useState } from "react";
import { Check, Copy, Tag } from "lucide-react";
import type { Coupon } from "@/types/coupon";
import {
  formatCouponDescription,
  formatCouponDiscountBadge,
  formatCouponExpiry,
  formatCouponMaxDiscount,
  formatCouponMinPurchase,
  formatCouponPaymentBadge
} from "@/features/coupons/format";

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
      className="mt-6 rounded-2xl border border-purple-200/80 bg-white p-5 shadow-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <h3 className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-brand-plum">
          <Tag className="h-4 w-4 text-brand-purple" />
          Available Online Payment Offers
        </h3>
        <span className="rounded-full bg-purple-100 px-2.5 py-0.5 text-[10px] font-semibold text-brand-purple">
          Valid on Online Payment Only
        </span>
      </div>

      <div className="space-y-2.5">
        {coupons.map((c) => {
          const isCopied = copiedCode === c.code;
          return (
            <div
              key={c.id}
              className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-purple-100 bg-purple-50/30 p-3"
            >
              <div className="space-y-1 min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-md border border-dashed border-brand-purple/60 bg-white px-2 py-0.5 font-mono text-xs font-bold text-brand-plum">
                    {c.code}
                  </span>
                  <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-900">
                    {formatCouponDiscountBadge(c)}
                  </span>
                  <span className="rounded-full bg-white border border-purple-200 px-2 py-0.5 text-[10px] font-semibold text-purple-900">
                    {formatCouponPaymentBadge(c.paymentRestriction)}
                  </span>
                </div>
                <p className="text-xs font-semibold text-slate-800">
                  {formatCouponDescription(c)}
                </p>
                <div className="flex flex-wrap gap-x-2.5 gap-y-0.5 text-[11px] text-slate-600">
                  <span>{formatCouponMinPurchase(c)}</span>
                  <span>·</span>
                  <span>{formatCouponMaxDiscount(c)}</span>
                  <span>·</span>
                  <span>Expires: {formatCouponExpiry(c.expiresAt)}</span>
                </div>
              </div>

              <button
                type="button"
                onClick={() => handleCopy(c.code)}
                className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-purple-200 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-brand-plum transition hover:border-brand-purple hover:bg-purple-50"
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
          );
        })}
      </div>

      <p className="mt-3 text-[11px] text-purple-900/65">
        Select UPI, Credit/Debit Card, or Net Banking at checkout to apply these offers. Not applicable on Cash on Delivery (COD).
      </p>
    </section>
  );
}
