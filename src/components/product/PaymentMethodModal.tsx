"use client";
import { useEffect } from "react";
import { Smartphone, Wallet, Ticket, X } from "lucide-react";
import type { Coupon } from "@/types/coupon";
import { formatCouponDiscountBadge } from "@/features/coupons/format";
import { cn } from "@/lib/utils";

export type PaymentChoice = "prepaid" | "cod";

export function PaymentMethodModal({
  open,
  onClose,
  onSelect,
  primaryCoupon
}: {
  open: boolean;
  onClose: () => void;
  onSelect: (choice: PaymentChoice) => void;
  primaryCoupon?: Coupon | null;
}) {
  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const handler = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handler);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", handler);
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[80] flex items-end sm:items-center justify-center bg-black/50 backdrop-blur-sm px-3 py-6"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Choose Payment Method"
    >
      <div
        className="w-full max-w-md rounded-2xl bg-white shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-purple-100">
          <h2 className="font-heritage text-xl font-bold text-brand-plum">
            Choose Payment Method
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-full p-1.5 text-purple-900/60 hover:bg-purple-50 hover:text-brand-plum transition"
            aria-label="Close"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-4 space-y-3">
          <PaymentCard
            onClick={() => onSelect("prepaid")}
            icon={<Smartphone className="h-5 w-5" />}
            title="Online Payment"
            headerRight={
              primaryCoupon ? (
                <span className="rounded-full border border-emerald-300 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700">
                  Save More
                </span>
              ) : null
            }
            accent="primary"
          >
            {primaryCoupon ? (
              <div className="mt-3 rounded-xl border border-emerald-200 bg-emerald-50/60 p-3">
                <div className="flex items-center gap-2">
                  <Ticket className="h-4 w-4 text-emerald-700" />
                  <span className="text-[11px] font-bold uppercase tracking-wider text-brand-plum">
                    Auto Apply Coupon
                  </span>
                </div>
                <p className="mt-1 text-xl font-bold text-emerald-700">
                  {primaryCoupon.description?.trim()
                    ? primaryCoupon.description
                    : "Special Offer"}
                </p>
                <p className="mt-1 text-xs text-slate-600">
                  Your coupon discount will be automatically applied on Online Payment.
                </p>
                <div className="mt-2 flex items-center gap-2">
                  <span className="rounded-md bg-emerald-100 px-2 py-0.5 text-[11px] font-bold text-emerald-800">
                    Coupon Applied
                  </span>
                  <span className="text-xs font-bold text-emerald-700">
                    {formatCouponDiscountBadge(primaryCoupon)}
                  </span>
                </div>
              </div>
            ) : (
              <p className="mt-2 text-xs text-purple-900/70">
                UPI, Credit/Debit Card, Net Banking. Instant verification &middot; Priority dispatch.
              </p>
            )}
          </PaymentCard>

          <PaymentCard
            onClick={() => onSelect("cod")}
            icon={<Wallet className="h-5 w-5" />}
            title="Cash on Delivery"
            accent="muted"
          >
            <p className="mt-1 text-xs text-purple-900/70">
              Pay when your order is delivered. Available for Tamil Nadu addresses.
            </p>
          </PaymentCard>
        </div>
      </div>
    </div>
  );
}

function PaymentCard({
  onClick,
  icon,
  title,
  headerRight,
  children,
  accent
}: {
  onClick: () => void;
  icon: React.ReactNode;
  title: string;
  headerRight?: React.ReactNode;
  children: React.ReactNode;
  accent: "primary" | "muted";
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "w-full text-left rounded-xl border p-4 transition shadow-xs hover:shadow-md",
        accent === "primary"
          ? "border-brand-purple/40 bg-purple-50/40 hover:border-brand-purple"
          : "border-purple-200 bg-white hover:border-brand-purple/60"
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 text-brand-plum">
          <span
            className={cn(
              "flex h-8 w-8 items-center justify-center rounded-lg",
              accent === "primary"
                ? "bg-brand-purple/10 text-brand-purple"
                : "bg-purple-100 text-brand-plum"
            )}
          >
            {icon}
          </span>
          <span className="text-base font-bold">{title}</span>
        </div>
        {headerRight}
      </div>
      {children}
    </button>
  );
}