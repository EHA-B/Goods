import { AlertCircle, Building2, Calculator, HandCoins, Landmark, Minus, PackageCheck, WalletCards } from "lucide-react";
import type { ReactNode } from "react";
import type { ConsignmentClosingPreview } from "../../pages/purchases/consignment/consignmentTypes";
import { money } from "../../pages/purchases/consignment/consignmentUtils";

type Props = {
  preview: ConsignmentClosingPreview | null;
  loading?: boolean;
};

type RowProps = {
  icon: ReactNode;
  label: string;
  value: string;
  emphasis?: boolean;
  danger?: boolean;
  muted?: boolean;
};

function SummaryRow({ icon, label, value, emphasis, danger, muted }: RowProps) {
  return (
    <div
      className={[
        "flex items-center justify-between gap-4 rounded-lg px-3 py-3",
        emphasis ? "bg-[var(--primary-subtle)]" : "bg-[var(--surface-subtle)]",
      ].join(" ")}
    >
      <div className="flex min-w-0 items-center gap-2.5">
        <span className="shrink-0 text-[var(--text-muted)]">{icon}</span>
        <span className="truncate text-xs font-bold text-[var(--text-muted)]">{label}</span>
      </div>
      <strong
        className={[
          "shrink-0 text-sm font-black",
          danger ? "text-[var(--danger)]" : muted ? "text-[var(--text-muted)]" : "text-[var(--text-primary)]",
        ].join(" ")}
      >
        {value}
      </strong>
    </div>
  );
}

export default function CommissionPreviewCard({ preview, loading = false }: Props) {
  return (
    <aside className="h-fit overflow-hidden rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)]">
      <div className="border-b border-[var(--border)] px-5 py-4">
        <div className="flex items-center gap-2">
          <Calculator size={18} className="text-[var(--primary)]" />
          <h2 className="text-sm font-black text-[var(--text-primary)]">ملخص التسوية المالية</h2>
        </div>
        <p className="mt-1 text-xs leading-5 text-[var(--text-muted)]">
          يتحدث تلقائيًا حسب المبيعات ونسبة العمولة المدخلة.
        </p>
      </div>

      <div className="space-y-2.5 p-4">
        {loading ? (
          <div className="space-y-2.5" aria-label="جارٍ حساب المعاينة">
            {[0, 1, 2, 3, 4, 5].map((item) => (
              <div key={item} className="h-11 animate-pulse rounded-lg bg-[var(--surface-subtle)]" />
            ))}
          </div>
        ) : preview ? (
          <>
            {preview.sold_quantity !== undefined && (
              <SummaryRow
                icon={<PackageCheck size={16} />}
                label="الكمية المباعة"
                value={Number(preview.sold_quantity || 0).toLocaleString("en-US")}
              />
            )}
            <SummaryRow
              icon={<WalletCards size={16} />}
              label="إجمالي المبيعات"
              value={money(preview.total_sales_amount, preview.currency)}
            />
            <SummaryRow
              icon={<Calculator size={16} />}
              label={`قيمة العمولة (${preview.commission_percentage}%)`}
              value={money(preview.commission_amount, preview.currency)}
            />
            <SummaryRow
              icon={<HandCoins size={16} />}
              label="حصة المورد من المبيعات"
              value={money(preview.supplier_share_base, preview.currency)}
              muted
            />
            {(preview.transport_cost ?? 0) > 0 && (
              <SummaryRow
                icon={<Minus size={16} />}
                label={`أجور النقل (${preview.transport_cost_bearer === "supplier" ? "على المورد" : "علينا"})`}
                value={
                  preview.transport_cost_bearer === "supplier"
                    ? `- ${money(preview.transport_cost!, preview.currency)}`
                    : money(preview.transport_cost!, preview.currency)
                }
                muted
              />
            )}
            {(preview.emptying_cost ?? 0) > 0 && (
              <SummaryRow
                icon={<Minus size={16} />}
                label={`أجور العتالة (${preview.emptying_cost_bearer === "supplier" ? "على المورد" : "علينا"})`}
                value={
                  preview.emptying_cost_bearer === "supplier"
                    ? `- ${money(preview.emptying_cost!, preview.currency)}`
                    : money(preview.emptying_cost!, preview.currency)
                }
                muted
              />
            )}
            {(preview.supplier_costs_deduction ?? 0) > 0 && (
              <SummaryRow
                icon={<HandCoins size={16} />}
                label="صافي حصة المورد بعد التكاليف"
                value={money(preview.adjusted_supplier_share, preview.currency)}
                muted
              />
            )}
            {preview.prepaid_amount > 0 && (
              <SummaryRow
                icon={<Minus size={16} />}
                label="المدفوع مسبقاً للمورد"
                value={`- ${money(preview.prepaid_amount, preview.currency)}`}
                muted
              />
            )}
            <SummaryRow
              icon={<HandCoins size={16} />}
              label={preview.prepaid_amount > 0 ? "صافي المسحوب من الصندوق للمورد" : "المسحوب من الصندوق للمورد"}
              value={money(preview.net_supplier_payout, preview.currency)}
              emphasis
            />
            <SummaryRow
              icon={<Landmark size={16} />}
              label="رصيد الصندوق الحالي"
              value={money(preview.cashbox_balance, preview.currency)}
            />
            <SummaryRow
              icon={<Building2 size={16} />}
              label="رصيد الصندوق بعد السحب"
              value={money(preview.balance_after_settlement, preview.currency)}
              danger={preview.balance_after_settlement < 0}
            />
            {preview.warnings.length > 0 && (
              <div className="space-y-2 rounded-lg border border-[var(--warning)] bg-[var(--warning-subtle)] p-3">
                {preview.warnings.map((warning) => (
                  <p key={warning} className="flex items-start gap-2 text-xs font-bold leading-5 text-[var(--warning)]">
                    <AlertCircle size={15} className="mt-0.5 shrink-0" />
                    <span>{warning}</span>
                  </p>
                ))}
              </div>
            )}
          </>
        ) : (
          <div className="rounded-lg border border-dashed border-[var(--border-strong)] px-4 py-8 text-center">
            <Calculator size={28} className="mx-auto text-[var(--text-muted)]" />
            <p className="mt-3 text-sm font-bold text-[var(--text-primary)]">أكمل بيانات التسوية</p>
            <p className="mt-1 text-xs leading-5 text-[var(--text-muted)]">
              اختر الصندوق وأدخل المبيعات ونسبة العمولة لعرض الملخص.
            </p>
          </div>
        )}
      </div>
    </aside>
  );
}
