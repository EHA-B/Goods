export type RemainingStockPolicy = "manual" | "return_to_supplier" | "spoilage";
export type SettlementStatus = "pending" | "partially_settled" | "settled" | "reversed";

export type ConsignmentInvoiceItemSummary = {
  purchase_invoice_item_id: number | null;
  product_id: number;
  product_name: string;
  product_unit?: string;
  stock_batch_id: number | null;
  batch_code: string | null;
  received_quantity: number;
  stock_weight?: number;
  sold_quantity: number;
  remaining_quantity: number;
  total_sales_amount: number;
  estimated_unit_price?: number;
  expiry_date: string | null;
};

export type ConsignmentSettlement = {
  id: number;
  purchase_invoice_id: number;
  settlement_number: string;
  settlement_date: string;
  sold_quantity?: number;
  total_sales_amount: number;
  commission_percentage: number;
  commission_amount: number;
  supplier_share: number;
  /** Amount already paid to the supplier before the settlement closing. */
  prepaid_amount: number;
  transport_cost?: number;
  transport_cost_bearer?: "company" | "supplier";
  emptying_cost?: number;
  emptying_cost_bearer?: "company" | "supplier";
  cashbox_id: number;
  cashbox_name: string;
  currency: string;
  remaining_stock_policy: RemainingStockPolicy;
  spoilage_quantity: number;
  returned_quantity: number;
  carried_quantity: number;
  spoilage_value: number;
  return_value: number;
  status: "completed" | "reversed";
  reversal_reason?: string | null;
  notes: string | null;
  created_at: string;
  items?: unknown[];
};

export type ConsignmentInvoiceSummary = {
  invoice: {
    id: number;
    invoice_number: string;
    invoice_date: string;
    supplier_id: number;
    supplier_name: string;
    invoice_type: "consignment";
    status: string;
    settlement_status: SettlementStatus;
    currency: string;
    /** Amount already paid to the supplier (via partial payments) */
    paid_amount: number;
    /** Remaining balance still owed to the supplier based on invoice total */
    remaining_amount: number;
    /** تكلفة النقل — مصروف مضاف للإجمالي */
    transport_cost: number;
    transport_cost_bearer?: "company" | "supplier";
    /** تكلفة العتالة — مصروف مضاف للإجمالي */
    emptying_cost: number;
    emptying_cost_bearer?: "company" | "supplier";
  };
  sales: { total_sales_amount: number; sold_quantity: number; sales_count: number };
  stock: { received_quantity: number; sold_quantity: number; remaining_quantity: number; damaged_quantity: number; returned_quantity: number };
  items: ConsignmentInvoiceItemSummary[];
  existing_settlement: ConsignmentSettlement | null;
};

export type ManualConsignmentItemInput = {
  purchase_invoice_item_id: number | null;
  product_id: number;
  sold_quantity: number;
  sales_amount: number;
};

export type ConsignmentPrintDetails = {
  cage_count: number | null;
  items: { purchase_invoice_item_id: number | null; count: number | null; gross_weight: number | null }[];
};

export type CloseConsignmentInput = {
  print_details?: ConsignmentPrintDetails;
  commission_percentage: number;
  cashbox_id: number;
  settlement_date: string;
  items?: ManualConsignmentItemInput[];
  sold_quantity?: number;
  total_sales_amount?: number;
  transport_cost?: number;
  transport_cost_bearer?: "company" | "supplier";
  emptying_cost?: number;
  emptying_cost_bearer?: "company" | "supplier";
  remaining_stock_policy?: RemainingStockPolicy;
  exchange_rate?: number;
  notes?: string | null;
  calculation_hash?: string;
};

export type ConsignmentClosingPreview = {
  sold_quantity?: number;
  total_sales_amount: number;
  commission_percentage: number;
  commission_amount: number;
  /** Supplier share from sales */
  supplier_share_base: number;
  /** Transport cost entered at consignment closing */
  transport_cost?: number;
  transport_cost_bearer?: "company" | "supplier";
  /** Emptying / porterage cost entered at consignment closing */
  emptying_cost?: number;
  emptying_cost_bearer?: "company" | "supplier";
  /** Total extra costs borne by supplier and deducted from supplier share */
  supplier_costs_deduction?: number;
  /** Value of leftover stock marked as spoilage (legacy) */
  spoilage_value: number;
  /** Value of leftover stock returned to supplier (legacy) */
  return_value: number;
  /** Supplier share after deducting supplier-borne costs */
  adjusted_supplier_share: number;
  /** Amount already paid to the supplier before closing */
  prepaid_amount: number;
  /** Net amount still owed — what will actually be deducted from the cashbox */
  net_supplier_payout: number;
  remaining_quantity: number;
  currency: string;
  cashbox_balance: number;
  balance_after_settlement: number;
  can_submit: boolean;
  warnings: string[];
  calculation_hash: string;
};

export type ConsignmentCashbox = { id: number; name: string; currency: string; balance: number; isActive: boolean };
