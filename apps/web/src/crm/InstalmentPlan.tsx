// The instalment plan as the studio types it: a due day and an amount in rupees per row. Confirm
// deal and the project's Payments tab share it. The amounts must add up to the total; the editor
// says how far off they are, and "Split evenly" shares the total out across the rows.
import {
  INSTALMENTS_MAX,
  formatRupees,
  planTotal,
  rupeesToPaise,
  type InstalmentPlanItem,
} from '@shotroom/shared';
import { Button } from '../ui/Button';
import { FormField } from '../ui/FormField';

export interface InstalmentRow {
  /** Stable across edits, for React. */
  key: number;
  dueDate: string;
  /** Rupees, as typed. */
  amount: string;
}

let nextKey = 1;
export const instalmentRow = (dueDate = '', amount = ''): InstalmentRow => ({
  key: nextKey++,
  dueDate,
  amount,
});

/** The rows as a plan, numbered 1, 2, 3. Null when a row is not a day and an amount yet. */
export function planOf(rows: readonly InstalmentRow[]): InstalmentPlanItem[] | null {
  const plan: InstalmentPlanItem[] = [];
  for (const [index, row] of rows.entries()) {
    const amountPaise = rupeesToPaise(row.amount);
    if (!row.dueDate || amountPaise === null || amountPaise <= 0) return null;
    plan.push({ number: index + 1, dueDate: row.dueDate, amountPaise });
  }
  return plan;
}

/** Paise as the rupees a form shows: 150050 is "1500.5". */
export const paiseToRupees = (paise: number) => String(paise / 100);

/** Shares `totalPaise` across the rows, in whole rupees; the last row takes what is left. */
export function splitEvenly(rows: readonly InstalmentRow[], totalPaise: number): InstalmentRow[] {
  if (rows.length === 0) return [];
  const share = Math.floor(totalPaise / rows.length / 100) * 100;
  return rows.map((row, index) => ({
    ...row,
    amount: paiseToRupees(index === rows.length - 1 ? totalPaise - share * index : share),
  }));
}

export function InstalmentPlanEditor({
  rows,
  onChange,
  totalPaise,
  error,
  disabled,
}: {
  rows: readonly InstalmentRow[];
  onChange: (rows: InstalmentRow[]) => void;
  /** Null while the total is not a number yet. */
  totalPaise: number | null;
  error?: string;
  disabled?: boolean;
}) {
  const plan = planOf(rows);
  const sum = plan ? planTotal(plan) : null;
  const off = sum !== null && totalPaise !== null ? totalPaise - sum : null;
  const set = (key: number, change: Partial<InstalmentRow>) =>
    onChange(rows.map((row) => (row.key === key ? { ...row, ...change } : row)));

  return (
    <fieldset className="crm-fieldset crm-plan" aria-describedby="plan-sum">
      <legend>Instalments</legend>
      {rows.length === 0 && <p className="crm-k">No instalments. Add one to plan payments.</p>}
      <ol className="crm-plan-rows">
        {rows.map((row, index) => (
          <li key={row.key} className="crm-plan-row">
            <FormField
              label={`Instalment ${index + 1} due`}
              type="date"
              value={row.dueDate}
              onChange={(change) => set(row.key, { dueDate: change.target.value })}
              disabled={disabled}
            />
            <FormField
              label={`Instalment ${index + 1} amount (₹)`}
              inputMode="decimal"
              value={row.amount}
              onChange={(change) => set(row.key, { amount: change.target.value })}
              disabled={disabled}
            />
            <Button
              variant="ghost"
              onClick={() => onChange(rows.filter((other) => other.key !== row.key))}
              disabled={disabled}
            >
              Remove <span className="visually-hidden">instalment {index + 1}</span>
            </Button>
          </li>
        ))}
      </ol>
      <p id="plan-sum" className={off ? 'crm-plan-sum bad' : 'crm-plan-sum'} aria-live="polite">
        {sum === null
          ? rows.length > 0
            ? 'Give each instalment a due day and an amount.'
            : ''
          : off === null || off === 0
            ? `Adds up to ${formatRupees(sum)}`
            : off > 0
              ? `Adds up to ${formatRupees(sum)}: ${formatRupees(off)} short of the total`
              : `Adds up to ${formatRupees(sum)}: ${formatRupees(-off)} over the total`}
      </p>
      <div className="crm-actions">
        <Button
          variant="ghost"
          onClick={() => onChange([...rows, instalmentRow()])}
          disabled={disabled || rows.length >= INSTALMENTS_MAX}
        >
          Add instalment
        </Button>
        <Button
          variant="ghost"
          onClick={() => totalPaise !== null && onChange(splitEvenly(rows, totalPaise))}
          disabled={disabled || rows.length === 0 || !totalPaise}
        >
          Split evenly
        </Button>
      </div>
      {error && <p className="ui-field-error">{error}</p>}
    </fieldset>
  );
}
