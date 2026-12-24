const PIN_TOKEN_KEY = 'wifi_admin_pin_token_v1';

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
    // Ignore storage errors
  }
}
