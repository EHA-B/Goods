import { useEffect, useState } from "react";
import { CalendarDays, FileSpreadsheet } from "lucide-react";

import { Button, Dialog, Input, Select } from "../ui";
import { notifyError, notifySuccess } from "../../lib/notifications";
import {
  fetchAndExportPartyBalancesExcel,
  type PartyBalanceFilter,
  type PartyBalanceSort,
  type PartyStateFilter,
  type PartyType,
} from "../../lib/partyBalances";

type Props = {
  open: boolean;
  partyType: PartyType;
  defaultPartyStateFilter?: PartyStateFilter;
  sortBy?: PartyBalanceSort;
  filterBy?: PartyBalanceFilter;
  onClose: () => void;
};

const todayIso = () => new Date().toISOString().slice(0, 10);

export default function PartyBalancesExportDialog({
  open,
  partyType,
  defaultPartyStateFilter = "all",
  sortBy = "name",
  filterBy = "all",
  onClose,
}: Props) {
  const [selectedDate, setSelectedDate] = useState(todayIso);
  const [partyStateFilter, setPartyStateFilter] = useState<PartyStateFilter>(
    defaultPartyStateFilter,
  );
  const [isExporting, setIsExporting] = useState(false);

  useEffect(() => {
    if (open) {
      setSelectedDate(todayIso());
      setPartyStateFilter(defaultPartyStateFilter);
    }
  }, [open, defaultPartyStateFilter]);

  const isCustomer = partyType === "customer";

  async function handleExport() {
    try {
      setIsExporting(true);
      const result = await fetchAndExportPartyBalancesExcel({
        partyType,
        asOfDate: selectedDate || undefined,
        partyStateFilter,
        sortBy,
        filterBy,
      });

      if (result && !result.canceled) {
        notifySuccess(
          isCustomer
            ? "تم تصدير كشف أرصدة الزبائن إلى Excel بنجاح"
            : "تم تصدير كشف أرصدة الموردين إلى Excel بنجاح",
        );
        onClose();
      }
    } catch (error) {
      notifyError(error, {
        title: "تعذر تصدير ملف Excel",
        fallback: isCustomer
          ? "تعذر تصدير كشف أرصدة الزبائن إلى Excel."
          : "تعذر تصدير كشف أرصدة الموردين إلى Excel.",
      });
    } finally {
      setIsExporting(false);
    }
  }

  return (
    <Dialog
      open={open}
      title={
        isCustomer
          ? "تصدير كشف أرصدة الزبائن (Excel)"
          : "تصدير كشف أرصدة الموردين (Excel)"
      }
      onClose={() => {
        if (!isExporting) {
          onClose();
        }
      }}
      footer={
        <>
          <Button
            variant="secondary"
            disabled={isExporting}
            onClick={onClose}
          >
            إلغاء
          </Button>

          <Button
            startIcon={<FileSpreadsheet size={17} />}
            isLoading={isExporting}
            loadingText="جاري التصدير..."
            onClick={() => void handleExport()}
          >
            تصدير Excel
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <label className="block space-y-2 text-sm font-bold text-[var(--text-secondary)]">
          <span>الأرصدة حتى تاريخ</span>
          <Input
            type="date"
            value={selectedDate}
            onChange={(event) => setSelectedDate(event.target.value)}
            startContent={<CalendarDays size={16} />}
          />
          <p className="text-xs font-normal text-[var(--text-muted)]">
            يتم احتساب الأرصدة حتى نهاية التاريخ المحدد. اتركه فارغًا لتصدير الأرصدة الحالية.
          </p>
        </label>

        <label className="block space-y-2 text-sm font-bold text-[var(--text-secondary)]">
          <span>{isCustomer ? "نوع الزبون" : "نوع المورد"}</span>
          <Select
            value={partyStateFilter}
            onChange={(event) =>
              setPartyStateFilter(event.target.value as PartyStateFilter)
            }
            options={[
              { value: "all", label: "الكل (طبيعي ودوّار)" },
              { value: "normal", label: "طبيعي" },
              { value: "temporary", label: "دوّار" },
            ]}
          />
        </label>
      </div>
    </Dialog>
  );
}
