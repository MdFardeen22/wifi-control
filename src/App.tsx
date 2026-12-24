import { useEffect, useRef, useState } from 'react';
import { DeviceDetailsModal } from './components/DeviceDetailsModal';
import { DeviceTable } from './components/DeviceTable';
import { Header } from './components/Header';
import { NetworkOverview } from './components/NetworkOverview';
import { PinLockScreen } from './components/PinLockScreen';
import { SettingsModal } from './components/SettingsModal';
import { ToastContainer } from './components/ToastContainer';
import { useNetworkData } from './hooks/useNetworkData';
import type { ActivityEvent, NetworkDevice } from './types/network';
import { exportActivitiesToCsv, exportDevicesToCsv } from './utils/exportCsv';

export function App() {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<'router' | 'wifi' | 'dns' | 'system'>('router');
  const [selectedMac, setSelectedMac] = useState<string | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const openSettings = (tab: 'router' | 'wifi' | 'dns' | 'system' = 'router') => {
    setSettingsTab(tab);
    setSettingsOpen(true);
  };

  const network = useNetworkData();

  useEffect(() => {
    const root = document.documentElement;
    if (network.theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [network.theme]);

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
    <div className="min-h-[100dvh] flex flex-col bg-[#f5f5f7] dark:bg-[#1d1d1f]">
      <Header
        connectionState={network.connectionState}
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
        theme={network.theme}
        onScanNow={() => void network.scanDevices(true)}
        onChangeInterval={network.setRefreshInterval}
        onTogglePause={network.toggleAutoRefreshPaused}
        onToggleAlerts={() => void network.setAlertsEnabled(!network.alertsEnabled)}
        onToggleTheme={network.toggleTheme}
        onOpenSettings={() => openSettings('router')}
      />

      <main className="flex-1 w-full max-w-[1920px] mx-auto px-3 sm:px-5 md:px-6 lg:px-8 xl:px-10 2xl:px-12 pt-4 sm:pt-6 pb-8 sm:pb-10 space-y-4 sm:space-y-5">
        {network.lockoutCooldownSec > 0 && (
          <div className="rounded-[12px] bg-[#0066cc]/[0.08] dark:bg-[#2997ff]/[0.12] px-4 py-2.5 text-[13px] text-[#1d1d1f] dark:text-white flex items-center justify-between gap-3">
            <span>Router login lockout active — automatic login paused.</span>
            <span className="font-mono tabular-nums font-semibold text-[#0066cc] dark:text-[#2997ff] shrink-0">
              {network.lockoutCooldownSec}s
            </span>
          </div>
        )}

        <NetworkOverview
          online={network.kpis.online}
          blocked={network.kpis.blocked}
          band5={network.kpis.band5}
          band24={network.kpis.band24}
          lan={network.kpis.lan}
          unknownBand={network.kpis.unknownBand}
          source={network.source}
          lastScan={network.lastScan}
          authStatus={network.authStatus}
          routerInfo={network.routerInfo}
          wifiSettings={network.wifiSettings}
          wifiLoading={network.wifiSettingsLoading}
          speedTest={network.speedTest}
          speedTesting={network.speedTesting}
          speedError={network.speedError}
          isLoading={isInitialLoading}
          onOpenSettings={() => openSettings('router')}
          onOpenWifiSettings={() => openSettings('wifi')}
          onRefreshWifi={() => void network.fetchWifiSettings().catch(() => undefined)}
          onRunSpeedTest={() => void network.runSpeedTest(true)}
          onNotify={network.pushToast}
        />

        <DeviceTable
          devices={network.devices}
          offlineDevices={network.offlineDevices}
          activeBlocklist={network.activeBlocklist}
          schedules={network.schedules}
          activities={network.activities}
          dnsConfig={network.dnsConfig}
          source={network.source}
          authStatus={network.authStatus}
          backendOnline={network.backendOnline}
          hasCompletedFirstScan={network.hasCompletedFirstScan}
          isScanning={network.isScanning}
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
          onFetchDnsQueries={network.fetchDnsQueries}
          onOpenDetails={(device) => setSelectedMac(device.mac)}
          onExportCsv={handleExportCsv}
          onOpenSettings={() => openSettings('router')}
          onOpenDnsSettings={() => openSettings('dns')}
          onRetryScan={() => void network.scanDevices(true)}
          onNotify={network.pushToast}
        />
      </main>

      <SettingsModal
        isOpen={settingsOpen}
        initialTab={settingsTab}
        config={network.publicConfig}
        dnsConfig={network.dnsConfig}
        alertsEnabled={network.alertsEnabled}
        pinEnabled={network.pinEnabled}
        onClose={() => setSettingsOpen(false)}
        onSave={network.saveConfig}
        onSaveDns={network.saveDnsConfig}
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
        dnsConfig={network.dnsConfig}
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
        onFetchDnsQueries={network.fetchDnsQueries}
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
