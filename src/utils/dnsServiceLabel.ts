import type { NetworkDevice } from '../types/network';

export function formatBytes(bytes: number | null | undefined): string | null {
  if (bytes == null || Number.isNaN(bytes) || bytes < 0) return null;
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(kb >= 100 ? 0 : 1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(mb >= 100 ? 0 : 1)} MB`;
  const gb = mb / 1024;
  if (gb < 1024) return `${gb.toFixed(gb >= 100 ? 0 : 2)} GB`;
  return `${(gb / 1024).toFixed(2)} TB`;
}

export function hasDeviceTelemetry(dev: NetworkDevice): boolean {
  return Boolean(
    dev.linkRateMbps != null ||
      dev.txRateMbps != null ||
      dev.rxRateMbps != null ||
      dev.txBytes != null ||
      dev.rxBytes != null ||
      dev.txPackets != null ||
      dev.rxPackets != null ||
      dev.connectedTime ||
      dev.leaseRemaining ||
      dev.wifiStandard
  );
}

export function formatPrimaryTelemetry(dev: NetworkDevice): string | null {
  if (dev.rxBytes != null || dev.txBytes != null) {
    const total = (dev.rxBytes ?? 0) + (dev.txBytes ?? 0);
    const fmt = formatBytes(total);
    if (fmt) return fmt;
  }
  if (dev.linkRateMbps != null) return `${dev.linkRateMbps} Mbps`;
  if (dev.rxRateMbps != null && dev.txRateMbps != null) {
    return `${dev.rxRateMbps}/${dev.txRateMbps} Mbps`;
  }
  if (dev.rxRateMbps != null) return `${dev.rxRateMbps} Mbps`;
  if (dev.txRateMbps != null) return `${dev.txRateMbps} Mbps`;
  if (dev.wifiStandard) return dev.wifiStandard;
  if (dev.connectedTime) return dev.connectedTime;
  if (dev.leaseRemaining) return dev.leaseRemaining;
  return null;
}

const SERVICE_PATTERNS: [RegExp, string][] = [
  [/(?:^|\.)(?:googlevideo|youtube|ytimg|youtu\.be|youtubei\.googleapis)\.com$/i, 'YouTube'],
  [/(?:^|\.)(?:instagram|cdninstagram)\.com$/i, 'Instagram'],
  [/(?:^|\.)(?:netflix\.com|nflxvideo\.net|nflximg\.net|nflxext\.com)$/i, 'Netflix'],
  [/(?:^|\.)(?:whatsapp\.net|whatsapp\.com)$/i, 'WhatsApp'],
  [/(?:^|\.)(?:facebook|fbcdn|fbsbx)\.com$/i, 'Facebook'],
  [/(?:^|\.)(?:tiktok|tiktokv|tiktokcdn|byteoversea|musical\.ly)\./i, 'TikTok'],
  [/(?:^|\.)(?:spotify\.com|scdn\.co|spotifycdn\.com)$/i, 'Spotify'],
  [/(?:^|\.)(?:primevideo\.com|aiv-cdn\.net|aiv-delivery\.net)$/i, 'Prime Video'],
  [/(?:^|\.)(?:hotstar\.com|jiohotstar\.com)$/i, 'Hotstar'],
  [/(?:^|\.)(?:amazon|media-amazon|ssl-images-amazon)\./i, 'Amazon'],
  [/(?:^|\.)(?:twitch\.tv|ttvnw\.net)$/i, 'Twitch'],
  [/(?:^|\.)(?:discord\.com|discordapp\.com|discordapp\.net|discord\.gg)$/i, 'Discord'],
  [/(?:^|\.)(?:reddit\.com|redd\.it|redditmedia\.com)$/i, 'Reddit'],
  [/(?:^|\.)(?:x\.com|twitter\.com|twimg\.com)$/i, 'X'],
  [/(?:^|\.)(?:snapchat\.com|sc-cdn\.net)$/i, 'Snapchat'],
  [/(?:^|\.)(?:telegram\.org|t\.me|telegram\.me)$/i, 'Telegram'],
  [/(?:^|\.)(?:github\.com|githubusercontent\.com)$/i, 'GitHub'],
  [/(?:^|\.)(?:icloud\.com|apple\.com|mzstatic\.com|aaplimg\.com)$/i, 'Apple'],
  [/(?:^|\.)(?:google\.com|googleapis\.com|gstatic\.com|gvt1\.com|gvt2\.com)$/i, 'Google'],
  [/(?:^|\.)(?:microsoft\.com|office\.com|live\.com|windowsupdate\.com|msftconnecttest\.com)$/i, 'Microsoft'],
  [/(?:^|\.)(?:cloudflare\.com|cloudflare-dns\.com|1dot1dot1dot1\.cloudflare-dns\.com)$/i, 'Cloudflare'],
];

export function identifyService(domain: string): string | null {
  const clean = domain.trim().toLowerCase().replace(/\.$/, '');
  for (const [re, label] of SERVICE_PATTERNS) {
    if (re.test(clean)) return label;
  }
  return null;
}
