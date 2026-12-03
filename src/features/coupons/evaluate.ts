import type { Coupon, OnlinePaymentMethod } from "@/types/coupon";
import type { Order, OrderStatus } from "@/types/order";
import { couponRepo, orderRepo } from "@/server/repositories";
import { formatINR } from "@/lib/utils";
import {
  computeCouponDiscountPaise,
  formatCouponPaymentBadge,
  isCouponCompatibleWithPayment
} from "./format";

export type CouponEvalError =
  | "not_found"
  | "inactive"
  | "expired"
  | "below_minimum"
  | "max_redemptions_reached"
  | "user_limit_reached"
  | "online_payment_required"
  | "payment_method_mismatch"
  | "first_online_order_only";

export interface CouponEvalOk {
  ok: true;
  coupon: Coupon;
  discountPaise: number;
}

export interface CouponEvalErr {
  ok: false;
  error: CouponEvalError;
  coupon?: Coupon;
}

export interface EvaluateCouponInput {
  code: string;
  subtotalPaise: number;
  userId: string | null;
  paymentMode?: "prepaid" | "cod";
  onlineMethod?: OnlinePaymentMethod | "all";
  customerPhone?: string;
}

const COMPLETED_ONLINE_STATUSES = new Set<OrderStatus>([
  "paid",
  "packed",
  "shipped",
  "delivered",
  "return_requested"
]);

function last10Digits(phone: string | undefined): string {
  const digits = (phone ?? "").replace(/\D/g, "");
  return digits.length >= 10 ? digits.slice(-10) : digits;
}

export function hasPriorOnlinePurchase(
  orders: Order[],
  { userId, customerPhone }: { userId: string | null; customerPhone?: string }
): boolean {
  const targetPhone = last10Digits(customerPhone);
  return orders.some((o) => {
    if (!COMPLETED_ONLINE_STATUSES.has(o.status)) return false;
    if ((o.paymentMode ?? "prepaid") !== "prepaid") return false;
    if (userId && o.userId === userId) return true;
    if (targetPhone && targetPhone.length === 10) {
      const orderPhone = last10Digits(o.addressSnapshot?.phone);
      if (orderPhone === targetPhone) return true;
    }
    return false;
  });
}

export async function evaluateCouponRecord(
  coupon: Coupon,
  {
    subtotalPaise,
    userId,
    paymentMode = "prepaid",
    onlineMethod,
    customerPhone,
    allOrders
  }: Omit<EvaluateCouponInput, "code"> & { allOrders?: Order[] }
): Promise<CouponEvalOk | CouponEvalErr> {
  if (!coupon.active) return { ok: false, error: "inactive", coupon };
  if (coupon.expiresAt && new Date(coupon.expiresAt).getTime() < Date.now()) {
    return { ok: false, error: "expired", coupon };
  }

  // Coupons are online-payment only — reject COD regardless of the admin-set
  // restriction (including "all"). See isCouponCompatibleWithPayment.
  if (paymentMode === "cod") {
    return { ok: false, error: "online_payment_required", coupon };
  }
  const restriction = coupon.paymentRestriction ?? "all";
  if (!isCouponCompatibleWithPayment(restriction, paymentMode, onlineMethod)) {
    return { ok: false, error: "payment_method_mismatch", coupon };
  }

  if (subtotalPaise < coupon.minSubtotalPaise) {
    return { ok: false, error: "below_minimum", coupon };
  }

  if (coupon.firstOrderOnly) {
    const orders = allOrders ?? (await orderRepo.listAll());
    if (hasPriorOnlinePurchase(orders, { userId, customerPhone })) {
      return { ok: false, error: "first_online_order_only", coupon };
    }
  }

  if (coupon.maxRedemptions !== null) {
    const used = await couponRepo.countRedemptions(coupon.id);
    if (used >= coupon.maxRedemptions) {
      return { ok: false, error: "max_redemptions_reached", coupon };
    }
  }
  if (userId && coupon.perUserLimit > 0) {
    const usedByUser = await couponRepo.countUserRedemptions(coupon.id, userId);
    if (usedByUser >= coupon.perUserLimit) {
      return { ok: false, error: "user_limit_reached", coupon };
    }
  }

  const discountPaise = computeCouponDiscountPaise(coupon, subtotalPaise);
  return { ok: true, coupon, discountPaise };
}

export async function evaluateCoupon({
  code,
  subtotalPaise,
  userId,
  paymentMode = "prepaid",
  onlineMethod,
  customerPhone
}: EvaluateCouponInput): Promise<CouponEvalOk | CouponEvalErr> {
  const coupon = await couponRepo.findByCode(code);
  if (!coupon) return { ok: false, error: "not_found" };
  return evaluateCouponRecord(coupon, {
    subtotalPaise,
    userId,
    paymentMode,
    onlineMethod,
    customerPhone
  });
}

export function couponErrorMessage(err: CouponEvalError, coupon?: Coupon): string {
  switch (err) {
    case "not_found":
      return "That coupon code isn't valid.";
    case "inactive":
      return "This coupon is no longer active.";
    case "expired":
      return "This coupon has expired.";
    case "below_minimum":
      return coupon && coupon.minSubtotalPaise > 0
        ? `Add ${formatINR(coupon.minSubtotalPaise)} minimum purchase to apply ${coupon.code}.`
        : "Your subtotal is below this coupon's minimum.";
    case "max_redemptions_reached":
      return "This coupon has reached its usage limit.";
    case "user_limit_reached":
      return "You've already used this coupon.";
    case "online_payment_required":
      return "This coupon is valid only on online payments (UPI, Card, Net Banking).";
    case "payment_method_mismatch":
      return coupon
        ? `This coupon is valid for ${formatCouponPaymentBadge(coupon.paymentRestriction)} payments.`
        : "This coupon is not valid for the selected online payment method.";
    case "first_online_order_only":
      return "This coupon is valid only on your first online purchase.";
  }
}
