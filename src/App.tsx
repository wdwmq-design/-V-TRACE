import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Calculator,
  Car,
  ChevronDown,
  Cpu,
  GitBranch,
  Layers,
  Menu,
  Minus,
  Radio,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Square,
  X,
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

interface NavTabConfig {
  id: WorkbenchTabId;
  label: string;
  shortLabel: string;
  subtitle: string;
  icon: React.ComponentType<{ className?: string }>;
}

const NAV_TABS: NavTabConfig[] = [
  {
    id: 'digital-twin-hil',
    label: '1. Digital Twin & Live HIL',
    shortLabel: 'Digital Twin & Live HIL',
    subtitle: 'CAD/Thermal + ESP32 IMU + Oracle',
    icon: Activity,
  },
  {
    id: 'hsi-sentinel',
    label: '2. HSI-Sentinel Lab',
    shortLabel: 'HSI-Sentinel Lab',
    subtitle: 'HW vs. FW Math Checker',
    icon: Calculator,
  },
  {
    id: 'vartrace-dna',
    label: '3. VarTrace-XIL DNA',
    shortLabel: 'VarTrace-XIL DNA',
    subtitle: '150% Variant Delta Graph',
    icon: GitBranch,
  },
  {
    id: 'safety-gates-roi',
    label: '4. Safety Gates & ROI',
    shortLabel: 'Safety Gates & ROI',
    subtitle: 'TCL1 Firewall & INR ROI',
    icon: ShieldCheck,
  },
];

type TrueHilPillMode = 'ESP32_LIVE' | 'SIMULATED_MODE' | 'HIL_DISCONNECTED';

const HIL_PILL_STYLES: Record<
  TrueHilPillMode,
  { label: string; dotClass: string; pillClass: string; hint: string }
> = {
  ESP32_LIVE: {
    label: 'ESP32 LIVE (115200 Baud)',
    dotClass: 'bg-[#34C77B] animate-pulse shadow-[0_0_8px_#34C77B]',
    pillClass: 'border-[#34B87A]/50 bg-[#14281F] text-[#7BE5B1]',
    hint: 'Web Serial connected and actively receiving ESP32 IMU JSON packets',
  },
  SIMULATED_MODE: {
    label: 'SIMULATED MODE',
    dotClass: 'bg-[#38D2E8]',
    pillClass: 'border-[#38D2E8]/45 bg-[#10242C] text-[#7BE7F7]',
    hint: 'Using synthetic SIL/HIL telemetry — click to toggle Simulated Mode',
  },
  HIL_DISCONNECTED: {
    label: 'HIL DISCONNECTED',
    dotClass: 'bg-[#6F808D]',
    pillClass: 'border-[#2D3842] bg-[#161C22] text-[#97A6B2]',
    hint: 'Hardware idle — connect ESP32 via Web Serial or click to enable Simulated Mode',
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

  const esp32 = useEsp32Serial({
    nominalV: selectedProfile.voltageRail.nominalV,
    onConnected: () => {
      setSimMode(false);
    },
  });

  const handleProfileChange = (nextId: VehicleProfileId) => {
    setSelectedProfileId(nextId);
    setProfileMenuOpen(false);
    const nextProfile =
      VEHICLE_PROFILES.find((p) => p.id === nextId) ?? VEHICLE_PROFILES[0];
    setSimTelemetry((prev) => ({
      ...prev,
      vbat: nextProfile.voltageRail.nominalV,
    }));
  };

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
      ? 'SIMULATED_MODE'
      : 'HIL_DISCONNECTED';

  const pillStyle = HIL_PILL_STYLES[pillMode];

  const hilStatus: HilHardwareStatus = esp32.isLive
    ? 'ONLINE_STREAMING'
    : 'SIMULATED_SIL';

  const activeTelemetry: TelemetryPacket =
    esp32.isLive && esp32.latestPacket ? esp32.latestPacket : simTelemetry;

  const activeEcuCount = selectedProfile.ecus.filter((e) => e.active).length;

  const handleStatusPillClick = () => {
    if (esp32.isLive) {
      setActiveTab('digital-twin-hil');
      return;
    }
    setSimMode((prev) => !prev);
  };

  const hilContextValue = useMemo(
    () => ({ esp32, simMode, setSimMode }),
    [esp32, simMode],
  );

  return (
    <HilStatusContext.Provider value={hilContextValue}>
      <div className="flex min-h-screen flex-col bg-[#0A0E11] text-[#DCE4EA] lg:h-screen lg:overflow-hidden">
        {/* ================================================================== */}
        {/*  TOP STUDIO CHROME — Row 1: Application Menu Bar + Window Controls */}
        {/* ================================================================== */}
        <header className="z-30 shrink-0 select-none bg-[#12161A]">
          <div className="flex h-[28px] items-center justify-between border-b border-[#1D252C] px-2.5 text-[11px]">
            <div className="flex items-center gap-3">
              {/* Signature Cyan I/O Studio Mark */}
              <div className="flex items-center gap-1.5 pr-1">
                <span
                  className="font-mono-telemetry text-[14px] font-black tracking-tighter text-[#38D2E8]"
                  style={{ textShadow: '0 0 12px rgba(56, 210, 232, 0.55)' }}
                >
                  I/O
                </span>
                <span className="hidden text-[10px] font-semibold tracking-wider text-[#6D7D89] sm:inline">
                  V-TRACK
                </span>
              </div>

              {/* CAD IDE Menu Items */}
              <nav
                className="hidden items-center gap-0.5 text-[11px] text-[#8E9CA7] md:flex"
                aria-label="Workbench menu"
              >
                <button
                  type="button"
                  onClick={() => setActiveTab('digital-twin-hil')}
                  className="rounded-[2px] px-2 py-0.5 transition hover:bg-[#1E262E] hover:text-[#E6EFF5]"
                >
                  File
                </button>
                <button
                  type="button"
                  onClick={() => setLeftDockOpen((v) => !v)}
                  className="rounded-[2px] px-2 py-0.5 transition hover:bg-[#1E262E] hover:text-[#E6EFF5]"
                >
                  View
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('hsi-sentinel')}
                  className="rounded-[2px] px-2 py-0.5 transition hover:bg-[#1E262E] hover:text-[#E6EFF5]"
                >
                  HSI-Sentinel
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('vartrace-dna')}
                  className="rounded-[2px] px-2 py-0.5 transition hover:bg-[#1E262E] hover:text-[#E6EFF5]"
                >
                  VarTrace-XIL
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('safety-gates-roi')}
                  className="rounded-[2px] px-2 py-0.5 transition hover:bg-[#1E262E] hover:text-[#E6EFF5]"
                >
                  Compliance
                </button>
                <span className="ml-2 hidden font-mono-telemetry text-[10px] text-[#5B6975] xl:inline">
                  Accolade Electronics · Pune ADAS &amp; Cockpit Workbench · ISO 26262 TCL1
                </span>
              </nav>
            </div>

            {/* Right: True HIL Status Pill + Subtle Studio Window Controls */}
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleStatusPillClick}
                title={pillStyle.hint}
                className={`inline-flex items-center gap-1.5 rounded-[2px] border px-2 py-0.5 font-mono-telemetry text-[10px] font-medium transition hover:brightness-110 ${pillStyle.pillClass}`}
              >
                <span className={`h-1.5 w-1.5 rounded-full ${pillStyle.dotClass}`} />
                <Radio className="h-3 w-3" />
                <span>{pillStyle.label}</span>
              </button>

              <div className="hidden items-center gap-1 pl-1 text-[#606E79] sm:flex">
                <span className="flex h-5 w-5 items-center justify-center rounded-[2px] hover:bg-[#1F272E] hover:text-[#C5D1DA]">
                  <Minus className="h-3 w-3" />
                </span>
                <span className="flex h-5 w-5 items-center justify-center rounded-[2px] hover:bg-[#1F272E] hover:text-[#C5D1DA]">
                  <Square className="h-2.5 w-2.5" />
                </span>
                <span className="flex h-5 w-5 items-center justify-center rounded-[2px] hover:bg-[#1F272E] hover:text-[#C5D1DA]">
                  <X className="h-3 w-3" />
                </span>
              </div>
            </div>
          </div>

          {/* ================================================================== */}
          {/*  TOP STUDIO CHROME — Row 2: Horizontal Workbench Tabs + Target     */}
          {/* ================================================================== */}
          <div className="flex min-h-[32px] flex-wrap items-center justify-between gap-2 border-b border-[#1F272E] bg-[#0C1013] px-2.5">
            <div
              className="flex items-stretch gap-0.5 overflow-x-auto"
              role="tablist"
              aria-label="Validation Modules"
            >
              {NAV_TABS.map((tab) => {
                const Icon = tab.icon;
                const isActive = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    onClick={() => setActiveTab(tab.id)}
                    title={`${tab.label} — ${tab.subtitle}`}
                    className={`relative flex h-[32px] shrink-0 items-center gap-1.5 px-3 text-[11px] font-medium transition-colors ${
                      isActive
                        ? 'bg-[#171E24] text-[#F1F6FA]'
                        : 'text-[#8997A3] hover:bg-[#13191E] hover:text-[#D7E1E8]'
                    }`}
                  >
                    <Icon
                      className={`h-3.5 w-3.5 ${
                        isActive ? 'text-[#38D2E8]' : 'text-[#64737F]'
                      }`}
                    />
                    <span>{tab.shortLabel}</span>
                    {isActive && (
                      <span
                        className="pointer-events-none absolute inset-x-0 bottom-0 h-[2px] bg-[#38D2E8]"
                        style={{ boxShadow: '0 0 8px rgba(56, 210, 232, 0.85)' }}
                      />
                    )}
                  </button>
                );
              })}
            </div>

            {/* Right Global Vehicle Target Selector & Live Rail Readout */}
            <div className="flex items-center gap-2 py-1">
              <div className="hidden items-center gap-2.5 font-mono-telemetry text-[10px] text-[#7D8C98] xl:flex">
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
                {esp32.status === 'connected' && (
                  <>
                    <span className="text-[#2B353E]">|</span>
                    <span className="text-[#7BE5B1]">
                      RX {esp32.packetsReceived} ({esp32.hz.toFixed(0)}Hz)
                    </span>
                  </>
                )}
              </div>

              {/* Clean Custom Studio Dropdown (zero native double-arrow) */}
              <div ref={profileMenuRef} className="relative">
                <button
                  type="button"
                  aria-label="Global Vehicle Profile"
                  aria-expanded={profileMenuOpen}
                  onClick={() => setProfileMenuOpen((v) => !v)}
                  className="inline-flex h-[24px] items-center gap-1.5 rounded-[2px] border border-[#27313A] bg-[#11161A] px-2 text-[11px] font-medium text-[#DCE4EA] transition hover:border-[#3A4A57] focus:border-[#38D2E8]"
                >
                  <Car className="h-3.5 w-3.5 shrink-0 text-[#38D2E8]" />
                  <span className="max-w-[175px] truncate">{selectedProfile.label}</span>
                  <ChevronDown className="h-3 w-3 shrink-0 text-[#7D8C98]" />
                </button>

                {profileMenuOpen && (
                  <div className="absolute right-0 top-[27px] z-50 w-56 rounded-[2px] border border-[#2A3640] bg-[#11161A] py-1 shadow-[0_12px_28px_rgba(0,0,0,0.75)]">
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
            </div>
          </div>
        </header>

        {/* ================================================================== */}
        {/*  STUDIO BODY — 44px Left Activity Rail + Active Workbench Viewport */}
        {/* ================================================================== */}
        <div className="flex min-h-0 flex-1 overflow-hidden">
          {/* Far-Left Vertical Icon Rail (exact match to video) */}
          <aside
            className="hidden w-[44px] shrink-0 flex-col items-center justify-between border-r border-[#1F272E] bg-[#0E1216] py-2 lg:flex"
            aria-label="Studio Activity Rail"
          >
            <div className="flex flex-col items-center gap-1.5">
              <button
                type="button"
                onClick={() => setLeftDockOpen((v) => !v)}
                title={leftDockOpen ? 'Collapse Left Dock' : 'Expand Left Dock'}
                className={`flex h-[32px] w-[32px] items-center justify-center rounded-[2px] border transition ${
                  leftDockOpen && activeTab === 'digital-twin-hil'
                    ? 'border-[#2B3741] bg-[#171E24] text-[#DCE4EA]'
                    : 'border-transparent text-[#6E7D8A] hover:bg-[#161D23] hover:text-[#DCE4EA]'
                }`}
              >
                <Menu className="h-4 w-4" />
              </button>

              <div className="my-0.5 h-px w-6 bg-[#1F272E]" />

              {NAV_TABS.map((tab) => {
                const Icon = tab.icon;
                const isActive = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveTab(tab.id)}
                    title={`${tab.label} — ${tab.subtitle}`}
                    className={`flex h-[32px] w-[32px] items-center justify-center rounded-[2px] border transition ${
                      isActive
                        ? 'border-[#38D2E8]/85 bg-[#12262F] text-[#38D2E8] shadow-[0_0_12px_rgba(56,210,232,0.22)]'
                        : 'border-transparent text-[#6D7C88] hover:border-[#26313A] hover:bg-[#151C22] hover:text-[#D6E0E8]'
                    }`}
                  >
                    <Icon className="h-4 w-4" />
                  </button>
                );
              })}

              <div className="my-0.5 h-px w-6 bg-[#1F272E]" />

              <button
                type="button"
                onClick={() => {
                  const idx = VEHICLE_PROFILES.findIndex(
                    (p) => p.id === selectedProfileId,
                  );
                  const next =
                    VEHICLE_PROFILES[(idx + 1) % VEHICLE_PROFILES.length];
                  handleProfileChange(next.id);
                }}
                title={`Switch Vehicle Profile (${selectedProfile.shortName})`}
                className="flex h-[32px] w-[32px] items-center justify-center rounded-[2px] border border-transparent text-[#6D7C88] transition hover:border-[#26313A] hover:bg-[#151C22] hover:text-[#38D2E8]"
              >
                <Layers className="h-4 w-4" />
              </button>
            </div>

            <div className="flex flex-col items-center gap-1.5 text-[#5D6B76]">
              <button
                type="button"
                onClick={handleStatusPillClick}
                title={pillStyle.hint}
                className="flex h-[30px] w-[30px] items-center justify-center rounded-[2px] transition hover:bg-[#161D23] hover:text-[#DCE4EA]"
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('safety-gates-roi')}
                title="Safety Gates & Audit Settings"
                className="flex h-[30px] w-[30px] items-center justify-center rounded-[2px] transition hover:bg-[#161D23] hover:text-[#DCE4EA]"
              >
                <Settings className="h-3.5 w-3.5" />
              </button>
            </div>
          </aside>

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
                <HSISentinelLab profile={selectedProfile} />
              </div>
            )}
            {activeTab === 'vartrace-dna' && (
              <div className="h-full overflow-y-auto bg-[#0A0E11] p-3 lg:p-4">
                <VarTraceDNA profile={selectedProfile} />
              </div>
            )}
            {activeTab === 'safety-gates-roi' && (
              <div className="h-full overflow-y-auto bg-[#0A0E11] p-3 lg:p-4">
                <SafetyGatesROI profile={selectedProfile} />
              </div>
            )}
          </main>
        </div>

        {/* ================================================================== */}
        {/*  BOTTOM STUDIO STATUS BAR (matching video footer bar)              */}
        {/* ================================================================== */}
        <footer className="flex h-[24px] shrink-0 select-none items-center justify-between border-t border-[#1F272E] bg-[#090D10] px-3 font-mono-telemetry text-[10px] text-[#6B7A86]">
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
              <span>{esp32.isLive ? 'ESP32' : simMode ? 'SIL/SIM' : 'IDLE'}</span>
            </span>
            <span className="text-[#95A4B0]">{clockText}</span>
          </div>
        </footer>
      </div>
    </HilStatusContext.Provider>
  );
}

export default App;
