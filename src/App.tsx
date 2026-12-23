import { useEffect, useRef, useState } from 'react';
import { ActivityLog } from './components/ActivityLog';
import { DeviceDetailsModal } from './components/DeviceDetailsModal';
import { DeviceTable } from './components/DeviceTable';
import { Header } from './components/Header';
import { KpiCards } from './components/KpiCards';
import { NetworkTrendChart } from './components/NetworkTrendChart';
import { PinLockScreen } from './components/PinLockScreen';
import { RouterStatusCard } from './components/RouterStatusCard';
import { SettingsModal } from './components/SettingsModal';
import { ToastContainer } from './components/ToastContainer';
import { useNetworkData } from './hooks/useNetworkData';
import type { ActivityEvent, NetworkDevice } from './types/network';
import { loadTheme, saveTheme } from './utils/deviceMeta';
import { exportActivitiesToCsv, exportDevicesToCsv } from './utils/exportCsv';

export function App() {
  const [theme, setTheme] = useState<'dark' | 'light'>(() => loadTheme());
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<'router' | 'wifi' | 'system'>('router');
  const [selectedMac, setSelectedMac] = useState<string | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const openSettings = (tab: 'router' | 'wifi' | 'system' = 'router') => {
    setSettingsTab(tab);
    setSettingsOpen(true);
  };

  const network = useNetworkData();

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    saveTheme(theme);
  }, [theme]);

  // Global keyboard shortcuts: `/` focuses search, `r` triggers manual Scan
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTyping =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);
      if (isTyping || settingsOpen || selectedMac) return;

      if (e.key === '/') {
        e.preventDefault();
        searchInputRef.current?.focus();
      } else if (e.key.toLowerCase() === 'r' && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        void network.scanDevices(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [network.scanDevices, selectedMac, settingsOpen]);

  if (network.pinEnabled && !network.pinUnlocked) {
    return (
      <>
        <PinLockScreen onUnlock={network.verifyPin} />
        <ToastContainer toasts={network.toasts} onDismiss={network.dismissToast} />
      </>
    );
  }

  const selectedDevice: NetworkDevice | null = selectedMac
    ? network.devices.find((d) => d.mac === selectedMac) ||
      network.offlineDevices.find((d) => d.mac === selectedMac) ||
      null
    : null;

  const handleExportCsv = (rows: NetworkDevice[]) => {
    const filename = exportDevicesToCsv(rows);
    network.pushToast(
      `Saved ${rows.length} device${rows.length === 1 ? '' : 's'} to ${filename}.`,
      'success',
      'CSV exported'
    );
  };

  const handleExportActivities = (events: ActivityEvent[]) => {
    const filename = exportActivitiesToCsv(events);
    network.pushToast(
      `Saved ${events.length} activity event${events.length === 1 ? '' : 's'} to ${filename}.`,
      'success',
      'Activity CSV exported'
    );
  };

  const isInitialLoading = !network.hasCompletedFirstScan && network.isScanning;
  const gatewayIp = network.routerInfo?.ip || network.health?.routerIp || '192.168.1.1';

  return (
    <div className="min-h-screen flex flex-col bg-[#f5f5f7] dark:bg-[#1d1d1f]">
      <Header
        connectionState={network.connectionState}
        source={network.source}
        routerIp={gatewayIp}
        routerLabel={
          network.routerInfo?.ssid ||
          network.wifiSettings?.bands.find((b) => b.ssid)?.ssid ||
          network.routerInfo?.model
        }
        countdown={network.countdown}
        refreshInterval={network.refreshInterval}
        autoRefreshPaused={network.autoRefreshPaused}
        alertsEnabled={network.alertsEnabled}
        isScanning={network.isScanning}
        theme={theme}
        onScanNow={() => void network.scanDevices(true)}
        onChangeInterval={network.setRefreshInterval}
        onTogglePause={network.toggleAutoRefreshPaused}
        onToggleAlerts={() => void network.setAlertsEnabled(!network.alertsEnabled)}
        onToggleTheme={() => setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'))}
        onOpenSettings={() => openSettings('router')}
      />

      <main className="flex-1 w-full px-4 sm:px-6 lg:px-8 xl:px-10 2xl:px-12 py-6 sm:py-8 space-y-6">
        {network.lockoutCooldownSec > 0 && (
          <div className="apple-card border-[#0066cc]/30 dark:border-[#2997ff]/30 px-5 py-3 text-[13px] text-[#1d1d1f] dark:text-white flex items-center justify-between gap-3">
            <span>Router login lockout active — automatic login paused.</span>
            <span className="font-mono tabular-nums font-semibold text-[#0066cc] dark:text-[#2997ff] shrink-0">
              {network.lockoutCooldownSec}s
            </span>
          </div>
        )}

        <KpiCards
          total={network.kpis.total}
          online={network.kpis.online}
          blocked={network.kpis.blocked}
          band5={network.kpis.band5}
          band24={network.kpis.band24}
          lan={network.kpis.lan}
          unknownBand={network.kpis.unknownBand}
          source={network.source}
          lastScan={network.lastScan}
          isLoading={isInitialLoading}
          isScanning={network.isScanning}
        />

        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          <div className="xl:col-span-8 2xl:col-span-9 min-w-0">
            <DeviceTable
              devices={network.devices}
              offlineDevices={network.offlineDevices}
              activeBlocklist={network.activeBlocklist}
              schedules={network.schedules}
              activities={network.activities}
              source={network.source}
              arpMethod={network.arpMethod}
              authStatus={network.authStatus}
              backendOnline={network.backendOnline}
              hasCompletedFirstScan={network.hasCompletedFirstScan}
              isScanning={network.isScanning}
              lastScan={network.lastScan}
              error={network.error}
              routerMessage={network.routerMessage}
              warnings={network.warnings}
              actionPendingMac={network.actionPendingMac}
              searchInputRef={searchInputRef}
              onUpdateNickname={network.updateNickname}
              onToggleTrusted={(mac, trusted) => void network.toggleTrusted(mac, trusted)}
              onToggleBlock={(device, action) => void network.toggleDeviceAccess(device, action)}
              onBulkAction={(macs, action) => void network.bulkToggleAccess(macs, action)}
              onDeleteSchedule={(id) => void network.deleteSchedule(id)}
              onClearActivities={() => void network.clearActivities()}
              onExportActivities={handleExportActivities}
              onOpenDetails={(device) => setSelectedMac(device.mac)}
              onExportCsv={handleExportCsv}
              onOpenSettings={() => openSettings('router')}
              onRetryScan={() => void network.scanDevices(true)}
              onNotify={network.pushToast}
            />
          </div>

          <aside className="xl:col-span-4 2xl:col-span-3 space-y-6 min-w-0">
            <ActivityLog
              activities={network.activities}
              isLoading={isInitialLoading}
              onClear={() => void network.clearActivities()}
            />
            <RouterStatusCard
              routerInfo={network.routerInfo}
              wifiSettings={network.wifiSettings}
              wifiLoading={network.wifiSettingsLoading}
              authStatus={network.authStatus}
              health={network.health}
              source={network.source}
              arpMethod={network.arpMethod}
              scraperMethod={network.scraperMethod}
              isLoading={isInitialLoading && !network.health}
              isScanning={network.isScanning}
              onOpenSettings={() => openSettings('router')}
              onOpenWifiSettings={() => openSettings('wifi')}
              onRefreshWifi={() => void network.fetchWifiSettings().catch(() => undefined)}
              onNotify={network.pushToast}
            />
            <NetworkTrendChart points={network.metricsHistory} />
          </aside>
        </div>
      </main>

      {/* Apple DESIGN.md parchment footer (fine-print 12px) */}
      <footer className="w-full bg-[#f5f5f7] dark:bg-[#252527] border-t border-[#e0e0e0] dark:border-white/[0.08] px-4 sm:px-6 lg:px-8 xl:px-10 2xl:px-12 py-6 text-[12px] leading-none tracking-[-0.12px] text-[#7a7a7a] dark:text-[#cccccc]/75 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <span>Real-time local network telemetry only. No mock devices.</span>
        <span className="font-mono tabular-nums">/api → 127.0.0.1:5000</span>
      </footer>

      <SettingsModal
        isOpen={settingsOpen}
        initialTab={settingsTab}
        config={network.publicConfig}
        alertsEnabled={network.alertsEnabled}
        pinEnabled={network.pinEnabled}
        onClose={() => setSettingsOpen(false)}
        onSave={network.saveConfig}
        onFetchWifiSettings={network.fetchWifiSettings}
        onUpdateWifiSettings={network.updateWifiSettings}
        onToggleAlerts={(enabled) => void network.setAlertsEnabled(enabled)}
        onExportBackup={() => void network.exportBackup()}
        onImportBackup={(file) => void network.importBackup(file)}
        onUpdatePin={network.updatePin}
        onRebootRouter={network.rebootRouter}
      />

      <DeviceDetailsModal
        device={selectedDevice}
        routerInfo={network.routerInfo}
        wifiSettings={network.wifiSettings}
        detectedForms={
          selectedDevice
            ? network.detectedFormsByMac[selectedDevice.mac.toUpperCase()]
            : undefined
        }
        isPending={selectedDevice ? network.actionPendingMac === selectedDevice.mac : false}
        onClose={() => setSelectedMac(null)}
        onUpdateNickname={network.updateNickname}
        onToggleTrusted={(mac, trusted) => void network.toggleTrusted(mac, trusted)}
        onToggleBlock={(device, action) => void network.toggleDeviceAccess(device, action)}
        onPingDevice={network.pingDevice}
        onFetchHistory={network.fetchDeviceHistory}
        onTimedPause={(device, min) => void network.createTimedPause(device, min)}
        onCreateDailySchedule={(device, start, end) =>
          void network.createDailySchedule(device, start, end)
        }
        onNotify={network.pushToast}
      />

      <ToastContainer toasts={network.toasts} onDismiss={network.dismissToast} />
    </div>
  );
}

export default App;
