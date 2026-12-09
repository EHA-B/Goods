export type StandardPrintItem = {
  id: number;
  productName: string;
  unit?: string;
  batchCode?: string;
  notes?: string;
  quantity: number;
  stockWeight?: number;
  unitPrice: number;
  lineTotal: number;
};

type Expense = { label: string; value: number };

type StandardPrintInput = {
  items: StandardPrintItem[];
  subtotal: number;
  discount: number;
  tax: number;
  total: number;
  paidAmount: number;
  remainingAmount?: number;
  extraAmount?: Expense;
  extraAmounts?: Expense[];
};

export const standardInvoiceColumns = ["القيمة", "البضاعة", "العدد", "القائم", "الصافي", "السعر", "المصروف", "القيمة"];
export const standardInvoiceColumnWidths = [16.5, 11, 8.5, 13, 10.5, 11, 10, 19.5];

const number = (value: unknown) => {
  const result = Number(value ?? 0);
  return Number.isFinite(result) ? result : 0;
};

export function getStandardInvoicePrintModel(input: StandardPrintInput) {
  const expenses = (input.extraAmounts ?? [])
    .map(expense => ({ label: expense.label, value: number(expense.value) }))
    .filter(expense => expense.value !== 0);
  const commission = number(input.extraAmount?.value);
  return {
    expenses,
    commission,
    expenseTotal: expenses.reduce((sum, expense) => sum + expense.value, 0) + commission,
    subtotal: number(input.subtotal),
    grossTotal: input.items.reduce((sum, item) => sum + number(item.stockWeight), 0),
    netTotal: input.items.reduce((sum, item) => sum + number(item.quantity), 0),
    final: number(input.total),
    discount: number(input.discount),
    tax: number(input.tax),
    paid: number(input.paidAmount),
    remaining: input.remainingAmount == null
      ? Math.max(0, number(input.total) - number(input.paidAmount))
      : number(input.remainingAmount),
  };
}
