import type { CompanySettings } from "../../pages/settings/settingsService";
import { amountInArabicWords } from "../../lib/amountInArabicWords";
import { getConsignmentPrintModel } from "./referencePrintModel";
export { openConsignmentDocument } from "./referencePrintModel";

type ConsignmentSettlement = {
  id?: number;
  invoice_number?: string | null;
  supplier_name?: string | null;
  cashbox_name?: string | null;
  settlement_date?: string | null;
  invoice_date?: string | null;
  prepaid_amount?: number | string | null;
  print_details?: string | null;
  status?: string | null;
  pending?: boolean;
  currency?: string | null;
  total_sales_amount?: number | string | null;
  commission_amount?: number | string | null;
  transport_cost?: number | string | null;
  transport_cost_bearer?: "company" | "supplier" | null;
  emptying_cost?: number | string | null;
  emptying_cost_bearer?: "company" | "supplier" | null;
  supplier_share?: number | string | null;
  exchange_rate?: number | string | null;
  remaining_stock_policy?: string | null;
  returned_quantity?: number | string | null;
  spoilage_quantity?: number | string | null;
  carried_quantity?: number | string | null;
  notes?: string | null;
};

type ConsignmentItem = {
  id: number;
  purchase_invoice_item_id?: number | null;
  gross_weight?: number | string | null;
  product_name?: string | null;
  received_quantity?: number | string | null;
  sold_quantity?: number | string | null;
  remaining_quantity?: number | string | null;
  resolved_quantity?: number | string | null;
  sales_amount?: number | string | null;
  unit_price?: number | string | null;
  marketing_price?: number | string | null;
  resolution_policy?: string | null;
  notes?: string | null;
};

export type ConsignmentDocument = {
  settlement: ConsignmentSettlement;
  items: ConsignmentItem[];
};

const n = (value: unknown) => Number(value ?? 0);
const fmt = (value: unknown) => n(value).toLocaleString("en-US", {maximumFractionDigits:2});
const money = (value: unknown, currency: string) => `${fmt(value)} ${currency === "SYP" ? "ل.س" : currency}`;
function getRemainingPolicyLabel(
  policy?: string | null,
) {
  switch (policy) {
    case "manual":
      return "تسوية يدوية (دون تأثير على المخزون)";

    case "return_to_supplier":
      return "إعادة للمورد";

    case "spoilage":
      return "تالف";

    case "carry_forward":
      return "ترحيل للدورة القادمة";

    default:
      return policy ? "غير محددة" : "—";
  }
}

export const referenceNumber = (value: unknown, decimals = 0) => {
  if (value === null || value === undefined || value === "") return "";
  return Number(value).toLocaleString("en-US", {useGrouping:false, minimumFractionDigits:decimals, maximumFractionDigits: Math.max(decimals, 3)});
};
const referenceDate = (value?: string | null) => {
  const parsed = value ? new Date(`${String(value).slice(0,10)}T12:00:00`) : new Date();
  return Number.isNaN(parsed.getTime()) ? String(value ?? "") : parsed.toLocaleDateString("ar-SY", {weekday:"long", year:"numeric", month:"numeric", day:"numeric"});
};

export function ReferenceHeader({company, settlement}: {company: CompanySettings; settlement?: ConsignmentSettlement}) {
  return <>
  <header className="invoice-print-header reference-styled-header">
    <div className="invoice-company-block">
      <div className="invoice-company-identity">
        {company.logo && <img src={company.logo} alt="شعار الشركة" className="invoice-logo" />}
        <div><h1>{company.name || "اسم الشركة"}</h1></div>
      </div>
      <div className="invoice-company-contact">
        {company.address && <p><span>العنوان:</span> {company.address}</p>}
        {company.phone && <p><span>الهاتف:</span> <bdi>{company.phone}</bdi></p>}
        {company.email && <p><span>البريد:</span> <bdi>{company.email}</bdi></p>}
      </div>
    </div>
    <div className="reference-document-meta">
      <dl>
        {settlement && <div><dt>رقم الفاتورة</dt><dd><bdi>{settlement.invoice_number}</bdi></dd></div>}
        <div><dt>تاريخ الإصدار</dt><dd>{referenceDate(settlement?.pending ? settlement.invoice_date : settlement?.settlement_date)}</dd></div>
        {settlement?.pending && <div><dt>الحالة</dt><dd>غير مسواة — قيمة تقديرية</dd></div>}
        {settlement?.status === "reversed" && <div><dt>الحالة</dt><dd>تسوية معكوسة</dd></div>}
      </dl>
    </div>
  </header>
  {settlement && <h2 className="reference-invoice-title">فاتورة الأمانة</h2>}
  </>;
}

export function Consignment({d}: {d: ConsignmentDocument}) {
  const settlement = d.settlement;
  const currency = settlement.currency || "SYP";
  const { details, rows, sumField, expenses, deduction, total, final, prepaid } = getConsignmentPrintModel(d);
  const totalsRow = (grand: boolean) => <tr className={grand ? "reference-grand" : ""}><td>{referenceNumber(total)}</td><td className="reference-description">مجموع</td><td>{referenceNumber(sumField("count"))}</td><td>{referenceNumber(sumField("gross"),2)}</td><td>{referenceNumber(sumField("net"),2)}</td><td/><td className="reference-expense">{grand ? (expenses.some(e => e.label.includes("علينا")) ? "المصاريف المحسومة" : "المصاريف") : ""}</td><td>{grand ? referenceNumber(deduction) : ""}</td></tr>;
  return <section className="reference-document-body">
    <div className="reference-party-line"><div><span>المطلوب إلى السيد: </span><strong>{settlement.supplier_name || ""} المحترم</strong></div><div>رقم <i/></div><div>مع السائق <i/></div></div>
    <table className="reference-table reference-consignment-table">
      <colgroup>{[16.5,11,8.5,13,10.5,11,10,19.5].map((w,i) => <col key={i} style={{width:`${w}%`}} />)}</colgroup>
      <thead><tr>{["القيمة","البضاعة","العدد","القائم","الصافي","السعر","المصروف","القيمة"].map((h,i) => <th key={i} className={i===6 ? "reference-expense" : undefined}>{h}</th>)}</tr></thead>
      <tbody>
        {expenses.map((expense,i)=><tr key={`expense-${i}`}><td/><td/><td/><td/><td/><td/><td className="reference-expense">{expense.label}</td><td>{referenceNumber(expense.value)}</td></tr>)}
        {expenses.length>0 && <tr><td/><td className="reference-description">مجموع</td><td/><td/><td/><td/><td className="reference-expense"/><td/></tr>}
        {(rows.length ? rows : [null]).map((row,i)=><tr key={`goods-${i}`}>
          <td>{referenceNumber(row?.value)}</td><td className="reference-description">{row?.product_name}</td><td>{referenceNumber(row?.count)}</td>
          <td>{referenceNumber(row?.gross,2)}</td><td>{referenceNumber(row?.net,2)}</td><td>{referenceNumber(row?.price)}</td>
          <td className="reference-expense">{i===0&&!settlement.pending ? "المعلوم" : ""}</td><td>{i===0&&!settlement.pending ? referenceNumber(settlement.commission_amount) : ""}</td>
        </tr>)}
        {totalsRow(false)}
      </tbody>
      <tfoot>
        {totalsRow(true)}
        <tr className="reference-result"><td className="reference-result-amount"><bdi className="reference-final-amount">{referenceNumber(final)}{currency !== "SYP" ? ` ${currency}` : ""}</bdi></td><td colSpan={5} className="reference-result-middle"/><td colSpan={2} className="reference-cages">عدد الأقفاص {referenceNumber(details.cage_count)}</td></tr>
        <tr className="reference-words"><td colSpan={6}>{amountInArabicWords(final,currency)}</td><td colSpan={2}/></tr>
      </tfoot>
    </table>
    {prepaid > 0 && <p>المدفوع مسبقًا: {money(prepaid,currency)}{!settlement.pending && ` — الصافي المدفوع عند التسوية: ${money(Math.max(0,final-prepaid),currency)}`}</p>}
    {settlement.remaining_stock_policy !== "manual" && <p>معالجة المتبقي: {getRemainingPolicyLabel(settlement.remaining_stock_policy)} — المعاد: {fmt(settlement.returned_quantity)}، التالف: {fmt(settlement.spoilage_quantity)}، المرحّل: {fmt(settlement.carried_quantity)}</p>}
    {settlement.notes && <p>ملاحظات: {settlement.notes}</p>}
  </section>;
}
