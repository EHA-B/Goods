// Statement amounts are in the base currency (SYP), from the party's perspective:
// positive = له (credit), negative = عليه (debit). No ledger records are mutated.
const amount = value => Math.round((Number(value) || 0) * 100) / 100;
const base = row => amount(Number(row.amount_base) || Number(row.amount ?? row.total ?? 0) * Number(row.exchange_rate ?? 1));
const day = value => String(value ?? '').slice(0, 10);

function buildStatementLedger({kind, party, invoices, payments, settlements = [], fromDate, toDate}) {
  const customer = kind === 'customer';
  const moves = [];
  const activeInvoices = invoices.filter(i => i.status !== 'draft' && (i.status !== 'cancelled' || day(i.updated_at)));
  const byId = new Map(activeInvoices.map(i => [Number(i.id), i]));
  const paymentById = new Map(payments.map(p => [Number(p.id), p]));
  const reversalById = new Map(payments.filter(p => p.status === 'active' && p.reversed_payment_id).map(p => [Number(p.reversed_payment_id), p]));
  const add = (row, delta) => moves.push({...row, delta: amount(delta)});
  for (const i of activeInvoices) {
    const invoiceNumber = i.invoice_number || i.id;
    add({key:`invoice-${i.id}`, date:day(i.invoice_date), reference:String(invoiceNumber),
      description:`قيمة فاتورة${i.notes ? ' — '+i.notes : ''}`,
      // A single-item invoice can safely display its weight and price. Do not invent counts.
      count:null, gross:i.gross_weight > 0 ? i.gross_weight : null, net:i.net_weight ?? null,
      price:i.unit_price ?? null, price_currency:i.currency || 'SYP'}, (customer ? -1 : 1)*base(i));
    if (i.status === 'cancelled') add({key:`invoice-cancellation-${i.id}`, date:day(i.updated_at), reference:String(invoiceNumber), description:'إلغاء فاتورة'}, (customer ? 1 : -1)*base(i));
  }
  const labels = {sale:'دفعة بيع', purchase:'دفعة شراء', general_receipt:'سند قبض', general_payment:'سند دفع / سحب', discount:'خصم على الرصيد', sale_reversal:'عكس دفعة بيع', purchase_reversal:'عكس دفعة شراء'};
  for (const p of payments) {
    if (p.status && p.status !== 'active' && !(p.status === 'reversed' && reversalById.has(Number(p.id)))) continue;
    const incoming = ['sale','general_receipt','purchase_reversal'].includes(p.payment_type) || (p.payment_type === 'discount' && customer);
    if (!labels[p.payment_type]) continue;
    add({key:`payment-${p.id}`, date:day(p.payment_date), reference:String(p.id),
      description:`${labels[p.payment_type]}${p.notes ? ' — '+p.notes : ''}`}, incoming ? base(p) : -base(p));
  }
  // Closing an amana clears its estimated invoice debt and pays the actual net amount.
  // Show the adjustment at settlement time, rather than counting both estimates and payout as debt.
  if (!customer) for (const s of settlements) {
    const invoice = byId.get(Number(s.purchase_invoice_id));
    if (!invoice || !['completed','reversed'].includes(s.status)) continue;
    const payout = paymentById.get(Number(s.payment_id));
    const actualPayout = payout ? base(payout) : 0;
    const adjustment = amount(Number(s.prepaid_amount ?? 0) * Number(invoice.exchange_rate ?? 1) + actualPayout - base(invoice));
    if (!adjustment) continue;
    add({key:`settlement-${s.id}`, date:day(s.settlement_date), reference:String(invoice.invoice_number || invoice.id), description:'تسوية قيمة فاتورة أمانة'}, adjustment);
    if (s.status === 'reversed') {
      const reversal = reversalById.get(Number(s.payment_id));
      add({key:`settlement-reversal-${s.id}`, date:day(reversal?.payment_date || s.updated_at || s.settlement_date), reference:String(invoice.invoice_number || invoice.id), description:'عكس تسوية أمانة'}, -adjustment);
    }
  }
  moves.sort((a,b) => a.date.localeCompare(b.date) || (Number(b.key.startsWith('invoice-')) - Number(a.key.startsWith('invoice-'))) || a.key.localeCompare(b.key));
  const initial = amount((customer ? -1 : 1)*Number(party.initial_balance || 0));
  const current = amount((customer ? -1 : 1)*Number(party.balance || 0));
  const before = moves.filter(m => fromDate && m.date < fromDate);
  const rows = moves.filter(m => (!fromDate || m.date >= fromDate) && (!toDate || m.date <= toDate));
  const sum = list => amount(list.reduce((total,row) => total + row.delta,0));
  const opening = amount(initial + sum(before));
  const credit = amount(rows.reduce((acc,row) => acc + Math.max(0,row.delta),0));
  const debit = amount(rows.reduce((acc,row) => acc + Math.max(0,-row.delta),0));
  const ending = amount(opening + credit - debit);
  const difference = amount(current - initial - sum(moves));
  return {party, balance:party.balance, initial_balance:party.initial_balance, statement_type:kind,
    invoices: invoices.filter(i => (!fromDate || day(i.invoice_date) >= fromDate) && (!toDate || day(i.invoice_date) <= toDate)),
    payments: payments.filter(p => (!fromDate || day(p.payment_date) >= fromDate) && (!toDate || day(p.payment_date) <= toDate)),
    from_date:fromDate, to_date:toDate, rows, opening, credit, debit, ending, current, difference};
}
module.exports = { buildStatementLedger };
