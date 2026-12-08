import { useEffect, useState } from "react";
import { LockKeyhole, Pencil } from "lucide-react";
import { Button, Dialog, Input, Select, Textarea } from "../ui";

export type GeneralPaymentKind = "general_receipt" | "general_payment";

export type PaymentEditDialogPayment = {
  id: number;
  amount: number;
  payment_type?: string | null;
  currency?: string | null;
  cashbox_name?: string | null;
  notes?: string | null;
};

const PAYMENT_TYPE_LABELS: Record<string, string> = {
  sale: "دفعة مبيعات",
  purchase: "دفعة مشتريات",
  general_receipt: "سند قبض عام",
  general_payment: "سند دفع عام",
  discount: "خصم على الرصيد",
};

export default function PaymentEditDialog({
  open,
  payment,
  invoiceLabel,
  loading = false,
  error,
  onClose,
  onConfirm,
}: {
  open: boolean;
  payment: PaymentEditDialogPayment | null;
  invoiceLabel?: string;
  loading?: boolean;
  error?: string;
  onClose: () => void;
  onConfirm: (input: {
    amount: number;
    notes: string;
    payment_type?: GeneralPaymentKind;
    password: string;
  }) => Promise<void> | void;
}) {
  const [amount, setAmount] = useState("");
  const [notes, setNotes] = useState("");
  const [paymentType, setPaymentType] = useState<GeneralPaymentKind>("general_receipt");
  const [password, setPassword] = useState("");

  const isGeneralPayment =
    payment?.payment_type === "general_receipt" ||
    payment?.payment_type === "general_payment";

  useEffect(() => {
    if (open && payment) {
      setAmount(String(payment.amount ?? ""));
      setNotes(payment.notes ?? "");
      if (payment.payment_type === "general_payment") {
        setPaymentType("general_payment");
      } else {
        setPaymentType("general_receipt");
      }
      setPassword("");
    }
  }, [open, payment?.id, payment?.amount, payment?.notes, payment?.payment_type]);

  const parsedAmount = Number(amount);
  const amountValid = Number.isFinite(parsedAmount) && parsedAmount > 0;
  const typeChanged = Boolean(isGeneralPayment && paymentType !== payment?.payment_type);
  const hasChanged = Boolean(
    payment &&
      (Math.abs(parsedAmount - Number(payment.amount ?? 0)) > 0.0001 ||
        notes.trim() !== (payment.notes ?? "").trim() ||
        typeChanged),
  );
  const canSubmit = Boolean(payment && amountValid && hasChanged && password && !loading);
  const currency = payment?.currency || "SYP";

  const handleConfirm = () =>
    void onConfirm({
      amount: parsedAmount,
      notes: notes.trim(),
      ...(isGeneralPayment ? { payment_type: paymentType } : {}),
      password,
    });

  return (
    <Dialog
      open={open}
      title="تعديل الدفعة"
      onClose={() => !loading && onClose()}
      footer={
        <>
          <Button variant="secondary" disabled={loading} onClick={onClose}>
            إلغاء
          </Button>
          <Button
            disabled={!canSubmit}
            isLoading={loading}
            startIcon={<Pencil size={16} />}
            onClick={handleConfirm}
          >
            حفظ التعديل
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="rounded-[var(--radius-md)] border border-amber-300 bg-amber-50/80 p-3 text-sm leading-6 text-amber-900">
          {payment?.payment_type === "discount"
            ? <>سيتم تعديل الخصم وتحديث رصيد الحساب تلقائيًا دون التأثير على أي صندوق، مع تمييزه بوسم <strong>معدلة</strong> وحفظ نسخة كاملة في أرشيف التعديلات.</>
            : <>سيتم تعديل الدفعة وتحديث أرصدة الصندوق والحساب والفاتورة تلقائيًا ضمن عملية واحدة، مع تمييز الدفعة بوسم <strong>معدلة</strong> وحفظ نسخة كاملة في أرشيف التعديلات.</>}
        </div>

        {payment && (
          <div className="grid gap-2 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface-subtle)] p-3 text-sm sm:grid-cols-2">
            <div>
              <span className="text-[var(--text-muted)]">الدفعة:</span> <strong>#{payment.id}</strong>
            </div>
            <div>
              <span className="text-[var(--text-muted)]">المبلغ الحالي:</span>{" "}
              <strong dir="ltr" className="inline-block">
                {Number(payment.amount || 0).toLocaleString("en-US")} {currency}
              </strong>
            </div>
            {payment.payment_type && (
              <div>
                <span className="text-[var(--text-muted)]">النوع الحالي:</span>{" "}
                <strong>{PAYMENT_TYPE_LABELS[payment.payment_type] ?? payment.payment_type}</strong>
              </div>
            )}
            {invoiceLabel && (
              <div>
                <span className="text-[var(--text-muted)]">الفاتورة:</span> <strong>{invoiceLabel}</strong>
              </div>
            )}
            {payment.cashbox_name && (
              <div>
                <span className="text-[var(--text-muted)]">الصندوق:</span> <strong>{payment.cashbox_name}</strong>
              </div>
            )}
          </div>
        )}

        {isGeneralPayment && (
          <div>
            <label className="mb-1.5 block text-sm font-bold text-[var(--text-primary)]">
              نوع السند (قبض أو دفع)
            </label>
            <Select
              value={paymentType}
              onChange={(e) => setPaymentType(e.target.value as GeneralPaymentKind)}
              options={[
                { value: "general_receipt", label: "سند قبض عام (استلام دفعة)" },
                { value: "general_payment", label: "سند دفع عام (تسديد دفعة)" },
              ]}
            />
          </div>
        )}

        <div>
          <label className="mb-1.5 block text-sm font-bold text-[var(--text-primary)]">
            المبلغ الجديد ({currency})
          </label>
          <Input
            type="number"
            min="0.01"
            step="any"
            dir="ltr"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            placeholder="أدخل المبلغ الجديد"
          />
        </div>

        <div>
          <label className="mb-1.5 block text-sm font-bold text-[var(--text-primary)]">الملاحظات</label>
          <Textarea
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="أدخل أو عدّل ملاحظات الدفعة..."
          />
        </div>

        <div>
          <label className="mb-1.5 block text-sm font-bold text-[var(--text-primary)]">كلمة المرور</label>
          <Input
            type="password"
            value={password}
            placeholder="كلمة مرور المستخدم الحالي"
            onChange={(e) => setPassword(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && canSubmit) {
                handleConfirm();
              }
            }}
          />
          <p className="mt-1.5 flex items-center gap-1 text-xs text-[var(--text-muted)]">
            <LockKeyhole size={13} /> العملية محمية بكلمة المرور.
          </p>
        </div>

        {error && (
          <div className="rounded-[var(--radius-sm)] border border-[var(--danger)]/30 bg-[var(--danger)]/5 px-3 py-2 text-sm font-bold text-[var(--danger)]">
            {error}
          </div>
        )}
      </div>
    </Dialog>
  );
}
