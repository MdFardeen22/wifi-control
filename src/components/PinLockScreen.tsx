import { useState } from 'react';
import { Lock } from 'lucide-react';

interface PinLockScreenProps {
  onUnlock: (pin: string) => Promise<void>;
}

export function PinLockScreen({ onUnlock }: PinLockScreenProps) {
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await onUnlock(pin);
      setPin('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Incorrect PIN.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-[100dvh] flex items-center justify-center bg-[#f5f5f7] dark:bg-[#1d1d1f] p-4">
      <div className="w-full max-w-sm apple-card p-6 sm:p-8 text-center">
        <div className="w-11 h-11 rounded-full bg-[#f5f5f7] dark:bg-[#252527] border border-[#e0e0e0] dark:border-white/[0.1] flex items-center justify-center mx-auto mb-4 text-[#1d1d1f] dark:text-white">
          <Lock className="w-5 h-5" />
        </div>
        <h1 className="text-[21px] font-semibold tracking-[0.231px] text-[#1d1d1f] dark:text-white">
          Wi-Fi Admin
        </h1>
        <p className="text-[14px] text-[#7a7a7a] dark:text-[#cccccc] mt-1">
          Enter your passcode to unlock.
        </p>

        <form onSubmit={handleSubmit} className="mt-6 space-y-4 text-left">
          <input
            type="password"
            value={pin}
            onChange={(e) => setPin(e.target.value)}
            autoFocus
            required
            placeholder="Passcode"
            className="apple-input w-full px-4 py-3 text-[14px] font-mono text-center tracking-widest"
          />
          {error && <p className="text-[12px] text-rose-600 dark:text-rose-400 text-center">{error}</p>}
          <button type="submit" disabled={busy || !pin.trim()} className="apple-btn-primary w-full py-3 text-[14px]">
            {busy ? 'Verifying…' : 'Unlock'}
          </button>
        </form>
      </div>
    </div>
  );
}
