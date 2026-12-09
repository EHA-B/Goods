import type { ConsignmentDocument } from "./ReferencePrintContent";

const n = (value: unknown) => Number(value ?? 0);

/** Produce the same template for an open amana; do not pretend its estimate is a final settlement. */
export function openConsignmentDocument(details: PurchaseInvoiceDetails): ConsignmentDocument {
  const invoice = details.invoice;
  return { settlement: { pending:true, invoice_number:invoice.invoice_number, invoice_date:invoice.invoice_date,
    supplier_name: details.supplier?.name ?? invoice.supplier_name ?? "", currency:invoice.currency,
    total_sales_amount: details.financial_summary.subtotal, supplier_share: details.financial_summary.total_amount,
    transport_cost:invoice.transport_cost, transport_cost_bearer:invoice.transport_cost_bearer,
    emptying_cost:invoice.emptying_cost, emptying_cost_bearer:invoice.emptying_cost_bearer,
    prepaid_amount:invoice.paid_amount, notes:invoice.notes, remaining_stock_policy:"manual" },
    items: details.items.map((item,i)=>({id:Number(item.id ?? i),purchase_invoice_item_id:Number(item.id ?? i),product_name:String(item.product_name ?? ""),
      gross_weight:Number(item.stock_weight ?? 0), sold_quantity:Number(item.quantity ?? 0),
      sales_amount:Number(item.line_total ?? 0), unit_price:Number(item.estimated_purchase_price ?? item.unit_price ?? 0)}))};
}

export function getConsignmentPrintModel(d: ConsignmentDocument) {
  const settlement = d.settlement;
  let details: { cage_count?: number | null; items?: {purchase_invoice_item_id: number; count?: number | null; gross_weight?: number | null}[] } = {};
  try { details = JSON.parse(settlement.print_details || "{}") || {}; } catch { /* Older records have no extra print data. */ }
  const rows = d.items.map(item => {
    const saved = (Array.isArray(details.items) ? details.items : []).find(row => row.purchase_invoice_item_id === item.purchase_invoice_item_id);
    const net = item.sold_quantity == null ? null : n(item.sold_quantity);
    const value = n(item.sales_amount);
    return { ...item, count: saved?.count ?? null, gross: saved ? saved.gross_weight ?? null : n(item.gross_weight) > 0 ? n(item.gross_weight) : null,
      net, value, price: item.unit_price != null ? n(item.unit_price) : net && net > 0 ? value / net : null };
  });
  const sumField = (field: "count" | "gross" | "net") => rows.length && rows.every(row => row[field] != null) ? rows.reduce((acc,row) => acc + n(row[field]),0) : null;
  const expenses = [
    ...(n(settlement.transport_cost) > 0 ? [{label: `حمولة${settlement.transport_cost_bearer === "supplier" ? "" : " (علينا)"}`, value:n(settlement.transport_cost)}] : []),
    ...(n(settlement.emptying_cost) > 0 ? [{label: `أجرة العتالة${settlement.emptying_cost_bearer === "supplier" ? "" : " (علينا)"}`, value:n(settlement.emptying_cost)}] : []),
  ];
  const deduction = n(settlement.commission_amount) + (settlement.transport_cost_bearer === "supplier" ? n(settlement.transport_cost) : 0) + (settlement.emptying_cost_bearer === "supplier" ? n(settlement.emptying_cost) : 0);
  const total = n(settlement.total_sales_amount);
  const final = n(settlement.supplier_share);
  const prepaid = n(settlement.prepaid_amount);
  return { details, rows, sumField, expenses, deduction, total, final, prepaid };
}
