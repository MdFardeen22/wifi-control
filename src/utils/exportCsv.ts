import type { ActivityEvent, NetworkDevice } from '../types/network';

function escapeCsvCell(value: string | number | null | undefined): string {
  const str = value === null || value === undefined ? '' : String(value);
  return `"${str.replace(/"/g, '""')}"`;
}

export function exportDevicesToCsv(devices: NetworkDevice[]): string {
  const headers = [
    'Display Name',
    'Hostname',
    'Brand',
    'Brand Source',
    'IP Address',
    'MAC Address',
    'Vendor',
    'Connection Band',
    'Signal (dBm)',
    'Status',
    'Source',
    'Last Seen',
  ];

  const rows = devices.map((d) => [
    d.nickname || d.name,
    d.hostname || '',
    d.brand || 'Unknown',
    d.brandSource || 'unknown',
    d.ip,
    d.mac,
    d.vendor,
    d.band,
    d.signal === null ? (d.band === 'LAN' ? 'Wired' : 'N/A') : d.signal,
    d.status,
    d.source,
    d.lastSeen || '',
  ]);

  const csvContent = [headers, ...rows]
    .map((row) => row.map(escapeCsvCell).join(','))
    .join('\n');

  const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const filename = `wifi-devices-${timestamp}.csv`;
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
  return filename;
}

export function exportActivitiesToCsv(events: ActivityEvent[]): string {
  const headers = ['Timestamp', 'Type', 'Device', 'MAC Address', 'Event', 'Detail'];
  const rows = events.map((ev) => [
    ev.timestamp,
    ev.type,
    ev.deviceName || '',
    ev.mac || '',
    ev.title,
    ev.detail || '',
  ]);
  const csvContent = [headers, ...rows]
    .map((row) => row.map(escapeCsvCell).join(','))
    .join('\n');

  const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const filename = `wifi-activity-${timestamp}.csv`;
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
  return filename;
}
