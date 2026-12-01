export type CouponKind = "percent" | "fixed";

export type OnlinePaymentMethod = "upi" | "card" | "netbanking";

export type CouponPaymentRestriction = "all" | "online" | OnlinePaymentMethod;

export interface Coupon {
  id: string;
  code: string;
  kind: CouponKind;
  value: number;
  minSubtotalPaise: number;
  maxDiscountPaise?: number | null;
  description?: string;
  paymentRestriction?: CouponPaymentRestriction;
  firstOrderOnly?: boolean;
  maxRedemptions: number | null;
  perUserLimit: number;
  expiresAt: string | null;
  active: boolean;
  createdAt: string;
}

export interface CouponRedemption {
  id: string;
  couponId: string;
  userId: string;
  orderId: string;
  amountAppliedPaise: number;
  createdAt: string;
}

export interface CouponSnapshot {
  code: string;
  kind: CouponKind;
  value: number;
}
