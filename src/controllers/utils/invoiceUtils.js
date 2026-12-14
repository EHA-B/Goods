/**
 * invoiceUtils.js — Shared financial and validation utilities for Sales and Purchases modules.
 *
 * All functions are pure helpers — they do NOT own DB connections or transactions.
 * Controllers own the transaction lifecycle and pass the `db` handle where needed.
 */

'use strict';

const ensuredColumnsCache = new WeakMap();

// ─── Amount Validation ────────────────────────────────────────────────────────

/**
 * Validate that a value is a positive finite number.
 * @param {*} value
 * @param {string} fieldName
 * @returns {number} normalized number
 */
function validatePositiveAmount(value, fieldName = 'amount') {
    const n = Number(value);
    if (!isFinite(n) || n <= 0) {
        throw { code: 'VALIDATION_ERROR', message: `${fieldName} يجب أن يكون رقمًا موجبًا` };
    }
    return Math.round(n * 100) / 100;
}

/**
 * Normalize a decimal amount (round to 2 decimal places).
 * @param {*} value
 * @returns {number}
 */
function normalizeAmount(value) {
    const n = Number(value ?? 0);
    return isFinite(n) ? Math.round(n * 100) / 100 : 0;
}

/**
 * Normalize an optional gross weight value (round to 3 decimal places, non-negative).
 * @param {*} value
 * @param {string} [fieldLabel]
 * @returns {number}
 */
function normalizeWeight(value, fieldLabel = 'الوزن القائم') {
    if (value === undefined || value === null || value === '') return 0;
    const n = Number(value);
    if (!isFinite(n) || n < 0) {
        throw { code: 'VALIDATION_ERROR', message: `${fieldLabel} لا يمكن أن يكون سالبًا` };
    }
    return Math.round(n * 1000) / 1000;
}

/**
 * Ensure `stock_weight` column exists on an invoice item table at runtime.
 * @param {object} db
 * @param {'purchase_invoice_items'|'sale_invoice_items'} tableName
 */
async function ensureStockWeightColumn(db, tableName) {
    if (!db || !tableName) return;
    let tableSet = ensuredColumnsCache.get(db);
    if (!tableSet) {
        tableSet = new Set();
        ensuredColumnsCache.set(db, tableSet);
    }
    const cacheKey = `${tableName}:stock_weight`;
    if (tableSet.has(cacheKey)) return;

    const columns = await dbAll(db, `PRAGMA table_info(${tableName})`);
    if (columns.length > 0) {
        const hasColumn = columns.some((col) => String(col.name) === 'stock_weight');
        if (!hasColumn) {
            await dbRun(db, `ALTER TABLE ${tableName} ADD COLUMN stock_weight DECIMAL(15, 3) NOT NULL DEFAULT 0`);
        }
        tableSet.add(cacheKey);
    }
}

/**
 * Ensure `gross_weight` column exists on `purchase_invoices` or `sale_invoices` at runtime.
 * @param {object} db
 * @param {'purchase_invoices'|'sale_invoices'} tableName
 */
async function ensureInvoiceGrossWeightColumn(db, tableName) {
    if (!db || (tableName !== 'purchase_invoices' && tableName !== 'sale_invoices')) return;
    let tableSet = ensuredColumnsCache.get(db);
    if (!tableSet) {
        tableSet = new Set();
        ensuredColumnsCache.set(db, tableSet);
    }
    const cacheKey = `${tableName}:gross_weight`;
    if (tableSet.has(cacheKey)) return;

    const columns = await dbAll(db, `PRAGMA table_info(${tableName})`);
    if (columns.length > 0) {
        const hasColumn = columns.some((col) => String(col.name) === 'gross_weight');
        if (!hasColumn) {
            await dbRun(db, `ALTER TABLE ${tableName} ADD COLUMN gross_weight DECIMAL(15, 3) DEFAULT NULL`);
        }
        tableSet.add(cacheKey);
    }
}

/**
 * Ensure `initial_balance` column exists on `customers` or `suppliers` at runtime.
 * @param {object} db
 * @param {'customers'|'suppliers'} tableName
 */
async function ensurePartyInitialBalanceColumn(db, tableName) {
    if (!db || (tableName !== 'customers' && tableName !== 'suppliers')) return;
    let tableSet = ensuredColumnsCache.get(db);
    if (!tableSet) {
        tableSet = new Set();
        ensuredColumnsCache.set(db, tableSet);
    }
    const cacheKey = `${tableName}:initial_balance`;
    if (tableSet.has(cacheKey)) return;

    const columns = await dbAll(db, `PRAGMA table_info(${tableName})`);
    if (columns.length > 0) {
        const hasColumn = columns.some((col) => String(col.name) === 'initial_balance');
        if (!hasColumn) {
            await dbRun(db, `ALTER TABLE ${tableName} ADD COLUMN initial_balance DECIMAL(15, 2) NOT NULL DEFAULT 0`);
            if (tableName === 'customers') {
                await dbRun(
                    db,
                    `UPDATE customers
                     SET initial_balance = ROUND(
                       COALESCE(balance, 0)
                       - COALESCE((
                           SELECT SUM(COALESCE(si.total, 0) * COALESCE(NULLIF(si.exchange_rate, 0), 1))
                           FROM sale_invoices si
                           WHERE si.customer_id = customers.id
                             AND LOWER(COALESCE(si.status, '')) NOT IN ('cancelled', 'draft')
                         ), 0)
                       + COALESCE((
                           SELECT SUM(COALESCE(p.amount_base, p.amount * COALESCE(NULLIF(p.exchange_rate, 0), 1), 0))
                           FROM payments p
                           WHERE (p.party_type = 'customer' OR (p.party_type IS NULL AND p.payment_type = 'sale'))
                             AND p.party_id = customers.id
                             AND LOWER(COALESCE(p.status, 'active')) = 'active'
                             AND p.payment_type IN ('sale', 'general_receipt', 'discount')
                         ), 0)
                       - COALESCE((
                           SELECT SUM(COALESCE(p.amount_base, p.amount * COALESCE(NULLIF(p.exchange_rate, 0), 1), 0))
                           FROM payments p
                           WHERE p.party_type = 'customer'
                             AND p.party_id = customers.id
                             AND LOWER(COALESCE(p.status, 'active')) = 'active'
                             AND p.payment_type = 'general_payment'
                         ), 0)
                     , 2)`
                );
            } else {
                await dbRun(
                    db,
                    `UPDATE suppliers
                     SET initial_balance = ROUND(
                       COALESCE(balance, 0)
                       - COALESCE((
                           SELECT SUM(COALESCE(pi.total, 0) * COALESCE(NULLIF(pi.exchange_rate, 0), 1))
                           FROM purchase_invoices pi
                           WHERE pi.supplier_id = suppliers.id
                             AND LOWER(COALESCE(pi.status, '')) NOT IN ('cancelled', 'draft')
                             AND COALESCE(pi.invoice_type, 'standard') <> 'consignment'
                         ), 0)
                       + COALESCE((
                           SELECT SUM(COALESCE(p.amount_base, p.amount * COALESCE(NULLIF(p.exchange_rate, 0), 1), 0))
                           FROM payments p
                           WHERE (p.party_type = 'supplier' OR (p.party_type IS NULL AND p.payment_type = 'purchase'))
                             AND p.party_id = suppliers.id
                             AND LOWER(COALESCE(p.status, 'active')) = 'active'
                             AND p.payment_type IN ('purchase', 'general_payment', 'discount')
                         ), 0)
                       - COALESCE((
                           SELECT SUM(COALESCE(p.amount_base, p.amount * COALESCE(NULLIF(p.exchange_rate, 0), 1), 0))
                           FROM payments p
                           WHERE p.party_type = 'supplier'
                             AND p.party_id = suppliers.id
                             AND LOWER(COALESCE(p.status, 'active')) = 'active'
                             AND p.payment_type = 'general_receipt'
                         ), 0)
                     , 2)`
                );
            }
        }
        tableSet.add(cacheKey);
    }
}

// ─── Date Validation ──────────────────────────────────────────────────────────

/**
 * Validate and return a YYYY-MM-DD date string.
 * If not provided, returns today.
 * @param {string|null|undefined} dateStr
 * @param {string} fieldName
 * @returns {string} YYYY-MM-DD
 */
function validateDate(dateStr, fieldName = 'date') {
    if (!dateStr) return new Date().toISOString().split('T')[0];
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dateStr))) {
        throw { code: 'VALIDATION_ERROR', message: `${fieldName} يجب أن يكون بصيغة YYYY-MM-DD` };
    }
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) {
        throw { code: 'VALIDATION_ERROR', message: `${fieldName}: تاريخ غير صالح: ${dateStr}` };
    }
    return dateStr;
}

// ─── Invoice Totals Calculator ────────────────────────────────────────────────

/**
 * Calculate invoice totals from items and an optional discount.
 *
 * Each item must have: { product_id, quantity, price }
 * (price = purchase_price for purchases, sale_price for sales)
 *
 * @param {Array<{product_id: number, quantity: number, price: number}>} items
 * @param {number} discountAmount
 * @returns {{ normalizedItems, subtotal, discountAmount, totalAmount }}
 */
function calculateInvoiceTotals(items, discountAmount = 0) {
    if (!Array.isArray(items) || items.length === 0) {
        throw { code: 'VALIDATION_ERROR', message: 'يجب أن تحتوي الفاتورة على صنف واحد على الأقل' };
    }

    const discount = normalizeAmount(discountAmount);
    if (discount < 0) {
        throw { code: 'VALIDATION_ERROR', message: 'الخصم لا يمكن أن يكون سالبًا' };
    }

    const normalizedItems = items.map((item, index) => {
        const qty = Number(item.quantity ?? 0);
        const price = Number(item.price ?? item.purchase_price ?? item.sale_price ?? 0);
        const stockWeight = normalizeWeight(
            item.stock_weight ?? item.stock_waight ?? 0,
            `الصنف رقم ${index + 1}: الوزن القائم`
        );

        if (!item.product_id) {
            throw { code: 'VALIDATION_ERROR', message: `الصنف رقم ${index + 1}: product_id مطلوب` };
        }
        if (!isFinite(qty) || qty <= 0) {
            throw { code: 'VALIDATION_ERROR', message: `الصنف رقم ${index + 1}: الكمية يجب أن تكون موجبة` };
        }
        if (!isFinite(price) || price < 0) {
            throw { code: 'VALIDATION_ERROR', message: `الصنف رقم ${index + 1}: السعر لا يمكن أن يكون سالبًا` };
        }

        const lineTotal = Math.round(qty * price * 100) / 100;
        const cleanNotes =
            item.notes !== undefined && item.notes !== null && String(item.notes).trim() !== ''
                ? String(item.notes).trim()
                : null;
        return { ...item, quantity: qty, stock_weight: stockWeight, price, lineTotal, notes: cleanNotes };
    });

    const subtotal = normalizedItems.reduce((sum, item) => sum + item.lineTotal, 0);
    const subtotalRounded = Math.round(subtotal * 100) / 100;

    const totalAmount = Math.max(0, Math.round((subtotalRounded - discount) * 100) / 100);

    return {
        normalizedItems,
        subtotal: subtotalRounded,
        discountAmount: discount,
        totalAmount
    };
}

// ─── Payment State Calculator ─────────────────────────────────────────────────

/**
 * Calculate invoice payment status from totals.
 *
 * @param {number} totalAmount
 * @param {number} paidAmount
 * @param {boolean} isCancelled
 * @param {boolean} isDraft
 * @returns {{ remainingAmount: number, status: string }}
 */
function calculatePaymentState(totalAmount, paidAmount, isCancelled = false, isDraft = false) {
    const total = normalizeAmount(totalAmount);
    const paid  = normalizeAmount(paidAmount);

    if (isCancelled) return { remainingAmount: 0, status: 'cancelled' };
    if (isDraft)     return { remainingAmount: Math.max(0, total - paid), status: 'draft' };

    if (total === 0) return { remainingAmount: 0, status: 'confirmed' };

    const remaining = Math.max(0, Math.round((total - paid) * 100) / 100);

    if (paid <= 0)        return { remainingAmount: remaining, status: 'confirmed' };
    if (paid >= total)    return { remainingAmount: 0,         status: 'paid' };
    return               { remainingAmount: remaining,        status: 'partially_paid' };
}

// ─── Invoice Number Generator ─────────────────────────────────────────────────

/**
 * Generate the next sequential invoice number inside an existing transaction.
 * Uses SELECT MAX to determine the next number — must be called within the open transaction.
 *
 * @param {object} db  — raw sqlite3 DB handle
 * @param {string} prefix — e.g. 'PUR' or 'SAL'
 * @param {string} tableName — table to count from
 * @param {string} [numberColumn] — column holding the invoice number (default: 'invoice_number')
 * @returns {Promise<string>}
 */
async function generateInvoiceNumber(db, prefix, tableName, numberColumn = 'invoice_number') {
    return new Promise((resolve, reject) => {
        db.get(
            `SELECT COUNT(*) as cnt FROM ${tableName}`,
            [],
            (err, row) => {
                if (err) return reject(err);
                const next = (row?.cnt ?? 0) + 1;
                resolve(`${prefix}-${String(next).padStart(5, '0')}`);
            }
        );
    });
}

// ─── Activity Logger ──────────────────────────────────────────────────────────

/**
 * Insert an activity log record inside an existing transaction.
 * Errors are swallowed — logging must never break the business transaction.
 *
 * @param {object} db
 * @param {string} action
 * @param {string} tableName
 * @param {number} recordId
 * @param {object} [data]
 */
async function logActivity(db, action, tableName, recordId, data = {}) {
    try {
        await new Promise((resolve, reject) => {
            db.run(
                `INSERT INTO activity_logs (user_id, action, table_name, record_id, old_data, new_data, created_at, updated_at)
                 VALUES (?, ?, ?, ?, NULL, ?, datetime('now'), datetime('now'))`,
                [global.__stockliteCurrentUserId ?? null, action, tableName, recordId, JSON.stringify(data)],
                function (err) {
                    if (err) return reject(err);
                    resolve(this.lastID);
                }
            );
        });
    } catch (_err) {
        // Activity log errors must never abort the business transaction
    }
}

// ─── DB Promise Helpers ───────────────────────────────────────────────────────

function dbRun(db, sql, params = []) {
    return new Promise((resolve, reject) => {
        db.run(sql, params, function (err) {
            if (err) return reject(err);
            resolve({ lastID: this.lastID, changes: this.changes });
        });
    });
}

function dbGet(db, sql, params = []) {
    return new Promise((resolve, reject) => {
        db.get(sql, params, (err, row) => {
            if (err) return reject(err);
            resolve(row ?? null);
        });
    });
}

function dbAll(db, sql, params = []) {
    return new Promise((resolve, reject) => {
        db.all(sql, params, (err, rows) => {
            if (err) return reject(err);
            resolve(rows ?? []);
        });
    });
}

module.exports = {
    validatePositiveAmount,
    normalizeAmount,
    normalizeWeight,
    ensureStockWeightColumn,
    ensureInvoiceGrossWeightColumn,
    ensurePartyInitialBalanceColumn,
    validateDate,
    calculateInvoiceTotals,
    calculatePaymentState,
    generateInvoiceNumber,
    logActivity,
    dbRun,
    dbGet,
    dbAll,
};
