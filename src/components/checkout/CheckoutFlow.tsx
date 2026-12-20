"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Smartphone, Wallet } from "lucide-react";
import { Container } from "@/components/layout/Container";
import { useCartHydrated, useCartStore, useCartTotals } from "@/features/cart/cart.store";
import { useAppliedCouponStore } from "@/features/coupons/applied-coupon.store";
import { useAuth } from "@/features/auth/AuthContext";
import { track } from "@/features/analytics/track";
import type { AddressForm } from "@/features/checkout/checkout.schema";
import type { ShippingCharge, ShippingDefaults } from "@/types/shipping-charge";
import type { OnlinePaymentMethod } from "@/types/coupon";
import { AddressStep } from "./AddressStep";
import { ReviewStep } from "./ReviewStep";
import { PaymentMethodModal, type PaymentChoice } from "./PaymentMethodModal";

type Step = "address" | "review";

export function CheckoutFlow({
  prefill,
  shippingCharges,
  shippingDefaults,
  initialPaymentMode = "prepaid",
  hasExplicitPayment = false
}: {
  prefill?: { name?: string; email?: string; phone?: string };
  shippingCharges: ShippingCharge[];
  shippingDefaults: ShippingDefaults;
  initialPaymentMode?: "prepaid" | "cod";
  hasExplicitPayment?: boolean;
}) {
  const hydrated = useCartHydrated();
  const items = useCartStore((s) => s.items);
  const { subtotal, count } = useCartTotals();
  const clearCoupon = useAppliedCouponStore((s) => s.clear);
  const { user } = useAuth();
  const [step, setStep] = useState<Step>("address");
  const [address, setAddress] = useState<AddressForm | null>(null);
  const [preferredCourier, setPreferredCourier] = useState<string>("ST Courier");
  const [paymentMode, setPaymentMode] = useState<"prepaid" | "cod">(initialPaymentMode);
  const [onlineMethod, setOnlineMethod] = useState<OnlinePaymentMethod>("upi");
  const [paymentModalOpen, setPaymentModalOpen] = useState(!hasExplicitPayment);

  // Sync payment mode if the URL query changes (e.g. client navigation).
  useEffect(() => {
    setPaymentMode(initialPaymentMode);
    if (hasExplicitPayment) {
      setPaymentModalOpen(false);
    }
  }, [initialPaymentMode, hasExplicitPayment]);

  // Coupons never apply on Cash on Delivery — drop any stale applied coupon.
  useEffect(() => {
    if (paymentMode === "cod") {
      clearCoupon();
    }
  }, [paymentMode, clearCoupon]);

  const handlePaymentSelect = (choice: PaymentChoice) => {
    setPaymentMode(choice);
    if (choice === "cod") {
      clearCoupon();
    }
    setPaymentModalOpen(false);
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      url.searchParams.set("payment", choice === "prepaid" ? "online" : "cod");
      window.history.replaceState(null, "", url.pathname + url.search);
    }
  };

  // Fire begin_checkout once per checkout mount with a non-empty cart.
  useEffect(() => {
    if (!hydrated || items.length === 0) return;
    track.beginCheckout({ subtotalInr: Math.round(subtotal / 100), itemCount: count });
    // Only fire once per mount:
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hydrated]);

  // Snapshot an abandoned cart when a logged-in shopper opens checkout with items
  // but doesn't complete. Called on mount + on unload.
  useEffect(() => {
    if (!hydrated || !user || items.length === 0) return;
    const snapshot = () => {
      const body = JSON.stringify({ items });
      // sendBeacon survives page unload; fetch fallback for initial mount.
      if (navigator.sendBeacon) {
        const blob = new Blob([body], { type: "application/json" });
        navigator.sendBeacon("/api/abandoned-cart", blob);
      } else {
        void fetch("/api/abandoned-cart", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body,
          keepalive: true
        }).catch(() => undefined);
      }
    };
    const initial = setTimeout(snapshot, 4000);
    window.addEventListener("beforeunload", snapshot);
    return () => {
      clearTimeout(initial);
      window.removeEventListener("beforeunload", snapshot);
    };
  }, [hydrated, user, items]);

  if (!hydrated) {
    return (
      <Container className="py-16">
        <div className="h-6 w-40 animate-pulse rounded bg-ink/5" />
      </Container>
    );
  }

  if (items.length === 0) {
    return (
      <Container className="py-24 text-center">
        <h1 className="font-display text-4xl">Your bag is empty</h1>
        <p className="mt-3 text-ink-muted">Add a saree before you head to checkout.</p>
        <Link href="/products" className="btn-primary mt-8 inline-flex">
          Explore sarees
        </Link>
      </Container>
    );
  }

  return (
    <div className="bg-[#faf7fd] min-h-[80vh]">
      <Container className="py-10 sm:py-14">
        <span className="inline-flex items-center gap-1.5 rounded-full bg-purple-100 px-3 py-1 text-xs font-semibold text-brand-purple tracking-wide uppercase">
          Loom Direct Dispatch
        </span>
        <h1 className="mt-3 font-heritage text-3xl sm:text-4xl text-brand-plum">Checkout</h1>
        <Steps step={step} onStepClick={(s) => (s === "address" ? setStep("address") : null)} />

        {step === "address" && (
          <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-purple-200/80 bg-white px-4 py-3 text-xs sm:text-sm shadow-xs">
            <div className="flex items-center gap-2.5 text-brand-plum">
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-purple-100 text-brand-purple">
                {paymentMode === "cod" ? (
                  <Wallet className="h-4 w-4" />
                ) : (
                  <Smartphone className="h-4 w-4" />
                )}
              </span>
              <div>
                <p className="font-bold leading-tight">
                  {paymentMode === "cod" ? "Cash on Delivery" : "Online Payment"}
                </p>
                <p className="text-[11px] text-purple-900/65">
                  {paymentMode === "cod"
                    ? "Available for Tamil Nadu addresses · Online coupons do not apply."
                    : "UPI, Card, or Net Banking · Eligible coupon auto-applies at review."}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setPaymentModalOpen(true)}
              className="text-xs font-semibold text-brand-purple hover:underline"
            >
              Change
            </button>
          </div>
        )}

        <div className="mt-8">
          {step === "address" && (
            <AddressStep
              paymentMode={paymentMode}
              initial={
                address ??
                (prefill
                  ? ({
                      fullName: prefill.name ?? "",
                      email: prefill.email ?? "",
                      phone: prefill.phone ?? ""
                    } as Partial<AddressForm> as AddressForm)
                  : undefined)
              }
              onSubmit={(data) => {
                setAddress(data);

                // Progressive profile backfill: if user is logged in, sync any missing details in the background
                if (user) {
                  void fetch("/api/account/profile", {
                    method: "PATCH",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                      name: data.fullName,
                      phone: data.phone,
                      email: data.email
                    })
                  }).catch(() => undefined);
                }

                setStep("review");
                if (typeof window !== "undefined") window.scrollTo({ top: 0, behavior: "smooth" });
              }}
            />
          )}
          {step === "review" && address && (
            <ReviewStep
              address={address}
              onEdit={() => setStep("address")}
              preferredCourier={preferredCourier}
              onPreferredCourierChange={setPreferredCourier}
              paymentMode={paymentMode}
              onPaymentModeChange={setPaymentMode}
              onlineMethod={onlineMethod}
              onOnlineMethodChange={setOnlineMethod}
              shippingCharges={shippingCharges}
              shippingDefaults={shippingDefaults}
            />
          )}
        </div>
      </Container>

      <PaymentMethodModal
        open={paymentModalOpen}
        onClose={() => setPaymentModalOpen(false)}
        onSelect={handlePaymentSelect}
        subtotalPaise={subtotal}
      />
    </div>
  );
}

function Steps({ step, onStepClick }: { step: Step; onStepClick: (s: Step) => void }) {
  const stages: { key: Step; label: string; index: number }[] = [
    { key: "address", label: "Delivery Address", index: 1 },
    { key: "review", label: "Review & Payment", index: 2 }
  ];
  return (
    <ol className="mt-5 flex items-center gap-4 text-xs font-medium text-purple-900/60">
      {stages.map((s, i) => {
        const active = s.key === step;
        const done = stages.findIndex((x) => x.key === step) > i;
        return (
          <li key={s.key} className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onStepClick(s.key)}
              disabled={!done && !active}
              className={`flex h-6 w-6 items-center justify-center rounded-full border text-xs font-bold transition ${
                active
                  ? "border-brand-deep bg-brand-deep text-white shadow-xs"
                  : done
                    ? "border-brand-purple bg-purple-100 text-brand-purple"
                    : "border-purple-200 text-purple-900/40"
              }`}
            >
              {s.index}
            </button>
            <span className={active ? "text-brand-plum font-semibold" : done ? "text-brand-purple font-medium" : ""}>
              {s.label}
            </span>
            {i < stages.length - 1 && <span className="mx-2 h-px w-8 bg-purple-200" />}
          </li>
        );
      })}
    </ol>
  );
}
