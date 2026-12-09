'use strict';
/**
 * paymentController.js — Business-safe payment operations.
 *
 * Non-negotiable rules (per execution plan):
 *  - No generic createPayment / updatePayment / deletePayment exposed to the renderer.
 *  - All mutations are atomic database transactions.
 *  - Cashbox balance is updated through direct SQL (same transaction — no IPC round-trip).
 *  - Party (customer/supplier) balance is updated atomically.
 *  - Reversal creates an opposite record; original is preserved in history.
 */

const path = require('path');
const dbmanager = require(path.join(__dirname, '../database/databaseManager'));
const {
    validatePositiveAmount,
    normalizeAmount,
    validateDate,
    calculatePaymentState,
    logActivity,
    dbRun,
    dbGet,
    dbAll,
} = require('./utils/invoiceUtils');
const {
    normalizeCurrency,
    normalizeExchangeRate,
    toBaseAmount,
    assertCashboxCurrency,
} = require('./utils/currencyUtils');
const { reversePaymentInTransaction, recalculateInvoicePaymentState } = require('./paymentReversalService');

async function ensurePaymentEditAuditColumns(db) {
    const columns = await dbAll(db, 'PRAGMA table_info(payments)');
    const names = new Set(columns.map((column) => String(column.name)));

    const additions = [
        ['is_edited', 'INTEGER NOT NULL DEFAULT 0'],
        ['edit_count', 'INTEGER NOT NULL DEFAULT 0'],
        ['last_edited_at', 'TEXT NULL'],
        ['last_edited_by', 'INTEGER NULL'],
    ];

    for (const [columnName, definition] of additions) {
        if (!names.has(columnName)) {
            await dbRun(db, `ALTER TABLE payments ADD COLUMN ${columnName} ${definition}`);
        }
    }
}

function getSignedPartyEffect(paymentType, partyType, amountBase) {
    if (paymentType === 'sale' || paymentType === 'purchase' || paymentType === 'discount') return -amountBase;
    if (paymentType === 'general_receipt') return partyType === 'customer' ? -amountBase : amountBase;
    if (paymentType === 'general_payment') return partyType === 'supplier' ? -amountBase : amountBase;
    return 0;
}

const PAYMENT_TYPE_AR = {
    sale: 'دفعة مبيعات',
    purchase: 'دفعة مشتريات',
    general_receipt: 'سند قبض عام',
    general_payment: 'سند دفع عام',
    discount: 'خصم على الرصيد',
};

class PaymentController {

    // ─── Internal helpers ─────────────────────────────────────────────────

    async _loadSaleInvoice(db, id) {
        const invoice = await dbGet(db, 'SELECT * FROM sale_invoices WHERE id = ?', [id]);
        if (!invoice) throw { code: 'INVOICE_NOT_PAYABLE', message: 'فاتورة البيع غير موجودة' };
        if (invoice.status === 'draft')     throw { code: 'INVOICE_NOT_PAYABLE', message: 'لا يمكن تسجيل دفعة على فاتورة مسودة' };
        if (invoice.status === 'cancelled') throw { code: 'INVOICE_NOT_PAYABLE', message: 'لا يمكن تسجيل دفعة على فاتورة ملغاة' };
        return invoice;
    }

    async _loadPurchaseInvoice(db, id) {
        const invoice = await dbGet(db, 'SELECT * FROM purchase_invoices WHERE id = ?', [id]);
        if (!invoice) throw { code: 'INVOICE_NOT_PAYABLE', message: 'فاتورة الشراء غير موجودة' };
        if (invoice.status === 'draft')     throw { code: 'INVOICE_NOT_PAYABLE', message: 'لا يمكن تسجيل دفعة على فاتورة مسودة' };
        if (invoice.status === 'cancelled') throw { code: 'INVOICE_NOT_PAYABLE', message: 'لا يمكن تسجيل دفعة على فاتورة ملغاة' };
        return invoice;
    }

    async _loadActiveCashbox(db, cashboxId) {
        const cashbox = await dbGet(db, 'SELECT * FROM cashboxes WHERE id = ?', [cashboxId]);
        if (!cashbox)         throw { code: 'NOT_FOUND', message: 'الصندوق غير موجود' };
        if (!cashbox.isActive) throw { code: 'INVOICE_NOT_PAYABLE', message: 'الصندوق غير نشط' };
        return cashbox;
    }

    async _updateCashboxBalance(db, cashboxId, delta, referenceType, referenceId, txDate, notes) {
        const cashbox = await dbGet(db, 'SELECT balance FROM cashboxes WHERE id = ?', [cashboxId]);
        const balanceBefore = normalizeAmount(cashbox.balance);
        const balanceAfter  = Math.round((balanceBefore + delta) * 100) / 100;

        await dbRun(db,
            `UPDATE cashboxes SET balance = ?, updated_at = datetime('now') WHERE id = ?`,
            [balanceAfter, cashboxId]
        );

        const { lastID } = await dbRun(db,
            `INSERT INTO cashbox_transactions
               (cashbox_id, reference_type, reference_id, amount, direction,
                balance_before, balance_after, transaction_date, notes, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'))`,
            [
                cashboxId,
                referenceType,
                referenceId,
                Math.abs(delta),
                delta >= 0 ? 'in' : 'out',
                balanceBefore,
                balanceAfter,
                txDate,
                notes
            ]
        );
        return { lastID, balanceBefore, balanceAfter };
    }

    async _updatePartyBalance(db, partyType, partyId, delta) {
        const table = partyType === 'customer' ? 'customers' : 'suppliers';
        const party = await dbGet(db, `SELECT balance FROM ${table} WHERE id = ?`, [partyId]);
        if (!party) throw { code: 'NOT_FOUND', message: `${partyType === 'customer' ? 'الزبون' : 'المورد'} غير موجود` };
        const balanceBefore = normalizeAmount(party.balance);
        const balanceAfter  = Math.round((balanceBefore + delta) * 100) / 100;
        await dbRun(db,
            `UPDATE ${table} SET balance = ?, updated_at = datetime('now') WHERE id = ?`,
            [balanceAfter, partyId]
        );
        return { balanceBefore, balanceAfter };
    }

    async _updateInvoicePaymentState(db, invoiceTable, invoiceId, extraPaid) {
        if (!invoiceId) return null;
        const invoice = await dbGet(db, `SELECT total, paid_amount FROM ${invoiceTable} WHERE id = ?`, [invoiceId]);
        if (!invoice) return null;
        const newPaid   = Math.max(0, Math.round((normalizeAmount(invoice.paid_amount) + extraPaid) * 100) / 100);
        const { remainingAmount, status } = calculatePaymentState(invoice.total, newPaid);
        await dbRun(db,
            `UPDATE ${invoiceTable} SET paid_amount = ?, remaining_amount = ?, status = ?, updated_at = datetime('now') WHERE id = ?`,
            [newPaid, remainingAmount, status, invoiceId]
        );
        return { newPaid, remainingAmount, status };
    }

    // ─── recordSalePayment ────────────────────────────────────────────────

    async recordSalePayment(input) {
        const { sale_invoice_id, cashbox_id, amount, payment_date, notes } = input ?? {};

        if (!sale_invoice_id) throw { code: 'VALIDATION_ERROR', message: 'sale_invoice_id مطلوب' };
        if (!cashbox_id)      throw { code: 'VALIDATION_ERROR', message: 'cashbox_id مطلوب' };
        const validatedAmount = validatePositiveAmount(amount, 'amount');
        const validatedDate   = validateDate(payment_date, 'payment_date');

        const db = await dbmanager.init();

        try {
            await dbRun(db, 'BEGIN TRANSACTION');

            // 1. Load and validate invoice
            const invoice = await this._loadSaleInvoice(db, sale_invoice_id);

            // 2. Load customer (may be null for cash sales)
            const customerId = invoice.customer_id;

            const cashbox = await this._loadActiveCashbox(db, cashbox_id);
            const invoiceCurrency = normalizeCurrency(invoice.currency);
            const invoiceRate = normalizeExchangeRate(invoiceCurrency, invoice.exchange_rate);
            
            let paymentExchangeRate = invoiceRate;
            let cashboxAmount = validatedAmount;
            
            if (cashbox.currency !== invoiceCurrency) {
                if (!input.exchange_rate) {
                    throw { code: 'MISSING_EXCHANGE_RATE', message: 'سعر الصرف مطلوب عند اختلاف عملة الصندوق عن الفاتورة' };
                }
                paymentExchangeRate = normalizeExchangeRate(cashbox.currency, input.exchange_rate);
                // `amount` passed in is the amount in the INVOICE currency.
                // We need to convert it to the CASHBOX currency for the cashbox transaction.
                // Invoice Amount -> Base Amount -> Cashbox Amount
                const amountBaseFromInvoice = toBaseAmount(validatedAmount, invoiceRate);
                cashboxAmount = normalizeAmount(amountBaseFromInvoice / paymentExchangeRate);
            } else {
                paymentExchangeRate = invoiceRate;
            }
            const amountBase = toBaseAmount(cashboxAmount, paymentExchangeRate);

            // 4. Calculate outstanding
            const outstanding = Math.round((normalizeAmount(invoice.total) - normalizeAmount(invoice.paid_amount)) * 100) / 100;
            if (validatedAmount > outstanding + 0.001) {
                throw { code: 'PAYMENT_EXCEEDS_OUTSTANDING', message: `المبلغ (${validatedAmount}) أكبر من المتبقي (${outstanding})` };
            }

            // 5. Create payment record
            const { lastID: paymentId } = await dbRun(db,
                `INSERT INTO payments
                   (party_type, party_id, payment_type, invoice_id, cashbox_id, amount, currency, exchange_rate, amount_base, payment_date,
                    status, notes, created_at, updated_at)
                 VALUES ('customer', ?, 'sale', ?, ?, ?, ?, ?, ?, ?, 'active', ?, datetime('now'), datetime('now'))`,
                [customerId ?? null, sale_invoice_id, cashbox_id, cashboxAmount, cashbox.currency,
                 paymentExchangeRate, amountBase, validatedDate, notes ?? null]
            );

            // 6. Increase cashbox balance
            const cbResult = await this._updateCashboxBalance(
                db, cashbox_id, cashboxAmount, 'sale', sale_invoice_id,
                validatedDate, `دفعة فاتورة بيع #${invoice.invoice_number}`
            );

            // 7. Update payment record with cashbox_transaction_id
            await dbRun(db,
                `UPDATE payments SET cashbox_transaction_id = ? WHERE id = ?`,
                [cbResult.lastID, paymentId]
            );

            // 8. Reduce customer receivable balance (if customer exists)
            let partyBalance = null;
            if (customerId) {
                partyBalance = await this._updatePartyBalance(db, 'customer', customerId, -amountBase);
                await dbRun(db,
                    `UPDATE payments SET balance_before = ?, balance_after = ? WHERE id = ?`,
                    [partyBalance.balanceBefore, partyBalance.balanceAfter, paymentId]
                );
            }

            // 9. Update invoice paid/remaining/status
            await this._updateInvoicePaymentState(db, 'sale_invoices', sale_invoice_id, validatedAmount);

            // 10. Activity log
            await logActivity(db, 'sale_payment_recorded', 'payments', paymentId, {
                sale_invoice_id, amount: validatedAmount, cashbox_id
            });

            await dbRun(db, 'COMMIT');

            // Return enriched data
            const payment = await dbGet(db, 'SELECT * FROM payments WHERE id = ?', [paymentId]);
            const updatedInvoice = await dbGet(db, 'SELECT * FROM sale_invoices WHERE id = ?', [sale_invoice_id]);
            const updatedCashbox = await dbGet(db, 'SELECT * FROM cashboxes WHERE id = ?', [cashbox_id]);
            const customer = customerId ? await dbGet(db, 'SELECT * FROM customers WHERE id = ?', [customerId]) : null;

            return { payment, invoice: updatedInvoice, customer, cashbox: updatedCashbox };

        } catch (err) {
            await new Promise((res) => db.run('ROLLBACK', () => res()));
            throw err;
        }
    }

    // ─── recordPurchasePayment ────────────────────────────────────────────

    async recordPurchasePayment(input) {
        const { purchase_invoice_id, cashbox_id, amount, payment_date, notes } = input ?? {};

        if (!purchase_invoice_id) throw { code: 'VALIDATION_ERROR', message: 'purchase_invoice_id مطلوب' };
        if (!cashbox_id)          throw { code: 'VALIDATION_ERROR', message: 'cashbox_id مطلوب' };
        const validatedAmount = validatePositiveAmount(amount, 'amount');
        const validatedDate   = validateDate(payment_date, 'payment_date');

        const db = await dbmanager.init();

        try {
            await dbRun(db, 'BEGIN TRANSACTION');

            // 1. Load and validate invoice
            const invoice = await this._loadPurchaseInvoice(db, purchase_invoice_id);
            const supplierId = invoice.supplier_id;

            // 2. Load and validate cashbox
            const cashbox = await this._loadActiveCashbox(db, cashbox_id);
            const invoiceCurrency = normalizeCurrency(invoice.currency);
            const invoiceRate = normalizeExchangeRate(invoiceCurrency, invoice.exchange_rate);
            
            let paymentExchangeRate = invoiceRate;
            let cashboxAmount = validatedAmount;
            
            if (cashbox.currency !== invoiceCurrency) {
                if (!input.exchange_rate) {
                    throw { code: 'MISSING_EXCHANGE_RATE', message: 'سعر الصرف مطلوب عند اختلاف عملة الصندوق عن الفاتورة' };
                }
                paymentExchangeRate = normalizeExchangeRate(cashbox.currency, input.exchange_rate);
                const amountBaseFromInvoice = toBaseAmount(validatedAmount, invoiceRate);
                cashboxAmount = normalizeAmount(amountBaseFromInvoice / paymentExchangeRate);
            } else {
                paymentExchangeRate = invoiceRate;
            }
            const amountBase = toBaseAmount(cashboxAmount, paymentExchangeRate);

            // 3. Check cashbox balance sufficient
            const cashboxBalance = normalizeAmount(cashbox.balance);
            if (cashboxBalance < cashboxAmount - 0.001) {
                throw { code: 'INSUFFICIENT_BALANCE', message: `رصيد الصندوق (${cashboxBalance}) أقل من المبلغ المطلوب (${cashboxAmount})` };
            }

            // 4. Calculate outstanding
            const outstanding = Math.round((normalizeAmount(invoice.total) - normalizeAmount(invoice.paid_amount)) * 100) / 100;
            if (validatedAmount > outstanding + 0.001) {
                throw { code: 'PAYMENT_EXCEEDS_OUTSTANDING', message: `المبلغ (${validatedAmount}) أكبر من المتبقي (${outstanding})` };
            }

            // 5. Create payment record
            const { lastID: paymentId } = await dbRun(db,
                `INSERT INTO payments
                   (party_type, party_id, payment_type, invoice_id, cashbox_id, amount, currency, exchange_rate, amount_base, payment_date,
                    status, notes, created_at, updated_at)
                 VALUES ('supplier', ?, 'purchase', ?, ?, ?, ?, ?, ?, ?, 'active', ?, datetime('now'), datetime('now'))`,
                [supplierId, purchase_invoice_id, cashbox_id, cashboxAmount, cashbox.currency,
                 paymentExchangeRate, amountBase, validatedDate, notes ?? null]
            );

            // 6. Deduct cashbox balance (negative delta)
            const cbResult = await this._updateCashboxBalance(
                db, cashbox_id, -cashboxAmount, 'purchase', purchase_invoice_id,
                validatedDate, `دفعة فاتورة شراء #${invoice.invoice_number}`
            );

            // 7. Update payment with cashbox_transaction_id
            await dbRun(db,
                `UPDATE payments SET cashbox_transaction_id = ? WHERE id = ?`,
                [cbResult.lastID, paymentId]
            );

            // 8. Reduce supplier payable balance
            const partyBalance = await this._updatePartyBalance(db, 'supplier', supplierId, -amountBase);
            await dbRun(db,
                `UPDATE payments SET balance_before = ?, balance_after = ? WHERE id = ?`,
                [partyBalance.balanceBefore, partyBalance.balanceAfter, paymentId]
            );

            // 9. Update invoice paid/remaining/status
            await this._updateInvoicePaymentState(db, 'purchase_invoices', purchase_invoice_id, validatedAmount);

            // 10. Activity log
            await logActivity(db, 'purchase_payment_recorded', 'payments', paymentId, {
                purchase_invoice_id, amount: validatedAmount, cashbox_id
            });

            await dbRun(db, 'COMMIT');

            const payment = await dbGet(db, 'SELECT * FROM payments WHERE id = ?', [paymentId]);
            const updatedInvoice = await dbGet(db, 'SELECT * FROM purchase_invoices WHERE id = ?', [purchase_invoice_id]);
            const updatedCashbox = await dbGet(db, 'SELECT * FROM cashboxes WHERE id = ?', [cashbox_id]);
            const supplier = await dbGet(db, 'SELECT * FROM suppliers WHERE id = ?', [supplierId]);

            return { payment, invoice: updatedInvoice, supplier, cashbox: updatedCashbox };

        } catch (err) {
            await new Promise((res) => db.run('ROLLBACK', () => res()));
            throw err;
        }
    }

    // ─── recordGeneralReceipt ──────────────────────────────────────────────
    
    async recordGeneralReceipt(input) {
        const { party_type, party_id, cashbox_id, amount, payment_date, notes } = input ?? {};

        if (!party_type) throw { code: 'VALIDATION_ERROR', message: 'party_type مطلوب' };
        if (!party_id) throw { code: 'VALIDATION_ERROR', message: 'party_id مطلوب' };
        if (!cashbox_id) throw { code: 'VALIDATION_ERROR', message: 'cashbox_id مطلوب' };
        const validatedAmount = validatePositiveAmount(amount, 'amount');
        const validatedDate = validateDate(payment_date, 'payment_date');

        const db = await dbmanager.init();

        try {
            await dbRun(db, 'BEGIN TRANSACTION');

            const cashbox = await this._loadActiveCashbox(db, cashbox_id);
            
            const paymentExchangeRate = input.exchange_rate ? normalizeExchangeRate(cashbox.currency, input.exchange_rate) : 1;
            const amountBase = toBaseAmount(validatedAmount, paymentExchangeRate);

            // 1. Create payment record
            const { lastID: paymentId } = await dbRun(db,
                `INSERT INTO payments
                   (party_type, party_id, payment_type, invoice_id, cashbox_id, amount, currency, exchange_rate, amount_base, payment_date,
                    status, notes, created_at, updated_at)
                 VALUES (?, ?, 'general_receipt', NULL, ?, ?, ?, ?, ?, ?, 'active', ?, datetime('now'), datetime('now'))`,
                [party_type, party_id, cashbox_id, validatedAmount, cashbox.currency,
                 paymentExchangeRate, amountBase, validatedDate, notes ?? null]
            );

            // 2. Increase cashbox balance (receipt = IN)
            const cbResult = await this._updateCashboxBalance(
                db, cashbox_id, validatedAmount, 'income', paymentId,
                validatedDate, `سند قبض عام - ${party_type === 'customer' ? 'زبون' : 'مورد'} #${party_id}`
            );

            // 3. Update payment record with cashbox_transaction_id
            await dbRun(db,
                `UPDATE payments SET cashbox_transaction_id = ? WHERE id = ?`,
                [cbResult.lastID, paymentId]
            );

            // 4. Update party balance
            // Customer: reduces their receivable balance (-amount)
            // Supplier: increases their payable balance (+amount) (e.g. they refunded us)
            const partyDelta = party_type === 'customer' ? -amountBase : amountBase;
            const partyBalance = await this._updatePartyBalance(db, party_type, party_id, partyDelta);

            await dbRun(db,
                `UPDATE payments SET balance_before = ?, balance_after = ? WHERE id = ?`,
                [partyBalance.balanceBefore, partyBalance.balanceAfter, paymentId]
            );

            // 5. Activity log
            await logActivity(db, 'general_receipt_recorded', 'payments', paymentId, {
                party_type, party_id, amount: validatedAmount, cashbox_id
            });

            await dbRun(db, 'COMMIT');

            const payment = await dbGet(db, 'SELECT * FROM payments WHERE id = ?', [paymentId]);
            const updatedCashbox = await dbGet(db, 'SELECT * FROM cashboxes WHERE id = ?', [cashbox_id]);
            const partyTable = party_type === 'customer' ? 'customers' : 'suppliers';
            const party = await dbGet(db, `SELECT * FROM ${partyTable} WHERE id = ?`, [party_id]);

            return { payment, party, cashbox: updatedCashbox };

        } catch (err) {
            await new Promise((res) => db.run('ROLLBACK', () => res()));
            throw err;
        }
    }

    // ─── recordGeneralPayment ──────────────────────────────────────────────

    async recordGeneralPayment(input) {
        const { party_type, party_id, cashbox_id, amount, payment_date, notes } = input ?? {};

        if (!party_type) throw { code: 'VALIDATION_ERROR', message: 'party_type مطلوب' };
        if (!party_id) throw { code: 'VALIDATION_ERROR', message: 'party_id مطلوب' };
        if (!cashbox_id) throw { code: 'VALIDATION_ERROR', message: 'cashbox_id مطلوب' };
        const validatedAmount = validatePositiveAmount(amount, 'amount');
        const validatedDate = validateDate(payment_date, 'payment_date');

        const db = await dbmanager.init();

        try {
            await dbRun(db, 'BEGIN TRANSACTION');

            const cashbox = await this._loadActiveCashbox(db, cashbox_id);
            
            // Check cashbox balance sufficient
            const cashboxBalance = normalizeAmount(cashbox.balance);
            if (cashboxBalance < validatedAmount - 0.001) {
                throw { code: 'INSUFFICIENT_BALANCE', message: `رصيد الصندوق (${cashboxBalance}) أقل من المبلغ المطلوب (${validatedAmount})` };
            }

            const paymentExchangeRate = input.exchange_rate ? normalizeExchangeRate(cashbox.currency, input.exchange_rate) : 1;
            const amountBase = toBaseAmount(validatedAmount, paymentExchangeRate);

            // 1. Create payment record
            const { lastID: paymentId } = await dbRun(db,
                `INSERT INTO payments
                   (party_type, party_id, payment_type, invoice_id, cashbox_id, amount, currency, exchange_rate, amount_base, payment_date,
                    status, notes, created_at, updated_at)
                 VALUES (?, ?, 'general_payment', NULL, ?, ?, ?, ?, ?, ?, 'active', ?, datetime('now'), datetime('now'))`,
                [party_type, party_id, cashbox_id, validatedAmount, cashbox.currency,
                 paymentExchangeRate, amountBase, validatedDate, notes ?? null]
            );

            // 2. Decrease cashbox balance (payment = OUT)
            const cbResult = await this._updateCashboxBalance(
                db, cashbox_id, -validatedAmount, 'expense', paymentId,
                validatedDate, `سند دفع عام - ${party_type === 'customer' ? 'زبون' : 'مورد'} #${party_id}`
            );

            // 3. Update payment record with cashbox_transaction_id
            await dbRun(db,
                `UPDATE payments SET cashbox_transaction_id = ? WHERE id = ?`,
                [cbResult.lastID, paymentId]
            );

            // 4. Update party balance
            // Supplier: decreases their payable balance (-amount)
            // Customer: increases their receivable balance (+amount) (e.g. we refunded them)
            const partyDelta = party_type === 'supplier' ? -amountBase : amountBase;
            const partyBalance = await this._updatePartyBalance(db, party_type, party_id, partyDelta);

            await dbRun(db,
                `UPDATE payments SET balance_before = ?, balance_after = ? WHERE id = ?`,
                [partyBalance.balanceBefore, partyBalance.balanceAfter, paymentId]
            );

            // 5. Activity log
            await logActivity(db, 'general_payment_recorded', 'payments', paymentId, {
                party_type, party_id, amount: validatedAmount, cashbox_id
            });

            await dbRun(db, 'COMMIT');

            const payment = await dbGet(db, 'SELECT * FROM payments WHERE id = ?', [paymentId]);
            const updatedCashbox = await dbGet(db, 'SELECT * FROM cashboxes WHERE id = ?', [cashbox_id]);
            const partyTable = party_type === 'customer' ? 'customers' : 'suppliers';
            const party = await dbGet(db, `SELECT * FROM ${partyTable} WHERE id = ?`, [party_id]);

            return { payment, party, cashbox: updatedCashbox };

        } catch (err) {
            await new Promise((res) => db.run('ROLLBACK', () => res()));
            throw err;
        }
    }

    // ─── recordDiscount ───────────────────────────────────────────────────

    async recordDiscount(input) {
        const { party_type, party_id, amount, payment_date, notes, currency, exchange_rate } = input ?? {};

        if (!['customer', 'supplier'].includes(party_type)) {
            throw { code: 'VALIDATION_ERROR', message: 'party_type يجب أن يكون customer أو supplier' };
        }
        if (!party_id) throw { code: 'VALIDATION_ERROR', message: 'party_id مطلوب' };
        const validatedAmount = validatePositiveAmount(amount, 'amount');
        const validatedDate = validateDate(payment_date, 'payment_date');

        const normalizedCurrency = normalizeCurrency(currency || 'SYP');
        const paymentExchangeRate = normalizedCurrency === 'SYP'
            ? 1
            : normalizeExchangeRate(normalizedCurrency, exchange_rate);
        const amountBase = toBaseAmount(validatedAmount, paymentExchangeRate);
        const cleanNotes = notes ? String(notes).trim() || null : null;

        const db = await dbmanager.init();

        try {
            await dbRun(db, 'BEGIN TRANSACTION');

            // 1. Subtract discount amount from party balance (no cashbox effect)
            const partyBalance = await this._updatePartyBalance(db, party_type, party_id, -amountBase);

            // 2. Record discount entry in payments (cashbox_id = NULL)
            const { lastID: paymentId } = await dbRun(db,
                `INSERT INTO payments
                   (party_type, party_id, payment_type, invoice_id, cashbox_id, amount, currency, exchange_rate, amount_base,
                    payment_date, payment_method, status, balance_before, balance_after, notes, created_at, updated_at)
                 VALUES (?, ?, 'discount', NULL, NULL, ?, ?, ?, ?, ?, 'discount', 'active', ?, ?, ?, datetime('now'), datetime('now'))`,
                [
                    party_type,
                    party_id,
                    validatedAmount,
                    normalizedCurrency,
                    paymentExchangeRate,
                    amountBase,
                    validatedDate,
                    partyBalance.balanceBefore,
                    partyBalance.balanceAfter,
                    cleanNotes,
                ]
            );

            // 3. Activity log
            await logActivity(db, 'discount_recorded', 'payments', paymentId, {
                party_type,
                party_id,
                amount: validatedAmount,
                currency: normalizedCurrency,
                exchange_rate: paymentExchangeRate,
                amount_base: amountBase,
                balance_before: partyBalance.balanceBefore,
                balance_after: partyBalance.balanceAfter,
                notes: cleanNotes,
            });

            await dbRun(db, 'COMMIT');

            const payment = await this.getPayment(paymentId);
            const partyTable = party_type === 'customer' ? 'customers' : 'suppliers';
            const party = await dbGet(db, `SELECT * FROM ${partyTable} WHERE id = ?`, [party_id]);

            return { payment, party };

        } catch (err) {
            await new Promise((res) => db.run('ROLLBACK', () => res()));
            throw err;
        }
    }

    // ─── reverseSalePayment ───────────────────────────────────────────────

    async reverseSalePayment(paymentId, reason, userId = null) {
        const db = await dbmanager.init();
        try {
            await dbRun(db, 'BEGIN IMMEDIATE TRANSACTION');
            const result = await reversePaymentInTransaction(db, {
                paymentId,
                expectedType: 'sale',
                reason,
                userId,
            });
            await dbRun(db, 'COMMIT');
            return result;
        } catch (err) {
            await new Promise((res) => db.run('ROLLBACK', () => res()));
            console.error('[payment-reversal:sale]', {
                paymentId,
                code: err?.code,
                message: err?.message,
            });
            throw err?.code ? err : { code: 'PAYMENT_REVERSAL_FAILED', message: 'تعذر عكس دفعة البيع', details: err?.message };
        }
    }

    // ─── reversePurchasePayment ───────────────────────────────────────────

    async reversePurchasePayment(paymentId, reason, userId = null) {
        const db = await dbmanager.init();
        try {
            await dbRun(db, 'BEGIN IMMEDIATE TRANSACTION');
            const result = await reversePaymentInTransaction(db, {
                paymentId,
                expectedType: 'purchase',
                reason,
                userId,
            });
            await dbRun(db, 'COMMIT');
            return result;
        } catch (err) {
            await new Promise((res) => db.run('ROLLBACK', () => res()));
            console.error('[payment-reversal:purchase]', {
                paymentId,
                code: err?.code,
                message: err?.message,
            });
            throw err?.code ? err : { code: 'PAYMENT_REVERSAL_FAILED', message: 'تعذر عكس دفعة الشراء', details: err?.message };
        }
    }

    // ─── updatePayment (amount, type & notes with "معدلة" audit + archive) ─

    async updatePayment(paymentId, input, userId = null) {
        if (!paymentId) throw { code: 'VALIDATION_ERROR', message: 'paymentId مطلوب' };
        const { amount, notes, payment_type } = input ?? {};
        const validatedAmount = validatePositiveAmount(amount, 'amount');

        const db = await dbmanager.init();
        await ensurePaymentEditAuditColumns(db);

        try {
            await dbRun(db, 'BEGIN IMMEDIATE TRANSACTION');

            const payment = await dbGet(db, 'SELECT * FROM payments WHERE id = ?', [paymentId]);
            if (!payment) throw { code: 'NOT_FOUND', message: 'الدفعة غير موجودة' };
            if (payment.status !== 'active') {
                throw { code: 'PAYMENT_NOT_EDITABLE', message: 'لا يمكن تعديل دفعة معكوسة أو غير نشطة' };
            }
            if (!['sale', 'purchase', 'general_receipt', 'general_payment', 'discount'].includes(payment.payment_type)) {
                throw { code: 'PAYMENT_NOT_EDITABLE', message: 'لا يمكن تعديل حركة عكس دفعة' };
            }

            const nextPaymentType = payment_type !== undefined ? payment_type : payment.payment_type;
            const typeChanged = nextPaymentType !== payment.payment_type;
            if (typeChanged) {
                const isGeneralOld = ['general_receipt', 'general_payment'].includes(payment.payment_type) && !payment.invoice_id;
                const isGeneralNew = ['general_receipt', 'general_payment'].includes(nextPaymentType);
                if (!isGeneralOld || !isGeneralNew) {
                    throw {
                        code: 'PAYMENT_TYPE_NOT_EDITABLE',
                        message: 'لا يمكن تغيير نوع الدفعة المرتبطة بفاتورة؛ يمكن التبديل بين قبض ودفع للسندات العامة فقط',
                    };
                }
            }

            const oldAmount = normalizeAmount(payment.amount);
            const newAmount = validatedAmount;
            const deltaAmount = Math.round((newAmount - oldAmount) * 100) / 100;

            const oldNotes = payment.notes ?? null;
            const nextNotes = notes !== undefined
                ? (String(notes).trim() || null)
                : oldNotes;

            if (Math.abs(deltaAmount) <= 0.0001 && nextNotes === oldNotes && !typeChanged) {
                throw { code: 'VALIDATION_ERROR', message: 'لم يتم إجراء أي تغيير على الدفعة' };
            }

            // Validate linked invoice if this is a sale/purchase invoice payment
            let invoice = null;
            let invoiceTable = null;
            if ((payment.payment_type === 'sale' || payment.payment_type === 'purchase') && payment.invoice_id) {
                invoiceTable = payment.payment_type === 'purchase' ? 'purchase_invoices' : 'sale_invoices';
                invoice = await dbGet(db, `SELECT * FROM ${invoiceTable} WHERE id = ?`, [payment.invoice_id]);
                if (!invoice) {
                    throw { code: 'PAYMENT_INVOICE_NOT_FOUND', message: 'الفاتورة المرتبطة بالدفعة غير موجودة' };
                }
                if (invoice.status === 'cancelled' || invoice.status === 'draft') {
                    throw { code: 'PAYMENT_NOT_EDITABLE', message: 'لا يمكن تعديل دفعة مرتبطة بفاتورة ملغاة أو مسودة' };
                }

                if (payment.payment_type === 'purchase') {
                    const settlement = await dbGet(
                        db,
                        `SELECT id, status FROM consignment_settlements WHERE payment_id = ? AND status = 'completed' LIMIT 1`,
                        [payment.id]
                    ).catch(() => null);
                    if (settlement) {
                        throw {
                            code: 'PAYMENT_LINKED_CONSIGNMENT_SETTLEMENT',
                            message: 'هذه الدفعة مرتبطة بتسوية أمانة مكتملة ولا يمكن تعديلها مباشرة',
                            details: { settlement_id: settlement.id },
                        };
                    }
                }
            }

            const paymentCurrency = normalizeCurrency(payment.currency || 'SYP');
            const paymentRate = normalizeExchangeRate(paymentCurrency, payment.exchange_rate);
            const persistedOldBase = normalizeAmount(payment.amount_base);
            const oldAmountBase = persistedOldBase > 0
                ? persistedOldBase
                : toBaseAmount(oldAmount, paymentRate);
            const newAmountBase = toBaseAmount(newAmount, paymentRate);
            const deltaAmountBase = Math.round((newAmountBase - oldAmountBase) * 100) / 100;

            let cbResult = null;
            let partyBalance = null;
            const resolvedPartyType = payment.party_type || (payment.payment_type === 'purchase' ? 'supplier' : 'customer');

            const isOldCashboxIn = payment.payment_type === 'sale' || payment.payment_type === 'general_receipt';
            const isNewCashboxIn = nextPaymentType === 'sale' || nextPaymentType === 'general_receipt';
            const oldCashboxSigned = payment.payment_type === 'discount' ? 0 : (isOldCashboxIn ? oldAmount : -oldAmount);
            const newCashboxSigned = nextPaymentType === 'discount' ? 0 : (isNewCashboxIn ? newAmount : -newAmount);
            const cashboxDelta = Math.round((newCashboxSigned - oldCashboxSigned) * 100) / 100;

            const oldPartySigned = getSignedPartyEffect(payment.payment_type, resolvedPartyType, oldAmountBase);
            const newPartySigned = getSignedPartyEffect(nextPaymentType, resolvedPartyType, newAmountBase);
            const partyDelta = Math.round((newPartySigned - oldPartySigned) * 100) / 100;

            if (Math.abs(cashboxDelta) > 0.0001) {
                // 1. Validate & adjust cashbox balance
                const cashbox = await this._loadActiveCashbox(db, payment.cashbox_id);

                if (cashboxDelta < 0) {
                    const cashboxBalance = normalizeAmount(cashbox.balance);
                    if (cashboxBalance < Math.abs(cashboxDelta) - 0.001) {
                        throw {
                            code: 'INSUFFICIENT_BALANCE',
                            message: `رصيد الصندوق (${cashboxBalance}) لا يكفي لهذا التعديل (${Math.abs(cashboxDelta)})`,
                        };
                    }
                }

                const adjustmentDate = new Date().toISOString().slice(0, 10);
                const oldLabel = PAYMENT_TYPE_AR[payment.payment_type] || payment.payment_type;
                const newLabel = PAYMENT_TYPE_AR[nextPaymentType] || nextPaymentType;
                const adjustmentNote = typeChanged
                    ? `تعديل دفعة #${payment.id} (${oldLabel} ${oldAmount} → ${newLabel} ${newAmount})`
                    : `تعديل دفعة #${payment.id} (${oldAmount} → ${newAmount})`;
                cbResult = await this._updateCashboxBalance(
                    db,
                    payment.cashbox_id,
                    cashboxDelta,
                    'payment_adjustment',
                    payment.id,
                    adjustmentDate,
                    adjustmentNote
                );
            }

            if (payment.party_id && Math.abs(partyDelta) > 0.0001) {
                // 2. Adjust party balance
                partyBalance = await this._updatePartyBalance(db, resolvedPartyType, payment.party_id, partyDelta);
            }

            const nextBalanceAfter = partyBalance ? partyBalance.balanceAfter : (payment.balance_after ?? null);
            const nextEditCount = Number(payment.edit_count ?? 0) + 1;

            // 3. Update payment record & mark as modified ("معدلة")
            await dbRun(
                db,
                `UPDATE payments
                    SET payment_type = ?,
                        amount = ?,
                        amount_base = ?,
                        notes = ?,
                        balance_after = ?,
                        is_edited = 1,
                        edit_count = ?,
                        last_edited_at = datetime('now'),
                        last_edited_by = ?,
                        updated_at = datetime('now')
                  WHERE id = ?`,
                [
                    nextPaymentType,
                    newAmount,
                    newAmountBase,
                    nextNotes,
                    nextBalanceAfter,
                    nextEditCount,
                    userId ?? null,
                    payment.id,
                ]
            );

            // 4. Recalculate & validate invoice payment state
            let updatedInvoice = null;
            if (invoice && invoiceTable) {
                updatedInvoice = await recalculateInvoicePaymentState(db, nextPaymentType, invoice);
                if (normalizeAmount(updatedInvoice.paid_amount) > normalizeAmount(updatedInvoice.total) + 0.001) {
                    const maxAllowedTotal = normalizeAmount(updatedInvoice.total);
                    throw {
                        code: 'PAYMENT_EXCEEDS_OUTSTANDING',
                        message: `إجمالي الدفعات بعد التعديل (${normalizeAmount(updatedInvoice.paid_amount)}) يتجاوز إجمالي الفاتورة (${maxAllowedTotal})`,
                    };
                }
                if (
                    nextPaymentType === 'sale' &&
                    !updatedInvoice.customer_id &&
                    normalizeAmount(updatedInvoice.remaining_amount) > 0.001
                ) {
                    throw {
                        code: 'VALIDATION_ERROR',
                        message: 'لا يمكن تقليل دفعة بيع نقدي بدون زبون بحيث يصبح عليها مبلغ متبقٍ',
                    };
                }
            }

            // 5. Save full update archive in activity_logs
            const oldArchive = {
                amount: oldAmount,
                amount_base: oldAmountBase,
                currency: paymentCurrency,
                exchange_rate: paymentRate,
                notes: oldNotes,
                balance_after: payment.balance_after ?? null,
                payment_type: payment.payment_type,
                invoice_id: payment.invoice_id ?? null,
                cashbox_id: payment.cashbox_id,
                edit_count: Number(payment.edit_count ?? 0),
            };
            const newArchive = {
                payment_type: nextPaymentType,
                amount: newAmount,
                amount_base: newAmountBase,
                delta_amount: deltaAmount,
                delta_amount_base: deltaAmountBase,
                cashbox_delta: cashboxDelta,
                party_delta: partyDelta,
                currency: paymentCurrency,
                notes: nextNotes,
                balance_after: nextBalanceAfter,
                adjustment_cashbox_transaction_id: cbResult?.lastID ?? null,
                edit_count: nextEditCount,
            };

            await dbRun(
                db,
                `INSERT INTO activity_logs (user_id, action, table_name, record_id, old_data, new_data, created_at, updated_at)
                 VALUES (?, 'payment_edited', 'payments', ?, ?, ?, datetime('now'), datetime('now'))`,
                [userId ?? null, payment.id, JSON.stringify(oldArchive), JSON.stringify(newArchive)]
            );

            await dbRun(db, 'COMMIT');

            const updatedPayment = await this.getPayment(payment.id);
            const updatedCashbox = payment.cashbox_id
                ? await dbGet(db, 'SELECT * FROM cashboxes WHERE id = ?', [payment.cashbox_id])
                : null;
            const party = payment.party_id
                ? await dbGet(
                      db,
                      `SELECT * FROM ${resolvedPartyType === 'customer' ? 'customers' : 'suppliers'} WHERE id = ?`,
                      [payment.party_id]
                  )
                : null;

            return {
                payment: updatedPayment,
                invoice: updatedInvoice,
                cashbox: updatedCashbox,
                party,
            };
        } catch (err) {
            await new Promise((res) => db.run('ROLLBACK', () => res()));
            throw err?.code ? err : { code: 'PAYMENT_EDIT_FAILED', message: 'تعذر تعديل الدفعة', details: err?.message };
        }
    }

    async getPaymentEditHistory(paymentId) {
        if (!paymentId) throw { code: 'VALIDATION_ERROR', message: 'paymentId مطلوب' };
        const db = await dbmanager.init();
        const rows = await dbAll(
            db,
            `SELECT al.id, al.user_id, al.action, al.table_name, al.record_id,
                    al.old_data, al.new_data, al.created_at,
                    u.username, u.full_name AS user_name
               FROM activity_logs al
               LEFT JOIN users u ON u.id = al.user_id
              WHERE al.table_name = 'payments'
                AND al.record_id = ?
                AND al.action = 'payment_edited'
              ORDER BY datetime(al.created_at) DESC, al.id DESC`,
            [paymentId]
        );

        return rows.map((row) => {
            let oldData = null;
            let newData = null;
            try { oldData = row.old_data ? JSON.parse(row.old_data) : null; } catch { oldData = null; }
            try { newData = row.new_data ? JSON.parse(row.new_data) : null; } catch { newData = null; }
            return {
                id: Number(row.id),
                payment_id: Number(row.record_id),
                user_id: row.user_id == null ? null : Number(row.user_id),
                user_name: row.user_name || row.username || 'النظام',
                created_at: row.created_at,
                old_data: oldData,
                new_data: newData,
            };
        });
    }

    // ─── Read-only queries ────────────────────────────────────────────────

    async getSalePayments(invoiceId) {
        if (!invoiceId) throw { code: 'VALIDATION_ERROR', message: 'invoiceId مطلوب' };
        const db = await dbmanager.init();
        return dbAll(db,
            `SELECT p.*, c.name as cashbox_name, cu.name as customer_name
             FROM payments p
             LEFT JOIN cashboxes c ON p.cashbox_id = c.id
             LEFT JOIN customers cu ON p.party_type = 'customer' AND p.party_id = cu.id
             WHERE p.invoice_id = ? AND p.payment_type = 'sale'
             ORDER BY p.payment_date DESC, p.id DESC`,
            [invoiceId]
        );
    }

    async getPurchasePayments(invoiceId) {
        if (!invoiceId) throw { code: 'VALIDATION_ERROR', message: 'invoiceId مطلوب' };
        const db = await dbmanager.init();
        return dbAll(db,
            `SELECT p.*, c.name as cashbox_name, su.name as supplier_name
             FROM payments p
             LEFT JOIN cashboxes c ON p.cashbox_id = c.id
             LEFT JOIN suppliers su ON p.party_type = 'supplier' AND p.party_id = su.id
             WHERE p.invoice_id = ? AND p.payment_type = 'purchase'
             ORDER BY p.payment_date DESC, p.id DESC`,
            [invoiceId]
        );
    }

    async getPayment(id) {
        if (!id) throw { code: 'VALIDATION_ERROR', message: 'ID مطلوب' };
        const db = await dbmanager.init();
        const row = await dbGet(db,
            `SELECT p.*, c.name as cashbox_name, cu.name as customer_name, su.name as supplier_name
             FROM payments p 
             LEFT JOIN cashboxes c ON p.cashbox_id = c.id 
             LEFT JOIN customers cu ON p.party_type = 'customer' AND p.party_id = cu.id
             LEFT JOIN suppliers su ON p.party_type = 'supplier' AND p.party_id = su.id
             WHERE p.id = ?`,
            [id]
        );
        if (!row) throw { code: 'NOT_FOUND', message: 'الدفعة غير موجودة' };
        return row;
    }

    async getPartyPayments(partyType, partyId) {
        if (!partyType || !partyId) throw { code: 'VALIDATION_ERROR', message: 'partyType و partyId مطلوبان' };
        const db = await dbmanager.init();
        return dbAll(db,
            `SELECT p.*, c.name as cashbox_name, cu.name as customer_name, su.name as supplier_name
             FROM payments p
             LEFT JOIN cashboxes c ON p.cashbox_id = c.id
             LEFT JOIN customers cu ON p.party_type = 'customer' AND p.party_id = cu.id
             LEFT JOIN suppliers su ON p.party_type = 'supplier' AND p.party_id = su.id
             WHERE p.party_type = ? AND p.party_id = ?
             ORDER BY p.payment_date DESC, p.id DESC`,
            [partyType, partyId]
        );
    }

    async getAllPayments() {
        const db = await dbmanager.init();
        return dbAll(db, `
            SELECT p.*,
                   c.name as cashbox_name,
                   cu.name as customer_name,
                   su.name as supplier_name
            FROM payments p
            LEFT JOIN cashboxes c ON p.cashbox_id = c.id
            LEFT JOIN customers cu ON p.party_type = 'customer' AND p.party_id = cu.id
            LEFT JOIN suppliers su ON p.party_type = 'supplier' AND p.party_id = su.id
            ORDER BY p.created_at DESC
        `);
    }
}

module.exports = new PaymentController();
