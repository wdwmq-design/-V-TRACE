import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Calculator,
  Car,
  ChevronDown,
  Cpu,
  GitBranch,
  Layers,
  Menu,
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
import {
  HilStatusContext,
  useEsp32Serial,
} from './hooks/useEsp32Serial';
import { DigitalTwinHIL } from './modules/DigitalTwinHIL';
import { HSISentinelLab } from './modules/HSISentinelLab';
import { SafetyGatesROI } from './modules/SafetyGatesROI';
import { VarTraceDNA } from './modules/VarTraceDNA';

const MemoHSISentinelLab = React.memo(HSISentinelLab);
const MemoVarTraceDNA = React.memo(VarTraceDNA);
const MemoSafetyGatesROI = React.memo(SafetyGatesROI);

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
    subtitle: 'CAD/Thermal + ESP32 IMU + Oracle',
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

type TrueHilPillMode = 'ESP32_LIVE' | 'SIMULATED_HIL_MODE' | 'HIL_DISCONNECTED';

const HIL_PILL_STYLES: Record<
  TrueHilPillMode,
  { label: string; dotClass: string; pillClass: string; hint: string }
> = {
  ESP32_LIVE: {
    label: 'ESP32 LIVE (115200 Baud)',
    dotClass: 'bg-[#34C77B] animate-pulse shadow-[0_0_8px_#34C77B]',
    pillClass: 'border-[#34B87A]/60 bg-[#13291F] text-[#7BE5B1]',
    hint: 'Web Serial connected and actively receiving ESP32 IMU JSON packets',
  },
  SIMULATED_HIL_MODE: {
    label: 'SIMULATED HIL MODE',
    dotClass: 'bg-[#3B82F6] shadow-[0_0_6px_#3B82F6]',
    pillClass: 'border-[#3B82F6]/55 bg-[#102038] text-[#93C5FD]',
    hint: 'Synthetic SIL/HIL telemetry active — click to toggle Simulated HIL Mode',
  },
  HIL_DISCONNECTED: {
    label: 'HIL DISCONNECTED',
    dotClass: 'bg-[#64748B]',
    pillClass: 'border-[#334155] bg-[#161C22] text-[#94A3B8]',
    hint: 'Hardware idle — connect ESP32 via Web Serial or click to enable Simulated HIL Mode',
  },
};

export function App() {
  const [activeTab, setActiveTab] = useState<WorkbenchTabId>('digital-twin-hil');
  const [selectedProfileId, setSelectedProfileId] =
    useState<VehicleProfileId>('tata-suv');
  const [simMode, setSimMode] = useState<boolean>(true);
  const [simTelemetry, setSimTelemetry] = useState<TelemetryPacket>(
    DEFAULT_TELEMETRY_PACKET,
  );
  const [leftDockOpen, setLeftDockOpen] = useState<boolean>(true);
  const [sidebarSlot, setSidebarSlot] = useState<HTMLDivElement | null>(null);
  const [profileMenuOpen, setProfileMenuOpen] = useState<boolean>(false);
  const profileMenuRef = useRef<HTMLDivElement | null>(null);
  const [clockText, setClockText] = useState<string>(() => {
    const d = new Date();
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  });

  const selectedProfile = useMemo(
    () =>
      VEHICLE_PROFILES.find((p) => p.id === selectedProfileId) ??
      VEHICLE_PROFILES[0],
    [selectedProfileId],
  );

  const disableSimOnLive = useCallback(() => {
    setSimMode(false);
  }, []);

  const esp32 = useEsp32Serial({
    nominalV: selectedProfile.voltageRail.nominalV,
    onConnected: disableSimOnLive,
  });

  // Guarantee Simulated Hardware Mode turns OFF whenever live ESP32 packets stream
  useEffect(() => {
    if (esp32.isLive && simMode) {
      setSimMode(false);
    }
  }, [esp32.isLive, simMode]);

  const handleProfileChange = useCallback((nextId: VehicleProfileId) => {
    setSelectedProfileId(nextId);
    setProfileMenuOpen(false);
    const nextProfile =
      VEHICLE_PROFILES.find((p) => p.id === nextId) ?? VEHICLE_PROFILES[0];
    setSimTelemetry((prev) => ({
      ...prev,
      vbat: nextProfile.voltageRail.nominalV,
    }));
  }, []);

  useEffect(() => {
    if (!profileMenuOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (profileMenuRef.current && !profileMenuRef.current.contains(e.target as Node)) {
        setProfileMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [profileMenuOpen]);

  useEffect(() => {
    if (!simMode || esp32.isLive) return;

    const timer = window.setInterval(() => {
      const now = Date.now();
      const phase = now / 900;
      setSimTelemetry({
        ax: Number((Math.sin(phase) * 0.04).toFixed(3)),
        ay: Number((Math.cos(phase * 0.7) * 0.03).toFixed(3)),
        az: Number((0.996 + Math.sin(phase * 1.3) * 0.004).toFixed(3)),
        pitch: Number((Math.sin(phase) * 1.4).toFixed(2)),
        roll: Number((Math.cos(phase * 0.8) * 1.1).toFixed(2)),
        vib: Number(
          (0.012 + Math.abs(Math.sin(phase * 2.1)) * 0.018).toFixed(3),
        ),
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
  }, [simMode, esp32.isLive, selectedProfile.voltageRail.nominalV]);

  useEffect(() => {
    const id = window.setInterval(() => {
      const d = new Date();
      setClockText(
        `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`,
      );
    }, 15_000);
    return () => window.clearInterval(id);
  }, []);

  const pillMode: TrueHilPillMode = esp32.isLive
    ? 'ESP32_LIVE'
    : simMode
      ? 'SIMULATED_HIL_MODE'
      : 'HIL_DISCONNECTED';

  const pillStyle = HIL_PILL_STYLES[pillMode];

  const hilStatus: HilHardwareStatus = esp32.isLive
    ? 'ONLINE_STREAMING'
    : 'SIMULATED_SIL';

  const activeTelemetry: TelemetryPacket =
    esp32.isLive && esp32.latestPacket ? esp32.latestPacket : simTelemetry;

  const activeEcuCount = selectedProfile.ecus.filter((e) => e.active).length;

  const handleStatusPillClick = useCallback(() => {
    if (esp32.isLive) {
      setActiveTab('digital-twin-hil');
      return;
    }
    setSimMode((prev) => !prev);
  }, [esp32.isLive]);

  const hilContextValue = useMemo(
    () => ({ esp32, simMode, setSimMode, sidebarSlot }),
    [esp32, simMode, sidebarSlot],
  );

  return (
    <HilStatusContext.Provider value={hilContextValue}>
      <div className="flex min-h-screen flex-col bg-[#0A0E11] text-[#DCE4EA] lg:h-screen lg:overflow-hidden">
        {/* ================================================================== */}
        {/*  TOP STUDIO HEADER BAR — Compact 36px Chrome + True HIL Status Pill */}
        {/* ================================================================== */}
        <header className="z-30 shrink-0 select-none border-b border-[#1F272E] bg-[#101519]">
          <div className="flex h-[36px] items-center justify-between gap-2 px-2.5 text-[11px]">
            <div className="flex min-w-0 items-center gap-2.5">
              <button
                type="button"
                onClick={() => setLeftDockOpen((v) => !v)}
                title={leftDockOpen ? 'Collapse Left Sidebar' : 'Expand Left Sidebar'}
                className="flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-[2px] border border-[#242F38] bg-[#151C22] text-[#9BAAB6] transition hover:border-[#38D2E8]/60 hover:text-white"
              >
                <Menu className="h-3.5 w-3.5" />
              </button>

              {/* Signature Cyan I/O Studio Mark */}
              <div className="flex shrink-0 items-center gap-1.5">
                <span
                  className="font-mono-telemetry text-[14px] font-black tracking-tighter text-[#38D2E8]"
                  style={{ textShadow: '0 0 12px rgba(56, 210, 232, 0.55)' }}
                >
                  I/O
                </span>
                <span className="font-semibold tracking-wider text-[#DCE4EA]">
                  V-TRACK
                </span>
              </div>

              <span className="hidden truncate font-mono-telemetry text-[10px] text-[#697987] xl:inline">
                Accolade Electronics · Pune ADAS &amp; Cockpit Validation Workbench · ISO 26262 TCL1
              </span>
            </div>

            {/* Mobile horizontal tab fallback (< lg) */}
            <div className="flex items-center gap-1 overflow-x-auto lg:hidden">
              {NAV_TABS.map((tab, idx) => {
                const isActive = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveTab(tab.id)}
                    className={`shrink-0 rounded-[2px] border px-2 py-0.5 text-[10px] font-medium ${
                      isActive
                        ? 'border-[#38D2E8] bg-[#142831] text-white'
                        : 'border-[#222B33] bg-[#0D1216] text-[#8E9CA7]'
                    }`}
                  >
                    {idx + 1}
                  </button>
                );
              })}
            </div>

            {/* Right: Target Vehicle Rail + Dropdown + True Hardware Status Pill */}
            <div className="flex shrink-0 items-center gap-2">
              <div className="hidden items-center gap-2 font-mono-telemetry text-[10px] text-[#7D8C98] xl:flex">
                <span>
                  RAIL{' '}
                  <strong className="font-semibold text-[#34B87A]">
                    {selectedProfile.voltageRail.nominalV.toFixed(1)}V
                  </strong>
                </span>
                <span className="text-[#2B353E]">|</span>
                <span>
                  ECUs{' '}
                  <strong className="font-semibold text-[#38D2E8]">
                    {activeEcuCount}/{selectedProfile.ecus.length}
                  </strong>
                </span>
                <span className="text-[#2B353E]">|</span>
                <span>
                  VBAT{' '}
                  <strong className="font-semibold text-[#DCE4EA]">
                    {esp32.isLive || simMode
                      ? `${activeTelemetry.vbat.toFixed(2)}V`
                      : '—'}
                  </strong>
                </span>
              </div>

              {/* Global Vehicle Target Selector */}
              <div ref={profileMenuRef} className="relative">
                <button
                  type="button"
                  aria-label="Global Vehicle Profile"
                  aria-expanded={profileMenuOpen}
                  onClick={() => setProfileMenuOpen((v) => !v)}
                  className="inline-flex h-[25px] items-center gap-1.5 rounded-[2px] border border-[#27313A] bg-[#0E1317] px-2 text-[11px] font-medium text-[#DCE4EA] transition hover:border-[#3A4A57] focus:border-[#38D2E8]"
                >
                  <Car className="h-3.5 w-3.5 shrink-0 text-[#38D2E8]" />
                  <span className="max-w-[165px] truncate">{selectedProfile.label}</span>
                  <ChevronDown className="h-3 w-3 shrink-0 text-[#7D8C98]" />
                </button>

                {profileMenuOpen && (
                  <div className="absolute right-0 top-[28px] z-50 w-56 rounded-[2px] border border-[#2A3640] bg-[#11161A] py-1 shadow-[0_12px_28px_rgba(0,0,0,0.75)]">
                    {VEHICLE_PROFILES.map((p) => {
                      const active = p.id === selectedProfileId;
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => handleProfileChange(p.id)}
                          className={`flex w-full items-center justify-between px-2.5 py-1.5 text-left text-[11px] transition ${
                            active
                              ? 'border-l-2 border-l-[#38D2E8] bg-[#18262E] text-white'
                              : 'border-l-2 border-l-transparent text-[#A8B7C2] hover:bg-[#192128] hover:text-white'
                          }`}
                        >
                          <span className="truncate">{p.label}</span>
                          <span className="ml-2 font-mono-telemetry text-[9px] text-[#6E7F8C]">
                            {p.voltageRail.nominalV}V
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* TRUE HARDWARE STATUS BADGE */}
              <button
                type="button"
                onClick={handleStatusPillClick}
                title={pillStyle.hint}
                className={`inline-flex h-[25px] items-center gap-1.5 rounded-[2px] border px-2.5 font-mono-telemetry text-[10px] font-semibold transition hover:brightness-110 ${pillStyle.pillClass}`}
              >
                <span className={`h-2 w-2 rounded-full ${pillStyle.dotClass}`} />
                <Radio className="h-3 w-3" />
                <span>{pillStyle.label}</span>
              </button>
            </div>
          </div>
        </header>

        {/* ================================================================== */}
        {/*  STUDIO BODY — Pinned Left Sidebar + Active Workbench Viewport     */}
        {/* ================================================================== */}
        <div className="flex min-h-0 flex-1 overflow-hidden">
          {leftDockOpen && (
            <aside
              className="hidden shrink-0 flex-col border-r border-[#1F272E] bg-[#0F1418] lg:flex lg:w-[280px] xl:w-[296px]"
              aria-label="Workbench Navigation & Software Hierarchy"
            >
              {/* PERMANENTLY PINNED 4 MAIN TABS (shrink-0 — zero vertical scroll) */}
              <nav
                className="shrink-0 border-b border-[#1F272E] bg-[#0C1014] p-2"
                aria-label="Primary Validation Tabs"
              >
                <div className="mb-1.5 flex items-center justify-between px-1 font-mono-telemetry text-[9px] font-semibold uppercase tracking-wider text-[#647582]">
                  <span>Validation Modules</span>
                  <span className="text-[#38D2E8]">4 STAGES</span>
                </div>
                <div className="space-y-1">
                  {NAV_TABS.map((tab) => {
                    const Icon = tab.icon;
                    const isActive = activeTab === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setActiveTab(tab.id)}
                        title={tab.subtitle}
                        className={`flex w-full items-center gap-2 rounded-[2px] border px-2.5 py-1.5 text-left transition ${
                          isActive
                            ? 'border-[#38D2E8]/80 bg-[#142731] text-white shadow-[inset_2px_0_0_#38D2E8]'
                            : 'border-transparent bg-[#12181E]/70 text-[#96A5B1] hover:border-[#25313B] hover:bg-[#171F26] hover:text-[#E8F1F6]'
                        }`}
                      >
                        <Icon
                          className={`h-3.5 w-3.5 shrink-0 ${
                            isActive ? 'text-[#38D2E8]' : 'text-[#687885]'
                          }`}
                        />
                        <span className="min-w-0 flex-1 text-[11.5px] font-semibold leading-tight">
                          {tab.label}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </nav>

              {/* Tab 1 Portal Slot: Vehicle Variants + Software Branch Hierarchy */}
              <div
                ref={setSidebarSlot}
                className={
                  activeTab === 'digital-twin-hil'
                    ? 'flex min-h-0 flex-1 flex-col overflow-hidden'
                    : 'hidden'
                }
              />

              {/* Tabs 2–4 Contextual Target Summary (below pinned 4 tabs) */}
              {activeTab !== 'digital-twin-hil' && (
                <div className="flex min-h-0 flex-1 flex-col justify-between overflow-y-auto p-2.5">
                  <div className="space-y-2.5">
                    <div className="rounded-[2px] border border-[#1F2830] bg-[#12181E] p-2.5">
                      <div className="flex items-center justify-between font-mono-telemetry text-[9px] uppercase tracking-wider text-[#687987]">
                        <span>Active Target Profile</span>
                        <Layers className="h-3 w-3 text-[#38D2E8]" />
                      </div>
                      <div className="mt-1 text-[12px] font-semibold text-[#EDF5FA]">
                        {selectedProfile.label}
                      </div>
                      <div className="mt-0.5 text-[10px] text-[#8595A2]">
                        {selectedProfile.architecture}
                      </div>
                      <div className="mt-2 grid grid-cols-2 gap-1.5 font-mono-telemetry text-[9.5px]">
                        <div className="rounded-[2px] border border-[#1D262E] bg-[#0B0F13] px-2 py-1">
                          <div className="text-[#647582]">NOMINAL</div>
                          <div className="font-semibold text-[#34C77B]">
                            {selectedProfile.voltageRail.nominalV.toFixed(1)} V
                          </div>
                        </div>
                        <div className="rounded-[2px] border border-[#1D262E] bg-[#0B0F13] px-2 py-1">
                          <div className="text-[#647582]">CRANK FLOOR</div>
                          <div className="font-semibold text-[#E8A233]">
                            {selectedProfile.voltageRail.crankDipV.toFixed(1)} V
                          </div>
                        </div>
                      </div>
                    </div>

                    <div className="space-y-1">
                      <div className="px-0.5 font-mono-telemetry text-[9px] uppercase tracking-wider text-[#647582]">
                        Switch Vehicle Platform
                      </div>
                      {VEHICLE_PROFILES.map((p) => {
                        const active = p.id === selectedProfileId;
                        return (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() => handleProfileChange(p.id)}
                            className={`flex w-full items-center justify-between rounded-[2px] border px-2.5 py-1.5 text-left text-[11px] transition ${
                              active
                                ? 'border-[#38D2E8]/60 bg-[#15252E] text-white'
                                : 'border-[#1D252D] bg-[#11161B] text-[#8E9CA7] hover:border-[#2C3945] hover:text-[#DCE4EA]'
                            }`}
                          >
                            <span>{p.shortName}</span>
                            <span className="font-mono-telemetry text-[9.5px] text-[#6E7F8C]">
                              {p.voltageRail.nominalV}V
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="rounded-[2px] border border-[#1E262E] bg-[#0C1014] px-2.5 py-2 font-mono-telemetry text-[9.5px] text-[#758694]">
                    <div className="flex items-center justify-between">
                      <span>HIL LINK</span>
                      <span className="font-semibold text-[#DCE4EA]">{pillStyle.label}</span>
                    </div>
                  </div>
                </div>
              )}
            </aside>
          )}

          {/* Main Content Viewport */}
          <main className="min-w-0 flex-1 overflow-y-auto lg:overflow-hidden">
            {activeTab === 'digital-twin-hil' && (
              <DigitalTwinHIL
                profile={selectedProfile}
                hilStatus={hilStatus}
                telemetry={activeTelemetry}
                esp32={esp32}
                simMode={simMode}
                onSimModeChange={setSimMode}
                onProfileChange={handleProfileChange}
                onNavigateTab={setActiveTab}
                leftDockOpen={leftDockOpen}
              />
            )}
            {activeTab === 'hsi-sentinel' && (
              <div className="h-full overflow-y-auto bg-[#0A0E11] p-3 lg:p-4">
                <MemoHSISentinelLab profile={selectedProfile} />
              </div>
            )}
            {activeTab === 'vartrace-dna' && (
              <div className="h-full overflow-y-auto bg-[#0A0E11] p-3 lg:p-4">
                <MemoVarTraceDNA profile={selectedProfile} />
              </div>
            )}
            {activeTab === 'safety-gates-roi' && (
              <div className="h-full overflow-y-auto bg-[#0A0E11] p-3 lg:p-4">
                <MemoSafetyGatesROI profile={selectedProfile} />
              </div>
            )}
          </main>
        </div>

        {/* ================================================================== */}
        {/*  BOTTOM STUDIO STATUS BAR (22px compact)                           */}
        {/* ================================================================== */}
        <footer className="flex h-[22px] shrink-0 select-none items-center justify-between border-t border-[#1F272E] bg-[#090D10] px-3 font-mono-telemetry text-[10px] text-[#6B7A86]">
          <div className="flex items-center gap-3 truncate">
            <span className="text-[#8E9EA9]">Project: V-TRACK</span>
            <span className="text-[#27323B]">|</span>
            <span className="truncate">
              Target: <span className="text-[#C7D3DC]">{selectedProfile.shortName}</span>
            </span>
            <span className="hidden text-[#27323B] md:inline">|</span>
            <span className="hidden truncate md:inline">{selectedProfile.hilRigPort}</span>
            <span className="hidden text-[#27323B] xl:inline">|</span>
            <span className="hidden truncate xl:inline">
              {selectedProfile.voltageRail.isoStandard}
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-2.5">
            <span className="hidden items-center gap-1 sm:inline-flex">
              <Cpu className="h-3 w-3 text-[#38D2E8]" />
              <span>TCL1</span>
            </span>
            <span className="hidden items-center gap-1 sm:inline-flex">
              <span className={`h-1.5 w-1.5 rounded-full ${pillStyle.dotClass}`} />
              <span>{pillStyle.label}</span>
            </span>
            <span className="text-[#95A4B0]">{clockText}</span>
          </div>
        </footer>
      </div>
    </HilStatusContext.Provider>
  );
}

export default App;
