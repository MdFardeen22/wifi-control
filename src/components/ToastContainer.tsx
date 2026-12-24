import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';
import type { ToastItem } from '../types/network';

interface ToastContainerProps {
  toasts: ToastItem[];
  onDismiss: (id: string) => void;
}

const DEFAULT_DURATION_MS = 4500;

interface ToastTheme {
  defaultTitle: string;
  iconColor: string;
  barColor: string;
}

const THEMES: Record<ToastItem['type'], ToastTheme> = {
  success: {
    defaultTitle: 'Done',
    iconColor: 'text-[#0066cc] dark:text-[#2997ff]',
    barColor: 'bg-[#0066cc] dark:bg-[#2997ff]',
  },
  warning: {
    defaultTitle: 'Attention',
    iconColor: 'text-amber-600 dark:text-amber-400',
    barColor: 'bg-amber-500',
  },
  error: {
    defaultTitle: 'Failed',
    iconColor: 'text-rose-600 dark:text-rose-400',
    barColor: 'bg-rose-500',
  },
  info: {
    defaultTitle: 'Notice',
    iconColor: 'text-[#0066cc] dark:text-[#2997ff]',
    barColor: 'bg-[#0066cc] dark:bg-[#2997ff]',
  },
};

function ToastIcon({ type }: { type: ToastItem['type'] }) {
  switch (type) {
    case 'success':
      return <CheckCircle2 className="w-4 h-4" strokeWidth={2} />;
    case 'warning':
      return <AlertTriangle className="w-4 h-4" strokeWidth={2} />;
    case 'error':
      return <XCircle className="w-4 h-4" strokeWidth={2} />;
    default:
      return <Info className="w-4 h-4" strokeWidth={2} />;
  }
}

interface ToastCardProps {
  toast: ToastItem;
  onDismiss: (id: string) => void;
}

function ToastCard({ toast, onDismiss }: ToastCardProps) {
  const theme = THEMES[toast.type];
  const duration = toast.durationMs ?? DEFAULT_DURATION_MS;
  const [isPaused, setIsPaused] = useState(false);
  const [progress, setProgress] = useState(1);
  const remainingRef = useRef(duration);
  const lastTickRef = useRef<number>(Date.now());
  const onDismissRef = useRef(onDismiss);

  useEffect(() => {
    onDismissRef.current = onDismiss;
  }, [onDismiss]);

  useEffect(() => {
    lastTickRef.current = Date.now();
    const interval = window.setInterval(() => {
      if (isPaused) {
        lastTickRef.current = Date.now();
        return;
      }
      const now = Date.now();
      const delta = now - lastTickRef.current;
      lastTickRef.current = now;
      remainingRef.current = Math.max(0, remainingRef.current - delta);
      setProgress(remainingRef.current / duration);
      if (remainingRef.current <= 0) {
        window.clearInterval(interval);
        onDismissRef.current(toast.id);
      }
    }, 40);

    return () => window.clearInterval(interval);
  }, [duration, isPaused, toast.id]);

  const title = toast.title || theme.defaultTitle;

  return (
    <motion.div
      layout
      role={toast.type === 'error' ? 'alert' : 'status'}
      aria-live={toast.type === 'error' ? 'assertive' : 'polite'}
      aria-atomic="true"
      initial={{ opacity: 0, y: 16, scale: 0.97 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: 8, scale: 0.97, transition: { duration: 0.16 } }}
      transition={{ duration: 0.2, ease: 'easeOut' }}
      onMouseEnter={() => setIsPaused(true)}
      onMouseLeave={() => {
        lastTickRef.current = Date.now();
        setIsPaused(false);
      }}
      onFocus={() => setIsPaused(true)}
      onBlur={() => {
        lastTickRef.current = Date.now();
        setIsPaused(false);
      }}
      className="pointer-events-auto relative overflow-hidden rounded-[18px] border border-black/[0.08] dark:border-white/[0.12] bg-[#f5f5f7]/90 dark:bg-[#272729]/90"
      style={{ backdropFilter: 'saturate(180%) blur(20px)', WebkitBackdropFilter: 'saturate(180%) blur(20px)' }}
    >
      <div className="flex items-start gap-3 px-4 py-3.5">
        <span className={`mt-0.5 shrink-0 ${theme.iconColor}`}>
          <ToastIcon type={toast.type} />
        </span>

        <div className="min-w-0 flex-1 pr-1">
          <p className="text-[14px] font-semibold leading-tight tracking-[-0.224px] text-[#1d1d1f] dark:text-white">
            {title}
          </p>
          <p className="text-[12px] leading-snug mt-1 break-words text-[#333333] dark:text-[#cccccc]">
            {toast.message}
          </p>
        </div>

        <button
          type="button"
          onClick={() => onDismiss(toast.id)}
          aria-label="Dismiss notification"
          className="p-1 rounded-full text-[#7a7a7a] hover:text-[#1d1d1f] dark:text-[#cccccc] dark:hover:text-white transition-colors shrink-0"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Auto-dismiss hairline indicator */}
      <div className="h-[2px] w-full bg-black/[0.05] dark:bg-white/[0.08] overflow-hidden">
        <div
          aria-hidden="true"
          className={`h-full origin-left ${theme.barColor} ${isPaused ? 'opacity-55' : 'opacity-100'}`}
          style={{ transform: `scaleX(${Math.max(0, Math.min(1, progress))})` }}
        />
      </div>
    </motion.div>
  );
}

export function ToastContainer({ toasts, onDismiss }: ToastContainerProps) {
  return (
    <div
      aria-label="Notifications"
      className="fixed bottom-[max(1rem,env(safe-area-inset-bottom))] left-3 right-3 sm:left-auto sm:bottom-5 sm:right-5 z-[60] flex flex-col gap-2.5 sm:w-[360px] max-w-[calc(100vw-1.5rem)] pointer-events-none"
    >
      <AnimatePresence mode="popLayout" initial={false}>
        {toasts.map((toast) => (
          <ToastCard key={toast.id} toast={toast} onDismiss={onDismiss} />
        ))}
      </AnimatePresence>
    </div>
  );
}
