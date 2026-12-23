const NICKNAMES_KEY = 'wifi_admin_nicknames_v1';
const THEME_KEY = 'wifi_admin_theme_v1';
const REFRESH_KEY = 'wifi_admin_refresh_sec_v1';
const ALERTS_KEY = 'wifi_admin_alerts_v1';
const PIN_TOKEN_KEY = 'wifi_admin_pin_token_v1';

export type NicknameMap = Record<string, string>;

export function loadNicknames(): NicknameMap {
  try {
    const raw = localStorage.getItem(NICKNAMES_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as NicknameMap) : {};
  } catch {
    return {};
  }
}

export function saveNickname(mac: string, nickname: string): NicknameMap {
  const current = loadNicknames();
  const key = mac.toUpperCase();
  const trimmed = nickname.trim();
  if (trimmed) {
    current[key] = trimmed;
  } else {
    delete current[key];
  }
  try {
    localStorage.setItem(NICKNAMES_KEY, JSON.stringify(current));
  } catch {
    // Ignore storage quota errors
  }
  return current;
}

export function loadTheme(): 'dark' | 'light' {
  try {
    const stored = localStorage.getItem(THEME_KEY);
    if (stored === 'light' || stored === 'dark') return stored;
  } catch {
    // Ignore storage errors
  }
  return 'dark';
}

export function saveTheme(theme: 'dark' | 'light'): void {
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    // Ignore storage errors
  }
}

export function loadRefreshInterval(): number {
  try {
    const raw = Number(localStorage.getItem(REFRESH_KEY));
    if ([0, 10, 15, 30, 60].includes(raw)) return raw;
  } catch {
    // Ignore
  }
  return 15;
}

export function saveRefreshInterval(seconds: number): void {
  try {
    localStorage.setItem(REFRESH_KEY, String(seconds));
  } catch {
    // Ignore
  }
}

export function loadAlertsEnabled(): boolean {
  try {
    return localStorage.getItem(ALERTS_KEY) === '1';
  } catch {
    return false;
  }
}

export function saveAlertsEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(ALERTS_KEY, enabled ? '1' : '0');
  } catch {
    // Ignore
  }
}

export function loadPinToken(): string {
  try {
    return sessionStorage.getItem(PIN_TOKEN_KEY) || '';
  } catch {
    return '';
  }
}

export function savePinToken(token: string): void {
  try {
    if (token) {
      sessionStorage.setItem(PIN_TOKEN_KEY, token);
    } else {
      sessionStorage.removeItem(PIN_TOKEN_KEY);
    }
  } catch {
    // Ignore
  }
}
