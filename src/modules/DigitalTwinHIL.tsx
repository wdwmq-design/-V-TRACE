import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import {
  Area,
  AreaChart,
  ReferenceLine,
  ResponsiveContainer,
  XAxis,
  YAxis,
} from 'recharts';
import {
  Activity,
  AlertTriangle,
  AudioWaveform,
  BatteryCharging,
  BatteryExclamationPoint,
  Camera,
  Car,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Compass,
  Cpu,
  Crosshair,
  ExternalLink,
  Eye,
  Filter,
  Folder,
  FolderOpen,
  Fuel,
  Gauge,
  Info,
  Lock,
  Maximize2,
  Minus,
  Monitor,
  Network,
  Play,
  Radio,
  RotateCcw,
  Satellite,
  Search,
  ShieldCheck,
  Snowflake,
  Thermometer,
  Tractor,
  TriangleExclamationPoint,
  Unplug,
  Usb,
  Zap,
  ZoomIn,
} from 'lucide-react';
import {
  VEHICLE_PROFILES,
  type EcuConfig,
  type HilHardwareStatus,
  type TelemetryPacket,
  type VehicleProfile,
  type VehicleProfileId,
  type WorkbenchTabId,
} from '../data/accoladeData';
import {
  useEsp32Serial,
  useHilStatus,
  type Esp32SerialState,
} from '../hooks/useEsp32Serial';

/* ========================================================================== */
/*  Types (unchanged domain logic)                                            */
/* ========================================================================== */

type IconType = React.ComponentType<{ className?: string; style?: React.CSSProperties }>;
type VehicleKind = 'suv' | 'tractor';
type ChangeTag = 'MODIFIED' | 'ADDED' | 'UNCHANGED';
type FaultId = 'ffi' | 'crank' | 'can' | 'dms';
type FaultState = Record<FaultId, boolean>;
type GroupId = 'adas' | 'cockpit' | 'power' | 'connectivity';
type LeafId =
  | 'dms'
  | 'camera'
  | 'cluster'
  | 'telltales'
  | 'battery'
  | 'fuel'
  | 'imu'
  | 'can';
type FocusKey = LeafId | `group:${GroupId}`;
type OracleChannel = 'A' | 'B' | 'C';
type TracePhase = 'idle' | OracleChannel | 'done';
type ZoneKind = 'safe' | 'lag' | 'hot';
type TelltaleState = 'off' | 'pending' | 'on' | 'late';
type VersionId = 'v1.0' | 'v1.2' | 'v2.0';
type CenterViewMode = 'cad' | 'cluster';

interface Point {
  x: number;
  y: number;
}

interface BranchLeaf {
  id: LeafId;
  code: string;
  label: string;
  tag: ChangeTag;
  icon: IconType;
  ecu: string;
  canId: string;
  asil: string;
  version: string;
  prevVersion: string;
  sha: string;
  signal: string;
  channel: OracleChannel;
  note: string;
  profileEcuId?: EcuConfig['id'];
}

interface BranchGroup {
  id: GroupId;
  label: string;
  icon: IconType;
  owner: string;
  repo: string;
  children: BranchLeaf[];
}

interface ThermalZone {
  x: number;
  y: number;
  r: number;
  base: ZoneKind;
  leaf?: LeafId;
  fault?: FaultId;
}

interface VehicleStageConfig {
  kind: VehicleKind;
  label: string;
  sub: string;
  profileId: VehicleProfile['id'];
  cadSrc: string;
  thermalSrc: string;
  gateway: Point;
  hotspots: Record<LeafId, Point>;
  zones: ThermalZone[];
  rollLimitDeg: number;
  speedMax: number;
  rpmMax: number;
  rpmRedline: number;
}

interface FaultDef {
  id: FaultId;
  label: string;
  shortLabel: string;
  effect: string;
  leaf: LeafId;
  icon: IconType;
}

interface TraceSegment {
  key: OracleChannel;
  label: string;
  ms10: number; // tenths of a millisecond — integer math keeps the verdict exact
  detail: string;
}

interface OracleTrace {
  key: string;
  segments: TraceSegment[];
  total10: number;
  pass: boolean;
  trigger: string;
  e2eCrc: number;
  aliveCounter: number;
  e2eOk: boolean;
  roiCrc: number;
  goldenCrc: number;
  roiMatch: boolean;
  replayHash: string;
  faultsLabel: string;
}

interface RunRecord {
  id: number;
  vehicle: VehicleKind;
  faultsLabel: string;
  total10: number;
  pass: boolean;
  replayHash: string;
}

interface HudFrame {
  speed: number;
  rpm: number;
  gear: string;
  pitch: number;
  roll: number;
  vbat: number;
  vib: number;
  ax: number;
  ay: number;
  az: number;
}

type LoopSource = 'serial' | 'sim' | 'backup' | 'stalled' | 'offline' | 'lockout';
type SerialStatus = 'idle' | 'connecting' | 'connected' | 'error';

interface LoopSample {
  i: number;
  vib: number;
  imu: number;
  pitch: number;
  roll: number;
  vbat: number;
}

interface LoopState {
  frame: HudFrame;
  source: LoopSource;
  seq: number;
  history: LoopSample[];
  hz: number;
  frames: number;
  badFrames: number;
}

/* ========================================================================== */
/*  Static configuration (unchanged logic & coordinates)                      */
/* ========================================================================== */

const VIEW_W = 1000;
const VIEW_H = 558;
const DEADLINE_MS10 = 1000; // 100.0 ms
const SLOW_MO = 20;
const SHAKE_ALERT_THRESHOLD = 2.0;
const TILT_HIGHLIGHT_DEG = 10;
const FAULT_ORDER: FaultId[] = ['ffi', 'crank', 'can', 'dms'];
const NO_FAULTS: FaultState = { ffi: false, crank: false, can: false, dms: false };

const BRANCH_TREE: BranchGroup[] = [
  {
    id: 'adas',
    label: 'ADAS',
    icon: Crosshair,
    owner: 'Pune Vision & Sensor Fusion Team',
    repo: 'accolade/adas-stack/main',
    children: [
      {
        id: 'dms',
        code: 'DMS',
        label: 'Edge-AI IR DMS',
        tag: 'MODIFIED',
        icon: Eye,
        ecu: 'DMS ECU · NPU 4 TOPS',
        canId: '0x2A1',
        asil: 'ASIL-B',
        version: 'v4.9.0',
        prevVersion: 'v4.8.2',
        sha: '9f84c2a1',
        signal: 'IR 940 nm @ 30 fps → PERCLOS / KSS',
        channel: 'A',
        note: 'KSS ≥ 7 micro-sleep classifier retrained with sun-glare augmentation.',
        profileEcuId: 'ecu-dms',
      },
      {
        id: 'camera',
        code: 'FCM',
        label: 'Front Camera',
        tag: 'ADDED',
        icon: Camera,
        ecu: 'FCM · 2 MP Mono (GMSL2)',
        canId: '0x2B4',
        asil: 'ASIL-B',
        version: 'v1.0.0',
        prevVersion: '—',
        sha: 'c41e7a90',
        signal: 'GMSL2 → LDW / FCW object list',
        channel: 'A',
        note: 'New forward camera node; adds FCW object stream to gateway.',
      },
    ],
  },
  {
    id: 'cockpit',
    label: 'Digital Cockpit',
    icon: Gauge,
    owner: 'HMI & Cluster Graphics Team',
    repo: 'accolade/cockpit-os/release-12',
    children: [
      {
        id: 'cluster',
        code: 'CLU',
        label: 'Android/Linux Cluster',
        tag: 'MODIFIED',
        icon: Monitor,
        ecu: 'Cockpit SoC · A55 + Mali GPU',
        canId: '0x310',
        asil: 'QM (+ ASIL-B island)',
        version: 'v12.1.0',
        prevVersion: 'v11.4.2',
        sha: '7c20b4f8',
        signal: 'Hypervisor: Android IVI ∥ Linux cluster',
        channel: 'C',
        note: 'Compositor moved to Vulkan; FFI isolation from Android IVI must hold.',
        profileEcuId: 'ecu-cockpit',
      },
      {
        id: 'telltales',
        code: 'TT',
        label: 'ASIL-B Telltales',
        tag: 'UNCHANGED',
        icon: ShieldCheck,
        ecu: 'Safety Island · Cortex-R52',
        canId: '0x2F1',
        asil: 'ASIL-B',
        version: 'v3.0.4',
        prevVersion: 'v3.0.4',
        sha: '1be09d33',
        signal: 'Pixel-ROI CRC32 readback',
        channel: 'C',
        note: 'Frozen safety element; regression-only via deterministic ROI CRC oracle.',
      },
    ],
  },
  {
    id: 'power',
    label: 'Power & Sensors',
    icon: Zap,
    owner: 'HSI & Low-Level BSW Team',
    repo: 'accolade/bsw-hsi/autosar-lite',
    children: [
      {
        id: 'battery',
        code: 'BAT',
        label: 'Battery Sense',
        tag: 'MODIFIED',
        icon: BatteryCharging,
        ecu: 'Central BCM · VBAT divider',
        canId: '0x100',
        asil: 'ASIL-B',
        version: 'v7.5.0',
        prevVersion: 'v7.4.1',
        sha: 'e14b88c0',
        signal: 'ADC2_CH0 VBAT_SENSE (÷5)',
        channel: 'B',
        note: 'Crank-dip supervisor threshold lowered to 6.5 V with 20 ms debounce.',
        profileEcuId: 'ecu-bcm',
      },
      {
        id: 'fuel',
        code: 'FUEL',
        label: 'Fuel Sender',
        tag: 'UNCHANGED',
        icon: Fuel,
        ecu: 'Resistive sender · BCM ADC',
        canId: '0x220',
        asil: 'QM',
        version: 'v1.8.1',
        prevVersion: 'v1.8.1',
        sha: '0b62f7a4',
        signal: 'ADC1_CH7 slosh-damped LUT',
        channel: 'B',
        note: 'No code delta; sender LUT checksum identical to v1.2.',
        profileEcuId: 'ecu-fuel',
      },
      {
        id: 'imu',
        code: 'IMU',
        label: 'IMU/Angle Sensor',
        tag: 'ADDED',
        icon: Compass,
        ecu: 'ESP32 + MPU6050 · 6-DOF',
        canId: '0x185',
        asil: 'ASIL-B',
        version: 'v3.1.2',
        prevVersion: '—',
        sha: '3d71e09b',
        signal: 'I2C1 @ 400 kHz → Kalman tilt / rollover',
        channel: 'A',
        note: 'New tilt & rollover Kalman filter; live-streamed via USB serial HIL.',
        profileEcuId: 'ecu-imu',
      },
    ],
  },
  {
    id: 'connectivity',
    label: 'Connectivity',
    icon: Radio,
    owner: 'Telematics & V2X Cloud Team',
    repo: 'accolade/ais-telematics/v4',
    children: [
      {
        id: 'can',
        code: 'TCU',
        label: 'CAN 0x2F1 / AIS-184',
        tag: 'MODIFIED',
        icon: Satellite,
        ecu: 'Central Gateway + AIS TCU',
        canId: '0x2F1',
        asil: 'ASIL-B',
        version: 'v4.0.1',
        prevVersion: 'v3.2.5',
        sha: '8c94a11d',
        signal: 'CAN-FD 0x2F1 · E2E Profile 01 (CRC8)',
        channel: 'B',
        note: 'Telltale request frame 0x2F1 now carries AIS-184 drowsiness event bits.',
        profileEcuId: 'ecu-telematics',
      },
    ],
  },
];

const ALL_LEAVES: BranchLeaf[] = BRANCH_TREE.flatMap((g) => g.children);
const LEAF_BY_ID = Object.fromEntries(ALL_LEAVES.map((l) => [l.id, l])) as Record<
  LeafId,
  BranchLeaf
>;

const FAULTS: FaultDef[] = [
  {
    id: 'ffi',
    label: 'Infotainment CPU/GPU Stress (FFI Test)',
    shortLabel: 'FFI CPU/GPU Stress (+18ms)',
    effect: 'stress-ng 100% CPU + GPU fill-rate flood on Android guest · Ch-C +18 ms',
    leaf: 'cluster',
    icon: Cpu,
  },
  {
    id: 'crank',
    label: 'Cold-Crank Voltage Dip (12V → 6.5V)',
    shortLabel: 'Cold-Crank Dip (12V → 6.5V)',
    effect: 'ISO 16750-2 starting profile on VBAT · Ch-B +8 ms / Ch-C +10 ms',
    leaf: 'battery',
    icon: Snowflake,
  },
  {
    id: 'can',
    label: 'CAN 0x2F1 Latency (+120ms)',
    shortLabel: 'CAN 0x2F1 Hold-Off (+120ms)',
    effect: 'Gateway Tx hold-off on telltale frame 0x2F1 · Ch-B +120 ms',
    leaf: 'can',
    icon: Network,
  },
  {
    id: 'dms',
    label: 'DMS Micro-Sleep (KSS ≥ 7) + Glare',
    shortLabel: 'DMS KSS ≥ 7 + Glare (+15ms)',
    effect: 'IR glare re-exposure + 3-frame KSS confirmation · Ch-A +15 ms',
    leaf: 'dms',
    icon: Eye,
  },
];

const STAGES: Record<VehicleKind, VehicleStageConfig> = {
  suv: {
    kind: 'suv',
    label: 'Tata SUV (12V)',
    sub: '12V Zonal CAN-FD · Passenger UV',
    profileId: 'tata-suv',
    cadSrc: '/assets/tata-car-cad.png',
    thermalSrc: '/assets/tata-car-thermal.png',
    gateway: { x: 256, y: 274 },
    hotspots: {
      dms: { x: 438, y: 142 },
      camera: { x: 184, y: 252 },
      cluster: { x: 392, y: 204 },
      telltales: { x: 368, y: 194 },
      battery: { x: 602, y: 360 },
      fuel: { x: 770, y: 312 },
      imu: { x: 705, y: 362 },
      can: { x: 758, y: 80 },
    },
    zones: [
      { x: 210, y: 268, r: 108, base: 'lag' },
      { x: 196, y: 262, r: 52, base: 'hot' },
      { x: 602, y: 360, r: 84, base: 'safe', leaf: 'battery', fault: 'crank' },
      { x: 392, y: 204, r: 68, base: 'lag', leaf: 'cluster', fault: 'ffi' },
      { x: 368, y: 194, r: 42, base: 'safe', leaf: 'telltales', fault: 'ffi' },
      { x: 438, y: 142, r: 52, base: 'lag', leaf: 'dms', fault: 'dms' },
      { x: 184, y: 252, r: 44, base: 'safe', leaf: 'camera' },
      { x: 256, y: 274, r: 62, base: 'safe', leaf: 'can', fault: 'can' },
      { x: 758, y: 92, r: 38, base: 'safe' },
      { x: 770, y: 312, r: 68, base: 'safe', leaf: 'fuel' },
      { x: 705, y: 362, r: 48, base: 'safe', leaf: 'imu' },
    ],
    rollLimitDeg: 20,
    speedMax: 180,
    rpmMax: 7000,
    rpmRedline: 6000,
  },
  tractor: {
    kind: 'tractor',
    label: 'Agri Tractor (Off-Road)',
    sub: '12V/24V Rugged J1939 · High Vibration',
    profileId: 'agri-tractor',
    cadSrc: '/assets/tractor-cad.png',
    thermalSrc: '/assets/tractor-thermal.png',
    gateway: { x: 528, y: 254 },
    hotspots: {
      dms: { x: 562, y: 112 },
      camera: { x: 834, y: 196 },
      cluster: { x: 510, y: 158 },
      telltales: { x: 492, y: 168 },
      battery: { x: 774, y: 274 },
      fuel: { x: 594, y: 356 },
      imu: { x: 324, y: 374 },
      can: { x: 288, y: 156 },
    },
    zones: [
      { x: 690, y: 252, r: 112, base: 'lag' },
      { x: 672, y: 184, r: 46, base: 'hot' },
      { x: 774, y: 274, r: 68, base: 'safe', leaf: 'battery', fault: 'crank' },
      { x: 510, y: 158, r: 64, base: 'lag', leaf: 'cluster', fault: 'ffi' },
      { x: 492, y: 168, r: 40, base: 'safe', leaf: 'telltales', fault: 'ffi' },
      { x: 562, y: 112, r: 46, base: 'lag', leaf: 'dms', fault: 'dms' },
      { x: 834, y: 196, r: 40, base: 'safe', leaf: 'camera' },
      { x: 528, y: 254, r: 60, base: 'safe', leaf: 'can', fault: 'can' },
      { x: 594, y: 356, r: 68, base: 'safe', leaf: 'fuel' },
      { x: 324, y: 374, r: 64, base: 'safe', leaf: 'imu' },
      { x: 288, y: 156, r: 40, base: 'safe' },
    ],
    rollLimitDeg: 12,
    speedMax: 40,
    rpmMax: 3000,
    rpmRedline: 2600,
  },
};

const VERSIONS: {
  id: VersionId;
  date: string;
  title: string;
  status: 'RELEASED' | 'IN VALIDATION';
  silPassed: number;
  silTotal: number;
  hilPassed: number;
  hilTotal: number;
  notes: string;
}[] = [
  {
    id: 'v1.0',
    date: '2026-02-10',
    title: 'SOP Baseline',
    status: 'RELEASED',
    silPassed: 1420,
    silTotal: 1420,
    hilPassed: 260,
    hilTotal: 260,
    notes: 'Cluster + ASIL-B telltales, battery sense, fuel sender, CAN 0x2F1.',
  },
  {
    id: 'v1.2',
    date: '2026-07-18',
    title: 'AIS-184 DMS Update',
    status: 'RELEASED',
    silPassed: 1688,
    silTotal: 1688,
    hilPassed: 298,
    hilTotal: 298,
    notes: 'IR DMS v4.8 for AIS-184, E2E Profile 01 on 0x2F1.',
  },
  {
    id: 'v2.0',
    date: '2026-12-05',
    title: 'Edge-AI DMS + FCM + IMU',
    status: 'IN VALIDATION',
    silPassed: 1912,
    silTotal: 2140,
    hilPassed: 214,
    hilTotal: 360,
    notes: 'DMS v4.9 glare model, new Front Camera, IMU rollover, Vulkan cluster.',
  },
];

/* Video-matched industrial studio color tokens for Change Tags */
const TAG_STYLE: Record<
  ChangeTag,
  { chip: string; barBg: string; barBorder: string; text: string; stroke: string; short: string }
> = {
  MODIFIED: {
    chip: 'border-[#E8A233]/45 bg-[#3B2E17]/80 text-[#F3C878]',
    barBg: 'bg-[#3B2E17]/85 hover:bg-[#49381C]',
    barBorder: '#E8A233',
    text: 'text-[#F6E2BE]',
    stroke: '#E8A233',
    short: 'MOD',
  },
  ADDED: {
    chip: 'border-[#34B87A]/45 bg-[#1B3327]/80 text-[#7CE5B2]',
    barBg: 'bg-[#1B3327]/85 hover:bg-[#224031]',
    barBorder: '#34B87A',
    text: 'text-[#D6F7E5]',
    stroke: '#34B87A',
    short: 'ADD',
  },
  UNCHANGED: {
    chip: 'border-[#5D6B76]/50 bg-[#222930]/80 text-[#9FB0BC]',
    barBg: 'bg-[#222930]/85 hover:bg-[#2A333C]',
    barBorder: '#7A8894',
    text: 'text-[#CAD4DC]',
    stroke: '#38D2E8',
    short: 'UNC',
  },
};

const CHANNEL_COLOR: Record<OracleChannel, string> = {
  A: '#38D2E8',
  B: '#E8A233',
  C: '#34B87A',
};

const ZONE_COLOR: Record<ZoneKind, string> = {
  safe: '#34B87A',
  lag: '#E8A233',
  hot: '#DC3C3C',
};

const PART_CODE: Record<LeafId, string> = {
  dms: 'AD-DMS-S-5-100',
  camera: 'AD-FCM-2M-102',
  cluster: 'E-Cockpit Cluster',
  telltales: 'ASIL-B Safety Island',
  battery: 'HB-Crank-B-B-100',
  fuel: 'FS-ADC1-CH7-LUT',
  imu: 'PB-GS-5-B-100',
  can: 'AT-TCU-16-5-100',
};

const THERMAL_PRESETS: { label: string; value: number; accent: string }[] = [
  { label: 'CAD', value: 0, accent: '#38D2E8' },
  { label: '50%', value: 50, accent: '#E8A233' },
  { label: 'Thermal', value: 100, accent: '#DC3C3C' },
];

const CORE_BUS_LINKS: [LeafId | 'gateway', LeafId | 'gateway'][] = [
  ['dms', 'cluster'],
  ['cluster', 'gateway'],
  ['gateway', 'battery'],
  ['battery', 'imu'],
  ['camera', 'gateway'],
  ['can', 'gateway'],
];

const QUICK_FOCUS_ITEMS: { key: LeafId; label: string }[] = [
  { key: 'dms', label: 'DMS Camera' },
  { key: 'cluster', label: 'E-Cockpit' },
  { key: 'battery', label: 'Battery Rail' },
  { key: 'imu', label: 'IMU Sensor' },
  { key: 'can', label: 'TCU / CAN' },
];

const SOURCE_META: Record<LoopSource, { label: string; cls: string; dot: string }> = {
  serial: { label: 'ESP32 115200', cls: 'border-[#34B87A]/45 bg-[#152920] text-[#7BE3B0]', dot: '#34B87A' },
  sim: { label: 'SIM HIL LIVE', cls: 'border-[#38D2E8]/45 bg-[#10242C] text-[#7BE7F7]', dot: '#38D2E8' },
  backup: { label: 'SIM BACKUP', cls: 'border-[#E8A233]/45 bg-[#2E2414] text-[#F2C777]', dot: '#E8A233' },
  stalled: { label: 'STALLED', cls: 'border-[#DC3C3C]/50 bg-[#2C1215] text-[#F88B8B]', dot: '#DC3C3C' },
  offline: { label: 'NO SIGNAL', cls: 'border-[#2D3842] bg-[#161C22] text-[#80909C]', dot: '#64748B' },
  lockout: { label: 'LOCKOUT', cls: 'border-[#DC3C3C]/50 bg-[#2C1215] text-[#F88B8B]', dot: '#DC3C3C' },
};

/* ========================================================================== */
/*  Pure helpers (100% deterministic — preserved with hwAlert support)        */
/* ========================================================================== */

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const fmt10 = (ms10: number) => (ms10 / 10).toFixed(1);
const hex = (v: number, digits: number) =>
  `0x${(v >>> 0).toString(16).toUpperCase().padStart(digits, '0')}`;

const fnv1a = (s: string): number => {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
};

const mulberry32 = (seed: number) => {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

/** CRC-8 SAE-J1850 (poly 0x1D, init 0xFF, xor-out 0xFF) — AUTOSAR E2E Profile 01. */
const crc8J1850 = (bytes: number[]): number => {
  let crc = 0xff;
  for (const b of bytes) {
    crc ^= b & 0xff;
    for (let i = 0; i < 8; i++) {
      crc = crc & 0x80 ? ((crc << 1) ^ 0x1d) & 0xff : (crc << 1) & 0xff;
    }
  }
  return crc ^ 0xff;
};

const CRC32_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

const crc32 = (bytes: Uint8Array): number => {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC32_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};

const buildTelltaleRoi = (lit: boolean): Uint8Array => {
  const px = new Uint8Array(256);
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      const dx = (x - 7.5) / 7.2;
      const dy = (y - 7.5) / 4.2;
      const e = dx * dx + dy * dy;
      const ring = e <= 1 && e >= 0.55;
      const pupil = (x - 7.5) ** 2 + (y - 7.5) ** 2 <= 4.5;
      px[y * 16 + x] = lit && (ring || pupil) ? 0xf5 : 0x12;
    }
  }
  return px;
};
const GOLDEN_ROI_CRC = crc32(buildTelltaleRoi(true));
const BLANK_ROI_CRC = crc32(buildTelltaleRoi(false));

const faultsLabelOf = (faults: FaultState, hwAlert: boolean) => {
  const active = FAULT_ORDER.filter((f) => faults[f]).map((f) => f.toUpperCase());
  if (hwAlert) active.unshift('ESP32-VIB/TILT');
  return active.length ? active.join(' + ') : 'NOMINAL';
};

const computeTrace = (
  vehicle: VehicleKind,
  faults: FaultState,
  hwAlert: boolean,
): OracleTrace => {
  const key = `${vehicle}|${FAULT_ORDER.map((f) => (faults[f] ? 1 : 0)).join('')}|${hwAlert ? 'HW1' : 'HW0'}`;
  const seed = fnv1a(key);
  const rnd = mulberry32(seed);
  const jitter10 = () => Math.floor(rnd() * 31) - 15; // ±1.5 ms

  const a10 =
    (vehicle === 'suv' ? 220 : 240) +
    (faults.dms ? 150 : 0) +
    (hwAlert ? 25 : 0) +
    jitter10();
  const b10 = 140 + (faults.can ? 1200 : 0) + (faults.crank ? 80 : 0) + jitter10();
  const c10 = 390 + (faults.ffi ? 180 : 0) + (faults.crank ? 100 : 0) + jitter10();
  const total10 = a10 + b10 + c10;

  const aliveCounter = seed & 0x0e;
  const telltaleBits =
    (faults.dms ? 0x01 : 0) |
    (faults.crank ? 0x02 : 0) |
    0x04 |
    (faults.ffi ? 0x08 : 0) |
    (hwAlert ? 0x10 : 0);
  const payload = [0x2f, 0x01, aliveCounter, telltaleBits, vehicle === 'suv' ? 0x3c : 0x0e, 0x00, 0x00];
  const e2eCrc = crc8J1850(payload);
  const e2eOk = b10 <= 500;

  const renderedInWindow = total10 <= DEADLINE_MS10;
  const roiCrc = renderedInWindow ? GOLDEN_ROI_CRC : BLANK_ROI_CRC;
  const roiMatch = roiCrc === GOLDEN_ROI_CRC;
  const pass = renderedInWindow && roiMatch;

  const trigger = hwAlert
    ? 'HIGH VIBRATION / TILT ALERT (ESP32 IMU 0x185)'
    : faults.dms
      ? 'DMS KSS 7.4 micro-sleep + glare'
      : vehicle === 'suv'
        ? 'IMU harsh-brake −0.62 g'
        : 'IMU side-slope 14.8° pre-warn';

  return {
    key,
    trigger,
    segments: [
      {
        key: 'A',
        label: hwAlert ? 'ESP32 IMU Shake/Tilt Trigger' : 'DMS/IMU Trigger',
        ms10: a10,
        detail: hwAlert
          ? 'Live ESP32 MPU6050 threshold exceeded → HIGH VIBRATION / TILT latch'
          : faults.dms
            ? 'IR 940 nm frame → glare re-expose → KSS ≥ 7 confirmed (3/3)'
            : `${trigger} → ASIL-B event latch`,
      },
      {
        key: 'B',
        label: 'CAN 0x2F1 + E2E CRC',
        ms10: b10,
        detail: `E2E P01 CRC8 ${hex(e2eCrc, 2)} · alive ${hex(aliveCounter, 1)}${
          faults.can ? ' · Tx hold-off +120 ms' : ''
        }${faults.crank ? ' · UV re-sync' : ''}${e2eOk ? '' : ' · E2E TIMEOUT'}`,
      },
      {
        key: 'C',
        label: 'Cluster Pixel-ROI/CRC Render',
        ms10: c10,
        detail: `ROI CRC32 ${hex(roiCrc, 8)} ${roiMatch ? '== golden' : `≠ golden ${hex(GOLDEN_ROI_CRC, 8)}`}${
          faults.ffi ? ' · GPU contention' : ''
        }`,
      },
    ],
    total10,
    pass,
    e2eCrc,
    aliveCounter,
    e2eOk,
    roiCrc,
    goldenCrc: GOLDEN_ROI_CRC,
    roiMatch,
    replayHash: hex(seed, 8),
    faultsLabel: faultsLabelOf(faults, hwAlert),
  };
};

const leavesForFocus = (focus: FocusKey): LeafId[] => {
  if (focus.startsWith('group:')) {
    const gid = focus.slice(6) as GroupId;
    return BRANCH_TREE.find((g) => g.id === gid)?.children.map((c) => c.id) ?? [];
  }
  return [focus as LeafId];
};

const zoneKindFor = (zone: ThermalZone, faults: FaultState): ZoneKind => {
  if (zone.fault && faults[zone.fault]) {
    return zone.leaf === 'telltales' ? 'lag' : 'hot';
  }
  return zone.base;
};

const curvedHarness = (from: Point, to: Point, arch = 0.28): string => {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const dist = Math.hypot(dx, dy);
  if (dist < 4) return `M ${from.x} ${from.y} L ${to.x} ${to.y}`;
  const midY = (from.y + to.y) / 2;
  const lift = clamp(dist * arch, 18, 92);
  const dir = midY > 300 ? 1 : -1;
  const c1x = from.x + dx * 0.34;
  const c1y = from.y + dy * 0.12 + dir * lift * 0.45;
  const c2x = from.x + dx * 0.68;
  const c2y = to.y - dy * 0.12 + dir * lift * 0.45;
  return `M ${from.x.toFixed(1)} ${from.y.toFixed(1)} C ${c1x.toFixed(1)} ${c1y.toFixed(1)}, ${c2x.toFixed(1)} ${c2y.toFixed(1)}, ${to.x.toFixed(1)} ${to.y.toFixed(1)}`;
};

const polar = (cx: number, cy: number, r: number, deg: number): [number, number] => {
  const a = ((deg - 90) * Math.PI) / 180;
  return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
};

const arcPath = (cx: number, cy: number, r: number, start: number, end: number) => {
  const [sx, sy] = polar(cx, cy, r, start);
  const [ex, ey] = polar(cx, cy, r, end);
  const large = end - start > 180 ? 1 : 0;
  return `M ${sx.toFixed(2)} ${sy.toFixed(2)} A ${r} ${r} 0 ${large} 1 ${ex.toFixed(2)} ${ey.toFixed(2)}`;
};

const crankProfileV = (nominal: number, elapsedMs: number): number => {
  const t = elapsedMs % 6000;
  if (t < 120) return nominal - (nominal - 6.5) * (t / 120);
  if (t < 1100) return 6.5 + Math.sin(t / 16) * 0.14;
  if (t < 1900) return 6.5 + (9.6 - 6.5) * ((t - 1100) / 800);
  if (t < 3200) return 9.6 + (nominal - 0.25 - 9.6) * ((t - 1900) / 1300);
  return Number.POSITIVE_INFINITY;
};

const driveTrain = (vehicle: VehicleKind, speed: number): { rpm: number; gear: string } => {
  if (vehicle === 'suv') {
    if (speed < 2) return { rpm: 780, gear: 'N' };
    const gears = [0, 18, 34, 52, 74, 98, 160];
    let g = 1;
    while (g < 6 && speed >= gears[g]) g++;
    const lo = gears[g - 1];
    const hi = gears[g];
    return { rpm: 1150 + ((speed - lo) / (hi - lo)) * 2300, gear: `D${g}` };
  }
  if (speed < 0.8) return { rpm: 950, gear: 'N' };
  return { rpm: Math.min(2550, 1050 + speed * 68), gear: speed < 10 ? 'L3' : 'H2' };
};

/* ========================================================================== */
/*  Vehicle CAD / Thermal Preloader (Instant Zero-Flash Switching)            */
/* ========================================================================== */

type AssetStatus = 'ok' | 'missing';

const PRELOAD_ASSET_URLS = [
  '/assets/tata-car-cad.png',
  '/assets/tata-car-thermal.png',
  '/assets/tractor-cad.png',
  '/assets/tractor-thermal.png',
] as const;

const PRELOADED_STATUS_CACHE: Record<string, AssetStatus> = {};
const PRELOADED_IMAGE_CACHE: HTMLImageElement[] = [];

function preloadVehicleAssets(onUpdate: (src: string, status: AssetStatus) => void): void {
  if (typeof window === 'undefined') return;
  for (const src of PRELOAD_ASSET_URLS) {
    if (PRELOADED_STATUS_CACHE[src]) {
      onUpdate(src, PRELOADED_STATUS_CACHE[src]);
      continue;
    }
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      PRELOADED_STATUS_CACHE[src] = 'ok';
      onUpdate(src, 'ok');
    };
    img.onerror = () => {
      PRELOADED_STATUS_CACHE[src] = 'missing';
      onUpdate(src, 'missing');
    };
    img.src = src;
    if (img.complete && img.naturalWidth > 0) {
      PRELOADED_STATUS_CACHE[src] = 'ok';
      onUpdate(src, 'ok');
    }
    PRELOADED_IMAGE_CACHE.push(img);
  }
}

/* ========================================================================== */
/*  Isolated 20 Hz Live ESP32 + Sim Fusion Hook & Context                     */
/* ========================================================================== */

function useLiveHilLoop(params: {
  vehicle: VehicleKind;
  nominalV: number;
  rollLimit: number;
  crankEpoch: number | null;
  crankOn: boolean;
  hilStatus: HilHardwareStatus;
  seed: TelemetryPacket;
  esp32?: Esp32SerialState;
  controlledSimMode?: boolean;
  onControlledSimModeChange?: React.Dispatch<React.SetStateAction<boolean>>;
  onHwAlertChange: (active: boolean) => void;
  onImuHotspotChange: (active: boolean) => void;
}) {
  const {
    vehicle,
    nominalV,
    rollLimit,
    crankEpoch,
    crankOn,
    hilStatus,
    seed,
    esp32: externalEsp32,
    controlledSimMode,
    onControlledSimModeChange,
    onHwAlertChange,
    onImuHotspotChange,
  } = params;
  const [localSimMode, setLocalSimMode] = useState(true);
  const simMode = controlledSimMode ?? localSimMode;
  const setSimMode = onControlledSimModeChange ?? setLocalSimMode;

  const fallbackEsp32 = useEsp32Serial({
    nominalV,
    onConnected: () => setSimMode(false),
  });
  const esp32 = externalEsp32 ?? fallbackEsp32;

  const [loop, setLoop] = useState<LoopState>(() => {
    const initHistory: LoopSample[] = Array.from({ length: 64 }, (_, i) => ({
      i: i - 64,
      vib: Number((0.024 + Math.abs(Math.sin(i * 0.65) * Math.cos(i * 0.27)) * 0.055).toFixed(4)),
      imu: Number(
        (
          Math.sin(i * 1.15) * 0.58 +
          Math.cos(i * 2.1) * 0.32 +
          Math.sin(i * 0.42) * 0.22
        ).toFixed(4),
      ),
      pitch: Number((Math.sin(i * 0.35) * 1.6).toFixed(2)),
      roll: Number((Math.cos(i * 0.45) * 1.4).toFixed(2)),
      vbat: nominalV,
    }));
    return {
      frame: {
        speed: 0,
        rpm: 780,
        gear: 'N',
        pitch: seed.pitch,
        roll: seed.roll,
        vbat: seed.vbat,
        vib: seed.vib,
        ax: seed.ax,
        ay: seed.ay,
        az: seed.az,
      },
      source: 'sim',
      seq: 0,
      history: initHistory,
      hz: 0,
      frames: 0,
      badFrames: 0,
    };
  });

  const serialSupported = esp32.supported;
  const serialStatus: SerialStatus =
    esp32.status === 'disconnected' ? 'idle' : esp32.status;
  const serialMsg = esp32.statusMessage;

  const simRef = useRef({ t: 0, speed: 0, spike: 0, axBias: 0, vehicle: vehicle as VehicleKind });
  const alertHoldUntilRef = useRef(0);
  const prevAlertRef = useRef(false);
  const prevImuHotspotRef = useRef(false);
  const onHwAlertRef = useRef(onHwAlertChange);
  const onImuHotspotRef = useRef(onImuHotspotChange);
  const inputsRef = useRef({
    vehicle,
    nominalV,
    rollLimit,
    crankEpoch,
    simMode,
    hilStatus,
    crankOn,
    esp32,
  });

  useEffect(() => {
    onHwAlertRef.current = onHwAlertChange;
    onImuHotspotRef.current = onImuHotspotChange;
    inputsRef.current = {
      vehicle,
      nominalV,
      rollLimit,
      crankEpoch,
      simMode,
      hilStatus,
      crankOn,
      esp32,
    };
  });

  // Automatically disable Simulated Hardware Mode the instant real ESP32 packets stream
  useEffect(() => {
    if (esp32.isLive && simMode) {
      setSimMode(false);
    }
  }, [esp32.isLive, simMode, setSimMode]);

  const connectSerial = useCallback(async () => {
    const ok = await esp32.connect();
    if (ok) setSimMode(false);
  }, [esp32, setSimMode]);

  const disconnectSerial = useCallback(async () => {
    await esp32.disconnect();
  }, [esp32]);

  // True 20 Hz (50 ms) hardware telemetry fusion loop isolated from static CAD/tree views
  useEffect(() => {
    const DT = 0.05;
    const id = window.setInterval(() => {
      const inp = inputsRef.current;
      const sim = simRef.current;
      const now = performance.now();
      const ext = inp.esp32;
      const portOpen = ext.status === 'connected';
      const serialFresh = ext.isLive && ext.latestPacket !== null;

      if (inp.hilStatus === 'FAULT_LOCKOUT') {
        setLoop((prev) => ({ ...prev, source: 'lockout' }));
        return;
      }

      if (sim.vehicle !== inp.vehicle) {
        sim.vehicle = inp.vehicle;
        sim.speed = inp.vehicle === 'suv' ? 40 : 8;
        sim.spike = 0;
      }

      let source: LoopSource;
      let raw: Omit<TelemetryPacket, 'ts'> | null = null;

      if (serialFresh && ext.latestPacket) {
        source = 'serial';
        raw = ext.latestPacket;
        sim.axBias += (raw.ax - sim.axBias) * 0.03;
        sim.speed = clamp((sim.speed + (raw.ax - sim.axBias) * 9.81 * DT * 3.6) * 0.996, 0, 250);
      } else if (inp.simMode) {
        source = portOpen ? 'backup' : 'sim';
        sim.t += DT;
        const t = sim.t;
        const suv = inp.vehicle === 'suv';
        const target = suv
          ? 62 + 30 * Math.sin(t / 11) + 9 * Math.sin(t / 3.7 + 1)
          : 14 + 5 * Math.sin(t / 9) + 2 * Math.sin(t / 2.3);
        const prevSpeed = sim.speed;
        sim.speed += (target - sim.speed) * 0.05;
        const axG = (sim.speed - prevSpeed) / 3.6 / DT / 9.81 + (Math.random() - 0.5) * (suv ? 0.02 : 0.06);
        if (Math.random() < (suv ? 0.01 : 0.025)) sim.spike = suv ? 0.12 + Math.random() * 0.08 : 0.25 + Math.random() * 0.2;
        sim.spike *= 0.72;
        const vib = suv
          ? 0.018 + 0.012 * Math.abs(Math.sin(t * 1.9)) + Math.random() * 0.012 + sim.spike
          : 0.07 + 0.05 * Math.abs(Math.sin(t * 2.7)) + Math.random() * 0.05 + sim.spike;
        const pitch = suv
          ? -axG * 6 + 1.6 * Math.sin(t / 13) + (Math.random() - 0.5) * 0.2
          : 6 * Math.sin(t / 10) + 2.2 * Math.sin(t / 3.3) + (Math.random() - 0.5) * 1.2;
        const roll = suv
          ? 1.4 * Math.sin(t / 5.1) + (Math.random() - 0.5) * 0.3
          : 7 * Math.sin(t / 7.3 + 0.5) + 4.5 * Math.sin(t / 2.9) + (Math.random() - 0.5) * 1.5;
        const pr = (pitch * Math.PI) / 180;
        const rr = (roll * Math.PI) / 180;
        raw = {
          ax: axG,
          ay: Math.sin(rr) + (Math.random() - 0.5) * vib,
          az: Math.cos(pr) * Math.cos(rr) + (Math.random() - 0.5) * vib * 2,
          pitch,
          roll,
          vib,
          vbat: inp.nominalV + 0.05 * Math.sin(t * 3) + (Math.random() - 0.5) * 0.04,
        };
      } else {
        source = portOpen ? 'stalled' : 'offline';
      }

      const activeHz = ext.hz;
      const activeFrames = ext.packetsReceived;

      if (!raw) {
        if (prevImuHotspotRef.current) {
          prevImuHotspotRef.current = false;
          onImuHotspotRef.current(false);
        }
        setLoop((prev) =>
          prev.source === source && prev.hz === activeHz && prev.frames === activeFrames
            ? prev
            : { ...prev, source, hz: activeHz, frames: activeFrames, badFrames: 0 },
        );
        return;
      }

      // Detect physical shake (vib > 2.0) or extreme rollover tilt on live ESP32
      const shakeTriggered = raw.vib > SHAKE_ALERT_THRESHOLD;
      const extremeTiltTriggered =
        source === 'serial' &&
        (Math.abs(raw.roll) > inp.rollLimit || Math.abs(raw.pitch) > 25);

      if (shakeTriggered || extremeTiltTriggered) {
        alertHoldUntilRef.current = now + 2400;
      }
      const alertActive = now < alertHoldUntilRef.current;
      if (alertActive !== prevAlertRef.current) {
        prevAlertRef.current = alertActive;
        onHwAlertRef.current(alertActive);
      }

      const imuHotspot =
        source === 'serial' &&
        (Math.abs(raw.pitch) >= TILT_HIGHLIGHT_DEG ||
          Math.abs(raw.roll) >= TILT_HIGHLIGHT_DEG ||
          raw.vib > SHAKE_ALERT_THRESHOLD);
      if (imuHotspot !== prevImuHotspotRef.current) {
        prevImuHotspotRef.current = imuHotspot;
        onImuHotspotRef.current(imuHotspot);
      }

      let vbat = raw.vbat;
      if (inp.crankOn && inp.crankEpoch !== null) {
        vbat = Math.min(vbat, crankProfileV(inp.nominalV, now - inp.crankEpoch));
      }
      const speed = sim.speed;
      const { rpm, gear } = driveTrain(inp.vehicle, speed);
      const frame: HudFrame = {
        speed,
        rpm: source === 'serial' ? rpm : rpm + (Math.random() - 0.5) * 28,
        gear,
        pitch: raw.pitch,
        roll: raw.roll,
        vbat,
        vib: raw.vib,
        ax: raw.ax,
        ay: raw.ay,
        az: raw.az,
      };
      const vibSample = Number(raw.vib.toFixed(4));
      const imuComposite =
        source === 'serial'
          ? Number(
              clamp(
                (raw.pitch / 30) * 0.65 + (raw.roll / 30) * 0.65 + raw.ax * 0.45,
                -1.2,
                1.2,
              ).toFixed(4),
            )
          : Number(
              (
                raw.ax * 4.5 +
                Math.sin(sim.t * 11.5) * 0.45 +
                Math.cos(sim.t * 21.0) * 0.26 +
                (raw.roll / 14) * 0.3
              ).toFixed(4),
            );
      setLoop((prev) => {
        const seq = prev.seq + 1;
        const history = prev.history.length >= 64 ? prev.history.slice(-63) : prev.history.slice();
        history.push({
          i: seq,
          vib: vibSample,
          imu: imuComposite,
          pitch: Number(raw.pitch.toFixed(2)),
          roll: Number(raw.roll.toFixed(2)),
          vbat: Number(vbat.toFixed(2)),
        });
        return { frame, source, seq, history, hz: activeHz, frames: activeFrames, badFrames: 0 };
      });
    }, 50);
    return () => window.clearInterval(id);
  }, []);

  return {
    loop,
    simMode,
    setSimMode,
    serialStatus,
    serialMsg,
    serialSupported,
    connectSerial,
    disconnectSerial,
    esp32,
  };
}

type LiveHilLoopValue = ReturnType<typeof useLiveHilLoop>;
const LiveHilLoopContext = createContext<LiveHilLoopValue | null>(null);

const useIsolatedHilLoop = (): LiveHilLoopValue => {
  const ctx = useContext(LiveHilLoopContext);
  if (!ctx) {
    throw new Error('useIsolatedHilLoop must be used inside LiveHilTelemetryBoundary');
  }
  return ctx;
};

/**
 * Isolates high-frequency 20 Hz telemetry updates inside a context provider so
 * static CAD viewport, branch tree, and oracle panels never re-render per packet.
 */
const LiveHilTelemetryBoundary: React.FC<{
  vehicle: VehicleKind;
  nominalV: number;
  rollLimit: number;
  crankEpoch: number | null;
  crankOn: boolean;
  hilStatus: HilHardwareStatus;
  seed: TelemetryPacket;
  esp32?: Esp32SerialState;
  controlledSimMode?: boolean;
  onControlledSimModeChange?: React.Dispatch<React.SetStateAction<boolean>>;
  onHwAlertChange: (active: boolean) => void;
  onImuHotspotChange: (active: boolean) => void;
  children: React.ReactNode;
}> = ({
  vehicle,
  nominalV,
  rollLimit,
  crankEpoch,
  crankOn,
  hilStatus,
  seed,
  esp32,
  controlledSimMode,
  onControlledSimModeChange,
  onHwAlertChange,
  onImuHotspotChange,
  children,
}) => {
  const hil = useLiveHilLoop({
    vehicle,
    nominalV,
    rollLimit,
    crankEpoch,
    crankOn,
    hilStatus,
    seed,
    esp32,
    controlledSimMode,
    onControlledSimModeChange,
    onHwAlertChange,
    onImuHotspotChange,
  });

  return <LiveHilLoopContext.Provider value={hil}>{children}</LiveHilLoopContext.Provider>;
};

/* ========================================================================== */
/*  TOP TAB 1 BAR — 2-Mode Toggle + Connect Button + 1-Line Live Serial Rx    */
/* ========================================================================== */

const LiveSerialRxToolbar: React.FC<{
  centerMode: CenterViewMode;
  onCenterModeChange: (m: CenterViewMode) => void;
}> = React.memo(({ centerMode, onCenterModeChange }) => {
  const {
    simMode,
    setSimMode,
    serialStatus,
    serialMsg,
    serialSupported,
    connectSerial,
    disconnectSerial,
    esp32,
  } = useIsolatedHilLoop();

  const imuBadge =
    serialStatus !== 'connected'
      ? { label: 'IMU: STANDBY', cls: 'text-[#788895]' }
      : esp32.imuStatus === false
        ? { label: 'IMU: CHECK WIRING', cls: 'font-bold text-[#F87171]' }
        : esp32.imuStatus === true
          ? { label: 'IMU: OK', cls: 'font-bold text-[#4ADE80]' }
          : { label: 'IMU: PROBING…', cls: 'text-[#F3C878]' };

  const rawDisplay = esp32.lastRawJson
    ? esp32.lastRawJson
    : serialMsg
      ? serialMsg
      : serialSupported
        ? 'Awaiting ESP32 JSON @ 115200 baud…'
        : 'Web Serial requires Chrome/Edge';

  return (
    <div className="z-20 flex min-h-[38px] shrink-0 flex-wrap items-center gap-2 border-b border-[#1E262E] bg-[#0B1014] px-2.5 py-1">
      {/* Clean 2-Mode Toggle at the top of Tab 1 */}
      <div
        className="inline-flex shrink-0 items-center rounded-[2px] border border-[#26323C] bg-[#070B0E] p-0.5"
        role="tablist"
        aria-label="Tab 1 Workspace Mode"
      >
        <button
          type="button"
          role="tab"
          aria-selected={centerMode === 'cad'}
          onClick={() => onCenterModeChange('cad')}
          className={`inline-flex items-center gap-1.5 rounded-[2px] px-2.5 py-1 text-[11px] font-semibold transition ${
            centerMode === 'cad'
              ? 'bg-[#162933] text-[#8CECF9] shadow-[inset_0_-2px_0_#38D2E8]'
              : 'text-[#8494A1] hover:text-[#E2ECF2]'
          }`}
        >
          <Car className="h-3.5 w-3.5 text-[#38D2E8]" />
          <span>CAD &amp; Software Twin</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={centerMode === 'cluster'}
          onClick={() => onCenterModeChange('cluster')}
          className={`inline-flex items-center gap-1.5 rounded-[2px] px-2.5 py-1 text-[11px] font-semibold transition ${
            centerMode === 'cluster'
              ? 'bg-[#162933] text-[#8CECF9] shadow-[inset_0_-2px_0_#38D2E8]'
              : 'text-[#8494A1] hover:text-[#E2ECF2]'
          }`}
        >
          <Gauge className="h-3.5 w-3.5 text-[#34C77B]" />
          <span>Live ESP32 HIL &amp; Oracle</span>
        </button>
      </div>

      {/* Connect / Disconnect ESP32 Button + Simulated Mode Switch */}
      <div className="flex shrink-0 items-center gap-1.5">
        {serialStatus === 'connected' ? (
          <button
            type="button"
            onClick={() => void disconnectSerial()}
            className="inline-flex h-[26px] items-center gap-1.5 rounded-[2px] border border-[#DC3C3C]/60 bg-[#2C1215] px-2.5 text-[10.5px] font-semibold text-[#FCA5A5] transition hover:brightness-110"
          >
            <Unplug className="h-3 w-3" />
            <span>Disconnect ESP32</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={() => void connectSerial()}
            disabled={serialStatus === 'connecting'}
            title={
              serialSupported
                ? 'Connect physical ESP32 + MPU6050 over Web Serial (115200 baud)'
                : 'Web Serial API requires Google Chrome or Microsoft Edge'
            }
            className="inline-flex h-[26px] items-center gap-1.5 rounded-[2px] border border-[#34B87A]/55 bg-[#152D22] px-2.5 text-[10.5px] font-semibold text-[#7CE5B2] transition hover:brightness-110 disabled:opacity-50"
          >
            <Usb className="h-3 w-3" />
            <span>{serialStatus === 'connecting' ? 'Opening COM…' : 'Connect ESP32'}</span>
          </button>
        )}

        <button
          type="button"
          role="switch"
          aria-checked={simMode}
          onClick={() => setSimMode((s) => !s)}
          title="Toggle Simulated Hardware Mode (automatically disabled when real ESP32 streams)"
          className={`inline-flex h-[26px] items-center gap-1.5 rounded-[2px] border px-2 text-[10.5px] font-medium transition ${
            simMode
              ? 'border-[#3B82F6]/55 bg-[#102038] text-[#93C5FD]'
              : 'border-[#25303A] bg-[#0E1318] text-[#7D8D9A] hover:text-[#DCE4EA]'
          }`}
        >
          <span
            className={`relative h-2.5 w-4.5 rounded-full transition ${
              simMode ? 'bg-[#3B82F6]' : 'bg-[#2C3741]'
            }`}
          >
            <span
              className={`absolute top-0.5 h-1.5 w-1.5 rounded-full bg-white transition-all ${
                simMode ? 'left-2.5' : 'left-0.5'
              }`}
            />
          </span>
          <span>Sim HIL</span>
        </button>
      </div>

      {/* Compact 1-Line "Live Serial Rx" Diagnostic Strip next to Connect button */}
      <div
        className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden rounded-[2px] border border-[#1E2831] bg-[#070B0E] px-2.5 py-1 font-mono-telemetry text-[10px]"
        title={rawDisplay}
      >
        <span className="shrink-0 font-semibold text-[#38D2E8]">Live Serial Rx:</span>
        <span className="shrink-0 text-[#CBD6DF]">
          Packets Rx <strong className="text-white">{esp32.packetsReceived}</strong>
        </span>
        <span className="shrink-0 text-[#2A3641]">|</span>
        <span className="shrink-0 text-[#CBD6DF]">
          <strong className="text-[#7BE5B1]">{esp32.hz.toFixed(0)}</strong> Hz
        </span>
        <span className="shrink-0 text-[#2A3641]">|</span>
        <span className={`shrink-0 ${imuBadge.cls}`}>{imuBadge.label}</span>
        <span className="shrink-0 text-[#2A3641]">|</span>
        <span className="min-w-0 flex-1 truncate text-[#8BA0AE]">{rawDisplay}</span>
      </div>
    </div>
  );
});

/* ========================================================================== */
/*  LEFT DOCK — Vehicle Variants & Software Branch Hierarchy (Video Twin)     */
/* ========================================================================== */

interface LeftStudioDockProps {
  vehicle: VehicleKind;
  onVehicleChange: (v: VehicleKind) => void;
  vehicleProfile: VehicleProfile;
  onProfileChange?: (id: VehicleProfileId) => void;
  version: VersionId;
  onVersionSelect: (v: VersionId) => void;
  expanded: Record<GroupId, boolean>;
  onToggleGroup: (id: GroupId) => void;
  focusLeaves: Set<LeafId>;
  focus: FocusKey;
  selected: FocusKey;
  onHover: (key: FocusKey | null) => void;
  onSelect: (key: FocusKey) => void;
}

const LeftStudioDock: React.FC<LeftStudioDockProps> = React.memo(({
  vehicle,
  onVehicleChange,
  vehicleProfile,
  onProfileChange,
  version,
  onVersionSelect,
  expanded,
  onToggleGroup,
  focusLeaves,
  focus,
  selected,
  onHover,
  onSelect,
}) => {
  const [branchQuery, setBranchQuery] = useState('');
  const [variantsCollapsed, setVariantsCollapsed] = useState(false);
  const [treeCollapsed, setTreeCollapsed] = useState(false);
  const [variantMenuOpen, setVariantMenuOpen] = useState(false);
  const variantMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!variantMenuOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (variantMenuRef.current && !variantMenuRef.current.contains(e.target as Node)) {
        setVariantMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [variantMenuOpen]);

  const normalizedQuery = branchQuery.trim().toLowerCase();

  const filteredGroups = useMemo(() => {
    if (!normalizedQuery) return BRANCH_TREE;
    return BRANCH_TREE.map((g) => ({
      ...g,
      children: g.children.filter(
        (c) =>
          c.label.toLowerCase().includes(normalizedQuery) ||
          c.code.toLowerCase().includes(normalizedQuery) ||
          c.canId.toLowerCase().includes(normalizedQuery) ||
          g.label.toLowerCase().includes(normalizedQuery),
      ),
    })).filter((g) => g.children.length > 0);
  }, [normalizedQuery]);

  const handleVariantDropdown = (val: string) => {
    setVariantMenuOpen(false);
    if (val === 'agri-tractor') {
      onVehicleChange('tractor');
      onProfileChange?.('agri-tractor');
    } else if (val === 'tata-suv') {
      onVehicleChange('suv');
      onProfileChange?.('tata-suv');
    } else {
      onProfileChange?.(val as VehicleProfileId);
    }
  };

  const activeVariantId = vehicle === 'tractor' ? 'agri-tractor' : vehicleProfile.id;
  const activeVariantLabel =
    VEHICLE_PROFILES.find((p) => p.id === activeVariantId)?.label ?? vehicleProfile.label;

  return (
    <div className="flex min-h-0 w-full flex-1 flex-col bg-[#11161A]">
      {/* Section 1: Compact Vehicle Variants */}
      <div className="shrink-0 border-b border-[#1E262D]">
        <button
          type="button"
          onClick={() => setVariantsCollapsed((v) => !v)}
          className="studio-dock-header flex h-[25px] w-full items-center justify-between px-2.5 text-[11px] font-medium"
        >
          <span>Vehicle Variants</span>
          <Minus className="h-3 w-3 text-[#7E8D99]" />
        </button>

        {!variantsCollapsed && (
          <div className="space-y-1.5 p-2">
            {/* Vehicle Variant Selector Dropdown */}
            <div className="flex items-center gap-1">
              <div ref={variantMenuRef} className="relative min-w-0 flex-1">
                <button
                  type="button"
                  aria-label="Vehicle Variant Selector"
                  aria-expanded={variantMenuOpen}
                  onClick={() => setVariantMenuOpen((v) => !v)}
                  className="flex h-[25px] w-full items-center justify-between gap-1 rounded-[2px] border border-[#28323B] bg-[#0C1013] px-2 text-left text-[11px] font-medium text-[#D8E2EA] transition hover:border-[#3A4A57] focus:border-[#38D2E8]"
                >
                  <span className="truncate">{activeVariantLabel}</span>
                  <ChevronDown className="h-3 w-3 shrink-0 text-[#7D8C98]" />
                </button>

                {variantMenuOpen && (
                  <div className="absolute left-0 right-0 top-[28px] z-50 rounded-[2px] border border-[#2A3640] bg-[#11161A] py-1 shadow-[0_12px_28px_rgba(0,0,0,0.8)]">
                    {VEHICLE_PROFILES.map((p) => {
                      const active = p.id === activeVariantId;
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => handleVariantDropdown(p.id)}
                          className={`flex w-full items-center justify-between px-2 py-1.5 text-left text-[11px] transition ${
                            active
                              ? 'border-l-2 border-l-[#38D2E8] bg-[#18262E] text-white'
                              : 'border-l-2 border-l-transparent text-[#A8B7C2] hover:bg-[#192128] hover:text-white'
                          }`}
                        >
                          <span className="truncate">{p.label}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
              <button
                type="button"
                onClick={() => onVehicleChange(vehicle === 'suv' ? 'tractor' : 'suv')}
                title="Quick-toggle Tata SUV ↔ Agri Tractor CAD Twin"
                className="flex h-[25px] w-[25px] shrink-0 items-center justify-center rounded-[2px] border border-[#28323B] bg-[#0C1013] text-[#7D8C98] transition hover:border-[#38D2E8] hover:text-[#38D2E8]"
              >
                {vehicle === 'suv' ? <Tractor className="h-3.5 w-3.5" /> : <Car className="h-3.5 w-3.5" />}
              </button>
            </div>

            {/* Filter Input Box */}
            <div className="relative flex items-center">
              <input
                type="text"
                value={branchQuery}
                onChange={(e) => setBranchQuery(e.target.value)}
                placeholder="Filter variant / branch..."
                className="h-[23px] w-full rounded-[2px] border border-[#222B33] bg-[#0A0E11] pl-2 pr-10 text-[10.5px] text-[#CBD6DF] placeholder-[#5A6873] outline-none focus:border-[#38D2E8]/70"
              />
              <div className="pointer-events-none absolute right-1.5 flex items-center gap-1 text-[#5E6D79]">
                <Filter className="h-3 w-3" />
                <Search className="h-3 w-3" />
              </div>
            </div>

            {/* Compact 2-Column Variant A v1.0 & Variant B v2.0 Comparison */}
            <div className="grid grid-cols-2 gap-1">
              {(
                [
                  { id: 'v1.0' as VersionId, label: 'Var A v1.0', sub: 'Baseline' },
                  { id: 'v2.0' as VersionId, label: 'Var B v2.0', sub: 'HEAD Δ' },
                ] as const
              ).map((item) => {
                const isActive =
                  item.id === 'v1.0' ? version === 'v1.0' || version === 'v1.2' : version === 'v2.0';
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onVersionSelect(item.id)}
                    className={`flex items-center justify-between rounded-[2px] border border-[#232D35] border-l-2 px-1.5 py-1 text-left transition ${
                      isActive
                        ? 'border-l-[#38D2E8] bg-[#1C262E] text-[#EDF5FA]'
                        : 'border-l-transparent bg-[#151B20] text-[#8E9CA7] hover:bg-[#1A2229] hover:text-[#D5DFE7]'
                    }`}
                  >
                    <span className="text-[10.5px] font-medium">{item.label}</span>
                    <span className="font-mono-telemetry text-[8.5px] text-[#6E7F8C]">{item.sub}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Section 2: Software Branch Hierarchy (Zero Ellipsis Clipping) */}
      <div className="flex min-h-0 flex-1 flex-col">
        <button
          type="button"
          onClick={() => setTreeCollapsed((v) => !v)}
          className="studio-dock-header flex h-[25px] w-full shrink-0 items-center justify-between px-2.5 text-[11px] font-medium"
        >
          <span className="flex items-center gap-1.5">
            {treeCollapsed ? (
              <ChevronRight className="h-3 w-3 text-[#8E9CA7]" />
            ) : (
              <ChevronDown className="h-3 w-3 text-[#8E9CA7]" />
            )}
            <span>Software Branch Hierarchy</span>
          </span>
          <span className="font-mono-telemetry text-[9px] text-[#38D2E8]">v1.2→v2.0</span>
        </button>

        {!treeCollapsed && (
          <div
            className="flex-1 space-y-1 overflow-y-auto px-2 py-1.5"
            onMouseLeave={() => onHover(null)}
            role="tree"
            aria-label="Software branch hierarchy"
          >
            {filteredGroups.map((group) => {
              const groupKey: FocusKey = `group:${group.id}`;
              const isOpen = expanded[group.id];
              const groupFocused = focus === groupKey;
              const groupHasFocus = group.children.some((c) => focusLeaves.has(c.id));
              const deltas = group.children.filter((c) => c.tag !== 'UNCHANGED').length;

              return (
                <div key={group.id} role="treeitem" aria-expanded={isOpen}>
                  <div
                    onMouseEnter={() => onHover(groupKey)}
                    className={`group relative flex items-center gap-1 rounded-[2px] border px-1.5 py-0.5 transition ${
                      groupFocused
                        ? 'border-[#38D2E8]/70 bg-[#1A2831] text-white'
                        : groupHasFocus
                          ? 'border-[#273540] bg-[#161D23] text-[#E1EAF0]'
                          : 'border-transparent bg-transparent text-[#A9B6C0] hover:border-[#242F38] hover:bg-[#161C22]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => onToggleGroup(group.id)}
                      className="p-0.5 text-[#6E7E8B] hover:text-[#38D2E8]"
                      aria-label={isOpen ? `Collapse ${group.label}` : `Expand ${group.label}`}
                    >
                      {isOpen ? (
                        <ChevronDown className="h-3 w-3" />
                      ) : (
                        <ChevronRight className="h-3 w-3" />
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => onSelect(groupKey)}
                      onFocus={() => onHover(groupKey)}
                      className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                    >
                      {isOpen ? (
                        <FolderOpen
                          className={`h-3.5 w-3.5 shrink-0 ${
                            groupHasFocus ? 'text-[#38D2E8]' : 'text-[#7F8E9B]'
                          }`}
                        />
                      ) : (
                        <Folder className="h-3.5 w-3.5 shrink-0 text-[#7F8E9B]" />
                      )}
                      <span className="text-[11px] font-semibold">{group.label}</span>
                      <span className="ml-auto shrink-0 font-mono-telemetry text-[9px] text-[#62717D]">
                        {deltas}Δ
                      </span>
                    </button>
                  </div>

                  {isOpen && (
                    <div
                      className="ml-1.5 mt-0.5 space-y-0.5 border-l border-[#253039] pl-1.5"
                      role="group"
                    >
                      {group.children.map((leaf) => {
                        const isFocused = focusLeaves.has(leaf.id);
                        const isPinned = selected === leaf.id;
                        const accent = TAG_STYLE[leaf.tag].stroke;
                        const ecu = leaf.profileEcuId
                          ? vehicleProfile.ecus.find((e) => e.id === leaf.profileEcuId)
                          : undefined;
                        const dnp = ecu ? !ecu.active : false;

                        return (
                          <button
                            key={leaf.id}
                            type="button"
                            role="treeitem"
                            onMouseEnter={() => onHover(leaf.id)}
                            onFocus={() => onHover(leaf.id)}
                            onClick={() => onSelect(leaf.id)}
                            className={`group relative flex w-full items-center gap-1.5 rounded-[2px] border px-1.5 py-1 text-left transition ${
                              isFocused
                                ? 'bg-[#1D2831] text-white'
                                : 'border-[#1E262D]/80 bg-[#151B20]/90 text-[#B3C0CA] hover:border-[#2E3C47] hover:bg-[#1B232A] hover:text-[#E7F0F6]'
                            }`}
                            style={
                              isFocused
                                ? {
                                    borderColor: `${accent}AA`,
                                    boxShadow: `inset 2px 0 0 ${accent}`,
                                  }
                                : undefined
                            }
                          >
                            <Folder
                              className="h-3 w-3 shrink-0"
                              style={{ color: isFocused ? accent : '#6A7986' }}
                            />
                            <span className="min-w-0 flex-1 whitespace-normal break-words text-[11px] leading-snug">
                              {leaf.label}
                              {dnp ? (
                                <span className="ml-1 font-mono-telemetry text-[8.5px] text-[#6B7B87]">
                                  (DNP)
                                </span>
                              ) : null}
                            </span>
                            <span className="shrink-0 font-mono-telemetry text-[8.5px] text-[#6F8290]">
                              {leaf.canId}
                            </span>
                            {isPinned && (
                              <span
                                className="h-1.5 w-1.5 shrink-0 rounded-full"
                                style={{ backgroundColor: accent, boxShadow: `0 0 6px ${accent}` }}
                              />
                            )}
                            <span
                              className="shrink-0 font-mono-telemetry text-[8.5px] font-semibold"
                              style={{ color: accent }}
                            >
                              {TAG_STYLE[leaf.tag].short}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* Compact Legend Footer in Left Dock */}
        <div className="shrink-0 border-t border-[#1E262D] bg-[#0D1115] px-2.5 py-1 font-mono-telemetry text-[9px] text-[#6A7985]">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1">
              <span className="h-1.5 w-1.5 rounded-full bg-[#E8A233]" />
              MOD ({ALL_LEAVES.filter((l) => l.tag === 'MODIFIED').length})
            </span>
            <span className="flex items-center gap-1">
              <span className="h-1.5 w-1.5 rounded-full bg-[#34B87A]" />
              ADD ({ALL_LEAVES.filter((l) => l.tag === 'ADDED').length})
            </span>
            <span className="flex items-center gap-1">
              <span className="h-1.5 w-1.5 rounded-full bg-[#38D2E8]" />
              UNC ({ALL_LEAVES.filter((l) => l.tag === 'UNCHANGED').length})
            </span>
          </div>
        </div>
      </div>
    </div>
  );
});

/* ========================================================================== */
/*  CENTER — Multi-Layer Glowing CAD Vector Fallback                          */
/* ========================================================================== */

const SUV_BODY =
  'M 906 372 Q 920 372 920 356 L 916 254 Q 906 202 856 174 L 788 122 Q 748 96 676 92 L 486 92 Q 438 94 396 122 L 280 202 L 138 232 Q 94 244 86 286 L 82 356 Q 82 372 98 372 L 176 372 A 84 84 0 0 1 344 372 L 732 372 A 84 84 0 0 1 900 372 Z';
const SUV_WHEELS: { cx: number; cy: number; r: number }[] = [
  { cx: 260, cy: 382, r: 66 },
  { cx: 816, cy: 382, r: 66 },
];

const TRACTOR_HOOD =
  'M 476 320 L 476 206 Q 480 182 514 176 L 798 164 Q 842 166 854 202 L 860 306 Q 860 326 838 326 Z';
const TRACTOR_REAR =
  'M 134 316 Q 134 214 236 184 L 382 184 Q 442 188 468 242 L 476 320 Z';
const TRACTOR_WHEELS: { cx: number; cy: number; r: number }[] = [
  { cx: 304, cy: 368, r: 128 },
  { cx: 786, cy: 404, r: 74 },
];

const Wheel: React.FC<{ cx: number; cy: number; r: number; tread?: boolean }> = ({
  cx,
  cy,
  r,
  tread,
}) => (
  <g>
    <circle cx={cx} cy={cy} r={r} stroke="#38D2E8" strokeOpacity={0.8} strokeWidth={2.2} fill="#06090C" fillOpacity={0.75} />
    {tread && (
      <circle
        cx={cx}
        cy={cy}
        r={r - 7}
        stroke="#38D2E8"
        strokeOpacity={0.4}
        strokeWidth={10}
        strokeDasharray="8 9"
      />
    )}
    <circle cx={cx} cy={cy} r={r * 0.68} stroke="#67E8F9" strokeOpacity={0.5} strokeWidth={1.5} />
    <circle cx={cx} cy={cy} r={r * 0.18} stroke="#DCE4EA" strokeOpacity={0.75} strokeWidth={1.5} />
    {[0, 60, 120, 180, 240, 300].map((a) => {
      const [x1, y1] = polar(cx, cy, r * 0.2, a);
      const [x2, y2] = polar(cx, cy, r * 0.64, a);
      return <line key={a} x1={x1} y1={y1} x2={x2} y2={y2} stroke="#67E8F9" strokeOpacity={0.4} strokeWidth={1.3} />;
    })}
  </g>
);

const SuvSchematic: React.FC<{ uid: string }> = ({ uid }) => (
  <g fill="none" strokeLinecap="round" strokeLinejoin="round">
    <defs>
      <linearGradient id={`${uid}-suvfill`} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#38D2E8" stopOpacity={0.18} />
        <stop offset="1" stopColor="#38D2E8" stopOpacity={0.02} />
      </linearGradient>
    </defs>
    <path d={SUV_BODY} stroke="#38D2E8" strokeOpacity={0.85} strokeWidth={2.2} fill={`url(#${uid}-suvfill)`} />
    <path
      d="M 426 122 L 698 118 Q 736 118 766 142 L 826 196 L 318 202 L 398 138 Q 410 124 426 122 Z"
      stroke="#38D2E8"
      strokeOpacity={0.55}
      strokeWidth={1.5}
    />
    {SUV_WHEELS.map((w) => (
      <Wheel key={w.cx} {...w} />
    ))}
  </g>
);

const TractorSchematic: React.FC<{ uid: string }> = ({ uid }) => (
  <g fill="none" strokeLinecap="round" strokeLinejoin="round">
    <defs>
      <linearGradient id={`${uid}-trfill`} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#38D2E8" stopOpacity={0.18} />
        <stop offset="1" stopColor="#38D2E8" stopOpacity={0.02} />
      </linearGradient>
    </defs>
    <path d={TRACTOR_HOOD} stroke="#38D2E8" strokeOpacity={0.85} strokeWidth={2.2} fill={`url(#${uid}-trfill)`} />
    <path d={TRACTOR_REAR} stroke="#38D2E8" strokeOpacity={0.8} strokeWidth={2} fill={`url(#${uid}-trfill)`} />
    <Wheel {...TRACTOR_WHEELS[0]} tread />
    <Wheel {...TRACTOR_WHEELS[1]} tread />
  </g>
);

const VehicleClipShapes: React.FC<{ kind: VehicleKind }> = ({ kind }) =>
  kind === 'suv' ? (
    <>
      <path d={SUV_BODY} />
      {SUV_WHEELS.map((w) => (
        <circle key={w.cx} cx={w.cx} cy={w.cy} r={w.r} />
      ))}
    </>
  ) : (
    <>
      <path d={TRACTOR_HOOD} />
      <path d={TRACTOR_REAR} />
      {TRACTOR_WHEELS.map((w) => (
        <circle key={w.cx} cx={w.cx} cy={w.cy} r={w.r} />
      ))}
    </>
  );

const ThermalFallback: React.FC<{ cfg: VehicleStageConfig; faults: FaultState; uid: string }> = ({
  cfg,
  faults,
  uid,
}) => (
  <svg viewBox={`0 0 ${VIEW_W} ${VIEW_H}`} className="absolute inset-0 h-full w-full" aria-hidden="true">
    <defs>
      <linearGradient id={`${uid}-tbase`} x1="0" y1="1" x2="1" y2="0">
        <stop offset="0" stopColor="#1E3A8A" />
        <stop offset="0.5" stopColor="#0E7490" />
        <stop offset="1" stopColor="#166534" />
      </linearGradient>
      {(Object.keys(ZONE_COLOR) as ZoneKind[]).map((k) => (
        <radialGradient key={k} id={`${uid}-z-${k}`}>
          <stop offset="0" stopColor={k === 'hot' ? '#FEF2F2' : ZONE_COLOR[k]} stopOpacity={0.95} />
          <stop offset="0.28" stopColor={ZONE_COLOR[k]} stopOpacity={0.9} />
          <stop offset="1" stopColor={ZONE_COLOR[k]} stopOpacity={0} />
        </radialGradient>
      ))}
      <clipPath id={`${uid}-tclip`}>
        <VehicleClipShapes kind={cfg.kind} />
      </clipPath>
    </defs>
    <g clipPath={`url(#${uid}-tclip)`}>
      <rect x={0} y={0} width={VIEW_W} height={VIEW_H} fill={`url(#${uid}-tbase)`} />
      {cfg.zones.map((z, i) => {
        const kind = zoneKindFor(z, faults);
        const escalated = kind !== z.base;
        return (
          <circle
            key={i}
            cx={z.x}
            cy={z.y}
            r={escalated ? z.r * 1.45 : z.r}
            fill={`url(#${uid}-z-${kind})`}
            className={escalated ? 'hud-heat-pulse' : undefined}
          />
        );
      })}
    </g>
  </svg>
);

/* ========================================================================== */
/*  CENTER — Cinematic CAD X-Ray + Thermal Viewport (Exact Video Twin)        */
/* ========================================================================== */

interface CameraTransform {
  scale: number;
  tx: number;
  ty: number;
  zoomed: boolean;
  label: string;
}

const computeCamera = (
  cameraFocus: FocusKey | null,
  cfg: VehicleStageConfig,
  autoZoom: boolean,
): CameraTransform => {
  if (!autoZoom || !cameraFocus) {
    return { scale: 1, tx: 0, ty: 0, zoomed: false, label: '1.00×' };
  }

  let cx: number;
  let cy: number;
  let scale: number;
  let label: string;

  if (cameraFocus.startsWith('group:')) {
    const gid = cameraFocus.slice(6) as GroupId;
    const grp = BRANCH_TREE.find((g) => g.id === gid);
    const pts = (grp?.children ?? []).map((c) => cfg.hotspots[c.id]);
    if (!pts.length) {
      return { scale: 1, tx: 0, ty: 0, zoomed: false, label: '1.00×' };
    }
    cx = pts.reduce((s, p) => s + p.x, 0) / pts.length;
    cy = pts.reduce((s, p) => s + p.y, 0) / pts.length;
    scale = 1.4;
    label = `${(grp?.label ?? gid).toUpperCase()} · ${scale.toFixed(2)}×`;
  } else {
    const lid = cameraFocus as LeafId;
    const p = cfg.hotspots[lid];
    const gw = cfg.gateway;
    cx = p.x * 0.84 + gw.x * 0.16;
    cy = p.y * 0.86 + gw.y * 0.14;
    scale = 1.85;
    label = `${PART_CODE[lid]} · ${scale.toFixed(2)}×`;
  }

  const nx = cx / VIEW_W;
  const ny = cy / VIEW_H;
  const maxShift = ((scale - 1) / 2) * 100;
  const tx = clamp(-(nx - 0.5) * scale * 100, -maxShift, maxShift);
  const ty = clamp(-(ny - 0.5) * scale * 100, -maxShift, maxShift);
  return { scale, tx, ty, zoomed: true, label };
};

interface CadViewportProps {
  uid: string;
  cfg: VehicleStageConfig;
  vehicle: VehicleKind;
  morphKey: number;
  onVehicleChange: (v: VehicleKind) => void;
  focusLeaves: Set<LeafId>;
  primaryLeaf: LeafId | null;
  cameraFocus: FocusKey | null;
  autoZoom: boolean;
  zoomLocked: boolean;
  onToggleAutoZoom: () => void;
  onResetZoom: () => void;
  onHoverCamera: (key: FocusKey | null) => void;
  faults: FaultState;
  highVibOrTiltAlert: boolean;
  imuHotspotActive: boolean;
  phase: TracePhase;
  tracePass: boolean;
  heat: number;
  onHeatChange: (v: number) => void;
  onHover: (key: FocusKey | null) => void;
  onSelect: (key: FocusKey) => void;
  vehicleProfile: VehicleProfile;
}

const CadStudioViewport: React.FC<CadViewportProps> = React.memo(({
  uid,
  cfg,
  vehicle,
  morphKey,
  onVehicleChange,
  focusLeaves,
  primaryLeaf,
  cameraFocus,
  autoZoom,
  zoomLocked,
  onToggleAutoZoom,
  onResetZoom,
  onHoverCamera,
  faults,
  highVibOrTiltAlert,
  imuHotspotActive,
  phase,
  tracePass,
  heat,
  onHeatChange,
  onHover,
  onSelect,
  vehicleProfile,
}) => {
  const [assets, setAssets] = useState<Record<string, AssetStatus>>(() => ({
    ...PRELOADED_STATUS_CACHE,
  }));
  const markAsset = useCallback((src: string, status: AssetStatus) => {
    PRELOADED_STATUS_CACHE[src] = status;
    setAssets((prev) => (prev[src] === status ? prev : { ...prev, [src]: status }));
  }, []);

  useEffect(() => {
    preloadVehicleAssets(markAsset);
  }, [markAsset]);

  const suvCadOk = assets[STAGES.suv.cadSrc] === 'ok';
  const tractorCadOk = assets[STAGES.tractor.cadSrc] === 'ok';
  const suvThermalOk = assets[STAGES.suv.thermalSrc] === 'ok';
  const tractorThermalOk = assets[STAGES.tractor.thermalSrc] === 'ok';
  const cadOk = vehicle === 'suv' ? suvCadOk : tractorCadOk;
  const thermalOk = vehicle === 'suv' ? suvThermalOk : tractorThermalOk;

  const h = heat / 100;
  const gw = cfg.gateway;
  const activeFaultCount = FAULT_ORDER.filter((f) => faults[f]).length;
  const isThermalOrFault = activeFaultCount > 0 || highVibOrTiltAlert || heat >= 50;
  const isCriticalStress =
    faults.ffi || faults.can || highVibOrTiltAlert || (phase === 'done' && !tracePass);

  const cam = useMemo(
    () => computeCamera(cameraFocus, cfg, autoZoom),
    [cameraFocus, cfg, autoZoom],
  );
  const invScale = 1 / cam.scale;

  const triggerLeaf: LeafId = faults.dms ? 'dms' : 'imu';
  const traceA = curvedHarness(cfg.hotspots[triggerLeaf], gw, 0.3);
  const traceB = curvedHarness(gw, cfg.hotspots.telltales, 0.25);

  const nodePoint = (id: LeafId | 'gateway'): Point =>
    id === 'gateway' ? gw : cfg.hotspots[id];

  const activePoint = imuHotspotActive
    ? cfg.hotspots.imu
    : primaryLeaf
      ? cfg.hotspots[primaryLeaf]
      : gw;
  const spotlightPrimary = isCriticalStress
    ? 'radial-gradient(ellipse 62% 54% at 50% 52%, rgba(220,60,60,0.28) 0%, rgba(232,162,51,0.14) 44%, transparent 74%)'
    : isThermalOrFault
      ? 'radial-gradient(ellipse 62% 54% at 50% 52%, rgba(232,162,51,0.22) 0%, rgba(56,210,232,0.1) 46%, transparent 74%)'
      : 'radial-gradient(ellipse 62% 54% at 50% 52%, rgba(56,210,232,0.16) 0%, rgba(16,48,62,0.16) 46%, transparent 76%)';

  /* Primary video-style CAD callout */
  const callout = primaryLeaf
    ? (() => {
        const p = cfg.hotspots[primaryLeaf];
        const placeLeft = p.x > 540 || primaryLeaf === 'dms';
        const offsetX = (placeLeft ? -138 : 138) * invScale;
        const placeBelow = p.y > 315;
        const offsetY = (placeBelow ? 84 : -78) * invScale;
        const ax = clamp(p.x + offsetX, 118, VIEW_W - 118);
        const ay = clamp(p.y + offsetY, 44, VIEW_H - 58);
        const elbowX = p.x + (ax - p.x) * 0.45;
        return { p, placeBelow, ax, ay, elbowX, leaf: LEAF_BY_ID[primaryLeaf] };
      })()
    : null;

  /* Persistent contextual CAD callouts (PB-MUX Gateway & E-Cockpit Cluster / Cold-Crank) */
  const ambientCallouts = useMemo(() => {
    const items: {
      id: string;
      pt: Point;
      ax: number;
      ay: number;
      title: string;
      accent: string;
    }[] = [];

    if (vehicle === 'suv') {
      if (primaryLeaf !== 'cluster' && primaryLeaf !== 'telltales') {
        items.push({
          id: 'ctx-cluster',
          pt: cfg.hotspots.cluster,
          ax: 676,
          ay: 248,
          title: 'E-Cockpit Cluster',
          accent: '#38D2E8',
        });
      }
      if (primaryLeaf !== 'can') {
        items.push({
          id: 'ctx-gw',
          pt: gw,
          ax: 628,
          ay: 432,
          title: 'PB-MUX Gateway',
          accent: '#38D2E8',
        });
      }
    } else {
      if (primaryLeaf !== 'battery') {
        items.push({
          id: 'ctx-crank',
          pt: cfg.hotspots.battery,
          ax: 774,
          ay: 438,
          title: 'Cold-Crank Sensor Node',
          accent: '#E8A233',
        });
      }
      if (primaryLeaf !== 'can') {
        items.push({
          id: 'ctx-tcu',
          pt: cfg.hotspots.can,
          ax: 770,
          ay: 108,
          title: 'AT-TCU-16-5-100',
          accent: '#38D2E8',
        });
      }
    }
    return items;
  }, [vehicle, primaryLeaf, cfg, gw]);

  return (
    <div className="relative flex min-h-[280px] flex-1 flex-col overflow-hidden bg-[#06090C]">
      {/* Compact CAD Stage Sub-Header */}
      <div className="z-20 flex h-[28px] shrink-0 items-center justify-between border-b border-[#192128] bg-[#0A0F13]/95 px-2.5">
        <div className="flex items-center gap-2 text-[10.5px] font-medium text-[#B8C7D3]">
          <span className="font-semibold text-[#EFF6FA]">{cfg.label}</span>
          <span className="hidden font-mono-telemetry text-[9.5px] text-[#6E808E] sm:inline">
            · {cfg.sub}
          </span>
        </div>

        {/* Right viewport studio controls */}
        <div className="flex items-center gap-1.5">
          {/* Quick SUV / Tractor studio switch */}
          <div className="inline-flex items-center rounded-[2px] border border-[#232D36] bg-[#0D1216] p-0.5">
            {(['suv', 'tractor'] as VehicleKind[]).map((v) => {
              const Icon = v === 'suv' ? Car : Tractor;
              const active = vehicle === v;
              return (
                <button
                  key={v}
                  type="button"
                  onClick={() => onVehicleChange(v)}
                  className={`inline-flex items-center gap-1 rounded-[2px] px-2 py-0.5 text-[10px] font-medium transition ${
                    active
                      ? 'bg-[#172831] text-[#38D2E8]'
                      : 'text-[#7C8B97] hover:text-[#DCE4EA]'
                  }`}
                >
                  <Icon className="h-3 w-3" />
                  <span>{v === 'suv' ? 'Tata SUV' : 'Agri Tractor'}</span>
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={onToggleAutoZoom}
            title="Smoothly zoom into hovered software branch subsystem"
            className={`hidden items-center gap-1 rounded-[2px] border px-2 py-0.5 font-mono-telemetry text-[9.5px] transition md:inline-flex ${
              autoZoom
                ? 'border-[#38D2E8]/45 bg-[#12252D] text-[#7BE7F7]'
                : 'border-[#232D36] bg-[#0D1216] text-[#7A8995] hover:text-[#DCE4EA]'
            }`}
          >
            <ZoomIn className="h-3 w-3" />
            Zoom {autoZoom ? 'ON' : 'OFF'}
          </button>

          {(cam.zoomed || zoomLocked) && (
            <button
              type="button"
              onClick={onResetZoom}
              className="inline-flex items-center gap-1 rounded-[2px] border border-[#38D2E8]/55 bg-[#12262F] px-2 py-0.5 font-mono-telemetry text-[9.5px] text-[#E6F9FC] transition hover:bg-[#183340]"
            >
              <Maximize2 className="h-3 w-3" />
              1.0×
            </button>
          )}

          {/* Thermal Overlay Toggle Switch */}
          <button
            type="button"
            role="switch"
            aria-checked={heat > 0}
            onClick={() => onHeatChange(heat > 0 ? 0 : 88)}
            className={`inline-flex items-center gap-1.5 rounded-[2px] border px-2 py-0.5 text-[10px] font-medium transition ${
              heat > 0
                ? 'border-[#E8A233]/60 bg-[#362814] text-[#F5CA7A]'
                : 'border-[#242E36] bg-[#0D1216] text-[#8B9AA6] hover:text-[#DCE4EA]'
            }`}
          >
            <Thermometer className="h-3 w-3 text-[#E8A233]" />
            <span className="hidden sm:inline">Thermal</span>
            <span
              className={`relative h-3 w-5.5 rounded-full transition-colors ${
                heat > 0 ? 'bg-[#38D2E8]' : 'bg-[#2A343E]'
              }`}
            >
              <span
                className={`absolute top-0.5 h-2 w-2 rounded-full bg-white transition-all ${
                  heat > 0 ? 'left-3' : 'left-0.5'
                }`}
              />
            </span>
          </button>
        </div>
      </div>

      <div
        onClick={(e) => {
          if (e.target === e.currentTarget && zoomLocked) onResetZoom();
        }}
        className="relative flex flex-1 items-center justify-center overflow-hidden bg-[#06090C]"
      >
        {/* Backdrop 1: Subtle Studio Telemetry Grid */}
        <div
          className={`pointer-events-none absolute inset-0 transition-opacity duration-500 ${
            isCriticalStress ? 'hud-cyber-grid-alert opacity-55' : 'hud-cyber-grid opacity-45'
          }`}
        />

        {/* Backdrop 2: Glossy 3D Perspective CAD Floor Grid */}
        <div
          className="pointer-events-none absolute inset-x-[-18%] bottom-[-20%] h-[58%] overflow-hidden"
          aria-hidden="true"
        >
          <div
            className={`h-full w-full transition-all duration-700 ${
              isCriticalStress ? 'hud-perspective-floor-alert' : 'hud-perspective-floor'
            }`}
          />
        </div>

        {/* Backdrop 3: Studio Ambient Overhead & Under-Chassis Glow */}
        <div
          className="hud-spotlight pointer-events-none absolute left-1/2 top-1/2 h-[115%] w-[115%] transition-all duration-700"
          style={{ background: spotlightPrimary }}
        />

        {/* Vignette */}
        <div
          className="pointer-events-none absolute inset-0"
          style={{
            background:
              'radial-gradient(ellipse 84% 80% at 50% 48%, transparent 52%, rgba(5,8,11,0.88) 100%)',
          }}
        />

        {/* Video-Style Top-Center Azimuth / Calibration Compass HUD */}
        <div className="pointer-events-none absolute left-1/2 top-2 z-20 -translate-x-1/2 opacity-75">
          <svg width="310" height="22" viewBox="0 0 310 24" className="max-w-[56vw]">
            <line x1="16" y1="12" x2="294" y2="12" stroke="#4D5F6D" strokeWidth="1" />
            {Array.from({ length: 29 }, (_, idx) => {
              const x = 16 + idx * 10;
              const major = idx % 7 === 0;
              return (
                <line
                  key={idx}
                  x1={x}
                  y1={major ? 7 : 10}
                  x2={x}
                  y2={major ? 16 : 14}
                  stroke={major ? '#8CA1B0' : '#43525E'}
                  strokeWidth="1"
                />
              );
            })}
            <polygon points="155,10 151,4 159,4" fill="#DCE4EA" />
            <text x="16" y="7" fontSize="7" fill="#6F8290" fontFamily="JetBrains Mono, monospace">
              100
            </text>
            <text x="278" y="7" fontSize="7" fill="#6F8290" fontFamily="JetBrains Mono, monospace">
              1000
            </text>
          </svg>
        </div>

        {/* Left & Right Vertical Calibration Tick Rulers */}
        <div className="pointer-events-none absolute bottom-14 left-4 top-12 z-20 hidden w-4 flex-col items-center justify-between opacity-55 sm:flex">
          <span className="h-px w-2.5 bg-[#6E808E]" />
          <div className="hud-ruler-left my-1 w-2 flex-1" />
          <span className="font-mono-telemetry text-[8px] text-[#8FA4B2]">▸</span>
          <div className="hud-ruler-left my-1 w-2 flex-1" />
          <span className="h-px w-2.5 bg-[#6E808E]" />
        </div>
        <div className="pointer-events-none absolute bottom-14 right-4 top-12 z-20 hidden w-4 flex-col items-center justify-between opacity-55 sm:flex">
          <span className="h-px w-2.5 bg-[#6E808E]" />
          <div className="hud-ruler-left my-1 w-2 flex-1" />
          <span className="font-mono-telemetry text-[8px] text-[#8FA4B2]">◂</span>
          <div className="hud-ruler-left my-1 w-2 flex-1" />
          <span className="h-px w-2.5 bg-[#6E808E]" />
        </div>

        {/* Subtle Top-Right Monospace Micro Architecture Block */}
        <div className="pointer-events-none absolute right-8 top-3 z-20 hidden text-right font-mono-telemetry text-[8px] leading-[1.35] text-[#5B6E7B] xl:block">
          <div className="text-[#7E94A3]">V-TRACK CAD STUDIO · ISO 26262</div>
          <div>{vehicleProfile.architecture}</div>
        </div>

        {/* 16:9 Centered Aspect-Locked Interactive Vehicle Stage */}
        <div className="relative z-10 flex h-full w-full items-center justify-center px-2 pb-9 pt-4">
          <div
            className="relative max-h-full max-w-full"
            style={{
              aspectRatio: `${VIEW_W} / ${VIEW_H}`,
              width: 'min(100%, calc((100vh - 200px) * 1.792))',
            }}
          >
            {/* Camera Stage (smooth hover/click zoom) */}
            <div
              className="hud-camera-stage absolute inset-0"
              style={{
                transform: `translate(${cam.tx.toFixed(2)}%, ${cam.ty.toFixed(2)}%) scale(${cam.scale})`,
              }}
            >
              {/* Localized volumetric glow behind focused hardware node */}
              <div
                className="pointer-events-none absolute h-48 w-48 -translate-x-1/2 -translate-y-1/2 rounded-full blur-3xl transition-all duration-500"
                style={{
                  left: `${(activePoint.x / VIEW_W) * 100}%`,
                  top: `${(activePoint.y / VIEW_H) * 100}%`,
                  background: isCriticalStress
                    ? 'radial-gradient(circle, rgba(220,60,60,0.42) 0%, transparent 72%)'
                    : 'radial-gradient(circle, rgba(56,210,232,0.28) 0%, rgba(232,162,51,0.16) 45%, transparent 74%)',
                }}
              />

              {/* Seamless Preloaded CAD + Thermal Stack (both vehicles stay decoded in DOM — zero blank flash) */}
              <div
                className={`hud-vehicle-mask absolute inset-0 ${
                  cadOk || thermalOk ? 'mix-blend-lighten' : ''
                }`}
              >
                <div className="absolute inset-0">
                  <img
                    src={STAGES.suv.cadSrc}
                    alt="Tata SUV CAD x-ray"
                    onLoad={() => markAsset(STAGES.suv.cadSrc, 'ok')}
                    onError={() => markAsset(STAGES.suv.cadSrc, 'missing')}
                    className="absolute inset-0 h-full w-full object-contain"
                    style={{
                      display: assets[STAGES.suv.cadSrc] === 'missing' ? 'none' : undefined,
                      opacity: vehicle === 'suv' && suvCadOk ? 1 : 0,
                    }}
                    draggable={false}
                  />
                  <img
                    src={STAGES.tractor.cadSrc}
                    alt="Agri Tractor CAD x-ray"
                    onLoad={() => markAsset(STAGES.tractor.cadSrc, 'ok')}
                    onError={() => markAsset(STAGES.tractor.cadSrc, 'missing')}
                    className="absolute inset-0 h-full w-full object-contain"
                    style={{
                      display: assets[STAGES.tractor.cadSrc] === 'missing' ? 'none' : undefined,
                      opacity: vehicle === 'tractor' && tractorCadOk ? 1 : 0,
                    }}
                    draggable={false}
                  />
                  {!cadOk && (
                    <svg viewBox={`0 0 ${VIEW_W} ${VIEW_H}`} className="absolute inset-0 h-full w-full" aria-hidden="true">
                      {vehicle === 'suv' ? <SuvSchematic uid={uid} /> : <TractorSchematic uid={uid} />}
                    </svg>
                  )}
                </div>

                {/* Thermal Layer Overlay (both thermal images stay pre-decoded in DOM) */}
                <div
                  className="pointer-events-none absolute inset-0 transition-opacity duration-200"
                  style={{ opacity: h }}
                >
                  <img
                    src={STAGES.suv.thermalSrc}
                    alt="Tata SUV thermal heatmap"
                    onLoad={() => markAsset(STAGES.suv.thermalSrc, 'ok')}
                    onError={() => markAsset(STAGES.suv.thermalSrc, 'missing')}
                    className="absolute inset-0 h-full w-full object-contain"
                    style={{
                      display: assets[STAGES.suv.thermalSrc] === 'missing' ? 'none' : undefined,
                      opacity: vehicle === 'suv' && suvThermalOk ? 1 : 0,
                    }}
                    draggable={false}
                  />
                  <img
                    src={STAGES.tractor.thermalSrc}
                    alt="Agri Tractor thermal heatmap"
                    onLoad={() => markAsset(STAGES.tractor.thermalSrc, 'ok')}
                    onError={() => markAsset(STAGES.tractor.thermalSrc, 'missing')}
                    className="absolute inset-0 h-full w-full object-contain"
                    style={{
                      display: assets[STAGES.tractor.thermalSrc] === 'missing' ? 'none' : undefined,
                      opacity: vehicle === 'tractor' && tractorThermalOk ? 1 : 0,
                    }}
                    draggable={false}
                  />
                  {!thermalOk && <ThermalFallback cfg={cfg} faults={faults} uid={uid} />}
                </div>
              </div>

                {/* Holographic Cyan Wireframe Morph Sweep on Vehicle Switch */}
                {morphKey > 0 && (
                  <div
                    key={`morph-${morphKey}`}
                    className="pointer-events-none absolute inset-0 overflow-hidden"
                  >
                    <div className="hud-holo-grid-flash hud-vehicle-mask absolute inset-0" />
                    <div
                      className="hud-holo-sweep absolute inset-y-0 w-24"
                      style={{
                        background:
                          'linear-gradient(90deg, transparent 0%, rgba(56,210,232,0.35) 50%, rgba(180,248,255,0.85) 52%, transparent 100%)',
                      }}
                    />
                  </div>
                )}

                {/* Interactive SVG Harness, Volumetric Nodes, Oracle Traces & Crisp White Leader Lines */}
                <svg
                  viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
                  className="absolute inset-0 h-full w-full"
                  onClick={(e) => {
                    if (e.target === e.currentTarget && zoomLocked) onResetZoom();
                  }}
                >
                  <defs>
                    <filter id={`${uid}-neon`} x="-50%" y="-50%" width="200%" height="200%">
                      <feGaussianBlur stdDeviation="4" result="b" />
                      <feMerge>
                        <feMergeNode in="b" />
                        <feMergeNode in="SourceGraphic" />
                      </feMerge>
                    </filter>
                    <radialGradient id={`${uid}-faultglow`}>
                      <stop offset="0" stopColor="#EF4444" stopOpacity={0.85} />
                      <stop offset="0.5" stopColor="#E8A233" stopOpacity={0.35} />
                      <stop offset="1" stopColor="#EF4444" stopOpacity={0} />
                    </radialGradient>
                    <radialGradient id={`${uid}-pod-cyan`}>
                      <stop offset="0" stopColor="#38D2E8" stopOpacity={0.62} />
                      <stop offset="0.55" stopColor="#06B6D4" stopOpacity={0.2} />
                      <stop offset="1" stopColor="#06B6D4" stopOpacity={0} />
                    </radialGradient>
                    <radialGradient id={`${uid}-pod-amber`}>
                      <stop offset="0" stopColor="#FFB038" stopOpacity={0.68} />
                      <stop offset="0.55" stopColor="#E8A233" stopOpacity={0.22} />
                      <stop offset="1" stopColor="#E8A233" stopOpacity={0} />
                    </radialGradient>
                    <radialGradient id={`${uid}-pod-emerald`}>
                      <stop offset="0" stopColor="#4CE09B" stopOpacity={0.62} />
                      <stop offset="0.55" stopColor="#34B87A" stopOpacity={0.22} />
                      <stop offset="1" stopColor="#34B87A" stopOpacity={0} />
                    </radialGradient>
                  </defs>

                  {/* Always-on subtle chassis CAN-FD luminous backbone */}
                  <g pointerEvents="none">
                    {CORE_BUS_LINKS.map(([fromId, toId], idx) => {
                      const d = curvedHarness(nodePoint(fromId), nodePoint(toId), 0.24);
                      return (
                        <g key={`bus-${idx}`}>
                          <path
                            d={d}
                            fill="none"
                            stroke={isCriticalStress ? '#DC3C3C' : idx % 2 === 0 ? '#E8A233' : '#38D2E8'}
                            strokeWidth={1.35 * invScale}
                            strokeOpacity={0.24}
                          />
                          <path
                            d={d}
                            fill="none"
                            stroke={isCriticalStress ? '#FCA5A5' : idx % 2 === 0 ? '#FFBE55' : '#58E6F7'}
                            strokeWidth={1.25 * invScale}
                            strokeOpacity={0.44}
                            className="hud-dash-flow-slow"
                          />
                        </g>
                      );
                    })}
                  </g>

                  {/* Fault thermal blooms */}
                  {thermalOk &&
                    cfg.zones
                      .filter((z) => z.fault && faults[z.fault])
                      .map((z, i) => (
                        <circle
                          key={`fg-${i}`}
                          cx={z.x}
                          cy={z.y}
                          r={z.r * 1.25}
                          fill={`url(#${uid}-faultglow)`}
                          opacity={Math.max(h, 0.4)}
                          className="hud-heat-pulse"
                          pointerEvents="none"
                        />
                      ))}

                  {/* Live ESP32 IMU hotspot beacon when tilted/shaken */}
                  {imuHotspotActive && (
                    <circle
                      cx={cfg.hotspots.imu.x}
                      cy={cfg.hotspots.imu.y}
                      r={44}
                      fill={`url(#${uid}-faultglow)`}
                      className="hud-heat-pulse"
                      pointerEvents="none"
                    />
                  )}

                  {/* Active Oracle Trace Path (Trigger → Gateway → Telltales) */}
                  {phase !== 'idle' && (
                    <g pointerEvents="none">
                      <path
                        d={traceA}
                        fill="none"
                        stroke={CHANNEL_COLOR.A}
                        strokeWidth={(phase === 'A' ? 3.2 : 1.4) * invScale}
                        strokeOpacity={phase === 'A' ? 0.95 : 0.38}
                        filter={phase === 'A' ? `url(#${uid}-neon)` : undefined}
                        className={phase === 'A' ? 'hud-dash-flow-fast' : undefined}
                      />
                      <path
                        d={traceB}
                        fill="none"
                        stroke={CHANNEL_COLOR.B}
                        strokeWidth={(phase === 'B' ? 3.2 : 1.4) * invScale}
                        strokeOpacity={phase === 'B' ? 0.95 : phase === 'A' ? 0.16 : 0.38}
                        filter={phase === 'B' ? `url(#${uid}-neon)` : undefined}
                        className={phase === 'B' ? 'hud-dash-flow-fast' : undefined}
                      />
                      {(phase === 'A' || phase === 'B') && (
                        <g filter={`url(#${uid}-neon)`}>
                          <circle r={5.4 * invScale} fill={CHANNEL_COLOR[phase]} opacity={0.9}>
                            <animateMotion dur="0.72s" repeatCount="indefinite" path={phase === 'A' ? traceA : traceB} />
                          </circle>
                          <circle r={2.3 * invScale} fill="#FFFFFF">
                            <animateMotion dur="0.72s" repeatCount="indefinite" path={phase === 'A' ? traceA : traceB} />
                          </circle>
                        </g>
                      )}
                      {(phase === 'C' || phase === 'done') && (
                        <rect
                          x={cfg.hotspots.telltales.x - 22}
                          y={cfg.hotspots.telltales.y - 15}
                          width={44}
                          height={30}
                          rx={3}
                          fill={phase === 'C' ? CHANNEL_COLOR.C : tracePass ? '#34B87A' : '#DC3C3C'}
                          fillOpacity={0.18}
                          stroke={phase === 'C' ? CHANNEL_COLOR.C : tracePass ? '#34B87A' : '#DC3C3C'}
                          strokeWidth={1.8 * invScale}
                          className={phase === 'C' ? 'hud-reticle-box' : undefined}
                          filter={`url(#${uid}-neon)`}
                        />
                      )}
                    </g>
                  )}

                  {/* Glowing Luminous Amber + Cyan Internal Harness for Focused Component */}
                  {ALL_LEAVES.filter((l) => focusLeaves.has(l.id)).map((leaf) => {
                    const p = cfg.hotspots[leaf.id];
                    const d = curvedHarness(p, gw, 0.3);
                    const color = TAG_STYLE[leaf.tag].stroke;
                    const podGrad =
                      leaf.tag === 'ADDED'
                        ? `url(#${uid}-pod-emerald)`
                        : leaf.tag === 'MODIFIED'
                          ? `url(#${uid}-pod-amber)`
                          : `url(#${uid}-pod-cyan)`;
                    const downstreamD =
                      leaf.id === 'dms' || leaf.id === 'imu' || leaf.id === 'battery'
                        ? curvedHarness(gw, cfg.hotspots.cluster, 0.24)
                        : null;
                    return (
                      <g key={`wire-${leaf.id}`} pointerEvents="none">
                        <circle cx={p.x} cy={p.y} r={cam.zoomed ? 46 : 38} fill={podGrad} />
                        <path d={d} fill="none" stroke={color} strokeWidth={10 * invScale} strokeOpacity={0.26} filter={`url(#${uid}-neon)`} />
                        <path d={d} fill="none" stroke={color} strokeWidth={2.4 * invScale} strokeOpacity={0.96} />
                        <path d={d} fill="none" stroke="#FFFBEB" strokeWidth={1.6 * invScale} strokeOpacity={0.9} className="hud-dash-flow" />
                        <g filter={`url(#${uid}-neon)`}>
                          <circle r={4.6 * invScale} fill={color}>
                            <animateMotion dur="1.15s" repeatCount="indefinite" path={d} />
                          </circle>
                          <circle r={2 * invScale} fill="#FFFFFF">
                            <animateMotion dur="1.15s" repeatCount="indefinite" path={d} />
                          </circle>
                        </g>
                        {downstreamD && (
                          <>
                            <path d={downstreamD} fill="none" stroke="#38D2E8" strokeWidth={7 * invScale} strokeOpacity={0.2} filter={`url(#${uid}-neon)`} />
                            <path d={downstreamD} fill="none" stroke="#38D2E8" strokeWidth={1.8 * invScale} strokeOpacity={0.9} className="hud-dash-flow" />
                            <circle r={3.2 * invScale} fill="#38D2E8" filter={`url(#${uid}-neon)`}>
                              <animateMotion dur="1.05s" repeatCount="indefinite" path={downstreamD} />
                            </circle>
                          </>
                        )}
                      </g>
                    );
                  })}

                  {/* Interactive Hardware Hotspots */}
                  {ALL_LEAVES.map((leaf) => {
                    const p = cfg.hotspots[leaf.id];
                    const active = focusLeaves.has(leaf.id) || (leaf.id === 'imu' && imuHotspotActive);
                    const color =
                      leaf.id === 'imu' && highVibOrTiltAlert
                        ? '#DC3C3C'
                        : TAG_STYLE[leaf.tag].stroke;
                    const ecu = leaf.profileEcuId
                      ? vehicleProfile.ecus.find((e) => e.id === leaf.profileEcuId)
                      : undefined;
                    const dnp = ecu ? !ecu.active : false;
                    return (
                      <g
                        key={`pin-${leaf.id}`}
                        onMouseEnter={() => onHover(leaf.id)}
                        onMouseLeave={() => onHover(null)}
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelect(leaf.id);
                        }}
                        style={{ cursor: 'pointer' }}
                        role="button"
                        aria-label={`${leaf.label} ECU hotspot`}
                      >
                        <circle cx={p.x} cy={p.y} r={20 * invScale} fill="transparent" />
                        {active && (
                          <>
                            <circle
                              cx={p.x}
                              cy={p.y}
                              r={10 * invScale}
                              fill="none"
                              stroke={color}
                              strokeWidth={1.8 * invScale}
                              className="hud-pulse-ring"
                            />
                            <circle
                              cx={p.x}
                              cy={p.y}
                              r={10 * invScale}
                              fill="none"
                              stroke={color}
                              strokeWidth={1.2 * invScale}
                              className="hud-pulse-ring-delayed"
                            />
                          </>
                        )}
                        <circle
                          cx={p.x}
                          cy={p.y}
                          r={(active ? 5.2 : 3.6) * invScale}
                          fill={active ? '#FFFFFF' : '#080D11'}
                          stroke={color}
                          strokeWidth={(active ? 2 : 1.6) * invScale}
                          strokeDasharray={dnp ? '2 2' : undefined}
                          filter={active ? `url(#${uid}-neon)` : undefined}
                        />
                      </g>
                    );
                  })}

                  {/* Crisp White Angled Leader Lines for Primary Callout */}
                  {callout && (
                    <g pointerEvents="none">
                      <path
                        d={`M ${callout.p.x} ${callout.p.y} L ${callout.elbowX} ${callout.ay} L ${callout.ax} ${callout.ay}`}
                        fill="none"
                        stroke="#E2ECF2"
                        strokeWidth={1.25 * invScale}
                        strokeOpacity={0.92}
                      />
                      <circle
                        cx={callout.p.x}
                        cy={callout.p.y}
                        r={3.8 * invScale}
                        fill="#FFFFFF"
                        filter={`url(#${uid}-neon)`}
                      />
                    </g>
                  )}

                  {/* Crisp White Angled Leader Lines for Contextual Secondary Callouts */}
                  {!cam.zoomed &&
                    ambientCallouts.map((c) => {
                      const midX = c.pt.x + (c.ax - c.pt.x) * 0.45;
                      return (
                        <g key={c.id} pointerEvents="none">
                          <path
                            d={`M ${c.pt.x} ${c.pt.y} L ${midX} ${c.ay} L ${c.ax} ${c.ay}`}
                            fill="none"
                            stroke="#CBD8E0"
                            strokeWidth={1.05 * invScale}
                            strokeOpacity={0.78}
                          />
                          <circle cx={c.pt.x} cy={c.pt.y} r={3 * invScale} fill="#FFFFFF" />
                        </g>
                      );
                    })}
                </svg>

                {/* Primary Sharp CAD Callout Box (exact video match) */}
                {callout && (
                  <div
                    className="hud-callout-counter pointer-events-none absolute z-10 min-w-[186px] max-w-[235px] rounded-[2px] border border-[#3B4A56] bg-[#10161B]/92 px-2.5 py-1.5 shadow-[0_8px_24px_rgba(0,0,0,0.72)] backdrop-blur-sm"
                    style={{
                      left: `${(callout.ax / VIEW_W) * 100}%`,
                      top: `${(callout.ay / VIEW_H) * 100}%`,
                      transformOrigin: 'center center',
                      transform: `translate(-50%, -50%) scale(${invScale})`,
                      borderLeftWidth: '3px',
                      borderLeftColor: TAG_STYLE[callout.leaf.tag].stroke,
                    }}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate font-mono-telemetry text-[11px] font-bold tracking-tight text-[#F2F7FA]">
                        {PART_CODE[callout.leaf.id]}
                      </span>
                      <span
                        className="shrink-0 font-mono-telemetry text-[8.5px] font-semibold"
                        style={{ color: TAG_STYLE[callout.leaf.tag].stroke }}
                      >
                        [{callout.leaf.tag}]
                      </span>
                    </div>
                    <div className="truncate text-[10px] text-[#AEBCC6]">
                      ({callout.leaf.label})
                    </div>
                    <div className="mt-0.5 flex items-center justify-between font-mono-telemetry text-[8.5px] text-[#7D8E9B]">
                      <span>
                        {callout.leaf.canId} · {callout.leaf.asil}
                      </span>
                      <span>
                        {callout.leaf.prevVersion}→{callout.leaf.version}
                      </span>
                    </div>
                  </div>
                )}

                {/* Contextual Secondary Sharp CAD Callout Tags */}
                {!cam.zoomed &&
                  ambientCallouts.map((c) => (
                    <div
                      key={c.id}
                      className="hud-callout-counter pointer-events-none absolute z-10 rounded-[2px] border border-[#364450] bg-[#10161B]/88 px-2.5 py-1 shadow-xl backdrop-blur-sm"
                      style={{
                        left: `${(c.ax / VIEW_W) * 100}%`,
                        top: `${(c.ay / VIEW_H) * 100}%`,
                        transformOrigin: 'center center',
                        transform: `translate(-50%, -50%) scale(${invScale})`,
                        borderLeftWidth: '3px',
                        borderLeftColor: c.accent,
                      }}
                    >
                      <div className="whitespace-nowrap font-mono-telemetry text-[10.5px] font-semibold text-[#E8F1F6]">
                        {c.title}
                      </div>
                    </div>
                  ))}
              </div>
            </div>
          </div>

          {/* Vertical Thermal Spectrum Legend (9.1 → 0.5) */}
          <div
            className={`pointer-events-none absolute right-6 top-1/2 z-20 flex -translate-y-1/2 flex-col items-center gap-1.5 transition-all duration-400 ${
              heat > 0 ? 'translate-x-0 opacity-100' : 'translate-x-5 opacity-0'
            }`}
          >
            <span className="font-mono-telemetry text-[15px] font-medium tracking-tight text-[#EDF5FA]">
              9.1
            </span>
            <div className="hud-thermal-scale-bar h-52 w-3 rounded-[1px] border border-white/25" />
            <span className="font-mono-telemetry text-[15px] font-medium tracking-tight text-[#EDF5FA]">
              0.5
            </span>
          </div>

          {/* Subtle Slow Scanline Sweep */}
          <div className="hud-scanline-sweep pointer-events-none absolute inset-x-0 top-0 z-10 h-16">
            <div
              className="h-full w-full"
              style={{
                background: isCriticalStress
                  ? 'linear-gradient(to bottom, transparent 0%, rgba(220,60,60,0.12) 78%, rgba(248,113,113,0.38) 98%, transparent 100%)'
                  : 'linear-gradient(to bottom, transparent 0%, rgba(56,210,232,0.08) 78%, rgba(56,210,232,0.34) 98%, transparent 100%)',
              }}
            />
          </div>

          {/* Bottom-Inside Floating Studio HUD Strip */}
          <div className="absolute inset-x-0 bottom-0 z-20 flex flex-wrap items-center justify-between gap-2 border-t border-[#182128]/90 bg-[#080C0F]/88 px-3 py-1.5 backdrop-blur-sm">
            {/* Quick Camera Focus Pills */}
            <div
              className="flex flex-wrap items-center gap-1"
              onMouseLeave={() => onHoverCamera(null)}
            >
              <button
                type="button"
                onMouseEnter={() => onHoverCamera(null)}
                onClick={onResetZoom}
                className={`rounded-[2px] border px-1.5 py-0.5 font-mono-telemetry text-[9px] transition ${
                  !cam.zoomed
                    ? 'border-[#38D2E8]/75 bg-[#12262F] text-[#8CECF9]'
                    : 'border-[#232D36] bg-[#0D1216] text-[#7D8C98] hover:border-[#3A4A57] hover:text-[#DCE4EA]'
                }`}
              >
                1.0× All
              </button>
              {QUICK_FOCUS_ITEMS.map((item) => {
                const isTarget = cameraFocus === item.key;
                return (
                  <button
                    key={item.key}
                    type="button"
                    onMouseEnter={() => onHoverCamera(item.key)}
                    onClick={() => onSelect(item.key)}
                    className={`rounded-[2px] border px-1.5 py-0.5 font-mono-telemetry text-[9px] transition ${
                      isTarget
                        ? 'border-[#38D2E8]/80 bg-[#142C36] text-white'
                        : 'border-[#202931] bg-[#0C1014] text-[#7D8C98] hover:border-[#38D2E8]/50 hover:text-[#D9E7F0]'
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>

            {/* Inline Thermal Blend Scrubber */}
            <div className="flex items-center gap-2">
              <div className="flex items-center gap-1">
                {THERMAL_PRESETS.map((preset) => {
                  const isSel = heat === preset.value;
                  return (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => onHeatChange(preset.value)}
                      className={`rounded-[2px] border px-1.5 py-0.5 font-mono-telemetry text-[9px] transition ${
                        isSel
                          ? 'text-white'
                          : 'border-[#222B33] bg-[#0D1216] text-[#7B8B97] hover:text-[#DCE4EA]'
                      }`}
                      style={
                        isSel
                          ? { borderColor: preset.accent, backgroundColor: `${preset.accent}26` }
                          : undefined
                      }
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>
              <input
                type="range"
                min={0}
                max={100}
                value={heat}
                onChange={(e) => onHeatChange(Number(e.target.value))}
                className="hud-thermal-range w-24 sm:w-28"
                aria-label="Thermal Stress Layer opacity"
              />
              <span className="w-7 text-right font-mono-telemetry text-[9.5px] text-[#E8A233]">
                {heat}%
              </span>
            </div>

            {/* Bottom-Right Micro Coordinates Readout */}
            <div className="hidden font-mono-telemetry text-[9px] text-[#647582] xl:block">
              360 · 385 · 39 · ZOOM <span className="text-[#9CB0BE]">{cam.scale.toFixed(2)}×</span>
            </div>
          </div>
      </div>
    </div>
  );
});

/* ========================================================================== */
/*  MODE B — Live ESP32 HIL & Oracle Full 1080p Stage Dashboard               */
/* ========================================================================== */

const ArcGauge: React.FC<{
  value: number;
  max: number;
  label: string;
  unit: string;
  color: string;
  redline?: number;
  decimals?: number;
  sub?: string;
}> = ({ value, max, label, unit, color, redline, decimals = 0, sub }) => {
  const START = -125;
  const END = 125;
  const frac = clamp(value / max, 0, 1);
  const valEnd = START + (END - START) * frac;
  const redStart = redline ? START + (END - START) * (redline / max) : END;
  const ticks = Array.from({ length: 11 }, (_, i) => START + ((END - START) * i) / 10);
  const [nx, ny] = polar(60, 60, 34, valEnd);
  return (
    <svg viewBox="0 0 120 104" className="h-full w-full">
      <path d={arcPath(60, 60, 44, START, END)} fill="none" stroke="#1E272E" strokeWidth={7} strokeLinecap="round" />
      {redline && (
        <path d={arcPath(60, 60, 44, redStart, END)} fill="none" stroke="#DC3C3C" strokeOpacity={0.6} strokeWidth={7} />
      )}
      {frac > 0.002 && (
        <path
          d={arcPath(60, 60, 44, START, valEnd)}
          fill="none"
          stroke={color}
          strokeWidth={7}
          strokeLinecap="round"
          style={{ filter: `drop-shadow(0 0 4px ${color})` }}
        />
      )}
      {ticks.map((t, i) => {
        const [x1, y1] = polar(60, 60, 36, t);
        const [x2, y2] = polar(60, 60, i % 5 === 0 ? 30 : 33, t);
        return <line key={i} x1={x1} y1={y1} x2={x2} y2={y2} stroke="#4C5D6B" strokeWidth={1} />;
      })}
      <line x1={60} y1={60} x2={nx} y2={ny} stroke="#EEF5FA" strokeWidth={1.6} strokeLinecap="round" />
      <circle cx={60} cy={60} r={3} fill="#EEF5FA" />
      <text x={60} y={84} textAnchor="middle" fontSize={17} fontWeight={700} fill="#EEF5FA" fontFamily="JetBrains Mono, monospace">
        {value.toFixed(decimals)}
      </text>
      <text x={60} y={97} textAnchor="middle" fontSize={8} fill="#8FA0AD" fontFamily="JetBrains Mono, monospace">
        {unit}
        {sub ? ` · ${sub}` : ''}
      </text>
      <text x={60} y={8} textAnchor="middle" fontSize={8} fill="#667683" letterSpacing={1} fontFamily="JetBrains Mono, monospace">
        {label}
      </text>
    </svg>
  );
};

const TiltGauge: React.FC<{ pitch: number; roll: number; limit: number; uid: string }> = ({
  pitch,
  roll,
  limit,
  uid,
}) => {
  const warn = Math.abs(roll) > limit || Math.abs(pitch) > 25;
  const off = clamp(pitch, -25, 25) * 1.4;
  return (
    <svg viewBox="0 0 120 104" className="h-full w-full">
      <defs>
        <clipPath id={`${uid}-tilt`}>
          <circle cx={60} cy={54} r={38} />
        </clipPath>
      </defs>
      <g clipPath={`url(#${uid}-tilt)`}>
        <g transform={`rotate(${-roll} 60 54) translate(0 ${off})`}>
          <rect x={-60} y={-100} width={240} height={154} fill="#0D3C4E" />
          <rect x={-60} y={54} width={240} height={154} fill="#362814" />
          <line x1={-60} y1={54} x2={180} y2={54} stroke="#EEF5FA" strokeWidth={1.2} />
          {[-20, -10, 10, 20].map((p) => (
            <g key={p}>
              <line x1={50} y1={54 - p * 1.4} x2={70} y2={54 - p * 1.4} stroke="#DCE4EA" strokeOpacity={0.6} />
              <text x={74} y={57 - p * 1.4} fontSize={6} fill="#DCE4EA" fillOpacity={0.6}>
                {p}
              </text>
            </g>
          ))}
        </g>
      </g>
      <circle cx={60} cy={54} r={38} fill="none" stroke={warn ? '#DC3C3C' : '#31404B'} strokeWidth={warn ? 2.5 : 1.5} />
      {[-limit, limit].map((l) => {
        const [x1, y1] = polar(60, 54, 38, l);
        const [x2, y2] = polar(60, 54, 44, l);
        return <line key={l} x1={x1} y1={y1} x2={x2} y2={y2} stroke="#DC3C3C" strokeWidth={2} />;
      })}
      {(() => {
        const [x, y] = polar(60, 54, 42, -roll);
        return <circle cx={x} cy={y} r={2.6} fill={warn ? '#DC3C3C' : '#38D2E8'} />;
      })()}
      <path d="M 40 55 L 53 55 L 57 61 L 60 55 L 63 61 L 67 55 L 80 55" fill="none" stroke="#E8A233" strokeWidth={2.2} strokeLinejoin="round" />
      <text x={60} y={8} textAnchor="middle" fontSize={8} fill="#667683" letterSpacing={1} fontFamily="JetBrains Mono, monospace">
        TILT / PITCH
      </text>
      <text x={60} y={102} textAnchor="middle" fontSize={8.5} fill={warn ? '#F89A9A' : '#CBD6DE'} fontFamily="JetBrains Mono, monospace">
        P {pitch >= 0 ? '+' : ''}
        {pitch.toFixed(1)}° R {roll >= 0 ? '+' : ''}
        {roll.toFixed(1)}°
      </text>
    </svg>
  );
};

const TelltaleTile: React.FC<{
  on: boolean;
  color: string;
  icon: IconType;
  label: string;
  blink?: boolean;
}> = ({ on, color, icon: Icon, label, blink }) => (
  <div
    className={`flex flex-col items-center justify-center gap-0.5 rounded-[2px] border px-1 py-1 transition-all ${
      on ? '' : 'border-[#202931] bg-[#0B0F13] text-[#4C5C68]'
    } ${blink ? 'hud-blink' : ''}`}
    style={
      on
        ? { borderColor: `${color}BB`, backgroundColor: `${color}1C`, color, boxShadow: `0 0 12px ${color}44` }
        : undefined
    }
    title={label}
  >
    <Icon className="h-3.5 w-3.5" />
    <span className="text-center font-mono-telemetry text-[8px] leading-tight">{label}</span>
  </div>
);

const VirtualClusterStage: React.FC<{
  uid: string;
  vehicle: VehicleKind;
  cfg: VehicleStageConfig;
  faults: FaultState;
  highVibOrTiltAlert: boolean;
  safetyTelltale: TelltaleState;
}> = React.memo(({ uid, vehicle, cfg, faults, highVibOrTiltAlert, safetyTelltale }) => {
  const { loop, esp32 } = useIsolatedHilLoop();
  const f = loop.frame;
  const meta = SOURCE_META[loop.source];
  const peakVib = loop.history.reduce((m, s) => Math.max(m, s.vib), 0);
  const vibMax =
    esp32.isLive
      ? Math.max(0.5, Math.min(3.0, Math.ceil(Math.max(peakVib, 0.35) * 2) / 2))
      : vehicle === 'suv'
        ? 0.25
        : 0.6;
  const vibLimit = esp32.isLive ? SHAKE_ALERT_THRESHOLD : vehicle === 'suv' ? 0.1 : 0.35;
  const vRatio = clamp(f.vbat / 16, 0, 1);
  const vColor = f.vbat < 7.5 ? '#DC3C3C' : f.vbat < 9.5 ? '#E8A233' : '#34B87A';
  const tiltWarn = Math.abs(f.roll) > cfg.rollLimitDeg || Math.abs(f.pitch) > 25 || highVibOrTiltAlert;
  const lowV = f.vbat < 9.0;
  const safetyColor =
    safetyTelltale === 'late'
      ? '#DC3C3C'
      : highVibOrTiltAlert || faults.dms
        ? '#E8A233'
        : '#34B87A';

  return (
    <div className="hud-grid-bg flex min-h-0 flex-1 flex-col justify-between gap-2.5 overflow-y-auto bg-[#070B0E] p-2.5 lg:p-3">
      {/* Top Status Strip inside Live HIL Stage */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Activity className="h-3.5 w-3.5 text-[#34B87A]" />
          <span className="text-[11px] font-semibold uppercase tracking-wider text-[#E6EFF5]">
            Live ESP32 + MPU6050 Hardware Loop · Virtual E-Cockpit
          </span>
        </div>
        <span className={`inline-flex items-center gap-1.5 rounded-[2px] border px-2 py-0.5 font-mono-telemetry text-[9.5px] ${meta.cls}`}>
          <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: meta.dot }} />
          {meta.label}
        </span>
      </div>

      {/* Row 1: 3 Primary Gauges (Speed, RPM, Tilt/Pitch Artificial Horizon) */}
      <div className="grid shrink-0 grid-cols-3 gap-2.5 rounded-[2px] border border-[#222C34] bg-[#0B1014] p-2.5 shadow-[inset_0_0_32px_rgba(56,210,232,0.05)]">
        <div className="h-[112px] xl:h-[126px]">
          <ArcGauge value={f.speed} max={cfg.speedMax} label="SPEED" unit="km/h" color="#38D2E8" sub={f.gear} />
        </div>
        <div className="h-[112px] xl:h-[126px]">
          <ArcGauge value={f.rpm} max={cfg.rpmMax} label="RPM" unit="rpm" color="#E8A233" redline={cfg.rpmRedline} />
        </div>
        <div className="h-[112px] xl:h-[126px]">
          <TiltGauge pitch={f.pitch} roll={f.roll} limit={cfg.rollLimitDeg} uid={uid} />
        </div>
      </div>

      {/* Row 2: Battery Rail + Live 6-DOF IMU Readouts */}
      <div className="grid shrink-0 grid-cols-1 gap-2.5 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
        <div className="rounded-[2px] border border-[#202931] bg-[#0F1418] p-2">
          <div className="flex items-center justify-between font-mono-telemetry text-[8.5px] uppercase tracking-wider text-[#6D7E8B]">
            <span>Battery Voltage</span>
            <span>ADC GPIO34</span>
          </div>
          <div className="mt-0.5 font-mono-telemetry text-lg font-bold leading-tight" style={{ color: vColor }}>
            {f.vbat.toFixed(2)}
            <span className="ml-1 text-[10px] text-[#8696A3]">V</span>
          </div>
          <div className="relative mt-1.5 h-2 rounded-[1px] bg-[#1D262D]">
            <div
              className="absolute inset-y-0 left-0 rounded-[1px] transition-all duration-75"
              style={{ width: `${vRatio * 100}%`, backgroundColor: vColor, boxShadow: `0 0 8px ${vColor}` }}
            />
            <div className="absolute -top-0.5 h-3 w-px bg-[#DC3C3C]" style={{ left: `${(6.5 / 16) * 100}%` }} />
            <div className="absolute -top-0.5 h-3 w-px bg-[#E8A233]" style={{ left: `${(9 / 16) * 100}%` }} />
          </div>
          <div className="mt-1 flex justify-between font-mono-telemetry text-[8px] text-[#6B7B87]">
            <span>6.5V crank</span>
            <span>9.0V min</span>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-1.5 rounded-[2px] border border-[#202931] bg-[#0F1418] p-2 font-mono-telemetry text-[9.5px]">
          <div className="rounded-[2px] border border-[#1B242B] bg-[#090D10] px-2 py-1">
            <div className="text-[8px] text-[#687986]">PITCH</div>
            <div className="font-bold text-[#7BE7F7]">
              {f.pitch >= 0 ? '+' : ''}
              {f.pitch.toFixed(1)}°
            </div>
          </div>
          <div className="rounded-[2px] border border-[#1B242B] bg-[#090D10] px-2 py-1">
            <div className="text-[8px] text-[#687986]">ROLL</div>
            <div className={`font-bold ${tiltWarn ? 'text-[#F87171]' : 'text-[#7BE7F7]'}`}>
              {f.roll >= 0 ? '+' : ''}
              {f.roll.toFixed(1)}°
            </div>
          </div>
          <div className="rounded-[2px] border border-[#1B242B] bg-[#090D10] px-2 py-1">
            <div className="text-[8px] text-[#687986]">VIBRATION</div>
            <div className={`font-bold ${f.vib > vibLimit ? 'text-[#F87171]' : 'text-[#F3C878]'}`}>
              {f.vib.toFixed(3)}g
            </div>
          </div>
          <div className="rounded-[2px] border border-[#1B242B] bg-[#090D10] px-2 py-1 text-[#93A4B1]">
            ax <span className="text-[#DCE4EA]">{f.ax.toFixed(3)}</span>g
          </div>
          <div className="rounded-[2px] border border-[#1B242B] bg-[#090D10] px-2 py-1 text-[#93A4B1]">
            ay <span className="text-[#DCE4EA]">{f.ay.toFixed(3)}</span>g
          </div>
          <div className="rounded-[2px] border border-[#1B242B] bg-[#090D10] px-2 py-1 text-[#93A4B1]">
            az <span className="text-[#DCE4EA]">{f.az.toFixed(3)}</span>g
          </div>
        </div>
      </div>

      {/* Row 3: Dual Live Waveforms (Vibration + IMU Tilt) — Flexible height to fit 1080p */}
      <div className="grid min-h-[126px] flex-1 grid-cols-1 gap-2.5 sm:grid-cols-2">
        <div className="flex min-h-[118px] flex-col rounded-[2px] border border-[#202931] bg-[#0F1418] p-2">
          <div className="flex shrink-0 items-center justify-between font-mono-telemetry text-[9px] uppercase tracking-wider text-[#6D7E8B]">
            <span className="flex items-center gap-1">
              <AudioWaveform className="h-3 w-3 text-[#E8A233]" />
              Live Vibration Waveform (g)
            </span>
            <span className={f.vib > vibLimit ? 'font-bold text-[#F89A9A]' : 'text-[#F2C777]'}>
              {f.vib.toFixed(3)} g
            </span>
          </div>
          <div className="mt-1 min-h-[82px] flex-1">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={loop.history} margin={{ top: 4, right: 2, bottom: 0, left: -28 }}>
                <defs>
                  <linearGradient id={`${uid}-vibfill`} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={highVibOrTiltAlert ? '#DC3C3C' : '#E8A233'} stopOpacity={0.5} />
                    <stop offset="100%" stopColor={highVibOrTiltAlert ? '#DC3C3C' : '#E8A233'} stopOpacity={0} />
                  </linearGradient>
                </defs>
                <XAxis dataKey="i" hide />
                <YAxis domain={[0, vibMax]} tick={{ fontSize: 8, fill: '#6D7E8B' }} tickCount={3} axisLine={false} tickLine={false} />
                <ReferenceLine y={vibLimit} stroke="#DC3C3C" strokeDasharray="3 3" strokeOpacity={0.75} />
                <Area
                  type="monotone"
                  dataKey="vib"
                  stroke={highVibOrTiltAlert ? '#DC3C3C' : '#E8A233'}
                  strokeWidth={1.6}
                  fill={`url(#${uid}-vibfill)`}
                  isAnimationActive={false}
                  dot={false}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="flex min-h-[118px] flex-col rounded-[2px] border border-[#202931] bg-[#0F1418] p-2">
          <div className="flex shrink-0 items-center justify-between font-mono-telemetry text-[9px] uppercase tracking-wider text-[#6D7E8B]">
            <span className="flex items-center gap-1">
              <Compass className="h-3 w-3 text-[#38D2E8]" />
              Live Tilt Waveform (Pitch / Roll °)
            </span>
            <span className="text-[#7BE7F7]">
              {f.pitch.toFixed(1)}° / {f.roll.toFixed(1)}°
            </span>
          </div>
          <div className="mt-1 min-h-[82px] flex-1">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={loop.history} margin={{ top: 4, right: 2, bottom: 0, left: -28 }}>
                <XAxis dataKey="i" hide />
                <YAxis domain={[-45, 45]} tick={{ fontSize: 8, fill: '#6D7E8B' }} tickCount={3} axisLine={false} tickLine={false} />
                <ReferenceLine y={0} stroke="#283540" strokeWidth={1} />
                <ReferenceLine y={cfg.rollLimitDeg} stroke="#DC3C3C" strokeDasharray="3 3" strokeOpacity={0.6} />
                <ReferenceLine y={-cfg.rollLimitDeg} stroke="#DC3C3C" strokeDasharray="3 3" strokeOpacity={0.6} />
                <Area
                  type="monotone"
                  dataKey="roll"
                  stroke="#38D2E8"
                  strokeWidth={1.6}
                  fill="#38D2E8"
                  fillOpacity={0.14}
                  isAnimationActive={false}
                  dot={false}
                />
                <Area
                  type="monotone"
                  dataKey="pitch"
                  stroke="#34C77B"
                  strokeWidth={1.3}
                  fill="none"
                  isAnimationActive={false}
                  dot={false}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Row 4: ASIL-B Safety Telltales */}
      <div className="grid shrink-0 grid-cols-[minmax(0,1.6fr)_repeat(3,minmax(0,1fr))] gap-2">
        <div
          className={`flex items-center gap-2 rounded-[2px] border px-2.5 py-1 transition-all ${
            safetyTelltale === 'pending' ? 'hud-blink' : ''
          }`}
          style={
            safetyTelltale === 'on' || safetyTelltale === 'late'
              ? {
                  borderColor: `${safetyColor}BB`,
                  backgroundColor: `${safetyColor}1C`,
                  color: safetyColor,
                  boxShadow: `0 0 16px ${safetyColor}44`,
                }
              : safetyTelltale === 'pending'
                ? { borderColor: '#E8A23366', color: '#E8A233' }
                : { borderColor: '#202931', color: '#4E5D69' }
          }
        >
          {faults.dms ? <Eye className="h-4 w-4 shrink-0" /> : <ShieldCheck className="h-4 w-4 shrink-0" />}
          <div className="min-w-0">
            <div className="truncate text-[10px] font-bold uppercase tracking-wide">
              ASIL-B {highVibOrTiltAlert ? 'Vib/Tilt' : faults.dms ? 'Drowsiness' : 'Safety'} Telltale
            </div>
            <div className="truncate font-mono-telemetry text-[8.5px] opacity-85">
              {safetyTelltale === 'off' && 'standby'}
              {safetyTelltale === 'pending' && 'oracle trace in flight…'}
              {safetyTelltale === 'on' && 'rendered ≤ 100 ms · ROI CRC ✓'}
              {safetyTelltale === 'late' && 'LATE render · ROI CRC ✗'}
            </div>
          </div>
        </div>
        <TelltaleTile on={lowV} color="#DC3C3C" icon={BatteryExclamationPoint} label="LOW VBAT" blink={lowV && f.vbat < 7.5} />
        <TelltaleTile
          on={tiltWarn}
          color={highVibOrTiltAlert ? '#DC3C3C' : '#E8A233'}
          icon={TriangleExclamationPoint}
          label={highVibOrTiltAlert ? 'VIB / TILT' : 'TILT'}
          blink={tiltWarn}
        />
        <TelltaleTile on={faults.can} color="#38D2E8" icon={Network} label="CAN 0x2F1" />
      </div>
    </div>
  );
});

/* ========================================================================== */
/*  BOTTOM DOCK — Software Version Timeline (v1.0 to v2.0) (Exact Video Twin) */
/* ========================================================================== */

const BottomTimelineDock: React.FC<{
  selected: VersionId;
  onSelect: (v: VersionId) => void;
  completed: RunRecord[];
}> = React.memo(({ selected, onSelect, completed }) => {
  const [collapsed, setCollapsed] = useState(false);

  const selectedIdx = Math.max(
    0,
    VERSIONS.findIndex((v) => v.id === selected),
  );
  const ver = VERSIONS[selectedIdx] ?? VERSIONS[2];
  const progressPct = selected === 'v1.0' ? 34 : selected === 'v1.2' ? 68 : 100;
  const isHead = ver.id === 'v2.0';
  const sessionPass = completed.filter((r) => r.pass).length;
  const sessionFail = completed.length - sessionPass;
  const hilPassed = isHead ? Math.min(ver.hilTotal, ver.hilPassed + sessionPass) : ver.hilPassed;
  const gateBlocked = isHead && sessionFail > 0;
  const silPct = ver.silTotal ? Math.round((ver.silPassed / ver.silTotal) * 100) : 0;
  const hilPct = ver.hilTotal ? Math.round((hilPassed / ver.hilTotal) * 100) : 0;

  return (
    <div className="shrink-0 border-t border-[#1F272E] bg-[#11161A]">
      <div className="studio-dock-header flex h-[24px] items-center justify-between px-3 text-[10.5px]">
        <div className="flex min-w-0 items-center gap-2">
          <span className="font-medium text-[#DCE5EC]">
            Software Version Timeline (v1.0 to v2.0)
          </span>
          <span className="hidden truncate font-mono-telemetry text-[9px] text-[#788A97] xl:inline">
            — {ver.id}: {ver.notes}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <span
            className={`rounded-[2px] border px-1.5 py-px font-mono-telemetry text-[8.5px] font-semibold ${
              !isHead
                ? 'border-[#34B87A]/45 bg-[#173024] text-[#7BE5B1]'
                : gateBlocked
                  ? 'border-[#DC3C3C]/55 bg-[#2E1215] text-[#F89A9A]'
                  : 'border-[#E8A233]/45 bg-[#362814] text-[#F3CA7A]'
            }`}
          >
            {!isHead ? 'RELEASED' : gateBlocked ? `GATE BLOCKED · ${sessionFail} FAIL` : 'IN VALIDATION'}
          </span>
          <button
            type="button"
            onClick={() => setCollapsed((v) => !v)}
            className="text-[#7B8B98] hover:text-[#E2ECF2]"
            title={collapsed ? 'Expand Timeline' : 'Collapse Timeline'}
          >
            <Minus className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {!collapsed && (
        <div className="grid grid-cols-1 gap-3 px-3 py-1.5 lg:grid-cols-[minmax(0,1.72fr)_minmax(0,1fr)] lg:items-center">
          <div>
            <div className="mb-1 flex items-center justify-between text-[10px]">
              <span className="font-medium text-[#C5D1DA]">SIL/HIL Testing Progress</span>
              <div className="flex items-center gap-1 font-mono-telemetry text-[9px]">
                {VERSIONS.map((v) => {
                  const active = v.id === selected;
                  return (
                    <button
                      key={v.id}
                      type="button"
                      onClick={() => onSelect(v.id)}
                      className={`rounded-[2px] border px-1.5 py-px transition ${
                        active
                          ? 'border-[#38D2E8] bg-[#142A33] font-bold text-[#8CECF9]'
                          : 'border-[#232D36] bg-[#0D1216] text-[#768794] hover:border-[#384754] hover:text-[#DCE4EA]'
                      }`}
                    >
                      {v.id}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="relative h-[13px] w-full rounded-[2px] border border-[#222C34] bg-[#0A0E12]">
              <div
                className="hud-sheen relative h-full overflow-hidden rounded-[1px] transition-all duration-500"
                style={{
                  width: `${progressPct}%`,
                  background: gateBlocked
                    ? 'linear-gradient(90deg, #E8A233 0%, #DC3C3C 100%)'
                    : 'linear-gradient(90deg, #E8A233 0%, #48C774 48%, #38D2E8 100%)',
                }}
              />

              {[
                { id: 'v1.0' as VersionId, pos: 34 },
                { id: 'v1.2' as VersionId, pos: 68 },
                { id: 'v2.0' as VersionId, pos: 98.5 },
              ].map((m) => {
                const isSel = selected === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => onSelect(m.id)}
                    title={`Jump to ${m.id}`}
                    style={{ left: `${m.pos}%` }}
                    className="group absolute top-1/2 z-10 -translate-x-1/2 -translate-y-1/2"
                  >
                    <span
                      className={`block h-[17px] w-[2px] transition ${
                        isSel ? 'bg-white shadow-[0_0_8px_#FFFFFF]' : 'bg-[#6F818F]/70 group-hover:bg-[#38D2E8]'
                      }`}
                    />
                  </button>
                );
              })}
            </div>

            <div className="mt-0.5 flex items-center justify-between font-mono-telemetry text-[8px] text-[#60707D]">
              <span>SOP v1.0 ({VERSIONS[0].date})</span>
              <span>AIS-184 v1.2 ({VERSIONS[1].date})</span>
              <span className="text-[#8EB0BE]">HEAD v2.0 ({VERSIONS[2].date})</span>
            </div>
          </div>

          <div className="space-y-1 border-t border-[#1E262D] pt-1.5 lg:border-l lg:border-t-0 lg:pl-3 lg:pt-0">
            <div className="flex items-center justify-between text-[10px]">
              <span className="font-medium text-[#C5D1DA]">Gate Coverage</span>
              <span className="font-mono-telemetry text-[9px] text-[#7D8F9C]">
                SIL {ver.silPassed}/{ver.silTotal} · HIL {hilPassed}/{ver.hilTotal}
              </span>
            </div>

            <div className="flex items-center gap-2">
              <div className="relative h-[10px] flex-1 overflow-hidden rounded-[2px] border border-[#222C34] bg-[#0A0E12]">
                <div
                  className="hud-sheen relative h-full overflow-hidden transition-all duration-500"
                  style={{
                    width: `${silPct}%`,
                    background: 'linear-gradient(90deg, #278EA5 0%, #38D2E8 100%)',
                  }}
                />
              </div>
              <span className="w-9 text-right font-mono-telemetry text-[9.5px] font-semibold text-[#6EE7F7]">
                {silPct}%
              </span>
            </div>

            <div className="flex items-center gap-2">
              <div className="relative h-[13px] flex-1 overflow-hidden rounded-[2px] border border-[#222C34] bg-[#0A0E12]">
                <div
                  className="hud-sheen relative flex h-full items-center justify-center overflow-hidden transition-all duration-500"
                  style={{
                    width: `${hilPct}%`,
                    background: gateBlocked
                      ? 'linear-gradient(90deg, #B83232 0%, #DC3C3C 100%)'
                      : 'linear-gradient(90deg, #248F5C 0%, #34C77B 100%)',
                  }}
                >
                  <span className="font-mono-telemetry text-[8.5px] font-bold tracking-wide text-[#06130D]">
                    {gateBlocked ? 'Blocked' : hilPct >= 99 ? 'Completed' : 'Running HIL'}
                  </span>
                </div>
              </div>
              <span
                className={`w-9 text-right font-mono-telemetry text-[9.5px] font-semibold ${
                  gateBlocked ? 'text-[#F89A9A]' : 'text-[#6FE3A8]'
                }`}
              >
                {hilPct}%
              </span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
});

/* ========================================================================== */
/*  RIGHT DOCK WIDGET 1 — Isolated 20 Hz Live ESP32 IMU Mini-Oscilloscope     */
/* ========================================================================== */

const TelemetryOscilloscopeWidget: React.FC<{
  onOpenCluster: () => void;
}> = React.memo(({ onOpenCluster }) => {
  const { loop } = useIsolatedHilLoop();
  const meta = SOURCE_META[loop.source];
  const samples = loop.history.slice(-64);
  const w = 280;
  const h1 = 30;
  const h2 = 22;
  const maxVibScale = Math.max(0.35, ...samples.map((s) => s.vib));

  const imuPoints = samples
    .map((s, idx) => {
      const x = (idx / Math.max(1, samples.length - 1)) * w;
      const y = h1 / 2 - clamp(s.imu, -1.2, 1.2) * (h1 * 0.38);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  const vibPoints = samples
    .map((s, idx) => {
      const x = (idx / Math.max(1, samples.length - 1)) * w;
      const norm = clamp(s.vib / maxVibScale, 0, 1);
      const y = h2 - 3 - norm * (h2 - 6);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  return (
    <section className="border-b border-[#1E262D]">
      <div className="studio-dock-header flex h-[25px] items-center justify-between px-2.5 text-[10.5px] font-medium">
        <span className="truncate">Live ESP32 IMU Telemetry</span>
        <div className="flex items-center gap-1.5">
          <span className="flex items-center gap-1 font-mono-telemetry text-[8.5px]" style={{ color: meta.dot }}>
            <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: meta.dot }} />
            {meta.label}
          </span>
          <button
            type="button"
            onClick={onOpenCluster}
            title="Open Full Live ESP32 HIL & Oracle View"
            className="p-0.5 text-[#7E8E9B] hover:text-[#38D2E8]"
          >
            <ExternalLink className="h-3 w-3" />
          </button>
        </div>
      </div>

      <div className="bg-[#0D1115] px-2 py-1.5">
        <div className="mb-0.5 flex items-center justify-between font-mono-telemetry text-[8.5px] text-[#758694]">
          <span>Tilt / IMU</span>
          <span className="text-[#8CECF9]">
            P {loop.frame.pitch >= 0 ? '+' : ''}
            {loop.frame.pitch.toFixed(1)}° · R {loop.frame.roll >= 0 ? '+' : ''}
            {loop.frame.roll.toFixed(1)}°
          </span>
        </div>

        <div className="rounded-[2px] border border-[#1B242B] bg-[#080C0F] p-0.5">
          <svg viewBox={`0 0 ${w} ${h1}`} className="h-[28px] w-full overflow-visible">
            <line x1={0} y1={15} x2={w} y2={15} stroke="#172027" strokeWidth="0.7" />
            {imuPoints && (
              <polyline
                fill="none"
                stroke="#38D2E8"
                strokeWidth="1.2"
                points={imuPoints}
                style={{ filter: 'drop-shadow(0 0 3px rgba(56,210,232,0.55))' }}
              />
            )}
          </svg>
        </div>

        <div className="mb-0.5 mt-1 flex items-center justify-between font-mono-telemetry text-[8.5px] text-[#758694]">
          <span>Vib / VBAT</span>
          <span className="text-[#E8C15A]">
            {loop.frame.vib.toFixed(3)}g · {loop.frame.vbat.toFixed(2)}V
          </span>
        </div>

        <div className="rounded-[2px] border border-[#1B242B] bg-[#080C0F] p-0.5">
          <svg viewBox={`0 0 ${w} ${h2}`} className="h-[20px] w-full overflow-visible">
            <line x1={0} y1={11} x2={w} y2={11} stroke="#172027" strokeWidth="0.7" />
            {vibPoints && (
              <polyline
                fill="none"
                stroke="#DFB942"
                strokeWidth="1.2"
                points={vibPoints}
                style={{ filter: 'drop-shadow(0 0 3px rgba(223,185,66,0.45))' }}
              />
            )}
          </svg>
        </div>
      </div>
    </section>
  );
});

/* ========================================================================== */
/*  RIGHT DOCK WIDGET 2 — Software Change Explorer (Memoized)                 */
/* ========================================================================== */

const SoftwareChangeExplorer: React.FC<{
  focus: FocusKey;
  vehicleProfile: VehicleProfile;
  onSelect: (key: FocusKey) => void;
}> = React.memo(({ focus, vehicleProfile, onSelect }) => {
  const activeGroup = useMemo(() => {
    if (focus.startsWith('group:')) {
      const gid = focus.slice(6) as GroupId;
      return BRANCH_TREE.find((g) => g.id === gid) ?? BRANCH_TREE[0];
    }
    return (
      BRANCH_TREE.find((g) => g.children.some((c) => c.id === focus)) ?? BRANCH_TREE[0]
    );
  }, [focus]);

  const activeLeaf = focus.startsWith('group:') ? activeGroup.children[0] : LEAF_BY_ID[focus as LeafId];

  const explorerItems = useMemo(() => {
    const pickMod =
      activeGroup.children.find((c) => c.tag === 'MODIFIED') ??
      ALL_LEAVES.find((c) => c.tag === 'MODIFIED')!;
    const pickAdd =
      activeGroup.children.find((c) => c.tag === 'ADDED') ??
      ALL_LEAVES.find((c) => c.tag === 'ADDED')!;
    const pickUnc =
      activeGroup.children.find((c) => c.tag === 'UNCHANGED') ??
      ALL_LEAVES.find((c) => c.tag === 'UNCHANGED')!;
    const list = [pickMod, pickAdd, pickUnc];
    if (activeLeaf && !list.some((x) => x.id === activeLeaf.id)) {
      list[0] = activeLeaf;
    }
    return list;
  }, [activeGroup, activeLeaf]);

  const ecu = activeLeaf?.profileEcuId
    ? vehicleProfile.ecus.find((e) => e.id === activeLeaf.profileEcuId)
    : undefined;

  return (
    <section className="border-b border-[#1E262D]">
      <div className="studio-dock-header flex h-[25px] items-center justify-between px-2.5 text-[10.5px] font-medium">
        <span>Software Change Explorer</span>
        <span className="font-mono-telemetry text-[9px] text-[#7D8F9C]">{activeLeaf.canId}</span>
      </div>

      <div className="space-y-1 bg-[#101519] p-2">
        <div className="space-y-1">
          {explorerItems.map((leaf) => {
            const st = TAG_STYLE[leaf.tag];
            const isSel = activeLeaf.id === leaf.id;
            return (
              <button
                key={leaf.id}
                type="button"
                onClick={() => onSelect(leaf.id)}
                className={`flex w-full items-center justify-between rounded-[2px] border border-transparent border-l-[3px] px-2 py-0.5 text-left text-[10px] font-medium transition ${st.barBg} ${st.text} ${
                  isSel ? 'ring-1 ring-white/25' : ''
                }`}
                style={{ borderLeftColor: st.barBorder }}
              >
                <span className="truncate">
                  <span className="font-mono-telemetry text-[9px] font-bold">[{st.short}]</span>{' '}
                  {leaf.label}
                </span>
                <span className="ml-1 shrink-0 font-mono-telemetry text-[8.5px] opacity-80">
                  {leaf.version}
                </span>
              </button>
            );
          })}
        </div>

        <div className="grid grid-cols-2 gap-x-2 gap-y-0.5 rounded-[2px] border border-[#1E272F] bg-[#0B0F13] px-2 py-1 font-mono-telemetry text-[8.5px] text-[#7E8F9C]">
          <div className="truncate">
            ECU: <span className="text-[#CBD6DE]">{activeLeaf.ecu}</span>
          </div>
          <div className="truncate text-right">
            ASIL: <span className="text-[#38D2E8]">{ecu && ecu.active ? ecu.asil : activeLeaf.asil}</span>
          </div>
        </div>
      </div>
    </section>
  );
});

/* ========================================================================== */
/*  RIGHT DOCK WIDGET 3 — Cross-Modal Oracle (180° Arc Gauge + Exact Logic)   */
/* ========================================================================== */

const OracleConsole: React.FC<{
  trace: OracleTrace;
  faults: FaultState;
  highVibOrTiltAlert: boolean;
  runId: number;
  history: RunRecord[];
  expandedChannels?: boolean;
  onPhase: (p: TracePhase) => void;
  onComplete: (t: OracleTrace, runId: number) => void;
}> = React.memo(({
  trace,
  faults,
  highVibOrTiltAlert,
  runId,
  history,
  expandedChannels = false,
  onPhase,
  onComplete,
}) => {
  const [manualToggle, setManualToggle] = useState<boolean | null>(null);
  const showDetails = manualToggle ?? expandedChannels;
  const currentRunKey = `${trace.key}:${runId}`;
  const [progress, setProgress] = useState<{ runKey: string; elapsed10: number; done: boolean }>({
    runKey: currentRunKey,
    elapsed10: 0,
    done: false,
  });
  const onPhaseRef = useRef(onPhase);
  const onCompleteRef = useRef(onComplete);
  useEffect(() => {
    onPhaseRef.current = onPhase;
    onCompleteRef.current = onComplete;
  });

  useEffect(() => {
    const [a, b] = trace.segments.map((s) => s.ms10);
    const total = trace.total10;
    const start = performance.now();
    let raf = 0;
    let lastPhase: TracePhase = 'idle';
    const step = () => {
      const e10 = Math.min(total, ((performance.now() - start) / SLOW_MO) * 10);
      const isFinished = e10 >= total;
      setProgress({ runKey: currentRunKey, elapsed10: e10, done: isFinished });
      const ph: TracePhase = isFinished ? 'done' : e10 < a ? 'A' : e10 < a + b ? 'B' : 'C';
      if (ph !== lastPhase) {
        lastPhase = ph;
        onPhaseRef.current(ph);
      }
      if (!isFinished) {
        raf = requestAnimationFrame(step);
      } else {
        onCompleteRef.current(trace, runId);
      }
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [trace, runId, currentRunKey]);

  const elapsed10 = progress.runKey === currentRunKey ? progress.elapsed10 : 0;
  const done = progress.runKey === currentRunKey && progress.done;

  const scaleMax = Math.max(1500, Math.ceil((trace.total10 + 180) / 250) * 250);
  const pct = (ms10: number) => `${clamp((ms10 / scaleMax) * 100, 0, 100)}%`;
  const segs = trace.segments.map((s, idx) => ({
    ...s,
    start: trace.segments.slice(0, idx).reduce((acc, item) => acc + item.ms10, 0),
  }));
  const over = elapsed10 > DEADLINE_MS10;
  const margin10 = DEADLINE_MS10 - trace.total10;
  const stressInjected = faults.ffi || faults.can || highVibOrTiltAlert;
  const crimsonAlert = stressInjected || over || (done && !trace.pass);

  const gaugeMaxMs10 = 1500;
  const gaugeFrac = clamp(elapsed10 / gaugeMaxMs10, 0, 1);
  const gaugeAngle = -90 + gaugeFrac * 180;
  const deadlineAngle = -90 + (DEADLINE_MS10 / gaugeMaxMs10) * 180;
  const gaugeStrokeColor = crimsonAlert
    ? '#DC3C3C'
    : elapsed10 > 750
      ? '#E8A233'
      : '#34B87A';

  return (
    <section
      className={`border-b border-[#1E262D] transition-colors ${
        crimsonAlert ? 'bg-[#180C0F]' : 'bg-[#101519]'
      }`}
    >
      <div className="studio-dock-header flex h-[25px] items-center justify-between px-2.5 text-[10.5px] font-medium">
        <span className="flex items-center gap-1.5">
          <span>Cross-Modal Oracle</span>
          {crimsonAlert && (
            <span className="hud-blink rounded-[2px] bg-[#DC3C3C] px-1 font-mono-telemetry text-[8px] font-bold text-white">
              {highVibOrTiltAlert ? 'VIB/TILT' : 'BREACH'}
            </span>
          )}
        </span>
        <button
          type="button"
          onClick={() => setManualToggle((prev) => !(prev ?? expandedChannels))}
          className="font-mono-telemetry text-[9px] text-[#7D8F9C] hover:text-[#38D2E8]"
        >
          {showDetails ? 'Compact' : 'A→B→C'}
        </button>
      </div>

      <div className="px-2.5 py-1.5">
        <div className="relative mx-auto flex flex-col items-center">
          <svg viewBox="0 0 200 100" className="h-[68px] w-[182px]">
            <path
              d={arcPath(100, 88, 68, -90, 90)}
              fill="none"
              stroke="#242E36"
              strokeWidth={11}
              strokeLinecap="butt"
            />
            <path
              d={arcPath(100, 88, 68, deadlineAngle, 90)}
              fill="none"
              stroke="#DC3C3C"
              strokeOpacity={0.35}
              strokeWidth={11}
            />
            {gaugeFrac > 0.005 && (
              <path
                d={arcPath(100, 88, 68, -90, gaugeAngle)}
                fill="none"
                stroke={gaugeStrokeColor}
                strokeWidth={11}
                style={{ filter: `drop-shadow(0 0 6px ${gaugeStrokeColor}88)` }}
              />
            )}
            {(() => {
              const [x1, y1] = polar(100, 88, 59, deadlineAngle);
              const [x2, y2] = polar(100, 88, 76, deadlineAngle);
              return <line x1={x1} y1={y1} x2={x2} y2={y2} stroke="#EF4444" strokeWidth={2} />;
            })()}
            <text
              x={100}
              y={70}
              textAnchor="middle"
              fontSize={21}
              fontWeight={700}
              fill={crimsonAlert ? '#F89A9A' : '#EEF5FA'}
              fontFamily="JetBrains Mono, monospace"
            >
              {fmt10(elapsed10)}ms
            </text>
            <text
              x={100}
              y={86}
              textAnchor="middle"
              fontSize={9}
              fontWeight={600}
              fill={!done ? '#7BE7F7' : trace.pass ? '#6CE3A7' : '#F89A9A'}
              fontFamily="JetBrains Mono, monospace"
            >
              {!done
                ? `TRACING (×${SLOW_MO})`
                : trace.pass
                  ? '(PASS < 100ms)'
                  : '(FAIL > 100ms)'}
            </text>
            <text x={24} y={98} fontSize={8} fill="#667784" fontFamily="JetBrains Mono, monospace">
              0ms
            </text>
            <text x={154} y={98} fontSize={8} fill="#667784" fontFamily="JetBrains Mono, monospace">
              150ms
            </text>
          </svg>
        </div>

        <div className="mt-0.5">
          <div className="mb-0.5 flex items-center justify-between font-mono-telemetry text-[8.5px] text-[#7A8C99]">
            <span>A→B→C · CRC32 {hex(trace.roiCrc, 8)}</span>
            <span className={margin10 < 0 ? 'font-bold text-[#F89A9A]' : 'text-[#6CE3A7]'}>
              {margin10 >= 0 ? `+${fmt10(margin10)}ms` : `-${fmt10(Math.abs(margin10))}ms`}
            </span>
          </div>
          <div className="relative h-2.5 overflow-hidden rounded-[2px] border border-[#222C34] bg-[#070B0E]">
            <div
              className="pointer-events-none absolute inset-y-0 right-0"
              style={{
                left: pct(DEADLINE_MS10),
                background:
                  'repeating-linear-gradient(-45deg, rgba(220,60,60,0.2) 0 4px, rgba(220,60,60,0.05) 4px 8px)',
              }}
            />
            {segs.map((s) => {
              const fill = clamp((elapsed10 - s.start) / s.ms10, 0, 1);
              const segStressed = (s.key === 'B' && faults.can) || (s.key === 'C' && faults.ffi);
              const segColor = segStressed ? '#DC3C3C' : CHANNEL_COLOR[s.key];
              return (
                <div
                  key={s.key}
                  className="absolute inset-y-0 overflow-hidden"
                  style={{ left: pct(s.start), width: pct(s.ms10) }}
                >
                  <div
                    className="h-full"
                    style={{ width: `${fill * 100}%`, backgroundColor: segColor }}
                  />
                </div>
              );
            })}
            <div
              className="pointer-events-none absolute inset-y-0 w-[1.5px] bg-[#EF4444]"
              style={{ left: pct(DEADLINE_MS10) }}
            />
          </div>
        </div>

        {showDetails && (
          <div className="mt-1.5 space-y-1 border-t border-[#1D252C] pt-1.5">
            {segs.map((s) => {
              const segElapsed = clamp(elapsed10 - s.start, 0, s.ms10);
              const stressed = (s.key === 'B' && faults.can) || (s.key === 'C' && faults.ffi);
              const chColor = stressed ? '#DC3C3C' : CHANNEL_COLOR[s.key];
              return (
                <div
                  key={s.key}
                  className="rounded-[2px] border border-[#1E272E] bg-[#0B0F13] px-2 py-0.5 font-mono-telemetry text-[8.5px]"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-[#D6E1E8]">
                      <span style={{ color: chColor }}>[{s.key}]</span> {s.label}
                    </span>
                    <span className={stressed ? 'text-[#F89A9A]' : 'text-[#E6EFF5]'}>
                      {fmt10(segElapsed)} ms
                    </span>
                  </div>
                  <div className="truncate text-[8px] text-[#6D7E8B]" title={s.detail}>
                    {s.detail}
                  </div>
                </div>
              );
            })}

            <div className="flex items-center gap-1.5 rounded-[2px] border border-[#38D2E8]/30 bg-[#0D1E25] px-2 py-0.5 text-[8.5px] text-[#8CECF9]">
              <Lock className="h-3 w-3 shrink-0" />
              <span className="truncate">100% Deterministic OpenCV/CRC Oracle</span>
            </div>

            {history.length > 0 && (
              <div className="space-y-0.5 pt-0.5 font-mono-telemetry text-[8px] text-[#7A8C99]">
                {history.slice(0, 2).map((r) => (
                  <div key={r.id} className="flex items-center justify-between gap-1">
                    <span className="truncate">
                      #{r.id} {r.vehicle === 'suv' ? 'SUV' : 'TRC'} {r.faultsLabel}
                    </span>
                    <span className={r.pass ? 'text-[#6CE3A7]' : 'text-[#F89A9A]'}>
                      {fmt10(r.total10)}ms {r.pass ? 'PASS' : 'FAIL'}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
});

/* ========================================================================== */
/*  RIGHT DOCK WIDGET 4 — Testing Impact Panel + Fault Injector (Memoized)    */
/* ========================================================================== */

const TestingImpactFaultPanel: React.FC<{
  faults: FaultState;
  highVibOrTiltAlert: boolean;
  trace: OracleTrace;
  heat: number;
  onHeatChange: (v: number) => void;
  onToggleFault: (id: FaultId) => void;
  compactGrid?: boolean;
}> = React.memo(({
  faults,
  highVibOrTiltAlert,
  trace,
  heat,
  onHeatChange,
  onToggleFault,
  compactGrid = false,
}) => {
  const armed = FAULT_ORDER.filter((f) => faults[f]).length;
  const hasHazard = armed > 0 || highVibOrTiltAlert || !trace.pass;

  return (
    <section className="border-b border-[#1E262D] bg-[#101519]">
      <div className="studio-dock-header flex h-[25px] items-center justify-between px-2.5 text-[10.5px] font-medium">
        <span className="flex items-center gap-1.5">
          <span>Fault Injector &amp; Impact</span>
          {armed > 0 && (
            <span className="rounded-[2px] bg-[#DC3C3C]/25 px-1 font-mono-telemetry text-[8.5px] text-[#F89A9A]">
              {armed}/4
            </span>
          )}
        </span>
        <button
          type="button"
          role="switch"
          aria-checked={heat > 0}
          onClick={() => onHeatChange(heat > 0 ? 0 : 88)}
          title="Toggle Thermal Heatmap Overlay"
          className={`relative h-3.5 w-6.5 rounded-full transition-colors ${
            heat > 0 ? 'bg-[#38D2E8]' : 'bg-[#2B353F]'
          }`}
        >
          <span
            className={`absolute top-0.5 h-2.5 w-2.5 rounded-full bg-white transition-all ${
              heat > 0 ? 'left-3.5' : 'left-0.5'
            }`}
          />
        </button>
      </div>

      <div className="space-y-1.5 p-2">
        {hasHazard ? (
          <div className="hud-crimson-alert flex items-start gap-1.5 rounded-[2px] border border-[#B83232] bg-[#2D1114] px-2 py-1 text-[9.5px] leading-snug text-[#F9C6C6]">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#EF4444]" />
            <div>
              <span className="font-bold text-[#FCA5A5]">CRITICAL:</span>{' '}
              {!trace.pass
                ? `Hard FFI Latency Breach (${fmt10(trace.total10)}ms > 100ms) on ${trace.faultsLabel}`
                : highVibOrTiltAlert
                  ? 'HIGH VIBRATION / TILT ALERT on ESP32 IMU 0x185'
                  : `Active HIL Stress Injection (${trace.faultsLabel})`}
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-1">
            <div className="flex items-center justify-between rounded-[2px] border border-[#244535] bg-[#162920] px-1.5 py-0.5 text-[9px]">
              <span className="flex items-center gap-1 text-[#D2ECDE]">
                <CheckCircle2 className="h-3 w-3 text-[#34C77B]" />
                SIL Gate
              </span>
              <span className="font-mono-telemetry font-bold text-[#4ADE80]">PASS</span>
            </div>
            <div className="flex items-center justify-between rounded-[2px] border border-[#244535] bg-[#162920] px-1.5 py-0.5 text-[9px]">
              <span className="flex items-center gap-1 text-[#D2ECDE]">
                <ShieldCheck className="h-3 w-3 text-[#34C77B]" />
                {trace.replayHash}
              </span>
              <span className="font-mono-telemetry font-bold text-[#4ADE80]">OK</span>
            </div>
          </div>
        )}

        {/* Interactive Fault Injector Controls */}
        <div className={compactGrid ? 'grid grid-cols-2 gap-1' : 'space-y-1'}>
          {FAULTS.map((fd) => {
            const Icon = fd.icon;
            const on = faults[fd.id];
            return (
              <button
                key={fd.id}
                type="button"
                aria-pressed={on}
                onClick={() => onToggleFault(fd.id)}
                title={fd.effect}
                className={`flex w-full items-center gap-1.5 rounded-[2px] border px-2 py-1 text-left text-[9.5px] transition ${
                  on
                    ? 'border-[#DC3C3C]/80 bg-[#2C1215] text-[#FCE0E0]'
                    : 'border-[#1E272E] bg-[#0B0F13] text-[#9BAAB6] hover:border-[#344350] hover:text-[#E5EFF6]'
                }`}
              >
                <Icon className={`h-3 w-3 shrink-0 ${on ? 'text-[#F87171]' : 'text-[#667784]'}`} />
                <span className="min-w-0 flex-1 truncate">{fd.shortLabel}</span>
                <span
                  className={`shrink-0 rounded-[1px] px-1 font-mono-telemetry text-[7.5px] font-bold ${
                    on ? 'bg-[#DC3C3C] text-white' : 'bg-[#1A2229] text-[#667683]'
                  }`}
                >
                  {on ? 'ON' : 'OFF'}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </section>
  );
});

/* ========================================================================== */
/*  RIGHT DOCK WIDGET 5 — 150% Variant DNA Change-Impact Graph (Memoized)     */
/* ========================================================================== */

const MiniVariantDnaGraph: React.FC<{
  focus: FocusKey;
  faults: FaultState;
  onOpenVarTrace?: () => void;
}> = React.memo(({ focus, faults, onOpenVarTrace }) => {
  const leaf = focus.startsWith('group:')
    ? BRANCH_TREE.find((g) => `group:${g.id}` === focus)?.children[0] ?? LEAF_BY_ID.dms
    : LEAF_BY_ID[focus as LeafId];
  const stressed = faults.ffi || faults.can || faults.crank || faults.dms;
  const topAccent = stressed ? '#DC3C3C' : '#E8A233';

  return (
    <section className="bg-[#101519]">
      <div className="studio-dock-header flex h-[25px] items-center justify-between px-2.5 text-[10.5px] font-medium">
        <span className="truncate">150% Variant DNA Change-Impact</span>
        <button
          type="button"
          onClick={onOpenVarTrace}
          title="Open Full VarTrace-XIL 150% DNA Graph"
          className="p-0.5 text-[#7E8E9B] hover:text-[#38D2E8]"
        >
          <ExternalLink className="h-3 w-3" />
        </button>
      </div>

      <div className="bg-[#0B0F13] px-2 py-1.5">
        <svg viewBox="0 0 280 116" className="h-[80px] w-full">
          <defs>
            <marker id="vt-arrow-amber" viewBox="0 0 6 6" refX="5" refY="3" markerWidth="5" markerHeight="5" orient="auto">
              <path d="M0,0 L6,3 L0,6 Z" fill={topAccent} />
            </marker>
            <marker id="vt-arrow-green" viewBox="0 0 6 6" refX="5" refY="3" markerWidth="5" markerHeight="5" orient="auto">
              <path d="M0,0 L6,3 L0,6 Z" fill="#34B87A" />
            </marker>
          </defs>

          <line x1="140" y1="24" x2="54" y2="54" stroke={topAccent} strokeWidth="1.2" markerEnd="url(#vt-arrow-amber)" />
          <line x1="140" y1="24" x2="140" y2="48" stroke={topAccent} strokeWidth="1.2" markerEnd="url(#vt-arrow-amber)" />
          <line x1="140" y1="24" x2="226" y2="54" stroke={topAccent} strokeWidth="1.2" markerEnd="url(#vt-arrow-amber)" />
          <line x1="64" y1="62" x2="112" y2="62" stroke={topAccent} strokeWidth="1.1" />
          <line x1="54" y1="74" x2="128" y2="96" stroke="#34B87A" strokeWidth="1.2" markerEnd="url(#vt-arrow-green)" />
          <line x1="140" y1="76" x2="140" y2="92" stroke="#34B87A" strokeWidth="1.2" markerEnd="url(#vt-arrow-green)" />
          <line x1="226" y1="74" x2="152" y2="96" stroke="#34B87A" strokeWidth="1.2" markerEnd="url(#vt-arrow-green)" />

          <rect x="82" y="6" width="116" height="19" rx="2" fill="#3B2E17" stroke={topAccent} strokeWidth="1" />
          <text x="140" y="18.5" textAnchor="middle" fontSize="8.5" fontWeight={600} fill="#F7E4C0" fontFamily="JetBrains Mono, monospace">
            {leaf.code} · {leaf.canId}
          </text>

          <circle cx="48" cy="62" r="10" fill="#2A2010" stroke="#E8A233" strokeWidth="1.5" />
          <circle cx="48" cy="62" r="4.5" fill="#FFBC49" />
          <text x="48" y="83" textAnchor="middle" fontSize="7.5" fill="#9FB0BC">
            Sensor Node
          </text>

          <rect x="112" y="50" width="56" height="24" rx="2" fill="#172A22" stroke="#34B87A" strokeWidth="1.2" />
          <text x="140" y="61" textAnchor="middle" fontSize="7.5" fontWeight={600} fill="#CCF4E0">
            CGW / CAN
          </text>
          <text x="140" y="70" textAnchor="middle" fontSize="6.5" fill="#7CE3B0" fontFamily="JetBrains Mono, monospace">
            E2E P01
          </text>

          <circle cx="232" cy="62" r="10" fill="#162820" stroke="#34B87A" strokeWidth="1.5" />
          <circle cx="232" cy="62" r="4" fill="#38D2E8" />
          <text x="232" y="83" textAnchor="middle" fontSize="7.5" fill="#9FB0BC">
            E-Cockpit
          </text>

          <circle cx="140" cy="99" r="8" fill="#172E25" stroke="#34B87A" strokeWidth="1.4" />
          <circle cx="140" cy="99" r="3.5" fill="#4CE09B" />
          <text x="140" y="114" textAnchor="middle" fontSize="7.5" fill="#9FB0BC">
            150% Variant Delta Slice
          </text>
        </svg>
      </div>
    </section>
  );
});

/* ========================================================================== */
/*  Root Module (All Logic Preserved 100% + 1080p Stage-Ready Layout)         */
/* ========================================================================== */

interface DigitalTwinHILProps {
  profile: VehicleProfile;
  hilStatus: HilHardwareStatus;
  telemetry: TelemetryPacket;
  esp32?: Esp32SerialState;
  simMode?: boolean;
  onSimModeChange?: React.Dispatch<React.SetStateAction<boolean>>;
  onProfileChange?: (id: VehicleProfileId) => void;
  onNavigateTab?: (tab: WorkbenchTabId) => void;
  leftDockOpen?: boolean;
}

const vehicleForProfile = (id: VehicleProfile['id']): VehicleKind | null =>
  id === 'agri-tractor' ? 'tractor' : id === 'tata-suv' ? 'suv' : null;

export const DigitalTwinHIL: React.FC<DigitalTwinHILProps> = ({
  profile,
  hilStatus,
  telemetry,
  esp32: esp32Prop,
  simMode: simModeProp,
  onSimModeChange: onSimModeChangeProp,
  onProfileChange,
  onNavigateTab,
  leftDockOpen = true,
}) => {
  const uid = `dt${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const hilCtx = useHilStatus();
  const esp32 = esp32Prop ?? hilCtx?.esp32;
  const controlledSimMode = simModeProp ?? hilCtx?.simMode;
  const onControlledSimModeChange = onSimModeChangeProp ?? hilCtx?.setSimMode;
  const sidebarSlot = hilCtx?.sidebarSlot ?? null;

  // Preload all 4 SUV & Tractor CAD + Thermal PNGs immediately on mount
  useEffect(() => {
    preloadVehicleAssets(() => {});
  }, []);

  const [vehicle, setVehicle] = useState<VehicleKind>(() => vehicleForProfile(profile.id) ?? 'suv');
  const [syncedProfileId, setSyncedProfileId] = useState(profile.id);
  const [runId, setRunId] = useState(1);
  const [morphKey, setMorphKey] = useState(0);
  const [centerMode, setCenterMode] = useState<CenterViewMode>('cad');
  const [highVibOrTiltAlert, setHighVibOrTiltAlert] = useState(false);
  const [imuHotspotActive, setImuHotspotActive] = useState(false);

  if (syncedProfileId !== profile.id) {
    setSyncedProfileId(profile.id);
    const next = vehicleForProfile(profile.id);
    if (next && next !== vehicle) {
      setVehicle(next);
      setMorphKey((k) => k + 1);
      setRunId((r) => r + 1);
    }
  }

  const [expanded, setExpanded] = useState<Record<GroupId, boolean>>({
    adas: true,
    cockpit: true,
    power: true,
    connectivity: true,
  });
  const [selected, setSelected] = useState<FocusKey>('dms');
  const [hovered, setHovered] = useState<FocusKey | null>(null);
  const [cameraHover, setCameraHover] = useState<FocusKey | null>(null);
  const [autoZoom, setAutoZoom] = useState(true);
  const [zoomLocked, setZoomLocked] = useState(false);
  const [heat, setHeat] = useState(0);
  const [faults, setFaults] = useState<FaultState>(NO_FAULTS);
  const [crankEpoch, setCrankEpoch] = useState<number | null>(null);
  const [phase, setPhase] = useState<TracePhase>('idle');
  const [completed, setCompleted] = useState<RunRecord[]>([]);
  const [version, setVersion] = useState<VersionId>('v2.0');

  const focus = hovered ?? cameraHover ?? selected;
  const cameraFocus: FocusKey | null = cameraHover ?? (zoomLocked ? selected : null);
  const focusLeaves = useMemo(() => new Set(leavesForFocus(focus)), [focus]);
  const primaryLeaf = focus.startsWith('group:') ? null : (focus as LeafId);
  const cfg = STAGES[vehicle];
  const vehicleProfile = useMemo(
    () => VEHICLE_PROFILES.find((p) => p.id === cfg.profileId) ?? profile,
    [cfg.profileId, profile],
  );
  const trace = useMemo(
    () => computeTrace(vehicle, faults, highVibOrTiltAlert),
    [vehicle, faults, highVibOrTiltAlert],
  );

  const safetyTelltale: TelltaleState =
    phase === 'idle' || phase === 'A' || phase === 'B' || phase === 'C'
      ? 'pending'
      : trace.pass
        ? 'on'
        : 'late';

  const handleHwAlertChange = useCallback((active: boolean) => {
    setHighVibOrTiltAlert(active);
    if (active) setRunId((r) => r + 1);
  }, []);

  const handleImuHotspotChange = useCallback((active: boolean) => {
    setImuHotspotActive(active);
  }, []);

  const handleVehicle = useCallback(
    (v: VehicleKind) => {
      setVehicle((prev) => {
        if (v === prev) return prev;
        setMorphKey((k) => k + 1);
        setZoomLocked(false);
        setCameraHover(null);
        setRunId((r) => r + 1);
        onProfileChange?.(STAGES[v].profileId);
        return v;
      });
    },
    [onProfileChange],
  );

  const toggleFault = useCallback((id: FaultId) => {
    setFaults((prev) => {
      const nextOn = !prev[id];
      if (id === 'crank') setCrankEpoch(nextOn ? performance.now() : null);
      setRunId((r) => r + 1);
      const leaf = FAULTS.find((f) => f.id === id)?.leaf;
      if (leaf && nextOn) {
        setSelected(leaf);
        setZoomLocked(true);
      }
      return { ...prev, [id]: nextOn };
    });
  }, []);

  const clearFaults = useCallback(() => {
    setFaults(NO_FAULTS);
    setCrankEpoch(null);
    setZoomLocked(false);
    setRunId((r) => r + 1);
  }, []);

  const handleComplete = useCallback((t: OracleTrace, id: number) => {
    setCompleted((prev) =>
      prev.some((r) => r.id === id)
        ? prev
        : [
            {
              id,
              vehicle: t.key.startsWith('suv') ? 'suv' : 'tractor',
              faultsLabel: t.faultsLabel,
              total10: t.total10,
              pass: t.pass,
              replayHash: t.replayHash,
            },
            ...prev,
          ],
    );
  }, []);

  const handleToggleGroup = useCallback((id: GroupId) => {
    setExpanded((e) => ({ ...e, [id]: !e[id] }));
  }, []);

  const handleTreeHover = useCallback((key: FocusKey | null) => {
    setHovered(key);
    setCameraHover(key);
  }, []);

  const handleSelect = useCallback((key: FocusKey) => {
    setSelected((prevSelected) => {
      setZoomLocked((prevLocked) => {
        if (prevLocked && prevSelected === key) return false;
        return true;
      });
      return key;
    });
    if (key.startsWith('group:')) {
      const gid = key.slice(6) as GroupId;
      setExpanded((e) => ({ ...e, [gid]: true }));
    } else {
      const gid = BRANCH_TREE.find((g) => g.children.some((c) => c.id === key))?.id;
      if (gid) setExpanded((e) => ({ ...e, [gid]: true }));
    }
  }, []);

  const handleToggleAutoZoom = useCallback(() => {
    setAutoZoom((z) => !z);
  }, []);

  const handleResetZoom = useCallback(() => {
    setZoomLocked(false);
    setCameraHover(null);
  }, []);

  const handleOpenCluster = useCallback(() => {
    setCenterMode('cluster');
  }, []);

  const handleOpenVarTrace = useCallback(() => {
    onNavigateTab?.('vartrace-dna');
  }, [onNavigateTab]);

  const dockElement = (
    <LeftStudioDock
      vehicle={vehicle}
      onVehicleChange={handleVehicle}
      vehicleProfile={vehicleProfile}
      onProfileChange={onProfileChange}
      version={version}
      onVersionSelect={setVersion}
      expanded={expanded}
      onToggleGroup={handleToggleGroup}
      focusLeaves={focusLeaves}
      focus={focus}
      selected={selected}
      onHover={handleTreeHover}
      onSelect={handleSelect}
    />
  );

  return (
    <LiveHilTelemetryBoundary
      vehicle={vehicle}
      nominalV={vehicleProfile.voltageRail.nominalV}
      rollLimit={cfg.rollLimitDeg}
      crankEpoch={crankEpoch}
      crankOn={faults.crank}
      hilStatus={hilStatus}
      seed={telemetry}
      esp32={esp32}
      controlledSimMode={controlledSimMode}
      onControlledSimModeChange={onControlledSimModeChange}
      onHwAlertChange={handleHwAlertChange}
      onImuHotspotChange={handleImuHotspotChange}
    >
      {/* Portal Software Branch Hierarchy below pinned 4 tabs in App's Left Sidebar */}
      {leftDockOpen && sidebarSlot ? createPortal(dockElement, sidebarSlot) : null}

      <div className="flex h-full w-full flex-col overflow-y-auto bg-[#06090C] lg:overflow-hidden">
        {/* Top Tab 1 Bar: 2-Mode Toggle + Connect ESP32 + 1-Line Live Serial Rx Strip */}
        <LiveSerialRxToolbar
          centerMode={centerMode}
          onCenterModeChange={setCenterMode}
        />

        {/* Mobile / Standalone fallback if App sidebar slot is unavailable */}
        {leftDockOpen && !sidebarSlot && (
          <div className="border-b border-[#1F272E] lg:hidden">{dockElement}</div>
        )}

        {/* Active Mode Body (1080p Single-Screen Fit) */}
        {centerMode === 'cad' ? (
          <div className="flex min-h-0 flex-1 flex-col lg:flex-row lg:overflow-hidden">
            {/* CENTER: 3D CAD/Thermal Twin + Compact Version Timeline */}
            <div className="flex min-h-0 min-w-0 flex-1 flex-col">
              <CadStudioViewport
                uid={uid}
                cfg={cfg}
                vehicle={vehicle}
                morphKey={morphKey}
                onVehicleChange={handleVehicle}
                focusLeaves={focusLeaves}
                primaryLeaf={primaryLeaf}
                cameraFocus={cameraFocus}
                autoZoom={autoZoom}
                zoomLocked={zoomLocked}
                onToggleAutoZoom={handleToggleAutoZoom}
                onResetZoom={handleResetZoom}
                onHoverCamera={setCameraHover}
                faults={faults}
                highVibOrTiltAlert={highVibOrTiltAlert}
                imuHotspotActive={imuHotspotActive}
                phase={phase}
                tracePass={trace.pass}
                heat={heat}
                onHeatChange={setHeat}
                onHover={setHovered}
                onSelect={handleSelect}
                vehicleProfile={vehicleProfile}
              />

              <BottomTimelineDock
                selected={version}
                onSelect={setVersion}
                completed={completed}
              />
            </div>

            {/* RIGHT INSPECTOR DOCK (Tightened for 1080p) */}
            <aside className="flex w-full shrink-0 flex-col border-t border-[#1F272E] bg-[#101519] lg:h-full lg:w-[308px] lg:border-l lg:border-t-0 xl:w-[330px]">
              <div className="min-h-0 flex-1 overflow-y-auto">
                <TelemetryOscilloscopeWidget onOpenCluster={handleOpenCluster} />
                <OracleConsole
                  trace={trace}
                  faults={faults}
                  highVibOrTiltAlert={highVibOrTiltAlert}
                  runId={runId}
                  history={completed}
                  onPhase={setPhase}
                  onComplete={handleComplete}
                />
                <TestingImpactFaultPanel
                  faults={faults}
                  highVibOrTiltAlert={highVibOrTiltAlert}
                  trace={trace}
                  heat={heat}
                  onHeatChange={setHeat}
                  onToggleFault={toggleFault}
                  compactGrid
                />
                <SoftwareChangeExplorer
                  focus={focus}
                  vehicleProfile={vehicleProfile}
                  onSelect={handleSelect}
                />
                <MiniVariantDnaGraph
                  focus={focus}
                  faults={faults}
                  onOpenVarTrace={handleOpenVarTrace}
                />
              </div>

              <div className="flex h-[32px] shrink-0 items-center gap-1.5 border-t border-[#1F272E] bg-[#0D1115] px-2.5">
                <span
                  title="100% Deterministic OpenCV/CRC Oracle — Zero LLM in Verdict Path"
                  className="flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-[2px] border border-[#222B33] bg-[#12181D] text-[#7D8F9C]"
                >
                  <Info className="h-3 w-3" />
                </span>
                <button
                  type="button"
                  onClick={() => setRunId((r) => r + 1)}
                  className="studio-btn inline-flex h-[22px] flex-1 items-center justify-center gap-1 text-[10px] font-medium"
                >
                  <Play className="h-3 w-3 text-[#38D2E8]" />
                  <span>Re-run Trace</span>
                </button>
                <button
                  type="button"
                  onClick={clearFaults}
                  className="studio-btn inline-flex h-[22px] flex-1 items-center justify-center gap-1 text-[10px] font-medium"
                >
                  <RotateCcw className="h-3 w-3 text-[#8EA0AD]" />
                  <span>Reset</span>
                </button>
              </div>
            </aside>
          </div>
        ) : (
          /* MODE 2: Live ESP32 HIL & Oracle — Full 1080p Stage View (Zero Bottom Cutoff) */
          <div className="flex min-h-0 flex-1 flex-col lg:flex-row lg:overflow-hidden">
            <VirtualClusterStage
              uid={uid}
              vehicle={vehicle}
              cfg={cfg}
              faults={faults}
              highVibOrTiltAlert={highVibOrTiltAlert}
              safetyTelltale={safetyTelltale}
            />

            <aside className="flex w-full shrink-0 flex-col border-t border-[#1F272E] bg-[#101519] lg:h-full lg:w-[336px] lg:border-l lg:border-t-0 xl:w-[368px]">
              <div className="min-h-0 flex-1 overflow-y-auto">
                <OracleConsole
                  trace={trace}
                  faults={faults}
                  highVibOrTiltAlert={highVibOrTiltAlert}
                  runId={runId}
                  history={completed}
                  expandedChannels
                  onPhase={setPhase}
                  onComplete={handleComplete}
                />
                <TestingImpactFaultPanel
                  faults={faults}
                  highVibOrTiltAlert={highVibOrTiltAlert}
                  trace={trace}
                  heat={heat}
                  onHeatChange={setHeat}
                  onToggleFault={toggleFault}
                />
              </div>

              <div className="flex h-[34px] shrink-0 items-center gap-1.5 border-t border-[#1F272E] bg-[#0D1115] px-2.5">
                <span
                  title="100% Deterministic OpenCV/CRC Oracle — Zero LLM in Verdict Path"
                  className="flex h-[24px] w-[24px] shrink-0 items-center justify-center rounded-[2px] border border-[#222B33] bg-[#12181D] text-[#7D8F9C]"
                >
                  <Info className="h-3.5 w-3.5" />
                </span>
                <button
                  type="button"
                  onClick={() => setRunId((r) => r + 1)}
                  className="studio-btn inline-flex h-[24px] flex-1 items-center justify-center gap-1.5 text-[10.5px] font-medium"
                >
                  <Play className="h-3 w-3 text-[#38D2E8]" />
                  <span>Re-run Trace</span>
                </button>
                <button
                  type="button"
                  onClick={clearFaults}
                  className="studio-btn inline-flex h-[24px] flex-1 items-center justify-center gap-1.5 text-[10.5px] font-medium"
                >
                  <RotateCcw className="h-3 w-3 text-[#8EA0AD]" />
                  <span>Reset</span>
                </button>
              </div>
            </aside>
          </div>
        )}
      </div>
    </LiveHilTelemetryBoundary>
  );
};

export default DigitalTwinHIL;
