import type { Ref } from "react";

const CONTROL =
  "w-full rounded-lg border border-black/20 bg-transparent px-3 py-2 text-base focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-blue-600 aria-invalid:border-red-600 dark:border-white/25 dark:aria-invalid:border-red-400";

/** A labelled text box, with a hint under the label if it has one, and its error message directly under it. */
export function TextField({
  id,
  label,
  hint,
  value,
  onChange,
  onBlur,
  error,
  inputRef,
  numeric = false,
}: {
  id: string;
  label: string;
  /** A few words about what goes in the box, which a screen reader reads with it. */
  hint?: string;
  value: string;
  onChange: (value: string) => void;
  onBlur?: () => void;
  /** Shown under the box, and the box is marked as wrong. */
  error?: string;
  inputRef?: Ref<HTMLInputElement>;
  /** A number is expected, so phones show the number keyboard. */
  numeric?: boolean;
}) {
  const describedBy = [hint ? `${id}-hint` : null, error ? `${id}-error` : null].filter(Boolean).join(" ");
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      {hint && (
        <p id={`${id}-hint`} className="-mt-1 text-xs text-zinc-600 dark:text-zinc-400">
          {hint}
        </p>
      )}
      <input
        id={id}
        ref={inputRef}
        type="text"
        inputMode={numeric ? "decimal" : undefined}
        autoComplete="off"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onBlur={onBlur}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy || undefined}
        className={CONTROL}
      />
      {error && (
        <p id={`${id}-error`} className="text-sm text-red-700 dark:text-red-400">
          {error}
        </p>
      )}
    </div>
  );
}

/**
 * A labelled drop-down list, with its error message directly under it if it has one. With a `placeholder`
 * the list starts with an option that cannot be chosen, which is shown while the value is none of the others.
 */
export function SelectField({
  id,
  label,
  value,
  onChange,
  options,
  placeholder,
  onBlur,
  error,
  selectRef,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: { value: string; label: string }[];
  placeholder?: string;
  onBlur?: () => void;
  /** Shown under the list, and the list is marked as wrong. */
  error?: string;
  selectRef?: Ref<HTMLSelectElement>;
}) {
  const known = options.some((option) => option.value === value);
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      <select
        id={id}
        ref={selectRef}
        value={placeholder !== undefined && !known ? "" : value}
        onChange={(event) => onChange(event.target.value)}
        onBlur={onBlur}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
        className={CONTROL}
      >
        {placeholder !== undefined && (
          <option value="" disabled>
            {placeholder}
          </option>
        )}
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      {error && (
        <p id={`${id}-error`} className="text-sm text-red-700 dark:text-red-400">
          {error}
        </p>
      )}
    </div>
  );
}
