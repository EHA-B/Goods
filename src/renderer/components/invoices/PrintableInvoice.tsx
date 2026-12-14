import type { CSSProperties } from "react";
import type { CompanySettings } from "../../pages/settings/settingsService";
import { amountInArabicWords } from "../../lib/amountInArabicWords";
import { referenceNumber } from "./ReferencePrintContent";
import {
  getStandardInvoicePrintModel,
  standardInvoiceColumns,
  standardInvoiceColumnWidths,
  type StandardPrintItem,
} from "./standardInvoicePrintModel";

type Props = {
  company: CompanySettings;
  title: string;
  invoiceNumber: string;
  invoiceDate: string;
  grossWeight?: number | null;
  partyLabel: string;
  partyName: string;
  statusLabel: string;
  edited?: boolean;
  items: StandardPrintItem[];
  subtotal: number;
  discount: number;
  tax: number;
  total: number;
  paidAmount: number;
  remainingAmount?: number;
  currency?: string;
  exchangeRate?: number;
  totalBase?: number;
  extraAmount?: { label: string; value: number };
  extraAmounts?: Array<{ label: string; value: number }>;
  notes?: string;
  paperSize?: "A4" | "A5";
  style?: CSSProperties;
};

const money = (value: number, currency = "SYP") =>
  `${referenceNumber(value)} ${currency === "SYP" ? "ل.س" : currency}`;

const date = (value: string) => {
  const parsed = new Date(`${String(value).slice(0, 10)}T12:00:00`);
  return Number.isNaN(parsed.getTime()) ? value : parsed.toLocaleDateString("ar-SY", {
    weekday: "long", year: "numeric", month: "numeric", day: "numeric",
  });
};

export default function PrintableInvoice(props: Props) {
  const paperClass = props.paperSize === "A5" ? "invoice-print-sheet--a5" : "invoice-print-sheet--a4";
  const currency = props.currency || "SYP";
  const model = getStandardInvoicePrintModel(props);
  const totalsRow = (grand: boolean) => (
    <tr className={grand ? "reference-grand" : undefined}>
      <td>{referenceNumber(model.subtotal)}</td>
      <td className="reference-description">مجموع</td>
      <td>{model.grossTotal > 0 ? referenceNumber(model.grossTotal) : ""}</td>
      <td>{referenceNumber(model.netTotal)}</td>
      <td />
      <td />
    </tr>
  );

  return (
    <article className={`invoice-print-sheet ${paperClass} invoice-print-sheet--flow`} dir="rtl" style={props.style}>
      <header className="invoice-print-header reference-styled-header">
        <div className="invoice-company-block">
          <div className="invoice-company-identity">
            {props.company.logo && <img src={props.company.logo} alt="شعار الشركة" className="invoice-logo" />}
            <div><h1>{props.company.name || "اسم الشركة"}</h1></div>
          </div>
          <div className="invoice-company-contact">
            {props.company.address && <p><span>العنوان:</span> {props.company.address}</p>}
            {props.company.phone && <p><span>الهاتف:</span> <bdi>{props.company.phone}</bdi></p>}
            {props.company.email && <p><span>البريد:</span> <bdi>{props.company.email}</bdi></p>}
          </div>
        </div>
        <div className="reference-document-meta">
          <dl>
            <div><dt>رقم الفاتورة</dt><dd><bdi>{props.invoiceNumber}</bdi></dd></div>
            <div><dt>تاريخ الإصدار</dt><dd>{date(props.invoiceDate)}</dd></div>
            {/* {(props.edited || props.statusLabel === "ملغاة" || props.statusLabel === "مسودة") &&
              <div><dt>الحالة</dt><dd>{props.statusLabel}{props.edited ? " — معدلة" : ""}</dd></div>} */}
          </dl>
          {props.grossWeight != null && Number(props.grossWeight) > 0 && (
            <div className="reference-gross-weight">
              <span>قائم:</span>
              <strong><bdi>{referenceNumber(props.grossWeight)}</bdi></strong>
            </div>
          )}
        </div>
      </header>
      <h2 className="reference-invoice-title">{props.title}</h2>
      <section className="reference-document-body">
        <div className="reference-party-line">
          <div><span>المطلوب إلى السيد: </span><strong>{props.partyName} المحترم</strong></div>
          <div>رقم <i/></div>
          <div>مع السائق <i/></div>
        </div>
        <table className="reference-table reference-consignment-table">
          <colgroup>{standardInvoiceColumnWidths.map((width, index) => <col key={index} style={{width: `${width}%`}} />)}</colgroup>
          <thead><tr>{standardInvoiceColumns.map((heading, index) => <th key={index}>{heading}</th>)}</tr></thead>
          <tbody>
            {(props.items.length ? props.items : [null]).map((item, index) => (
              <tr key={`goods-${item?.id ?? "empty"}-${index}`}>
                <td>{referenceNumber(item?.lineTotal)}</td>
                <td className="reference-description">{item?.productName}</td>
                <td>{item?.stockWeight && item.stockWeight > 0 ? referenceNumber(item.stockWeight) : ""}</td>
                <td>{referenceNumber(item?.quantity)}{item?.unit && <small> {item.unit}</small>}</td>
                <td>{referenceNumber(item?.unitPrice)}</td>
                <td className="reference-description">{[item?.notes, item?.batchCode].filter(Boolean).join(" — ")}</td>
              </tr>
            ))}
            {totalsRow(false)}
          </tbody>
          <tfoot>
            {totalsRow(true)}
            <tr className="reference-result">
              <td className="reference-result-amount"><bdi className="reference-final-amount">{referenceNumber(model.final)}{currency !== "SYP" ? ` ${currency}` : ""}</bdi></td>
              <td colSpan={2} className="reference-result-middle"/>
              <td colSpan={3} className="reference-result-notes">{props.notes ? <><strong>ملاحظات: </strong>{props.notes}</> : null}</td>
            </tr>
            <tr className="reference-words"><td colSpan={6}>{amountInArabicWords(model.final, currency)}</td></tr>
          </tfoot>
        </table>
        {model.expenses.map((expense, index) => (
          <p key={`expense-line-${index}`}>{expense.label}: {money(expense.value, currency)}</p>
        ))}
        {model.discount !== 0 && <p>الخصم: {money(model.discount, currency)}</p>}
        {model.tax !== 0 && <p>الضريبة المسجلة: {money(model.tax, currency)}</p>}
        {model.commission !== 0 && <p>المعلوم للبيان — الإجمالي حسب قيمة الفاتورة المسجلة.</p>}
        <p>المبلغ المدفوع: {money(model.paid, currency)} — المبلغ المتبقي: {money(model.remaining, currency)}</p>
        {currency !== "SYP" && <p>سعر الصرف: 1 {currency} = {referenceNumber(props.exchangeRate)} SYP — القيمة بالعملة الأساسية: {money(Number(props.totalBase ?? 0), "SYP")}</p>}
        {props.company.invoiceFooter && <p>{props.company.invoiceFooter}</p>}
      </section>
    </article>
  );
}
