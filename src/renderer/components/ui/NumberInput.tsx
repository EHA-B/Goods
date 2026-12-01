import {
  forwardRef,
  useRef,
  useState,
  type ChangeEvent,
  type FocusEvent,
  type InputHTMLAttributes,
} from "react";
import { Minus, Plus } from "lucide-react";
import {
  createNumericChangeEvent,
  findCursorPosAfterNonCommaChars,
  formatNumericInputDisplay,
  isSameNumericValue,
  sanitizeNumericInput,
} from "../../utils/numberFormat";

export type NumberInputProps = Omit<
  InputHTMLAttributes<HTMLInputElement>,
  "type" | "size" | "value"
> & {
  error?: boolean;
  suffix?: string;
  step?: number;
  showControls?: boolean;
  value?: string | number;
};

const NumberInput = forwardRef<HTMLInputElement, NumberInputProps>(
  (
    {
      error = false,
      suffix,
      step = 1,
      showControls = true,
      value,
      onChange,
      onFocus,
      onBlur,
      min,
      max,
      disabled,
      className = "",
      dir,
      ...props
    },
    ref,
  ) => {
    const allowNegative = min === undefined || Number(min) < 0;
    const innerRef = useRef<HTMLInputElement | null>(null);
    const [isFocused, setIsFocused] = useState(false);
    const [editingRaw, setEditingRaw] = useState<string | null>(null);

    const setMergedRef = (el: HTMLInputElement | null) => {
      innerRef.current = el;
      if (typeof ref === "function") {
        ref(el);
      } else if (ref) {
        ref.current = el;
      }
    };

    const displayedValue = formatNumericInputDisplay(
      isFocused && editingRaw !== null && isSameNumericValue(editingRaw, value)
        ? editingRaw
        : value,
    );

    const update = (delta: number) => {
      if (disabled) return;

      const current = Number(String(value ?? 0).replace(/,/g, "") || 0);

      let next = Math.round((current + delta) * 1e6) / 1e6;

      if (min !== undefined) next = Math.max(Number(min), next);

      if (max !== undefined) next = Math.min(Number(max), next);

      setEditingRaw(null);
      onChange?.({
        target: {
          value: String(next),
        },
      } as ChangeEvent<HTMLInputElement>);
    };

    const handleChange = (event: ChangeEvent<HTMLInputElement>) => {
      const inputEl = event.target;
      const cursorPos = inputEl.selectionStart ?? inputEl.value.length;
      const rawBeforeCursor = sanitizeNumericInput(
        inputEl.value.slice(0, cursorPos),
        allowNegative,
      );
      const raw = sanitizeNumericInput(inputEl.value, allowNegative);
      const formatted = formatNumericInputDisplay(raw);
      const nextCursorPos = findCursorPosAfterNonCommaChars(
        formatted,
        rawBeforeCursor.length,
      );

      setEditingRaw(raw);

      requestAnimationFrame(() => {
        const el = innerRef.current;
        if (el && document.activeElement === el) {
          el.setSelectionRange(nextCursorPos, nextCursorPos);
        }
      });

      onChange?.(createNumericChangeEvent(event, raw));
    };

    const handleFocus = (event: FocusEvent<HTMLInputElement>) => {
      setIsFocused(true);
      onFocus?.(event);
    };

    const handleBlur = (event: FocusEvent<HTMLInputElement>) => {
      setIsFocused(false);
      setEditingRaw(null);
      onBlur?.(event);
    };

    return (
      <div
        className={[
          "flex h-11 items-center rounded-[var(--radius-sm)] border bg-[var(--surface)]",
          error
            ? "border-[var(--danger)]"
            : "border-[var(--border-strong)] hover:border-[var(--text-muted)] focus-within:border-[var(--primary)]",
        ].join(" ")}
      >
        {showControls && (
          <button
            type="button"
            onClick={() => update(-step)}
            className="flex h-full w-10 items-center justify-center hover:bg-[var(--surface-hover)]"
          >
            <Minus size={15} />
          </button>
        )}

        <input
          ref={setMergedRef}
          type="text"
          inputMode="decimal"
          dir={dir ?? "ltr"}
          value={displayedValue}
          onChange={handleChange}
          onFocus={handleFocus}
          onBlur={handleBlur}
          onWheel={(e) => e.currentTarget.blur()}
          disabled={disabled}
          className={[
            "h-full flex-1 bg-transparent px-2 text-center tabular-nums outline-none",
            className,
          ].join(" ")}
          {...props}
        />

        {suffix && (
          <span className="px-3 text-sm text-[var(--text-muted)]">
            {suffix}
          </span>
        )}

        {showControls && (
          <button
            type="button"
            onClick={() => update(step)}
            className="flex h-full w-10 items-center justify-center hover:bg-[var(--surface-hover)]"
          >
            <Plus size={15} />
          </button>
        )}
      </div>
    );
  },
);

NumberInput.displayName = "NumberInput";

export default NumberInput;