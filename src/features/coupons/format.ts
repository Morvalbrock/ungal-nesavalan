import type { Coupon, CouponPaymentRestriction, OnlinePaymentMethod } from "@/types/coupon";
import { formatINR } from "@/lib/utils";
import { formatISTDate } from "@/lib/datetime";

export const ONLINE_PAYMENT_METHODS: {
  id: OnlinePaymentMethod;
  label: string;
  subtitle: string;
}[] = [
  { id: "upi", label: "UPI", subtitle: "GPay, PhonePe, Paytm, BHIM" },
  { id: "card", label: "Credit / Debit Card", subtitle: "Visa, Mastercard, RuPay" },
  { id: "netbanking", label: "Net Banking", subtitle: "All major Indian banks" }
];

export function computeCouponDiscountPaise(
  coupon: Pick<Coupon, "kind" | "value" | "maxDiscountPaise">,
  subtotalPaise: number
): number {
  if (subtotalPaise <= 0) return 0;
  let discount =
    coupon.kind === "percent"
      ? Math.floor((subtotalPaise * coupon.value) / 100)
      : coupon.value;
  if (coupon.maxDiscountPaise != null && coupon.maxDiscountPaise > 0) {
    discount = Math.min(discount, coupon.maxDiscountPaise);
  }
  return Math.max(0, Math.min(subtotalPaise, discount));
}

export function isCouponOnlineOnly(coupon: Pick<Coupon, "paymentRestriction">): boolean {
  const r = coupon.paymentRestriction ?? "all";
  return r !== "all";
}

export function isCouponCompatibleWithPayment(
  restriction: CouponPaymentRestriction | undefined,
  paymentMode: "prepaid" | "cod",
  onlineMethod?: OnlinePaymentMethod | "all"
): boolean {
  // Coupons are exclusive to Online Payment — never apply on COD regardless of
  // admin-set restriction (even "all" means "online payment only" at checkout).
  if (paymentMode === "cod") return false;
  const r = restriction ?? "all";
  if (r === "all") return true;
  if (r === "online") return true;
  if (!onlineMethod || onlineMethod === "all") return true;
  return r === onlineMethod;
}

export function formatCouponDiscountBadge(coupon: Pick<Coupon, "kind" | "value">): string {
  return coupon.kind === "percent" ? `${coupon.value}% OFF` : `${formatINR(coupon.value)} OFF`;
}

export function formatCouponMinPurchase(coupon: Pick<Coupon, "minSubtotalPaise">): string {
  return coupon.minSubtotalPaise > 0
    ? `Min. purchase ${formatINR(coupon.minSubtotalPaise)}`
    : "No minimum purchase";
}

export function formatCouponMaxDiscount(
  coupon: Pick<Coupon, "kind" | "value" | "maxDiscountPaise">
): string {
  if (coupon.maxDiscountPaise != null && coupon.maxDiscountPaise > 0) {
    return `Max discount ${formatINR(coupon.maxDiscountPaise)}`;
  }
  if (coupon.kind === "fixed") {
    return `Max discount ${formatINR(coupon.value)}`;
  }
  return "No maximum limit";
}

export function formatCouponPaymentBadge(
  restriction: CouponPaymentRestriction | undefined
): string {
  switch (restriction ?? "all") {
    case "upi":
      return "UPI Only";
    case "card":
      return "Card Only";
    case "netbanking":
      return "Net Banking Only";
    case "online":
      return "Online Payment Only";
    case "all":
      // Coupons never apply on COD (see isCouponCompatibleWithPayment), so even
      // the "all" restriction is surfaced as online-only to shoppers.
      return "Online Payment Only";
  }
}

export function formatCouponDescription(
  coupon: Pick<Coupon, "kind" | "value" | "minSubtotalPaise" | "description" | "paymentRestriction" | "firstOrderOnly">
): string {
  if (coupon.description && coupon.description.trim().length > 0) {
    return coupon.description.trim();
  }
  const disc = coupon.kind === "percent" ? `${coupon.value}% off` : `${formatINR(coupon.value)} off`;
  const minPart = coupon.minSubtotalPaise > 0 ? ` above ${formatINR(coupon.minSubtotalPaise)}` : "";
  const methodPart =
    coupon.paymentRestriction === "upi"
      ? " on UPI payment"
      : coupon.paymentRestriction === "card"
        ? " on Card payment"
        : coupon.paymentRestriction === "netbanking"
          ? " on Net Banking payment"
          : coupon.paymentRestriction === "online"
            ? " on online payment"
            : "";
  const firstPart = coupon.firstOrderOnly ? " (first online purchase)" : "";
  return `${disc}${minPart}${methodPart}${firstPart}`;
}

export function formatCouponExpiry(expiresAt: string | null | undefined): string {
  if (!expiresAt) return "No expiry";
  return formatISTDate(expiresAt) || "No expiry";
}
