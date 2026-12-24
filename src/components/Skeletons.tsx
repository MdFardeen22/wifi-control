import type { CSSProperties } from 'react';

interface ShimmerBlockProps {
  className?: string;
  delayMs?: number;
}

export function ShimmerBlock({ className = '', delayMs = 0 }: ShimmerBlockProps) {
  const style: CSSProperties | undefined =
    delayMs > 0
      ? ({ '--shimmer-delay': `${delayMs}ms` } as CSSProperties)
      : undefined;

  return <div aria-hidden="true" style={style} className={`skeleton-shimmer rounded-[8px] ${className}`} />;
}

export function OverviewSkeleton() {
  return (
    <section
      aria-label="Loading metrics"
      aria-busy="true"
      className="flex flex-wrap items-center justify-between gap-4 pb-1"
    >
      <div className="flex items-center gap-4 sm:gap-6">
        <ShimmerBlock className="h-7 sm:h-8 w-20 sm:w-24" />
        <ShimmerBlock className="h-7 sm:h-8 w-20 sm:w-24" delayMs={60} />
        <ShimmerBlock className="hidden sm:block h-5 w-36" delayMs={120} />
      </div>
      <ShimmerBlock className="h-5 w-40 sm:w-48" delayMs={160} />
    </section>
  );
}

const SKELETON_ROWS = [
  { nameW: 'w-28', brandW: 'w-16' },
  { nameW: 'w-36', brandW: 'w-20' },
  { nameW: 'w-24', brandW: 'w-14' },
  { nameW: 'w-32', brandW: 'w-24' },
  { nameW: 'w-28', brandW: 'w-16' },
  { nameW: 'w-32', brandW: 'w-20' },
];

export function DeviceTableSkeleton({ rows = 6 }: { rows?: number }) {
  const items = SKELETON_ROWS.slice(0, Math.min(rows, SKELETON_ROWS.length));

  return (
    <div aria-label="Loading devices" aria-busy="true" className="flex-1">
      <div className="hidden lg:block overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-[#e0e0e0] dark:border-white/[0.1] text-[12px] font-semibold tracking-[-0.12px] text-[#7a7a7a] dark:text-[#cccccc]">
              <th className="py-3.5 pl-6 pr-2 w-9" aria-label="Select" />
              <th className="py-3.5 px-2.5 xl:px-3">Device</th>
              <th className="py-3.5 px-2.5 xl:px-3">Brand</th>
              <th className="py-3.5 px-2.5 xl:px-3">IP</th>
              <th className="py-3.5 px-2.5 xl:px-3">MAC</th>
              <th className="py-3.5 px-2.5 xl:px-3">Band</th>
              <th className="py-3.5 px-2.5 xl:px-3">Signal</th>
              <th className="py-3.5 px-6 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#f0f0f0] dark:divide-white/[0.06]">
            {items.map((row, idx) => {
              const d = idx * 65;
              return (
                <tr key={idx}>
                  <td className="py-4 pl-6 pr-2" />
                  <td className="py-4 px-2.5 xl:px-3">
                    <div className="flex items-center gap-3">
                      <ShimmerBlock className="w-4 h-4 shrink-0" delayMs={d} />
                      <ShimmerBlock className={`h-3.5 ${row.nameW}`} delayMs={d + 35} />
                    </div>
                  </td>
                  <td className="py-4 px-2.5 xl:px-3">
                    <ShimmerBlock className={`h-3.5 ${row.brandW}`} delayMs={d + 50} />
                  </td>
                  <td className="py-4 px-2.5 xl:px-3">
                    <ShimmerBlock className="h-3.5 w-24" delayMs={d + 70} />
                  </td>
                  <td className="py-4 px-2.5 xl:px-3">
                    <ShimmerBlock className="h-3.5 w-32" delayMs={d + 90} />
                  </td>
                  <td className="py-4 px-2.5 xl:px-3">
                    <ShimmerBlock className="h-3.5 w-10" delayMs={d + 110} />
                  </td>
                  <td className="py-4 px-2.5 xl:px-3">
                    <ShimmerBlock className="h-3.5 w-14" delayMs={d + 130} />
                  </td>
                  <td className="py-4 px-6">
                    <div className="flex justify-end gap-2">
                      <ShimmerBlock className="h-3.5 w-12 rounded-full" delayMs={d + 145} />
                      <ShimmerBlock className="h-3.5 w-4 rounded-full" delayMs={d + 160} />
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="lg:hidden grid grid-cols-1 md:grid-cols-2">
        {items.slice(0, 4).map((row, idx) => {
          const d = idx * 70;
          return (
            <div key={idx} className="border-b border-[#f0f0f0] dark:border-white/[0.06] md:odd:border-r p-4 sm:p-5 space-y-2.5">
              <div className="flex justify-between gap-2">
                <ShimmerBlock className={`h-3.5 ${row.nameW}`} delayMs={d} />
                <ShimmerBlock className="h-3.5 w-10" delayMs={d + 40} />
              </div>
              <ShimmerBlock className="h-3 w-40" delayMs={d + 80} />
            </div>
          );
        })}
      </div>
    </div>
  );
}
