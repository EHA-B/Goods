const path = require('path');
const dbmanager = require(path.join(__dirname, '../database/databaseManager'));
const { ensurePartyInitialBalanceColumn } = require('./utils/invoiceUtils');

const get = (db, sql, params=[]) => new Promise((resolve,reject)=>db.get(sql,params,(e,r)=>e?reject(e):resolve(r)));
const all = (db, sql, params=[]) => new Promise((resolve,reject)=>db.all(sql,params,(e,r)=>e?reject(e):resolve(r||[])));

const isIsoDate = (value) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);

/** Accepts an optional { fromDate, toDate } range (YYYY-MM-DD) and drops invalid values. */
function normalizeStatementRange(range) {
  const fromDate = isIsoDate(range?.fromDate) ? range.fromDate : null;
  const toDate = isIsoDate(range?.toDate) ? range.toDate : null;
  return { fromDate, toDate };
}

const { buildStatementLedger } = require('./utils/statementLedger');

class PrintController {
  async getPaymentDocument(id) {
    const db = await dbmanager.init();
    const payment = await get(db, `SELECT p.*, c.name cashbox_name,
      COALESCE(cu.name, s.name) party_name,
      COALESCE(si.invoice_number, pi.invoice_number) invoice_number
      FROM payments p
      LEFT JOIN cashboxes c ON c.id=p.cashbox_id
      LEFT JOIN sale_invoices si ON p.payment_type IN ('sale','sale_reversal') AND si.id=p.invoice_id
      LEFT JOIN purchase_invoices pi ON p.payment_type IN ('purchase','purchase_reversal') AND pi.id=p.invoice_id
      LEFT JOIN customers cu ON (p.party_type = 'customer' OR (p.party_type IS NULL AND p.payment_type IN ('sale','sale_reversal'))) AND cu.id=p.party_id
      LEFT JOIN suppliers s ON (p.party_type = 'supplier' OR (p.party_type IS NULL AND p.payment_type IN ('purchase','purchase_reversal'))) AND s.id=p.party_id
      WHERE p.id=?`, [id]);
    if (!payment) throw Object.assign(new Error('Payment not found'), {code:'NOT_FOUND'});
    return payment;
  }

  async getTransactionDocument(id) {
    const db = await dbmanager.init();
    const row = await get(db, `SELECT t.*, tc.name category_name, c.name cashbox_name, c.currency cashbox_currency
      FROM transactions t LEFT JOIN transaction_categories tc ON tc.id=t.category_id
      LEFT JOIN cashboxes c ON c.id=t.cashbox_id WHERE t.id=?`, [id]);
    if (!row) throw Object.assign(new Error('Transaction not found'), {code:'NOT_FOUND'});
    return row;
  }

  async getTransferDocument(groupId) {
    const db = await dbmanager.init();
    const rows = await all(db, `SELECT ct.*, c.name cashbox_name, c.currency cashbox_currency
      FROM cashbox_transactions ct LEFT JOIN cashboxes c ON c.id=ct.cashbox_id
      WHERE ct.transfer_group_id=? ORDER BY ct.id`, [groupId]);
    if (!rows.length) throw Object.assign(new Error('Transfer not found'), {code:'NOT_FOUND'});
    return { transfer_group_id: groupId, movements: rows };
  }

  async getPartyStatement(kind, id, range = {}) {
    const db = await dbmanager.init();
    const customer = kind === 'customer';
    const partyTable = customer ? 'customers' : 'suppliers';
    const invoiceTable = customer ? 'sale_invoices' : 'purchase_invoices';
    const itemTable = customer ? 'sale_invoice_items' : 'purchase_invoice_items';
    const itemKey = customer ? 'sale_invoice_id' : 'purchase_invoice_id';
    const partyKey = customer ? 'customer_id' : 'supplier_id';
    await ensurePartyInitialBalanceColumn(db, partyTable);
    const party = await get(db, `SELECT * FROM ${partyTable} WHERE id=?`, [id]);
    if (!party) throw Object.assign(new Error('Party not found'), {code:'NOT_FOUND'});
    const { fromDate, toDate } = normalizeStatementRange(range);
    // Fetch the full history, not just the requested period, for the opening balance.
    const invoices = await all(db, `SELECT i.*, i.total * COALESCE(i.exchange_rate,1) amount_base,
      item.quantity net_weight, item.stock_weight gross_weight, item.unit_price,
      product.name product_name FROM ${invoiceTable} i
      LEFT JOIN ${itemTable} item ON item.${itemKey}=i.id AND
        (SELECT COUNT(*) FROM ${itemTable} x WHERE x.${itemKey}=i.id)=1
      LEFT JOIN products product ON product.id=item.product_id
      WHERE i.${partyKey}=? ORDER BY i.invoice_date,i.id`, [id]);
    const payments = await all(db, `SELECT p.*, c.name cashbox_name FROM payments p LEFT JOIN cashboxes c ON c.id=p.cashbox_id
      WHERE (p.party_type = ? OR (p.party_type IS NULL AND p.payment_type IN (?,?))) AND p.party_id=? ORDER BY p.payment_date,p.id`,
      [kind, customer ? 'sale' : 'purchase', customer ? 'sale_reversal' : 'purchase_reversal', id]);
    const settlements = customer ? [] : await all(db, `SELECT cs.* FROM consignment_settlements cs
      JOIN purchase_invoices pi ON pi.id=cs.purchase_invoice_id WHERE pi.supplier_id=?`, [id]);
    return buildStatementLedger({kind, party, invoices, payments, settlements, fromDate, toDate});
  }

  async getCustomerStatement(id, range = {}) {
    return this.getPartyStatement('customer', id, range);
  }

  async getSupplierStatement(id, range = {}) {
    return this.getPartyStatement('supplier', id, range);
  }

  async getPartyBalances(kind, options = {}) {
    if (kind !== 'customer' && kind !== 'supplier') {
      throw Object.assign(new Error('Invalid party kind'), { code: 'VALIDATION_ERROR' });
    }
    const db = await dbmanager.init();
    const customer = kind === 'customer';
    const partyTable = customer ? 'customers' : 'suppliers';
    const invoiceTable = customer ? 'sale_invoices' : 'purchase_invoices';
    const partyKey = customer ? 'customer_id' : 'supplier_id';
    await ensurePartyInitialBalanceColumn(db, partyTable);

    const parties = await all(db, `SELECT * FROM ${partyTable} ORDER BY id DESC`);
    const asOfDate = isIsoDate(options?.asOfDate) ? options.asOfDate : null;
    if (!asOfDate) {
      return parties;
    }

    const invoices = await all(
      db,
      `SELECT id, ${partyKey} AS party_id, invoice_number, invoice_date, total,
        COALESCE(exchange_rate, 1) AS exchange_rate,
        total * COALESCE(exchange_rate, 1) AS amount_base,
        status, updated_at, notes
       FROM ${invoiceTable}
       WHERE ${partyKey} IS NOT NULL
       ORDER BY invoice_date, id`,
    );

    const payments = await all(
      db,
      `SELECT id, party_type, party_id, payment_type, amount, amount_base,
        COALESCE(exchange_rate, 1) AS exchange_rate,
        payment_date, status, reversed_payment_id, notes
       FROM payments
       WHERE (party_type = ? OR (party_type IS NULL AND payment_type IN (?, ?)))
         AND party_id IS NOT NULL
       ORDER BY payment_date, id`,
      [kind, customer ? 'sale' : 'purchase', customer ? 'sale_reversal' : 'purchase_reversal'],
    );

    const settlements = customer
      ? []
      : await all(
          db,
          `SELECT cs.*, pi.supplier_id AS party_id
           FROM consignment_settlements cs
           JOIN purchase_invoices pi ON pi.id = cs.purchase_invoice_id
           WHERE pi.supplier_id IS NOT NULL`,
        );

    const groupByParty = (rows) => {
      const map = new Map();
      for (const row of rows) {
        const key = Number(row.party_id);
        if (!map.has(key)) map.set(key, []);
        map.get(key).push(row);
      }
      return map;
    };

    const invoicesByParty = groupByParty(invoices);
    const paymentsByParty = groupByParty(payments);
    const settlementsByParty = groupByParty(settlements);

    return parties.map((party) => {
      const partyId = Number(party.id);
      const ledger = buildStatementLedger({
        kind,
        party,
        invoices: invoicesByParty.get(partyId) || [],
        payments: paymentsByParty.get(partyId) || [],
        settlements: settlementsByParty.get(partyId) || [],
        fromDate: null,
        toDate: asOfDate,
      });
      const partyPerspectiveAsOf = Math.round((ledger.ending + ledger.difference) * 100) / 100;
      const balanceAsOf = Math.round(((customer ? -1 : 1) * partyPerspectiveAsOf) * 100) / 100;
      return {
        ...party,
        balance: Object.is(balanceAsOf, -0) ? 0 : balanceAsOf,
      };
    });
  }

  async getCashboxStatement(id) {
    const db = await dbmanager.init();
    const cashbox = await get(db, `SELECT * FROM cashboxes WHERE id=?`, [id]);
    if (!cashbox) throw Object.assign(new Error('Cashbox not found'), {code:'NOT_FOUND'});
    const movements = await all(db, `SELECT * FROM cashbox_transactions WHERE cashbox_id=? ORDER BY transaction_date,id`, [id]);
    return { cashbox, movements };
  }

  async getConsignmentDocument(purchaseId) {
    const db = await dbmanager.init();
    const settlement = await get(db, `SELECT cs.*, pi.invoice_number, pi.invoice_date, pi.currency, pi.exchange_rate, s.name supplier_name, c.name cashbox_name
      FROM consignment_settlements cs JOIN purchase_invoices pi ON pi.id=cs.purchase_invoice_id
      LEFT JOIN suppliers s ON s.id=pi.supplier_id LEFT JOIN cashboxes c ON c.id=cs.cashbox_id
      WHERE cs.purchase_invoice_id=? ORDER BY cs.id DESC LIMIT 1`, [purchaseId]);
    if (!settlement) throw Object.assign(new Error('Settlement not found'), {code:'NOT_FOUND'});
    const items = await all(db, `SELECT csi.*, p.name product_name, pii.stock_weight gross_weight,
      COALESCE(pii.estimated_purchase_price, pii.unit_price) marketing_price
      FROM consignment_settlement_items csi
      LEFT JOIN purchase_invoice_items pii ON pii.id=csi.purchase_invoice_item_id
      LEFT JOIN products p ON p.id=csi.product_id WHERE csi.settlement_id=? ORDER BY csi.id`, [settlement.id]);
    return { settlement, items };
  }
}
module.exports = new PrintController();
