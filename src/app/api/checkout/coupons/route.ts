import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/features/auth/session";
import { couponRepo, orderRepo } from "@/server/repositories";
import {
  couponErrorMessage,
  evaluateCouponRecord,
  type CouponEvalError
} from "@/features/coupons/evaluate";
import {
  computeCouponDiscountPaise,
  formatCouponDescription
} from "@/features/coupons/format";
import { formatINR } from "@/lib/utils";

const bodySchema = z.object({
  subtotalPaise: z.number().int().min(0),
  paymentMode: z.enum(["prepaid", "cod"]).default("prepaid"),
  onlineMethod: z.enum(["upi", "card", "netbanking", "all"]).optional(),
  customerPhone: z.string().trim().max(32).optional()
});

export interface CheckoutCouponOffer {
  id: string;
  code: string;
  kind: "percent" | "fixed";
  value: number;
  minSubtotalPaise: number;
  maxDiscountPaise: number | null;
  description: string;
  paymentRestriction: "all" | "online" | "upi" | "card" | "netbanking";
  firstOrderOnly: boolean;
  expiresAt: string | null;
  eligible: boolean;
  error?: CouponEvalError;
  reason?: string;
  discountPaise: number;
}

export async function POST(req: Request) {
  const raw = await req.json().catch(() => null);
  const parsed = bodySchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  }

  const { subtotalPaise, paymentMode, onlineMethod, customerPhone } = parsed.data;
  const session = await getSession();
  const userId = session?.userId ?? null;

  const allCoupons = await couponRepo.list();
  const now = Date.now();
  const activeCoupons = allCoupons.filter(
    (c) => c.active && (!c.expiresAt || new Date(c.expiresAt).getTime() >= now)
  );

  // Checkout only exposes the Primary coupon — everything else stays in the
  // admin panel. If no coupon has been promoted to primary, the checkout shows
  // the plain "no offers" state.
  const primaryCoupon = activeCoupons.find((c) => c.primary);
  const primaryList = primaryCoupon ? [primaryCoupon] : [];

  // Coupons are exclusive to online payment — on COD, every primary coupon is
  // hidden (even restriction="all"), and surfaced only via the "switch to
  // online to unlock" CTA so the shopper understands why nothing applied.
  const visibleCoupons = paymentMode === "cod" ? [] : primaryList;
  const onlineOnlyHiddenCount = paymentMode === "cod" ? primaryList.length : 0;

  const needsOrders = visibleCoupons.some((c) => c.firstOrderOnly);
  const allOrders = needsOrders ? await orderRepo.listAll() : undefined;

  const offers: CheckoutCouponOffer[] = await Promise.all(
    visibleCoupons.map(async (c) => {
      const res = await evaluateCouponRecord(c, {
        subtotalPaise,
        userId,
        paymentMode,
        onlineMethod,
        customerPhone,
        allOrders
      });

      const potentialDiscount = computeCouponDiscountPaise(c, subtotalPaise);
      let reason: string | undefined;
      if (!res.ok) {
        if (res.error === "below_minimum" && c.minSubtotalPaise > subtotalPaise) {
          reason = `Add ${formatINR(c.minSubtotalPaise - subtotalPaise)} more to unlock`;
        } else {
          reason = couponErrorMessage(res.error, c);
        }
      }

      return {
        id: c.id,
        code: c.code,
        kind: c.kind,
        value: c.value,
        minSubtotalPaise: c.minSubtotalPaise,
        maxDiscountPaise: c.maxDiscountPaise ?? null,
        description: formatCouponDescription(c),
        paymentRestriction: c.paymentRestriction ?? "all",
        firstOrderOnly: Boolean(c.firstOrderOnly),
        expiresAt: c.expiresAt,
        eligible: res.ok,
        error: res.ok ? undefined : res.error,
        reason,
        discountPaise: res.ok ? res.discountPaise : potentialDiscount
      };
    })
  );

  // Eligible coupons first, then highest savings.
  offers.sort((a, b) => {
    if (a.eligible !== b.eligible) return a.eligible ? -1 : 1;
    return b.discountPaise - a.discountPaise;
  });

  return NextResponse.json({
    coupons: offers,
    onlineOnlyHiddenCount
  });
}
