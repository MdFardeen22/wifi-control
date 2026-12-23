import { AnimatePresence, motion } from 'framer-motion';
import type { ActivityEvent, ActivityType } from '../types/network';
import { ActivityLogSkeleton } from './Skeletons';

interface ActivityLogProps {
  activities: ActivityEvent[];
  isLoading?: boolean;
  onClear: () => void;
}

const DOT_COLOR: Record<ActivityType, string> = {
  join: 'bg-[#0066cc] dark:bg-[#2997ff]',
  leave: 'bg-[#7a7a7a] dark:bg-[#cccccc]',
  change: 'bg-indigo-500 dark:bg-indigo-400',
  action: 'bg-[#1d1d1f] dark:bg-white',
  warning: 'bg-amber-500',
  error: 'bg-rose-500',
  system: 'bg-[#d2d2d7] dark:bg-white/40',
};

function formatTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function ActivityLog({ activities, isLoading = false, onClear }: ActivityLogProps) {
  return (
    <div className="apple-card p-6 flex flex-col">
      <div className="flex items-center justify-between gap-2 mb-4">
        <h3 className="text-[14px] font-semibold tracking-[-0.224px] text-[#1d1d1f] dark:text-white">
          Activity{!isLoading && activities.length > 0 ? ` (${activities.length})` : ''}
        </h3>
        {!isLoading && activities.length > 0 && (
          <button
            type="button"
            onClick={onClear}
            className="text-[12px] apple-link"
          >
            Clear
          </button>
        )}
      </div>

      {isLoading ? (
        <ActivityLogSkeleton rows={4} />
      ) : activities.length === 0 ? (
        <p className="text-[12px] text-[#7a7a7a] dark:text-[#cccccc]/70 py-6 text-center">
          No events recorded yet.
        </p>
      ) : (
        <div className="divide-y divide-[#f0f0f0] dark:divide-white/[0.08] max-h-[300px] overflow-y-auto pr-1">
          <AnimatePresence initial={false}>
            {activities.map((item) => (
              <motion.div
                key={item.id}
                layout
                initial={{ opacity: 0, y: -4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, height: 0 }}
                transition={{ duration: 0.16 }}
                className="flex items-start gap-2.5 py-3 first:pt-0 last:pb-0"
              >
                <span className={`w-1.5 h-1.5 rounded-full mt-2 shrink-0 ${DOT_COLOR[item.type]}`} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline justify-between gap-2">
                    <p className="text-[13px] font-normal text-[#1d1d1f] dark:text-white leading-snug truncate">
                      {item.title}
                    </p>
                    <span className="text-[11px] font-mono tabular-nums text-[#7a7a7a] dark:text-[#cccccc]/70 shrink-0">
                      {formatTime(item.timestamp)}
                    </span>
                  </div>
                  {item.detail && (
                    <p className="text-[12px] text-[#7a7a7a] dark:text-[#cccccc]/70 mt-0.5 truncate">
                      {item.detail}
                    </p>
                  )}
                </div>
              </motion.div>
            ))}
          </AnimatePresence>
        </div>
      )}
    </div>
  );
}
