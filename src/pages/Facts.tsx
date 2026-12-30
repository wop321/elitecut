import type { ReactNode } from 'react';

export type Fact = [label: string, value: ReactNode];

/** Read-only values, lined up with the parameter rows. Empty ones are left out. */
export function Facts({ rows }: { rows: Fact[] }) {
  return (
    <dl className="grid grid-cols-[minmax(64px,34%)_minmax(0,1fr)] gap-x-2 gap-y-1 pr-3 pl-2">
      {rows.map(([label, value]) =>
        value ? (
          <div key={label} className="contents">
            <dt className="truncate text-right">{label}</dt>
            <dd className="text-[#dcdce0] tabular-nums select-text [overflow-wrap:anywhere]">{value}</dd>
          </div>
        ) : null,
      )}
    </dl>
  );
}
