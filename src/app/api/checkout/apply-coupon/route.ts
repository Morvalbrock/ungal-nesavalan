import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/features/auth/session";
import { couponErrorMessage, evaluateCoupon } from "@/features/coupons/evaluate";
import { formatCouponDescription } from "@/features/coupons/format";

const schema = z.object({
  code: z.string().trim().min(1).max(64),
  subtotalPaise: z.number().int().min(0),
  paymentMode: z.enum(["prepaid", "cod"]).default("prepaid"),
  onlineMethod: z.enum(["upi", "card", "netbanking", "all"]).optional(),
  customerPhone: z.string().trim().max(32).optional()
});

export async function POST(req: Request) {
  const raw = await req.json().catch(() => null);
  const parsed = schema.safeParse(raw);
  if (!parsed.success) return NextResponse.json({ error: "invalid_input" }, { status: 400 });

  const session = await getSession();
  const result = await evaluateCoupon({
    code: parsed.data.code,
    subtotalPaise: parsed.data.subtotalPaise,
    userId: session?.userId ?? null,
    paymentMode: parsed.data.paymentMode,
    onlineMethod: parsed.data.onlineMethod,
    customerPhone: parsed.data.customerPhone
  });

  if (!result.ok) {
    return NextResponse.json(
      { error: result.error, message: couponErrorMessage(result.error, result.coupon) },
      { status: 400 }
    );
  }

  return NextResponse.json({
    code: result.coupon.code,
    kind: result.coupon.kind,
    value: result.coupon.value,
    discountPaise: result.discountPaise,
    paymentRestriction: result.coupon.paymentRestriction ?? "all",
    maxDiscountPaise: result.coupon.maxDiscountPaise ?? null,
    description: formatCouponDescription(result.coupon)
  });
}
