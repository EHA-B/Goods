import { useEffect, useState } from "react";
import { History, RefreshCw } from "lucide-react";
import { Button, Dialog } from "../ui";

const formatMoney = (value: number | undefined | null, currency = "SYP") => {
  if (value === null || value === undefined) return "—";
  return `${Number(value).toLocaleString("en-US", { maximumFractionDigits: 2 })} ${currency}`;
};

const PAYMENT_TYPE_LABELS: Record<string, string> = {
  sale: "دفعة مبيعات",
  purchase: "دفعة مشتريات",
  general_receipt: "سند قبض عام",
  general_payment: "سند دفع عام",
  discount: "خصم على الرصيد",
};

export default function PaymentArchiveDialog({
  open,
  paymentId,
  currency = "SYP",
  onClose,
}: {
  open: boolean;
  paymentId: number | null;
  currency?: string;
  onClose: () => void;
}) {
  const [entries, setEntries] = useState<PaymentEditArchiveEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open || !paymentId) return;
    let active = true;
    setLoading(true);
    setError("");
    window.stockliteApi.payments
      .getEditHistory(paymentId)
      .then((rows) => {
        if (active) setEntries(rows || []);
      })
      .catch((err: Error) => {
        if (active) setError(err?.message || "تعذر تحميل أرشيف تعديلات الدفعة");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [open, paymentId]);

  return (
    <Dialog
      open={open}
      title={paymentId ? `أرشيف تعديلات الدفعة #${paymentId}` : "أرشيف تعديلات الدفعة"}
      onClose={onClose}
      footer={
        <Button variant="secondary" onClick={onClose}>
          إغلاق
        </Button>
      }
    >
      <div className="space-y-3">
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-8 text-sm text-[var(--text-muted)]">
            <RefreshCw size={16} className="animate-spin" />
            <span>جاري تحميل أرشيف التعديلات...</span>
          </div>
        ) : error ? (
          <div className="rounded-[var(--radius-sm)] border border-[var(--danger)]/30 bg-[var(--danger)]/5 px-3 py-2 text-sm font-bold text-[var(--danger)]">
            {error}
          </div>
        ) : entries.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2 py-8 text-sm text-[var(--text-muted)]">
            <History size={24} />
            <span>لا توجد تعديلات مؤرشفة لهذه الدفعة.</span>
          </div>
        ) : (
          <div className="max-h-[420px] space-y-3 overflow-y-auto pr-1">
            {entries.map((entry, index) => {
              const cur = entry.new_data?.currency || entry.old_data?.currency || currency;
              const oldType = entry.old_data?.payment_type;
              const newType = entry.new_data?.payment_type;
              const typeChanged = Boolean(oldType && newType && oldType !== newType);
              const oldAmount = entry.old_data?.amount;
              const newAmount = entry.new_data?.amount;
              const delta = entry.new_data?.delta_amount ?? 0;
              const oldNotes = entry.old_data?.notes || "—";
              const newNotes = entry.new_data?.notes || "—";

              return (
                <div
                  key={entry.id}
                  className="rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface-subtle)] p-3 text-sm"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] pb-2">
                    <span className="font-bold text-[var(--text-primary)]">
                      تعديل #{entries.length - index}
                    </span>
                    <span className="text-xs text-[var(--text-muted)]">
                      {entry.user_name} · {entry.created_at}
                    </span>
                  </div>

                  <div className="mt-2.5 space-y-2">
                    {typeChanged && oldType && newType && (
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)]/60 pb-2">
                        <span className="text-xs font-bold text-[var(--text-muted)]">نوع السند</span>
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="text-[var(--text-muted)] line-through">
                            {PAYMENT_TYPE_LABELS[oldType] ?? oldType}
                          </span>
                          <span>→</span>
                          <strong className="text-[var(--text-primary)]">
                            {PAYMENT_TYPE_LABELS[newType] ?? newType}
                          </strong>
                        </div>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-bold text-[var(--text-muted)]">المبلغ</span>
                      <div className="flex flex-wrap items-center gap-2" dir="ltr">
                        <span className="text-[var(--text-muted)] line-through">
                          {formatMoney(oldAmount, cur)}
                        </span>
                        <span>→</span>
                        <strong className="text-[var(--text-primary)]">
                          {formatMoney(newAmount, cur)}
                        </strong>
                        {Math.abs(delta) > 0.0001 && (
                          <span
                            className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${
                              delta > 0
                                ? "bg-emerald-100 text-emerald-800"
                                : "bg-red-100 text-red-800"
                            }`}
                          >
                            {delta > 0 ? "+" : ""}
                            {Number(delta).toLocaleString("en-US", { maximumFractionDigits: 2 })}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="space-y-1 border-t border-[var(--border)]/60 pt-2">
                      <span className="text-xs font-bold text-[var(--text-muted)]">الملاحظات</span>
                      <div className="grid gap-1 text-xs">
                        <div>
                          <span className="text-[var(--text-muted)]">قبل: </span>
                          <span className="text-[var(--text-secondary)]">{oldNotes}</span>
                        </div>
                        <div>
                          <span className="text-[var(--text-muted)]">بعد: </span>
                          <span className="font-medium text-[var(--text-primary)]">{newNotes}</span>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </Dialog>
  );
}
