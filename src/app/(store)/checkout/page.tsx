import type { Metadata } from "next";
import { CheckoutFlow } from "@/components/checkout/CheckoutFlow";
import { getSession } from "@/features/auth/session";
import { shippingChargesRepo, userRepo } from "@/server/repositories";

export const metadata: Metadata = { title: "Checkout" };

export default async function CheckoutPage({
  searchParams
}: {
  searchParams: Promise<{ payment?: string | string[] }>;
}) {
  const params = await searchParams;
  const rawPayment = Array.isArray(params.payment) ? params.payment[0] : params.payment;
  const normalized = rawPayment?.toLowerCase();
  const hasExplicitPayment =
    normalized === "cod" || normalized === "online" || normalized === "prepaid";
  const initialPaymentMode: "prepaid" | "cod" = normalized === "cod" ? "cod" : "prepaid";

  const session = await getSession();
  const user = session ? await userRepo.findById(session.userId) : null;

  const isDummyEmail = user
    ? user.email.endsWith("@phone.local") || user.email.endsWith("@firebase.local")
    : false;
  const isPhoneAsName = user
    ? user.name.startsWith("+") || /^\d+$/.test(user.name)
    : false;

  const [shippingCharges, shippingDefaults] = await Promise.all([
    shippingChargesRepo.list(),
    shippingChargesRepo.getDefaults()
  ]);

  return (
    <CheckoutFlow
      prefill={
        user
          ? {
              name: isPhoneAsName ? "" : user.name,
              email: isDummyEmail ? "" : user.email,
              phone: user.phone ?? ""
            }
          : { name: "", email: "", phone: "" }
      }
      shippingCharges={shippingCharges}
      shippingDefaults={shippingDefaults}
      initialPaymentMode={initialPaymentMode}
      hasExplicitPayment={hasExplicitPayment}
    />
  );
}
