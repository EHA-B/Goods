export type PartyType = "customer" | "supplier";
export type PartyBalanceSort = "name" | "id" | "balance";
export type PartyBalanceFilter = "all" | "non_zero" | "debit" | "credit";
export type PartyStateFilter = "all" | "normal" | "temporary";

export type PartyBalanceInputRecord = {
  id: number;
  name?: string | null;
  phone?: string | null;
  address?: string | null;
  balance?: number | string | null;
  isActive?: boolean | number | null;
};

export type PartyBalanceRow = {
  id: number;
  name: string;
  phone: string;
  address: string;
  isActive: boolean;
  balance: number;
  absBalance: number;
  stateCode: "debit" | "credit" | "balanced";
  stateLabel: "عليه" | "له" | "متوازن";
};

export function getPartyBalanceState(
  balance: number,
  partyType: PartyType,
): { code: "debit" | "credit" | "balanced"; label: "عليه" | "له" | "متوازن" } {
  if (Math.abs(balance) < 0.005) {
    return { code: "balanced", label: "متوازن" };
  }
  if (partyType === "customer") {
    // Customer: positive balance means customer owes us ("عليه"), negative means credit to customer ("له")
    return balance > 0
      ? { code: "debit", label: "عليه" }
      : { code: "credit", label: "له" };
  }
  // Supplier: positive balance means payable to supplier ("له"), negative means advance on supplier ("عليه")
  return balance > 0
    ? { code: "credit", label: "له" }
    : { code: "debit", label: "عليه" };
}

export function buildPartyBalanceSummary(
  parties: PartyBalanceInputRecord[],
  options: {
    partyType: PartyType;
    sortBy?: PartyBalanceSort;
    filterBy?: PartyBalanceFilter;
    partyStateFilter?: PartyStateFilter;
  },
) {
  const {
    partyType,
    sortBy = "name",
    filterBy = "all",
    partyStateFilter = "all",
  } = options;

  const rawList = Array.isArray(parties) ? parties : [];

  const mapped: PartyBalanceRow[] = rawList.map((party) => {
    const numericBalance = Number(party.balance ?? 0);
    const state = getPartyBalanceState(numericBalance, partyType);
    return {
      id: Number(party.id),
      name: String(party.name ?? "—"),
      phone: String(party.phone ?? "").trim(),
      address: String(party.address ?? "").trim(),
      isActive: Boolean(party.isActive),
      balance: numericBalance,
      absBalance: Math.abs(numericBalance),
      stateCode: state.code,
      stateLabel: state.label,
    };
  });

  const filtered = mapped.filter((row) => {
    if (partyStateFilter === "normal" && !row.isActive) return false;
    if (partyStateFilter === "temporary" && row.isActive) return false;
    if (filterBy === "non_zero") return row.stateCode !== "balanced";
    if (filterBy === "debit") return row.stateCode === "debit";
    if (filterBy === "credit") return row.stateCode === "credit";
    return true;
  });

  const rows = [...filtered].sort((a, b) => {
    if (sortBy === "id") return a.id - b.id;
    if (sortBy === "balance") {
      return b.absBalance - a.absBalance || a.name.localeCompare(b.name, "ar");
    }
    return a.name.localeCompare(b.name, "ar");
  });

  const totalDebit = rows
    .filter((r) => r.stateCode === "debit")
    .reduce((sum, r) => sum + r.absBalance, 0);

  const totalCredit = rows
    .filter((r) => r.stateCode === "credit")
    .reduce((sum, r) => sum + r.absBalance, 0);

  const netDiff = Math.abs(totalDebit - totalCredit);
  const netLabel =
    netDiff < 0.005 ? "متوازن" : totalDebit > totalCredit ? "لنا" : "علينا";

  return {
    rows,
    totalDebit,
    totalCredit,
    netDiff,
    netLabel,
  };
}

const fmtAmount = (value: number) =>
  value.toLocaleString("en-US", {
    maximumFractionDigits: 2,
  });

const balanceFilterLabels: Record<PartyBalanceFilter, string> = {
  all: "جميع الحسابات",
  non_zero: "الحسابات ذات الرصيد فقط",
  debit: "عليه فقط",
  credit: "له فقط",
};

export async function exportPartyBalancesExcel(options: {
  parties: PartyBalanceInputRecord[];
  partyType: PartyType;
  sortBy?: PartyBalanceSort;
  filterBy?: PartyBalanceFilter;
  partyStateFilter?: PartyStateFilter;
  asOfDate?: string;
}) {
  const exporter = window.stockliteApi?.system?.exportExcel;
  if (!exporter) {
    throw new Error("تصدير Excel غير متاح في هذا الوضع.");
  }

  const {
    parties,
    partyType,
    sortBy = "name",
    filterBy = "all",
    partyStateFilter = "all",
    asOfDate,
  } = options;

  const { rows, totalDebit, totalCredit, netDiff, netLabel } =
    buildPartyBalanceSummary(parties, {
      partyType,
      sortBy,
      filterBy,
      partyStateFilter,
    });

  const title =
    partyType === "customer"
      ? "سجل أرصدة حسابات الزبائن"
      : "سجل أرصدة حسابات الموردين";

  const summary: Array<{ label: string; value: string | number }> = [
    ...(asOfDate
      ? [
          {
            label: "الأرصدة حتى تاريخ",
            value: asOfDate,
          },
        ]
      : []),
    {
      label:
        partyType === "customer"
          ? "إجمالي عدد الزبائن"
          : "إجمالي عدد الموردين",
      value: rows.length.toLocaleString("en-US"),
    },
    ...(partyStateFilter !== "all"
      ? [
          {
            label:
              partyType === "customer" ? "نوع الزبون" : "نوع المورد",
            value: partyStateFilter === "normal" ? "طبيعي" : "دوّار",
          },
        ]
      : []),
    ...(filterBy !== "all"
      ? [
          {
            label: "تصفية الحسابات",
            value: balanceFilterLabels[filterBy],
          },
        ]
      : []),
    {
      label: "إجمالي أرصدة (عليه)",
      value: `${fmtAmount(totalDebit)} ل.س`,
    },
    {
      label: "إجمالي أرصدة (له)",
      value: `${fmtAmount(totalCredit)} ل.س`,
    },
    {
      label: "صافي الفرق",
      value: `${fmtAmount(netDiff)} ل.س (${netLabel})`,
    },
  ];

  const dateSuffix = asOfDate || new Date().toISOString().slice(0, 10);

  return exporter({
    fileName: `${title} ${dateSuffix}`,
    report: {
      title,
      generatedAt: new Date().toISOString(),
      summary,
      columns: [
        { key: "index", label: "#", format: "number" },
        {
          key: "id",
          label: partyType === "customer" ? "رقم الزبون" : "رقم المورد",
          format: "number",
        },
        { key: "name", label: "الاسم", format: "text" },
        { key: "phone", label: "الهاتف", format: "text" },
        { key: "address", label: "العنوان", format: "text" },
        { key: "accountState", label: "نوع الحساب", format: "text" },
        { key: "balance", label: "الرصيد", format: "currency" },
        { key: "balanceState", label: "حالة الرصيد", format: "text" },
      ],
      rows: rows.map((row, idx) => ({
        index: idx + 1,
        id: row.id,
        name: row.name,
        phone: row.phone || "—",
        address: row.address || "—",
        accountState: row.isActive ? "طبيعي" : "دوّار",
        balance: row.absBalance,
        currency: "SYP",
        balanceState: row.stateLabel,
      })),
    },
  });
}

export async function fetchAndExportPartyBalancesExcel(options: {
  partyType: PartyType;
  asOfDate?: string;
  partyStateFilter?: PartyStateFilter;
  sortBy?: PartyBalanceSort;
  filterBy?: PartyBalanceFilter;
}) {
  const { partyType, asOfDate, partyStateFilter, sortBy, filterBy } = options;
  const loader = window.stockliteApi?.printDocuments?.partyBalances;
  if (!loader) {
    throw new Error("واجهة تحميل الأرصدة غير متاحة.");
  }

  const normalizedDate = asOfDate?.trim() || undefined;
  const parties = await loader(partyType, { asOfDate: normalizedDate });

  return exportPartyBalancesExcel({
    parties,
    partyType,
    asOfDate: normalizedDate,
    partyStateFilter,
    sortBy,
    filterBy,
  });
}
