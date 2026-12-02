"use client";
import { useState, useTransition } from "react";
import type { Coupon, CouponPaymentRestriction } from "@/types/coupon";
import { upsertCoupon, type CouponFormValues } from "@/features/admin/actions";
import { cn } from "@/lib/utils";

type Values = {
  id?: string;
  code: string;
  kind: "percent" | "fixed";
  value: number | string;
  minSubtotalPaise: number | string;
  maxDiscountPaise: number | string;
  description: string;
  paymentRestriction: CouponPaymentRestriction;
  firstOrderOnly: boolean;
  maxRedemptions: number | string;
  perUserLimit: number | string;
  expiresAt: string;
  active: boolean;
  primary: boolean;
};

function toInitial(c?: Coupon): Values {
  return c
    ? {
        id: c.id,
        code: c.code,
        kind: c.kind,
        value: c.value,
        minSubtotalPaise: c.minSubtotalPaise,
        maxDiscountPaise: c.maxDiscountPaise ?? "",
        description: c.description ?? "",
        paymentRestriction: c.paymentRestriction ?? "all",
        firstOrderOnly: Boolean(c.firstOrderOnly),
        maxRedemptions: c.maxRedemptions ?? "",
        perUserLimit: c.perUserLimit,
        expiresAt: c.expiresAt ? c.expiresAt.slice(0, 10) : "",
        active: c.active,
        primary: Boolean(c.primary)
      }
    : {
        code: "",
        kind: "percent",
        value: 10,
        minSubtotalPaise: 0,
        maxDiscountPaise: "",
        description: "",
        paymentRestriction: "online",
        firstOrderOnly: false,
        maxRedemptions: "",
        perUserLimit: 1,
        expiresAt: "",
        active: true,
        primary: false
      };
}

export function CouponForm({
  coupon,
  onSaved
}: {
  coupon?: Coupon;
  onSaved?: () => void;
}) {
  const [values, setValues] = useState<Values>(() => toInitial(coupon));
  const [issues, setIssues] = useState<Record<string, string[]>>({});
  const [banner, setBanner] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const set = <K extends keyof Values>(key: K, v: Values[K]) => setValues((s) => ({ ...s, [key]: v }));

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setIssues({});
    setBanner(null);
    startTransition(async () => {
      const payload: CouponFormValues = {
        ...values,
        code: values.code.trim().toUpperCase(),
        value: values.value as unknown as number,
        minSubtotalPaise: values.minSubtotalPaise as unknown as number,
        maxDiscountPaise:
          values.maxDiscountPaise === "" ? null : (values.maxDiscountPaise as unknown as number),
        description: values.description.trim() || undefined,
        paymentRestriction: values.paymentRestriction,
        firstOrderOnly: values.firstOrderOnly,
        maxRedemptions:
          values.maxRedemptions === "" ? null : (values.maxRedemptions as unknown as number),
        perUserLimit: values.perUserLimit as unknown as number,
        expiresAt: values.expiresAt || null,
        primary: values.primary
      };
      const res = await upsertCoupon(payload);
      if (res.ok) {
        onSaved?.();
        if (!coupon) setValues(toInitial());
      } else {
        setIssues(res.issues ?? {});
        setBanner(res.error === "invalid_input" ? "Please fix the highlighted fields." : res.error);
      }
    });
  };

  return (
    <form onSubmit={submit} className="space-y-4 rounded-card border border-border bg-cream p-5">
      {banner && (
        <div className="rounded-card border border-maroon/40 bg-maroon/5 p-3 text-sm text-maroon">{banner}</div>
      )}

      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Code" issues={issues.code}>
          <input
            value={values.code}
            onChange={(e) => set("code", e.target.value.toUpperCase())}
            className={inputCls}
            placeholder="ONLINE10"
          />
        </Field>
        <Field label="Type" issues={issues.kind}>
          <select value={values.kind} onChange={(e) => set("kind", e.target.value as Values["kind"])} className={inputCls}>
            <option value="percent">Percent off</option>
            <option value="fixed">Fixed off (paise)</option>
          </select>
        </Field>
        <Field label="Payment eligibility" issues={issues.paymentRestriction}>
          <select
            value={values.paymentRestriction}
            onChange={(e) => set("paymentRestriction", e.target.value as CouponPaymentRestriction)}
            className={inputCls}
          >
            <option value="online">Online Payment Only (UPI, Card, Net Banking)</option>
            <option value="upi">UPI Payment Only</option>
            <option value="card">Credit / Debit Card Only</option>
            <option value="netbanking">Net Banking Only</option>
            <option value="all">All Payment Modes (Online &amp; COD)</option>
          </select>
        </Field>
      </div>

      <Field label="Offer description" issues={issues.description}>
        <input
          value={values.description}
          onChange={(e) => set("description", e.target.value)}
          className={inputCls}
          placeholder="10% off on online payment"
        />
      </Field>

      <div className="grid gap-4 sm:grid-cols-4">
        <Field label={values.kind === "percent" ? "Percent (1–100)" : "Amount (paise)"} issues={issues.value}>
          <input type="number" min={1} value={values.value} onChange={(e) => set("value", e.target.value)} className={inputCls} />
        </Field>
        <Field label="Min purchase (paise)" issues={issues.minSubtotalPaise}>
          <input type="number" min={0} value={values.minSubtotalPaise} onChange={(e) => set("minSubtotalPaise", e.target.value)} className={inputCls} />
        </Field>
        <Field label="Max discount (paise)" issues={issues.maxDiscountPaise} hint="Blank = no cap">
          <input type="number" min={1} value={values.maxDiscountPaise} onChange={(e) => set("maxDiscountPaise", e.target.value)} className={inputCls} />
        </Field>
        <Field label="Per-user limit" issues={issues.perUserLimit} hint="0 = unlimited">
          <input type="number" min={0} value={values.perUserLimit} onChange={(e) => set("perUserLimit", e.target.value)} className={inputCls} />
        </Field>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Max total redemptions" issues={issues.maxRedemptions} hint="Blank = unlimited">
          <input type="number" min={1} value={values.maxRedemptions} onChange={(e) => set("maxRedemptions", e.target.value)} className={inputCls} />
        </Field>
        <Field label="Expires on" issues={issues.expiresAt} hint="Blank = never">
          <input type="date" value={values.expiresAt} onChange={(e) => set("expiresAt", e.target.value)} className={inputCls} />
        </Field>
      </div>

      <div className="flex flex-wrap gap-6">
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={values.active} onChange={(e) => set("active", e.target.checked)} />
          <span>Active</span>
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={values.firstOrderOnly} onChange={(e) => set("firstOrderOnly", e.target.checked)} />
          <span>First online purchase only</span>
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={values.primary}
            onChange={(e) => set("primary", e.target.checked)}
          />
          <span>
            Primary (auto-applied at checkout)
            <span className="ml-1 text-[11px] text-ink-muted">· only one allowed</span>
          </span>
        </label>
      </div>

      <div className="flex justify-end">
        <button type="submit" disabled={pending} className="btn-primary">
          {pending ? "Saving…" : coupon ? "Save changes" : "Create coupon"}
        </button>
      </div>
    </form>
  );
}

function Field({
  label,
  hint,
  issues,
  children
}: {
  label: string;
  hint?: string;
  issues?: string[];
  children: React.ReactNode;
}) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-medium uppercase tracking-wider text-ink-muted">{label}</span>
      {children}
      {hint && !issues && <span className="mt-1 block text-[11px] text-ink-muted">{hint}</span>}
      {issues && <span className="mt-1 block text-xs text-maroon">{issues[0]}</span>}
    </label>
  );
}

const inputCls = cn(
  "w-full rounded-card border border-border bg-transparent px-3 py-2 text-sm outline-none transition focus:border-ink"
);
