import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Calculator,
  Car,
  ChevronDown,
  Cpu,
  GitBranch,
  Radio,
  ShieldCheck,
} from 'lucide-react';
import {
  DEFAULT_TELEMETRY_PACKET,
  VEHICLE_PROFILES,
  type HilHardwareStatus,
  type TelemetryPacket,
  type VehicleProfileId,
  type WorkbenchTabId,
} from './data/accoladeData';
import { DigitalTwinHIL } from './modules/DigitalTwinHIL';
import { HSISentinelLab } from './modules/HSISentinelLab';
import { SafetyGatesROI } from './modules/SafetyGatesROI';
import { VarTraceDNA } from './modules/VarTraceDNA';

interface NavTabConfig {
  id: WorkbenchTabId;
  label: string;
  subtitle: string;
  icon: React.ComponentType<{ className?: string }>;
}

const NAV_TABS: NavTabConfig[] = [
  {
    id: 'digital-twin-hil',
    label: '1. Digital Twin & Live HIL',
    subtitle: 'CAD/Thermal + ESP/IMU + Oracle',
    icon: Activity,
  },
  {
    id: 'hsi-sentinel',
    label: '2. HSI-Sentinel Lab',
    subtitle: 'HW vs. FW Math Checker',
    icon: Calculator,
  },
  {
    id: 'vartrace-dna',
    label: '3. VarTrace-XIL DNA',
    subtitle: '150% Variant Delta Graph',
    icon: GitBranch,
  },
  {
    id: 'safety-gates-roi',
    label: '4. Safety Gates & ROI',
    subtitle: 'TCL1 Firewall & INR ROI',
    icon: ShieldCheck,
  },
];

const HIL_STATUS_STYLES: Record<
  HilHardwareStatus,
  { label: string; dotClass: string; pillClass: string }
> = {
  ONLINE_STREAMING: {
    label: 'HIL Hardware Status: ONLINE (115200 Baud)',
    dotClass: 'bg-[#10B981] animate-pulse',
    pillClass: 'border-[#10B981]/40 bg-[#10B981]/10 text-[#10B981]',
  },
  SIMULATED_SIL: {
    label: 'HIL Hardware Status: SIL Twin Mode',
    dotClass: 'bg-[#06B6D4]',
    pillClass: 'border-[#06B6D4]/40 bg-[#06B6D4]/10 text-[#06B6D4]',
  },
  FAULT_LOCKOUT: {
    label: 'HIL Hardware Status: FAULT LOCKOUT',
    dotClass: 'bg-[#EF4444]',
    pillClass: 'border-[#EF4444]/40 bg-[#EF4444]/10 text-[#EF4444]',
  },
};

export function App() {
  const [activeTab, setActiveTab] = useState<WorkbenchTabId>('digital-twin-hil');
  const [selectedProfileId, setSelectedProfileId] =
    useState<VehicleProfileId>('tata-suv');
  const [hilStatus, setHilStatus] =
    useState<HilHardwareStatus>('ONLINE_STREAMING');
  const [telemetry, setTelemetry] = useState<TelemetryPacket>(
    DEFAULT_TELEMETRY_PACKET,
  );

  const selectedProfile = useMemo(
    () =>
      VEHICLE_PROFILES.find((p) => p.id === selectedProfileId) ??
      VEHICLE_PROFILES[0],
    [selectedProfileId],
  );

  const handleProfileChange = (nextId: VehicleProfileId) => {
    setSelectedProfileId(nextId);
    const nextProfile =
      VEHICLE_PROFILES.find((p) => p.id === nextId) ?? VEHICLE_PROFILES[0];
    setTelemetry((prev) => ({
      ...prev,
      vbat: nextProfile.voltageRail.nominalV,
    }));
  };

  useEffect(() => {
    if (hilStatus === 'FAULT_LOCKOUT') return;

    const timer = window.setInterval(() => {
      const now = Date.now();
      const phase = now / 900;
      setTelemetry({
        ax: Number((Math.sin(phase) * 0.04).toFixed(3)),
        ay: Number((Math.cos(phase * 0.7) * 0.03).toFixed(3)),
        az: Number((0.996 + Math.sin(phase * 1.3) * 0.004).toFixed(3)),
        pitch: Number((Math.sin(phase) * 1.4).toFixed(2)),
        roll: Number((Math.cos(phase * 0.8) * 1.1).toFixed(2)),
        vib: Number((0.012 + Math.abs(Math.sin(phase * 2.1)) * 0.018).toFixed(3)),
        vbat: Number(
          (
            selectedProfile.voltageRail.nominalV +
            Math.sin(phase * 0.5) * 0.08
          ).toFixed(2),
        ),
        ts: now % 1_000_000,
      });
    }, 500);

    return () => window.clearInterval(timer);
  }, [hilStatus, selectedProfile.voltageRail.nominalV]);

  const cycleHilStatus = () => {
    setHilStatus((prev) =>
      prev === 'ONLINE_STREAMING'
        ? 'SIMULATED_SIL'
        : prev === 'SIMULATED_SIL'
          ? 'FAULT_LOCKOUT'
          : 'ONLINE_STREAMING',
    );
  };

  const statusStyle = HIL_STATUS_STYLES[hilStatus];
  const activeEcuCount = selectedProfile.ecus.filter((e) => e.active).length;

  return (
    <div className="flex min-h-screen flex-col bg-[#0B0F17] text-slate-100">
      {/* Top Header Bar */}
      <header className="sticky top-0 z-30 border-b border-[#1F2937] bg-[#0B0F17]/95 backdrop-blur">
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 lg:px-6">
          {/* Branding */}
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-cyan-500/30 bg-cyan-500/10 text-[#06B6D4]">
              <Cpu className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-sm font-semibold tracking-tight text-slate-100 sm:text-base">
                Accolade Electronics{' '}
                <span className="text-slate-500">|</span>{' '}
                <span className="text-[#06B6D4]">
                  HSI-Sentinel + VarTrace-XIL
                </span>
              </h1>
              <p className="text-[11px] text-slate-400">
                Pune ADAS &amp; Cockpit Validation Workbench • ISO 26262 TCL1
              </p>
            </div>
          </div>

          {/* Global Vehicle Profile Selector + HIL Status Pill */}
          <div className="flex flex-wrap items-center gap-3">
            <div className="relative flex items-center">
              <Car className="pointer-events-none absolute left-3 h-4 w-4 text-[#06B6D4]" />
              <select
                aria-label="Global Vehicle Profile"
                value={selectedProfileId}
                onChange={(e) =>
                  handleProfileChange(e.target.value as VehicleProfileId)
                }
                className="appearance-none rounded-lg border border-[#1F2937] bg-[#111827] py-1.5 pl-9 pr-8 text-xs font-medium text-slate-100 outline-none transition hover:border-slate-600 focus:border-[#06B6D4]"
              >
                {VEHICLE_PROFILES.map((profile) => (
                  <option key={profile.id} value={profile.id}>
                    {profile.label}
                  </option>
                ))}
              </select>
              <ChevronDown className="pointer-events-none absolute right-2.5 h-3.5 w-3.5 text-slate-400" />
            </div>

            <button
              type="button"
              onClick={cycleHilStatus}
              title="Click to cycle HIL Hardware Status"
              className={`inline-flex items-center gap-2 rounded-full border px-3 py-1.5 font-mono-telemetry text-[11px] font-medium transition hover:brightness-110 ${statusStyle.pillClass}`}
            >
              <span className={`h-2 w-2 rounded-full ${statusStyle.dotClass}`} />
              <Radio className="h-3.5 w-3.5" />
              <span>{statusStyle.label}</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Workspace: Left Sidebar + Active Module */}
      <div className="flex flex-1 flex-col lg:flex-row">
        {/* Left Navigation Sidebar */}
        <aside className="w-full shrink-0 border-b border-[#1F2937] bg-[#111827]/60 p-3 lg:w-72 lg:border-b-0 lg:border-r">
          <div className="mb-2 px-2 text-[10px] font-semibold uppercase tracking-widest text-slate-500">
            Validation Modules
          </div>
          <nav className="grid grid-cols-1 gap-1.5 sm:grid-cols-2 lg:grid-cols-1">
            {NAV_TABS.map((tab) => {
              const Icon = tab.icon;
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`flex w-full items-start gap-3 rounded-xl border px-3 py-2.5 text-left transition ${
                    isActive
                      ? 'border-[#06B6D4]/50 bg-[#06B6D4]/10 text-slate-100 shadow-sm'
                      : 'border-transparent bg-transparent text-slate-400 hover:border-[#1F2937] hover:bg-[#111827] hover:text-slate-200'
                  }`}
                >
                  <Icon
                    className={`mt-0.5 h-4 w-4 shrink-0 ${
                      isActive ? 'text-[#06B6D4]' : 'text-slate-500'
                    }`}
                  />
                  <div className="min-w-0">
                    <div className="truncate text-xs font-semibold">
                      {tab.label}
                    </div>
                    <div className="truncate text-[11px] text-slate-400">
                      {tab.subtitle}
                    </div>
                  </div>
                </button>
              );
            })}
          </nav>

          {/* Compact Vehicle Profile Telemetry Summary */}
          <div className="mt-4 rounded-xl border border-[#1F2937] bg-[#0B0F17] p-3">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
              Active Target Profile
            </div>
            <div className="mt-1 text-xs font-semibold text-slate-100">
              {selectedProfile.shortName}
            </div>
            <div className="mt-2 space-y-1 font-mono-telemetry text-[11px] text-slate-400">
              <div className="flex justify-between">
                <span>Nominal Rail</span>
                <span className="text-[#10B981]">
                  {selectedProfile.voltageRail.nominalV} V
                </span>
              </div>
              <div className="flex justify-between">
                <span>Active ECUs</span>
                <span className="text-[#06B6D4]">
                  {activeEcuCount} / {selectedProfile.ecus.length}
                </span>
              </div>
              <div className="flex justify-between">
                <span>Live VBAT</span>
                <span className="text-slate-200">
                  {telemetry.vbat.toFixed(2)} V
                </span>
              </div>
            </div>
          </div>
        </aside>

        {/* Main Content Viewport */}
        <main className="flex-1 overflow-y-auto p-4 lg:p-6">
          {activeTab === 'digital-twin-hil' && (
            <DigitalTwinHIL
              profile={selectedProfile}
              hilStatus={hilStatus}
              telemetry={telemetry}
            />
          )}
          {activeTab === 'hsi-sentinel' && (
            <HSISentinelLab profile={selectedProfile} />
          )}
          {activeTab === 'vartrace-dna' && (
            <VarTraceDNA profile={selectedProfile} />
          )}
          {activeTab === 'safety-gates-roi' && (
            <SafetyGatesROI profile={selectedProfile} />
          )}
        </main>
      </div>
    </div>
  );
}

export default App;
