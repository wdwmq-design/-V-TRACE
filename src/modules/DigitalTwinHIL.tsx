import React, {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';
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
  AudioWaveform,
  BatteryCharging,
  BatteryExclamationPoint,
  Camera,
  Car,
  ChevronDown,
  ChevronRight,
  CircleCheck,
  CircuitBoard,
  Compass,
  Cpu,
  Crosshair,
  Eye,
  Flame,
  Fuel,
  Gauge,
  GitBranch,
  GitCommitHorizontal,
  Layers,
  Lock,
  Monitor,
  Network,
  OctagonX,
  Play,
  Radio,
  RotateCcw,
  Satellite,
  ShieldCheck,
  Snowflake,
  Thermometer,
  Timer,
  Tractor,
  TriangleExclamationPoint,
  Unplug,
  Usb,
  Zap,
} from 'lucide-react';
import {
  VEHICLE_PROFILES,
  type EcuConfig,
  type HilHardwareStatus,
  type TelemetryPacket,
  type VehicleProfile,
} from '../data/accoladeData';

/* ========================================================================== */
/*  Types                                                                     */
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

/* ========================================================================== */
/*  Static configuration                                                      */
/* ========================================================================== */

const VIEW_W = 1000;
const VIEW_H = 558;
const DEADLINE_MS10 = 1000; // 100.0 ms
const SLOW_MO = 20;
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
    effect: 'stress-ng 100% CPU + GPU fill-rate flood on Android guest · Ch-C +18 ms',
    leaf: 'cluster',
    icon: Cpu,
  },
  {
    id: 'crank',
    label: 'Cold-Crank Voltage Dip (12V → 6.5V)',
    effect: 'ISO 16750-2 starting profile on VBAT · Ch-B +8 ms / Ch-C +10 ms',
    leaf: 'battery',
    icon: Snowflake,
  },
  {
    id: 'can',
    label: 'CAN 0x2F1 Latency (+120ms)',
    effect: 'Gateway Tx hold-off on telltale frame 0x2F1 · Ch-B +120 ms',
    leaf: 'can',
    icon: Network,
  },
  {
    id: 'dms',
    label: 'DMS Micro-Sleep (KSS ≥ 7) + Glare',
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

const TAG_STYLE: Record<ChangeTag, { chip: string; stroke: string }> = {
  MODIFIED: {
    chip: 'border-amber-500/40 bg-amber-500/10 text-amber-300',
    stroke: '#F59E0B',
  },
  ADDED: {
    chip: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300',
    stroke: '#10B981',
  },
  UNCHANGED: {
    chip: 'border-slate-600/60 bg-slate-700/20 text-slate-400',
    stroke: '#22D3EE',
  },
};

const CHANNEL_COLOR: Record<OracleChannel, string> = {
  A: '#22D3EE',
  B: '#A78BFA',
  C: '#34D399',
};

const ZONE_COLOR: Record<ZoneKind, string> = {
  safe: '#22C55E',
  lag: '#F59E0B',
  hot: '#EF4444',
};

/* ========================================================================== */
/*  Pure helpers (deterministic)                                              */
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

/** 16×16 grayscale telltale ROI as the cluster frame-grabber would capture it. */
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

const faultsLabelOf = (faults: FaultState) => {
  const active = FAULT_ORDER.filter((f) => faults[f]).map((f) => f.toUpperCase());
  return active.length ? active.join(' + ') : 'NOMINAL';
};

/**
 * Deterministic latency model + oracle. Same (vehicle, fault-vector) → bit-identical
 * trace and verdict. Jitter is seeded from the fault vector, never from wall-clock.
 */
const computeTrace = (vehicle: VehicleKind, faults: FaultState): OracleTrace => {
  const key = `${vehicle}|${FAULT_ORDER.map((f) => (faults[f] ? 1 : 0)).join('')}`;
  const seed = fnv1a(key);
  const rnd = mulberry32(seed);
  const jitter10 = () => Math.floor(rnd() * 31) - 15; // ±1.5 ms

  const a10 = (vehicle === 'suv' ? 220 : 240) + (faults.dms ? 150 : 0) + jitter10();
  const b10 = 140 + (faults.can ? 1200 : 0) + (faults.crank ? 80 : 0) + jitter10();
  const c10 = 390 + (faults.ffi ? 180 : 0) + (faults.crank ? 100 : 0) + jitter10();
  const total10 = a10 + b10 + c10;

  const aliveCounter = seed & 0x0e;
  const telltaleBits =
    (faults.dms ? 0x01 : 0) | (faults.crank ? 0x02 : 0) | 0x04 | (faults.ffi ? 0x08 : 0);
  const payload = [0x2f, 0x01, aliveCounter, telltaleBits, vehicle === 'suv' ? 0x3c : 0x0e, 0x00, 0x00];
  const e2eCrc = crc8J1850(payload);
  const e2eOk = b10 <= 500;

  const renderedInWindow = total10 <= DEADLINE_MS10;
  const roiCrc = renderedInWindow ? GOLDEN_ROI_CRC : BLANK_ROI_CRC;
  const roiMatch = roiCrc === GOLDEN_ROI_CRC;
  const pass = renderedInWindow && roiMatch;

  const trigger = faults.dms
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
        label: 'DMS/IMU Trigger',
        ms10: a10,
        detail: faults.dms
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
    faultsLabel: faultsLabelOf(faults),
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

/** Smooth cubic Bézier automotive circuit trace between two ECU/sensor nodes. */
const curvedHarness = (from: Point, to: Point, arch = 0.28): string => {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const dist = Math.hypot(dx, dy);
  if (dist < 4) return `M ${from.x} ${from.y} L ${to.x} ${to.y}`;
  const midY = (from.y + to.y) / 2;
  const lift = clamp(dist * arch, 18, 92);
  // Bow subtly upward for upper cockpit paths and gently downward for under-floor rails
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

/** ISO 16750-2 style cold-crank pulse, repeated every 6 s while the fault is armed. */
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
/*  Web Serial (minimal typings — not yet in lib.dom)                          */
/* ========================================================================== */

interface WebSerialPort {
  open(options: { baudRate: number }): Promise<void>;
  close(): Promise<void>;
  readonly readable: ReadableStream<Uint8Array> | null;
}
interface WebSerial {
  requestPort(options?: { filters?: { usbVendorId?: number }[] }): Promise<WebSerialPort>;
}
const getWebSerial = (): WebSerial | undefined =>
  typeof navigator === 'undefined'
    ? undefined
    : (navigator as Navigator & { serial?: WebSerial }).serial;

const PACKET_KEYS = ['ax', 'ay', 'az', 'pitch', 'roll', 'vib', 'vbat'] as const;

const parsePacket = (line: string): TelemetryPacket | null => {
  if (!line.startsWith('{')) return null;
  try {
    const o = JSON.parse(line) as Record<string, unknown>;
    for (const k of PACKET_KEYS) {
      const v = o[k];
      if (typeof v !== 'number' || !Number.isFinite(v)) return null;
    }
    return {
      ax: o.ax as number,
      ay: o.ay as number,
      az: o.az as number,
      pitch: o.pitch as number,
      roll: o.roll as number,
      vib: o.vib as number,
      vbat: o.vbat as number,
      ts: typeof o.ts === 'number' ? o.ts : Date.now(),
    };
  } catch {
    return null;
  }
};

/* ========================================================================== */
/*  Shared panel styling                                                      */
/* ========================================================================== */

const panelCls =
  'rounded-xl border border-[#1E293B] bg-[#0D1320]/95 shadow-[0_10px_32px_rgba(0,0,0,0.45)] backdrop-blur-sm';
const panelTitleCls =
  'flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-slate-200';

const THERMAL_PRESETS: { label: string; value: number; accent: string }[] = [
  { label: 'CAD X-Ray', value: 0, accent: '#06B6D4' },
  { label: '50% Blend', value: 50, accent: '#F59E0B' },
  { label: 'Thermal Heatmap', value: 100, accent: '#EF4444' },
];

const CORE_BUS_LINKS: [LeafId | 'gateway', LeafId | 'gateway'][] = [
  ['dms', 'cluster'],
  ['cluster', 'gateway'],
  ['gateway', 'battery'],
  ['battery', 'imu'],
  ['camera', 'gateway'],
  ['can', 'gateway'],
];

/* ========================================================================== */
/*  LEFT PANEL — Software Branch Hierarchy                                    */
/* ========================================================================== */

interface BranchTreeProps {
  expanded: Record<GroupId, boolean>;
  onToggleGroup: (id: GroupId) => void;
  focusLeaves: Set<LeafId>;
  focus: FocusKey;
  selected: FocusKey;
  onHover: (key: FocusKey | null) => void;
  onSelect: (key: FocusKey) => void;
  vehicleProfile: VehicleProfile;
}

const TagChip: React.FC<{ tag: ChangeTag }> = ({ tag }) => (
  <span
    className={`shrink-0 rounded border px-1.5 py-px font-mono-telemetry text-[9px] font-semibold tracking-wide ${TAG_STYLE[tag].chip}`}
  >
    [{tag}]
  </span>
);

const BranchTree: React.FC<BranchTreeProps> = ({
  expanded,
  onToggleGroup,
  focusLeaves,
  focus,
  selected,
  onHover,
  onSelect,
  vehicleProfile,
}) => {
  const counts = ALL_LEAVES.reduce(
    (acc, l) => ({ ...acc, [l.tag]: acc[l.tag] + 1 }),
    { MODIFIED: 0, ADDED: 0, UNCHANGED: 0 } as Record<ChangeTag, number>,
  );

  return (
    <div className={`${panelCls} flex h-full flex-col p-3.5`}>
      <div className="mb-1 flex items-center justify-between">
        <div className={panelTitleCls}>
          <GitBranch className="h-4 w-4 text-[#06B6D4]" />
          Software Branch Tree
        </div>
        <span className="rounded border border-cyan-500/30 bg-cyan-500/10 px-1.5 py-0.5 font-mono-telemetry text-[9px] text-cyan-300">
          HEAD
        </span>
      </div>
      <div className="mb-3 font-mono-telemetry text-[10px] text-slate-500">
        accolade/vtrack · Δ v1.2 → v2.0
      </div>

      <div className="mb-3 grid grid-cols-3 gap-1.5 font-mono-telemetry text-[10px]">
        {(Object.keys(counts) as ChangeTag[]).map((t) => (
          <div
            key={t}
            className={`rounded-lg border px-1.5 py-1.5 text-center transition-all duration-300 ease-out ${TAG_STYLE[t].chip}`}
          >
            <div className="text-sm font-bold">{counts[t]}</div>
            <div className="text-[8px] tracking-wider opacity-90">{t}</div>
          </div>
        ))}
      </div>

      <div
        className="flex-1 space-y-1.5 overflow-y-auto pr-1"
        onMouseLeave={() => onHover(null)}
        role="tree"
        aria-label="Software branch hierarchy"
      >
        {BRANCH_TREE.map((group) => {
          const GroupIcon = group.icon;
          const groupKey: FocusKey = `group:${group.id}`;
          const isOpen = expanded[group.id];
          const groupFocused = focus === groupKey;
          const groupHasFocus = group.children.some((c) => focusLeaves.has(c.id));
          const deltas = group.children.filter((c) => c.tag !== 'UNCHANGED').length;
          return (
            <div key={group.id} role="treeitem" aria-expanded={isOpen}>
              <div
                className={`group relative flex items-center gap-1 overflow-hidden rounded-lg border px-2 py-1.5 transition-all duration-300 ease-out ${
                  groupFocused
                    ? 'translate-x-1 border-cyan-400/70 bg-cyan-500/12 shadow-[0_0_16px_rgba(6,182,212,0.22)]'
                    : groupHasFocus
                      ? 'border-cyan-500/30 bg-[#0A111D]'
                      : 'border-slate-800/70 bg-[#090E18]/60 hover:translate-x-1 hover:border-cyan-500/45 hover:bg-cyan-500/8 hover:shadow-[0_0_12px_rgba(6,182,212,0.16)]'
                }`}
                onMouseEnter={() => onHover(groupKey)}
              >
                {/* Glowing left accent bar */}
                <span
                  className={`pointer-events-none absolute inset-y-1 left-0 w-[3px] rounded-r transition-all duration-300 ease-out ${
                    groupFocused
                      ? 'bg-[#22D3EE] opacity-100 shadow-[0_0_10px_#22D3EE]'
                      : 'bg-[#06B6D4] opacity-0 group-hover:opacity-90 group-hover:shadow-[0_0_8px_#06B6D4]'
                  }`}
                />
                <button
                  type="button"
                  onClick={() => onToggleGroup(group.id)}
                  className="rounded p-0.5 text-slate-500 transition-colors hover:text-cyan-300"
                  aria-label={isOpen ? `Collapse ${group.label}` : `Expand ${group.label}`}
                >
                  {isOpen ? (
                    <ChevronDown className="h-3.5 w-3.5" />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => onSelect(groupKey)}
                  onFocus={() => onHover(groupKey)}
                  className="flex min-w-0 flex-1 items-center gap-2 text-left"
                >
                  <GroupIcon
                    className={`h-4 w-4 shrink-0 transition-colors duration-300 ${
                      groupHasFocus ? 'text-[#22D3EE]' : 'text-slate-500 group-hover:text-cyan-300'
                    }`}
                  />
                  <span className="truncate text-xs font-semibold text-slate-100">
                    {group.label}
                  </span>
                  <span className="ml-auto shrink-0 font-mono-telemetry text-[10px] text-slate-500">
                    {deltas}Δ/{group.children.length}
                  </span>
                </button>
              </div>

              {isOpen && (
                <div
                  className="relative ml-3.5 mt-1.5 space-y-1 border-l border-slate-800/90 pl-2.5"
                  role="group"
                >
                  {group.children.map((leaf) => {
                    const LeafIcon = leaf.icon;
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
                        className={`group relative flex w-full items-center gap-2 overflow-hidden rounded-lg border px-2.5 py-2 text-left transition-all duration-300 ease-out ${
                          isFocused
                            ? 'translate-x-1 bg-[#0B1526]'
                            : 'border-slate-800/60 bg-[#080D16]/75 hover:translate-x-1 hover:border-cyan-500/45 hover:bg-[#0B1526]/90 hover:shadow-[0_0_14px_rgba(6,182,212,0.16)]'
                        }`}
                        style={
                          isFocused
                            ? {
                                borderColor: `${accent}AA`,
                                boxShadow: `0 0 18px ${accent}2E, inset 0 0 12px ${accent}14`,
                              }
                            : undefined
                        }
                      >
                        {/* Glowing left accent bar */}
                        <span
                          className={`pointer-events-none absolute inset-y-1 left-0 w-[3px] rounded-r transition-all duration-300 ease-out ${
                            isFocused ? 'opacity-100' : 'opacity-0 group-hover:opacity-90'
                          }`}
                          style={{
                            backgroundColor: accent,
                            boxShadow: `0 0 10px ${accent}`,
                          }}
                        />
                        <LeafIcon
                          className="h-3.5 w-3.5 shrink-0 transition-colors duration-300"
                          style={{ color: isFocused ? accent : undefined }}
                        />
                        <span className="min-w-0 flex-1">
                          <span
                            className={`flex items-center gap-1.5 truncate text-[11.5px] transition-colors duration-300 ${
                              isFocused
                                ? 'font-semibold text-white'
                                : 'text-slate-300 group-hover:text-slate-100'
                            }`}
                          >
                            <span className="truncate">{leaf.label}</span>
                            {isPinned && (
                              <span
                                className="h-1.5 w-1.5 shrink-0 rounded-full"
                                style={{
                                  backgroundColor: accent,
                                  boxShadow: `0 0 6px ${accent}`,
                                }}
                              />
                            )}
                          </span>
                          <span className="block truncate font-mono-telemetry text-[9.5px] text-slate-500">
                            {leaf.canId} · {leaf.version}
                            {dnp ? ' · DNP' : ''}
                          </span>
                        </span>
                        <TagChip tag={leaf.tag} />
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </div>

      <div className="mt-3 rounded-lg border border-dashed border-cyan-500/25 bg-[#080D17] px-2.5 py-2 text-[10px] leading-relaxed text-slate-400">
        Hover a branch to energize its CAD harness · Click to lock focus · Click vehicle hotspots to inspect.
      </div>
    </div>
  );
};

/* ========================================================================== */
/*  CENTER — Multi-Layer Glowing CAD Vector Silhouettes (image fallback)      */
/* ========================================================================== */

// SUV faces LEFT to match /assets/tata-car-cad.png (1000 × 558)
const SUV_BODY =
  'M 906 372 Q 920 372 920 356 L 916 254 Q 906 202 856 174 L 788 122 Q 748 96 676 92 L 486 92 Q 438 94 396 122 L 280 202 L 138 232 Q 94 244 86 286 L 82 356 Q 82 372 98 372 L 176 372 A 84 84 0 0 1 344 372 L 732 372 A 84 84 0 0 1 900 372 Z';
const SUV_WHEELS: { cx: number; cy: number; r: number }[] = [
  { cx: 260, cy: 382, r: 66 },
  { cx: 816, cy: 382, r: 66 },
];

// Tractor faces RIGHT to match /assets/tractor-cad.png (1000 × 558)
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
    <circle cx={cx} cy={cy} r={r} stroke="#22D3EE" strokeOpacity={0.85} strokeWidth={2.4} fill="#060C16" fillOpacity={0.7} />
    {tread && (
      <circle
        cx={cx}
        cy={cy}
        r={r - 7}
        stroke="#06B6D4"
        strokeOpacity={0.45}
        strokeWidth={10}
        strokeDasharray="8 9"
      />
    )}
    <circle cx={cx} cy={cy} r={r * 0.68} stroke="#38BDF8" strokeOpacity={0.55} strokeWidth={1.6} />
    <circle cx={cx} cy={cy} r={r * 0.42} stroke="#06B6D4" strokeOpacity={0.35} strokeWidth={1.2} strokeDasharray="4 4" />
    <circle cx={cx} cy={cy} r={r * 0.18} stroke="#E2E8F0" strokeOpacity={0.75} strokeWidth={1.6} />
    {[0, 60, 120, 180, 240, 300].map((a) => {
      const [x1, y1] = polar(cx, cy, r * 0.2, a);
      const [x2, y2] = polar(cx, cy, r * 0.64, a);
      return (
        <line key={a} x1={x1} y1={y1} x2={x2} y2={y2} stroke="#38BDF8" strokeOpacity={0.45} strokeWidth={1.4} />
      );
    })}
  </g>
);

const DimensionLine: React.FC<{ x1: number; x2: number; y: number; label: string }> = ({
  x1,
  x2,
  y,
  label,
}) => (
  <g stroke="#334155" strokeWidth={1} fontFamily="JetBrains Mono, monospace">
    <line x1={x1} y1={y} x2={x2} y2={y} />
    <line x1={x1} y1={y - 6} x2={x1} y2={y + 6} />
    <line x1={x2} y1={y - 6} x2={x2} y2={y + 6} />
    <path d={`M ${x1 + 9} ${y - 3.5} L ${x1} ${y} L ${x1 + 9} ${y + 3.5}`} />
    <path d={`M ${x2 - 9} ${y - 3.5} L ${x2} ${y} L ${x2 - 9} ${y + 3.5}`} />
    <rect x={(x1 + x2) / 2 - 58} y={y - 9} width={116} height={18} fill="#05080F" stroke="none" />
    <text x={(x1 + x2) / 2} y={y + 4} textAnchor="middle" fontSize={12} fill="#64748B" stroke="none">
      {label}
    </text>
  </g>
);

const SuvSchematic: React.FC<{ uid: string }> = ({ uid }) => (
  <g fill="none" strokeLinecap="round" strokeLinejoin="round">
    <defs>
      <linearGradient id={`${uid}-suvfill`} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#06B6D4" stopOpacity={0.2} />
        <stop offset="0.55" stopColor="#0284C7" stopOpacity={0.08} />
        <stop offset="1" stopColor="#06B6D4" stopOpacity={0.02} />
      </linearGradient>
      <filter id={`${uid}-cadglow`} x="-25%" y="-25%" width="150%" height="150%">
        <feGaussianBlur stdDeviation="3.5" result="b" />
        <feMerge>
          <feMergeNode in="b" />
          <feMergeNode in="SourceGraphic" />
        </feMerge>
      </filter>
    </defs>
    {/* Ground plane & reflection glow */}
    <ellipse cx={505} cy={450} rx={420} ry={12} fill="#06B6D4" fillOpacity={0.14} />
    <line x1={40} y1={450} x2={960} y2={450} stroke="#1E293B" strokeDasharray="8 6" strokeWidth={1.2} />

    {/* Outer chassis silhouette with neon glow */}
    <path d={SUV_BODY} stroke="#06B6D4" strokeOpacity={0.28} strokeWidth={8} filter={`url(#${uid}-cadglow)`} />
    <path d={SUV_BODY} stroke="#38BDF8" strokeOpacity={0.92} strokeWidth={2.3} fill={`url(#${uid}-suvfill)`} />

    {/* Greenhouse / windows */}
    <path
      d="M 426 122 L 698 118 Q 736 118 766 142 L 826 196 L 318 202 L 398 138 Q 410 124 426 122 Z"
      stroke="#22D3EE"
      strokeOpacity={0.62}
      strokeWidth={1.6}
      fill="#06B6D4"
      fillOpacity={0.05}
    />
    {/* Structural ribs & pillars */}
    <g stroke="#22D3EE" strokeOpacity={0.42} strokeWidth={1.3}>
      <line x1={528} y1={120} x2={522} y2={200} />
      <line x1={686} y1={118} x2={696} y2={198} />
      <path d="M 318 206 L 866 206" strokeOpacity={0.32} />
      <path d="M 380 212 L 368 350 M 522 212 L 520 356 M 696 212 L 690 348" strokeDasharray="4 4" />
      <path d="M 358 356 L 722 356" strokeOpacity={0.5} />
    </g>
    {/* Shark-fin roof antenna */}
    <path d="M 738 94 Q 756 66 774 96" stroke="#22D3EE" strokeOpacity={0.85} strokeWidth={1.8} />
    {/* Headlamp & tail light */}
    <path d="M 94 268 L 146 258 L 154 276 L 98 286 Z" stroke="#FDE68A" strokeOpacity={0.85} strokeWidth={1.8} fill="#FDE68A" fillOpacity={0.14} />
    <path d="M 896 214 L 916 220 L 914 252 L 892 246 Z" stroke="#F87171" strokeOpacity={0.85} strokeWidth={1.6} fill="#EF4444" fillOpacity={0.16} />

    {/* X-ray internal electronics: front ECU/inverter, cluster, under-floor battery rail */}
    <g strokeWidth={1.4}>
      {/* Front bay cyan ADAS + amber Gateway blocks */}
      <rect x={156} y={236} width={54} height={32} rx={4} stroke="#22D3EE" fill="#06B6D4" fillOpacity={0.14} />
      <rect x={224} y={258} width={62} height={32} rx={4} stroke="#F59E0B" fill="#F59E0B" fillOpacity={0.14} />
      {/* Digital cockpit cluster */}
      <rect x={358} y={184} width={54} height={28} rx={4} stroke="#38BDF8" fill="#0EA5E9" fillOpacity={0.18} />
      {/* Windshield DMS IR sensor */}
      <circle cx={438} cy={142} r={9} stroke="#22D3EE" fill="#22D3EE" fillOpacity={0.22} />
      {/* Under-floor battery / power rail pack */}
      <rect x={516} y={336} width={174} height={44} rx={6} stroke="#F59E0B" strokeOpacity={0.85} fill="#06B6D4" fillOpacity={0.12} />
      <path d="M 544 340 L 544 376 M 572 340 L 572 376 M 600 340 L 600 376 M 628 340 L 628 376 M 656 340 L 656 376" stroke="#22D3EE" strokeOpacity={0.45} />
      {/* Rear IMU + fuel tank */}
      <rect x={694} y={350} width={22} height={22} rx={3} stroke="#10B981" fill="#10B981" fillOpacity={0.16} />
      <rect x={736} y={292} width={68} height={38} rx={6} stroke="#64748B" strokeDasharray="4 3" />
    </g>

    {/* Ambient chassis CAN-FD backbone */}
    <path d="M 184 268 C 290 296, 420 358, 705 362" stroke="#06B6D4" strokeOpacity={0.45} strokeWidth={2} className="hud-dash-flow-slow" />
    {SUV_WHEELS.map((w) => (
      <Wheel key={w.cx} {...w} />
    ))}
    <DimensionLine x1={260} x2={816} y={488} label="WB 2,741 mm" />
    <DimensionLine x1={82} x2={920} y={522} label="L 4,598 mm · CAD VECTOR" />
  </g>
);

const TractorSchematic: React.FC<{ uid: string }> = ({ uid }) => (
  <g fill="none" strokeLinecap="round" strokeLinejoin="round">
    <defs>
      <linearGradient id={`${uid}-trfill`} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#06B6D4" stopOpacity={0.2} />
        <stop offset="1" stopColor="#06B6D4" stopOpacity={0.03} />
      </linearGradient>
      <filter id={`${uid}-trglow`} x="-25%" y="-25%" width="150%" height="150%">
        <feGaussianBlur stdDeviation="3.5" result="b" />
        <feMerge>
          <feMergeNode in="b" />
          <feMergeNode in="SourceGraphic" />
        </feMerge>
      </filter>
    </defs>
    <ellipse cx={520} cy={496} rx={400} ry={12} fill="#06B6D4" fillOpacity={0.14} />
    <line x1={40} y1={496} x2={960} y2={496} stroke="#1E293B" strokeDasharray="8 6" strokeWidth={1.2} />

    {/* Glowing hood & rear fender silhouette */}
    <path d={TRACTOR_HOOD} stroke="#06B6D4" strokeOpacity={0.28} strokeWidth={8} filter={`url(#${uid}-trglow)`} />
    <path d={TRACTOR_HOOD} stroke="#38BDF8" strokeOpacity={0.92} strokeWidth={2.3} fill={`url(#${uid}-trfill)`} />
    <path d={TRACTOR_REAR} stroke="#38BDF8" strokeOpacity={0.85} strokeWidth={2.2} fill={`url(#${uid}-trfill)`} />

    {/* Operator console, steering wheel, exhaust stack, mirror */}
    <path d="M 466 196 L 516 132 L 552 152 L 520 220 Z" stroke="#22D3EE" strokeOpacity={0.8} strokeWidth={1.8} fill="#0EA5E9" fillOpacity={0.1} />
    <ellipse cx={456} cy={138} rx={36} ry={13} transform="rotate(-24 456 138)" stroke="#38BDF8" strokeWidth={2} />
    <line x1={562} y1={146} x2={562} y2={100} stroke="#22D3EE" strokeWidth={2} />
    <rect x={552} y={92} width={16} height={28} rx={3} stroke="#22D3EE" fill="#06B6D4" fillOpacity={0.18} />
    {/* Vertical exhaust stack */}
    <rect x={662} y={66} width={18} height={154} rx={5} stroke="#94A3B8" strokeWidth={1.8} fill="#1E293B" fillOpacity={0.35} />
    <path d="M 671 66 Q 674 36 694 26" stroke="#94A3B8" strokeWidth={3} />
    {/* Operator seat & rear TCU */}
    <path d="M 278 134 L 312 134 L 330 202 L 268 202 Z" stroke="#38BDF8" strokeOpacity={0.7} strokeWidth={1.6} />

    {/* X-ray internals: battery box, fuel tank, gateway ECU, rear axle IMU */}
    <g strokeWidth={1.5}>
      <rect x={744} y={246} width={60} height={54} rx={5} stroke="#22D3EE" fill="#06B6D4" fillOpacity={0.18} />
      <rect x={542} y={326} width={108} height={56} rx={6} stroke="#38BDF8" fill="#0EA5E9" fillOpacity={0.14} />
      <rect x={508} y={238} width={40} height={32} rx={4} stroke="#22D3EE" fill="#06B6D4" fillOpacity={0.18} />
      <rect x={286} y={352} width={72} height={42} rx={5} stroke="#F59E0B" fill="#F59E0B" fillOpacity={0.16} />
    </g>

    <path d="M 324 374 C 460 364, 520 264, 774 274" stroke="#F59E0B" strokeOpacity={0.48} strokeWidth={2} className="hud-dash-flow-slow" />
    <Wheel {...TRACTOR_WHEELS[0]} tread />
    <Wheel {...TRACTOR_WHEELS[1]} tread />
    <DimensionLine x1={304} x2={786} y={528} label="WB 2,100 mm · CAD VECTOR" />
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
  <svg
    viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
    className="absolute inset-0 h-full w-full"
    aria-hidden="true"
  >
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
    <g fill="none" stroke="#E2E8F0" strokeOpacity={0.35} strokeWidth={1.2}>
      <VehicleClipShapes kind={cfg.kind} />
    </g>
  </svg>
);

/* ========================================================================== */
/*  CENTER — Video-Style CAD X-Ray + Thermal Motion-Graphics Stage            */
/* ========================================================================== */

type AssetStatus = 'ok' | 'missing';

interface CadStageProps {
  uid: string;
  cfg: VehicleStageConfig;
  vehicle: VehicleKind;
  onVehicleChange: (v: VehicleKind) => void;
  focusLeaves: Set<LeafId>;
  primaryLeaf: LeafId | null;
  faults: FaultState;
  phase: TracePhase;
  tracePass: boolean;
  heat: number;
  onHeatChange: (v: number) => void;
  onHover: (key: FocusKey | null) => void;
  onSelect: (key: FocusKey) => void;
  vehicleProfile: VehicleProfile;
}

const CadStage: React.FC<CadStageProps> = ({
  uid,
  cfg,
  vehicle,
  onVehicleChange,
  focusLeaves,
  primaryLeaf,
  faults,
  phase,
  tracePass,
  heat,
  onHeatChange,
  onHover,
  onSelect,
  vehicleProfile,
}) => {
  const [assets, setAssets] = useState<Record<string, AssetStatus>>({});
  const markAsset = useCallback(
    (src: string, status: AssetStatus) =>
      setAssets((prev) => (prev[src] === status ? prev : { ...prev, [src]: status })),
    [],
  );
  const cadOk = assets[cfg.cadSrc] === 'ok';
  const thermalOk = assets[cfg.thermalSrc] === 'ok';
  const h = heat / 100;
  const gw = cfg.gateway;
  const activeFaultCount = FAULT_ORDER.filter((f) => faults[f]).length;
  const isThermalOrFault = activeFaultCount > 0 || heat >= 55;
  const isCriticalStress = faults.ffi || faults.can || (phase === 'done' && !tracePass);

  const triggerLeaf: LeafId = faults.dms ? 'dms' : 'imu';
  const traceA = curvedHarness(cfg.hotspots[triggerLeaf], gw, 0.3);
  const traceB = curvedHarness(gw, cfg.hotspots.telltales, 0.25);

  const nodePoint = (id: LeafId | 'gateway'): Point =>
    id === 'gateway' ? gw : cfg.hotspots[id];

  const activePoint = primaryLeaf ? cfg.hotspots[primaryLeaf] : gw;
  const spotlightPrimary = isCriticalStress
    ? 'radial-gradient(ellipse 62% 56% at 50% 52%, rgba(239,68,68,0.34) 0%, rgba(245,158,11,0.18) 42%, transparent 74%)'
    : isThermalOrFault
      ? 'radial-gradient(ellipse 62% 56% at 50% 52%, rgba(245,158,11,0.30) 0%, rgba(239,68,68,0.16) 44%, transparent 74%)'
      : 'radial-gradient(ellipse 62% 56% at 50% 52%, rgba(6,182,212,0.30) 0%, rgba(14,165,233,0.13) 44%, transparent 74%)';

  const callout = primaryLeaf
    ? (() => {
        const p = cfg.hotspots[primaryLeaf];
        const placeBelow = p.y < 210;
        const ax = clamp(p.x + (p.x > 540 ? -155 : 155), 148, 852);
        const ay = placeBelow ? clamp(p.y + 135, 195, 498) : clamp(p.y - 125, 22, 340);
        const elbowX = p.x + (ax - p.x) * 0.42;
        return { p, placeBelow, ax, ay, elbowX, leaf: LEAF_BY_ID[primaryLeaf] };
      })()
    : null;

  const assetChip = (ok: boolean, name: string) => (
    <span
      className={`rounded-md border px-2 py-0.5 transition-colors ${
        ok
          ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
          : 'border-cyan-500/35 bg-cyan-500/10 text-cyan-300'
      }`}
      title={ok ? `${name} loaded` : `${name} unavailable — rendering glowing CAD vector`}
    >
      {name.split('/').pop()} {ok ? '✓ HD' : '· VECTOR CAD'}
    </span>
  );

  return (
    <div
      className={`${panelCls} relative overflow-hidden p-3.5 transition-all duration-500 ${
        isCriticalStress ? 'border-red-500/55 shadow-[0_0_28px_rgba(239,68,68,0.18)]' : ''
      }`}
    >
      {/* Top stage bar */}
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div className={panelTitleCls}>
            <Layers className="h-4 w-4 text-[#06B6D4]" />
            CAD X-Ray + Thermal Stress Viewport
          </div>
          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 font-mono-telemetry text-[9.5px] font-semibold transition-all duration-300 ${
              isCriticalStress
                ? 'border-red-500/60 bg-red-500/15 text-red-300'
                : activeFaultCount > 0
                  ? 'border-amber-500/50 bg-amber-500/15 text-amber-300'
                  : 'border-cyan-500/40 bg-cyan-500/10 text-cyan-300'
            }`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                isCriticalStress ? 'animate-ping bg-red-400' : 'animate-pulse bg-current'
              }`}
            />
            {isCriticalStress
              ? 'STRESS FAULT ACTIVE'
              : activeFaultCount > 0
                ? `${activeFaultCount} FAULT ARMED`
                : 'NOMINAL CAD LOCK'}
          </span>
        </div>

        {/* Vehicle switcher */}
        <div
          className="inline-flex rounded-lg border border-slate-800 bg-[#070B13] p-0.5"
          role="tablist"
        >
          {(['suv', 'tractor'] as VehicleKind[]).map((v) => {
            const Icon = v === 'suv' ? Car : Tractor;
            const active = vehicle === v;
            return (
              <button
                key={v}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => onVehicleChange(v)}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-[11px] font-semibold transition-all duration-300 ease-out ${
                  active
                    ? 'bg-cyan-500/18 text-[#22D3EE] shadow-[0_0_16px_rgba(6,182,212,0.3)] ring-1 ring-cyan-400/50'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {STAGES[v].label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Main CAD Motion-Graphics Viewport */}
      <div
        className={`relative w-full overflow-hidden rounded-xl border bg-[#05080F] transition-colors duration-500 ${
          isCriticalStress
            ? 'border-red-500/50 shadow-[inset_0_0_45px_rgba(239,68,68,0.16)]'
            : 'border-cyan-500/25 shadow-[inset_0_0_48px_rgba(6,182,212,0.12)]'
        }`}
        style={{ aspectRatio: `${VIEW_W} / ${VIEW_H}` }}
      >
        {/* Backdrop 1: Animated cyber-grid */}
        <div
          className={`pointer-events-none absolute inset-0 transition-opacity duration-500 ${
            isCriticalStress ? 'hud-cyber-grid-alert opacity-75' : 'hud-cyber-grid opacity-70'
          }`}
        />

        {/* Backdrop 2: Radial ambient spotlight behind active vehicle */}
        <div
          className="hud-spotlight pointer-events-none absolute left-1/2 top-1/2 h-[115%] w-[115%] transition-all duration-700 ease-out"
          style={{ background: spotlightPrimary }}
        />

        {/* Backdrop 3: Secondary dynamic spotlight tracking active ECU hotspot */}
        <div
          className="pointer-events-none absolute h-56 w-56 -translate-x-1/2 -translate-y-1/2 rounded-full blur-3xl transition-all duration-500 ease-out"
          style={{
            left: `${(activePoint.x / VIEW_W) * 100}%`,
            top: `${(activePoint.y / VIEW_H) * 100}%`,
            background: isCriticalStress
              ? 'radial-gradient(circle, rgba(239,68,68,0.36) 0%, transparent 72%)'
              : 'radial-gradient(circle, rgba(6,182,212,0.28) 0%, transparent 72%)',
          }}
        />

        {/* Subtle vignette */}
        <div
          className="pointer-events-none absolute inset-0"
          style={{
            background:
              'radial-gradient(ellipse 84% 80% at 50% 50%, transparent 55%, rgba(5,8,15,0.82) 100%)',
          }}
        />

        {/* Vehicle Media Stack (CAD base + Thermal layer directly on top with smooth opacity blend) */}
        <div
          className={`absolute inset-0 ${cadOk || thermalOk ? 'mix-blend-lighten' : ''}`}
        >
          {/* Base CAD X-Ray Layer */}
          <div className="absolute inset-0">
            <img
              key={cfg.cadSrc}
              src={cfg.cadSrc}
              alt={`${cfg.label} CAD x-ray`}
              onLoad={() => markAsset(cfg.cadSrc, 'ok')}
              onError={() => markAsset(cfg.cadSrc, 'missing')}
              className="absolute inset-0 h-full w-full object-contain transition-opacity duration-300 ease-out"
              style={{
                display: assets[cfg.cadSrc] === 'missing' ? 'none' : undefined,
                opacity: cadOk ? 1 : 0,
              }}
              draggable={false}
            />
            {!cadOk && (
              <svg
                viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
                className="absolute inset-0 h-full w-full"
                aria-hidden="true"
              >
                {vehicle === 'suv' ? <SuvSchematic uid={uid} /> : <TractorSchematic uid={uid} />}
              </svg>
            )}
          </div>

          {/* Layered Thermal Stress Heatmap right on top */}
          <div
            className="pointer-events-none absolute inset-0 transition-opacity duration-300 ease-out"
            style={{ opacity: h }}
          >
            <img
              key={cfg.thermalSrc}
              src={cfg.thermalSrc}
              alt={`${cfg.label} thermal heatmap`}
              onLoad={() => markAsset(cfg.thermalSrc, 'ok')}
              onError={() => markAsset(cfg.thermalSrc, 'missing')}
              className="absolute inset-0 h-full w-full object-contain"
              style={{
                display: assets[cfg.thermalSrc] === 'missing' ? 'none' : undefined,
                opacity: thermalOk ? 1 : 0,
              }}
              draggable={false}
            />
            {!thermalOk && <ThermalFallback cfg={cfg} faults={faults} uid={uid} />}
          </div>
        </div>

        {/* Slow vertical radar / CAD scanline sweep */}
        <div className="hud-scanline-sweep pointer-events-none absolute inset-x-0 top-0 h-20">
          <div
            className="h-full w-full"
            style={{
              background: isCriticalStress
                ? 'linear-gradient(to bottom, transparent 0%, rgba(239,68,68,0.14) 72%, rgba(248,113,113,0.45) 97%, transparent 100%)'
                : isThermalOrFault
                  ? 'linear-gradient(to bottom, transparent 0%, rgba(245,158,11,0.13) 72%, rgba(251,191,36,0.42) 97%, transparent 100%)'
                  : 'linear-gradient(to bottom, transparent 0%, rgba(6,182,212,0.13) 72%, rgba(34,211,238,0.45) 97%, transparent 100%)',
            }}
          />
          <div
            className="h-px w-full"
            style={{
              backgroundColor: isCriticalStress ? '#F87171' : isThermalOrFault ? '#FBBF24' : '#22D3EE',
              boxShadow: isCriticalStress
                ? '0 0 12px #EF4444'
                : isThermalOrFault
                  ? '0 0 12px #F59E0B'
                  : '0 0 12px #06B6D4',
            }}
          />
        </div>

        {/* Layer 3 — Animated Curved Circuit Flows, Pulses & ECU Reticles */}
        <svg viewBox={`0 0 ${VIEW_W} ${VIEW_H}`} className="absolute inset-0 h-full w-full">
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
              <stop offset="0.5" stopColor="#F59E0B" stopOpacity={0.35} />
              <stop offset="1" stopColor="#EF4444" stopOpacity={0} />
            </radialGradient>
          </defs>

          {/* Subtle always-on ambient curved vehicle bus linking core hotspots */}
          <g pointerEvents="none">
            {CORE_BUS_LINKS.map(([fromId, toId], idx) => {
              const d = curvedHarness(nodePoint(fromId), nodePoint(toId), 0.24);
              return (
                <g key={`bus-${idx}`}>
                  <path
                    d={d}
                    fill="none"
                    stroke={isCriticalStress ? '#EF4444' : '#06B6D4'}
                    strokeWidth={1.3}
                    strokeOpacity={0.22}
                  />
                  <path
                    d={d}
                    fill="none"
                    stroke={isCriticalStress ? '#FCA5A5' : '#22D3EE'}
                    strokeWidth={1.4}
                    strokeOpacity={0.42}
                    className="hud-dash-flow-slow"
                  />
                </g>
              );
            })}
          </g>

          {/* Live fault thermal blooms on top of thermal photo */}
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

          {/* Oracle active trace curved path (Trigger → Gateway → Telltales) */}
          {phase !== 'idle' && (
            <g pointerEvents="none">
              <path
                d={traceA}
                fill="none"
                stroke={CHANNEL_COLOR.A}
                strokeWidth={phase === 'A' ? 3.4 : 1.5}
                strokeOpacity={phase === 'A' ? 0.95 : 0.38}
                filter={phase === 'A' ? `url(#${uid}-neon)` : undefined}
                className={phase === 'A' ? 'hud-dash-flow-fast' : undefined}
              />
              <path
                d={traceB}
                fill="none"
                stroke={CHANNEL_COLOR.B}
                strokeWidth={phase === 'B' ? 3.4 : 1.5}
                strokeOpacity={phase === 'B' ? 0.95 : phase === 'A' ? 0.16 : 0.38}
                filter={phase === 'B' ? `url(#${uid}-neon)` : undefined}
                className={phase === 'B' ? 'hud-dash-flow-fast' : undefined}
              />
              {(phase === 'A' || phase === 'B') && (
                <g filter={`url(#${uid}-neon)`}>
                  <circle r={6.5} fill={CHANNEL_COLOR[phase]} opacity={0.9}>
                    <animateMotion dur="0.72s" repeatCount="indefinite" path={phase === 'A' ? traceA : traceB} />
                  </circle>
                  <circle r={2.8} fill="#FFFFFF">
                    <animateMotion dur="0.72s" repeatCount="indefinite" path={phase === 'A' ? traceA : traceB} />
                  </circle>
                </g>
              )}
              {(phase === 'C' || phase === 'done') && (
                <rect
                  x={cfg.hotspots.telltales.x - 26}
                  y={cfg.hotspots.telltales.y - 18}
                  width={52}
                  height={36}
                  rx={5}
                  fill={phase === 'C' ? CHANNEL_COLOR.C : tracePass ? '#10B981' : '#EF4444'}
                  fillOpacity={0.14}
                  stroke={phase === 'C' ? CHANNEL_COLOR.C : tracePass ? '#10B981' : '#EF4444'}
                  strokeWidth={2}
                  className={phase === 'C' ? 'hud-reticle-box' : undefined}
                  filter={`url(#${uid}-neon)`}
                />
              )}
            </g>
          )}

          {/* Focused software branch curved neon circuit flows + glowing moving pulses */}
          {ALL_LEAVES.filter((l) => focusLeaves.has(l.id)).map((leaf) => {
            const p = cfg.hotspots[leaf.id];
            const d = curvedHarness(p, gw, 0.32);
            const color = TAG_STYLE[leaf.tag].stroke;
            // Secondary downstream leg to Digital Cluster when sensing branch is hovered
            const downstreamD =
              leaf.id === 'dms' || leaf.id === 'imu' || leaf.id === 'battery'
                ? curvedHarness(gw, cfg.hotspots.cluster, 0.24)
                : null;
            return (
              <g key={`wire-${leaf.id}`} pointerEvents="none">
                <path d={d} fill="none" stroke={color} strokeWidth={10} strokeOpacity={0.2} filter={`url(#${uid}-neon)`} />
                <path d={d} fill="none" stroke={color} strokeWidth={2.2} strokeOpacity={0.95} />
                <path d={d} fill="none" stroke="#F8FAFC" strokeWidth={2.1} strokeOpacity={0.85} className="hud-dash-flow" />
                {/* Dual glowing signal pulses travelling along curved path */}
                <g filter={`url(#${uid}-neon)`}>
                  <circle r={5.5} fill={color}>
                    <animateMotion dur="1.15s" repeatCount="indefinite" path={d} />
                  </circle>
                  <circle r={2.2} fill="#FFFFFF">
                    <animateMotion dur="1.15s" repeatCount="indefinite" path={d} />
                  </circle>
                  <circle r={4} fill={color} opacity={0.8}>
                    <animateMotion dur="1.15s" begin="0.57s" repeatCount="indefinite" path={d} />
                  </circle>
                </g>

                {downstreamD && (
                  <>
                    <path d={downstreamD} fill="none" stroke="#22D3EE" strokeWidth={6} strokeOpacity={0.14} filter={`url(#${uid}-neon)`} />
                    <path d={downstreamD} fill="none" stroke="#22D3EE" strokeWidth={1.7} strokeOpacity={0.8} className="hud-dash-flow" />
                    <circle r={3.6} fill="#22D3EE" filter={`url(#${uid}-neon)`}>
                      <animateMotion dur="1.05s" repeatCount="indefinite" path={downstreamD} />
                    </circle>
                  </>
                )}
              </g>
            );
          })}

          {/* Central ECU / Gateway hub node */}
          <g pointerEvents="none">
            <circle
              cx={gw.x}
              cy={gw.y}
              r={18}
              fill="none"
              stroke={isCriticalStress ? '#EF4444' : '#06B6D4'}
              strokeWidth={1.5}
              strokeOpacity={0.5}
              className="hud-pulse-ring"
            />
            <rect
              x={gw.x - 32}
              y={gw.y - 15}
              width={64}
              height={30}
              rx={6}
              fill="#070C16"
              fillOpacity={0.92}
              stroke={isCriticalStress ? '#EF4444' : focusLeaves.size || phase === 'B' ? '#22D3EE' : '#334155'}
              strokeWidth={focusLeaves.size || isCriticalStress ? 2 : 1.4}
              filter={focusLeaves.size || isCriticalStress ? `url(#${uid}-neon)` : undefined}
            />
            <text
              x={gw.x}
              y={gw.y + 4.5}
              textAnchor="middle"
              fontSize={12}
              fontWeight={700}
              fill={isCriticalStress ? '#FCA5A5' : '#E2E8F0'}
              fontFamily="JetBrains Mono, monospace"
            >
              CGW
            </text>
          </g>

          {/* Interactive ECU & Sensor hotspots with dual pulse ripples + CAD corner brackets */}
          {ALL_LEAVES.map((leaf) => {
            const p = cfg.hotspots[leaf.id];
            const active = focusLeaves.has(leaf.id);
            const color = TAG_STYLE[leaf.tag].stroke;
            const ecu = leaf.profileEcuId
              ? vehicleProfile.ecus.find((e) => e.id === leaf.profileEcuId)
              : undefined;
            const dnp = ecu ? !ecu.active : false;
            return (
              <g
                key={`pin-${leaf.id}`}
                onMouseEnter={() => onHover(leaf.id)}
                onMouseLeave={() => onHover(null)}
                onClick={() => onSelect(leaf.id)}
                style={{ cursor: 'pointer' }}
                role="button"
                aria-label={`${leaf.label} ECU hotspot`}
              >
                <circle cx={p.x} cy={p.y} r={24} fill="transparent" />
                {active && (
                  <>
                    {/* Dual pulsing ring ripples */}
                    <circle
                      cx={p.x}
                      cy={p.y}
                      r={11}
                      fill="none"
                      stroke={color}
                      strokeWidth={2.2}
                      className="hud-pulse-ring"
                    />
                    <circle
                      cx={p.x}
                      cy={p.y}
                      r={11}
                      fill="none"
                      stroke={color}
                      strokeWidth={1.6}
                      className="hud-pulse-ring-delayed"
                    />
                    {/* CAD targeting corner brackets */}
                    <path
                      d={`M ${p.x - 22} ${p.y - 10} L ${p.x - 22} ${p.y - 18} L ${p.x - 14} ${p.y - 18}
                          M ${p.x + 14} ${p.y - 18} L ${p.x + 22} ${p.y - 18} L ${p.x + 22} ${p.y - 10}
                          M ${p.x - 22} ${p.y + 10} L ${p.x - 22} ${p.y + 18} L ${p.x - 14} ${p.y + 18}
                          M ${p.x + 14} ${p.y + 18} L ${p.x + 22} ${p.y + 18} L ${p.x + 22} ${p.y + 10}`}
                      fill="none"
                      stroke={color}
                      strokeWidth={2}
                      className="hud-reticle-box"
                      filter={`url(#${uid}-neon)`}
                    />
                  </>
                )}
                {/* Idle subtle outer ring so all hotspots remain legible */}
                {!active && (
                  <circle
                    cx={p.x}
                    cy={p.y}
                    r={9.5}
                    fill={color}
                    fillOpacity={0.12}
                    stroke={color}
                    strokeOpacity={0.45}
                    strokeWidth={1}
                  />
                )}
                <circle
                  cx={p.x}
                  cy={p.y}
                  r={active ? 6.5 : 4.5}
                  fill={active ? color : '#070C16'}
                  stroke={active ? '#FFFFFF' : color}
                  strokeWidth={active ? 1.8 : 2}
                  strokeDasharray={dnp ? '2 2' : undefined}
                  filter={active ? `url(#${uid}-neon)` : undefined}
                />
                <text
                  x={p.x}
                  y={p.y - (active ? 24 : 14)}
                  textAnchor="middle"
                  fontSize={active ? 14 : 10.5}
                  fontWeight={700}
                  fill={active ? color : '#94A3B8'}
                  stroke="#05080F"
                  strokeWidth={4}
                  paintOrder="stroke"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {leaf.code}
                </text>
              </g>
            );
          })}

          {/* Angled CAD callout leader line */}
          {callout && (
            <g pointerEvents="none">
              <path
                d={`M ${callout.p.x} ${callout.p.y} L ${callout.elbowX} ${callout.ay} L ${callout.ax} ${callout.ay}`}
                fill="none"
                stroke={TAG_STYLE[callout.leaf.tag].stroke}
                strokeWidth={1.6}
                strokeDasharray="5 3"
                strokeOpacity={0.95}
                filter={`url(#${uid}-neon)`}
              />
              <circle
                cx={callout.ax}
                cy={callout.ay}
                r={3.5}
                fill={TAG_STYLE[callout.leaf.tag].stroke}
              />
            </g>
          )}
        </svg>

        {/* Layer 4 — Floating HUD Callout Tag */}
        {callout && (
          <div
            className="pointer-events-none absolute z-10 w-[min(238px,44%)] rounded-lg border bg-[#060B15]/92 px-3 py-2 shadow-xl backdrop-blur-md transition-all duration-300 ease-out"
            style={{
              left: `${(callout.ax / VIEW_W) * 100}%`,
              top: `${(callout.ay / VIEW_H) * 100}%`,
              transform: callout.placeBelow ? 'translate(-50%, 6px)' : 'translate(-50%, calc(-100% - 6px))',
              borderColor: `${TAG_STYLE[callout.leaf.tag].stroke}CC`,
              boxShadow: `0 0 24px ${TAG_STYLE[callout.leaf.tag].stroke}38, inset 0 0 14px ${TAG_STYLE[callout.leaf.tag].stroke}14`,
            }}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="truncate text-[11px] font-bold tracking-tight text-white">
                {callout.leaf.label}
              </span>
              <TagChip tag={callout.leaf.tag} />
            </div>
            <div className="mt-0.5 truncate font-mono-telemetry text-[9.5px] text-cyan-300/90">
              {callout.leaf.ecu}
            </div>
            <div className="mt-0.5 flex items-center justify-between font-mono-telemetry text-[9px] text-slate-300">
              <span>
                {callout.leaf.canId} · {callout.leaf.asil}
              </span>
              <span className="text-slate-400">
                {callout.leaf.prevVersion} → {callout.leaf.version}
              </span>
            </div>
          </div>
        )}

        {/* HUD Viewfinder Corner Brackets */}
        <span className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 border-l-2 border-t-2 border-cyan-400/60" />
        <span className="pointer-events-none absolute right-2.5 top-2.5 h-4 w-4 border-r-2 border-t-2 border-cyan-400/60" />
        <span className="pointer-events-none absolute bottom-2.5 left-2.5 h-4 w-4 border-b-2 border-l-2 border-cyan-400/60" />
        <span className="pointer-events-none absolute bottom-2.5 right-2.5 h-4 w-4 border-b-2 border-r-2 border-cyan-400/60" />

        {/* Corner HUD telemetry overlays */}
        <div className="pointer-events-none absolute left-4 top-3 rounded border border-cyan-500/20 bg-[#05080F]/75 px-2 py-1 font-mono-telemetry text-[9px] leading-tight text-cyan-300/90 backdrop-blur-sm">
          XR-CAD HUD · {cfg.label.toUpperCase()}
          <br />
          <span className="text-slate-400">{cfg.sub}</span>
        </div>
        <div className="pointer-events-none absolute bottom-3 right-3 rounded border border-slate-700/70 bg-[#05080F]/92 px-2.5 py-1.5 text-right font-mono-telemetry text-[9px] leading-tight text-slate-300 backdrop-blur-sm">
          THERMAL LAYER <span className="text-amber-300">{heat}%</span> ·{' '}
          <span className="text-cyan-300">{cadOk ? 'HD PNG' : 'CAD VECTOR'}</span>
          <br />
          ACTIVE NODES {focusLeaves.size}/{ALL_LEAVES.length} · CGW BUS LIVE
        </div>
      </div>

      {/* Thermal Stress Layer slider + Quick Preset buttons + Legend */}
      <div className="mt-3.5 space-y-2.5 rounded-lg border border-slate-800/80 bg-[#080D17]/85 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-[11px] font-semibold text-slate-200">
            <Thermometer className="h-3.5 w-3.5 text-[#F59E0B]" />
            <span>Thermal Stress Layer</span>
            <span className="rounded bg-slate-800/90 px-1.5 py-0.5 font-mono-telemetry text-[10px] text-cyan-300">
              {heat}%
            </span>
          </div>

          {/* Quick preset buttons */}
          <div className="flex flex-wrap items-center gap-1.5">
            {THERMAL_PRESETS.map((preset) => {
              const isSelected = heat === preset.value;
              return (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => onHeatChange(preset.value)}
                  className={`rounded-md border px-2.5 py-1 font-mono-telemetry text-[10px] font-semibold transition-all duration-300 ease-out ${
                    isSelected
                      ? 'text-white'
                      : 'border-slate-800 bg-[#0B111E] text-slate-400 hover:border-slate-600 hover:text-slate-200'
                  }`}
                  style={
                    isSelected
                      ? {
                          borderColor: `${preset.accent}CC`,
                          backgroundColor: `${preset.accent}22`,
                          boxShadow: `0 0 12px ${preset.accent}44`,
                        }
                      : undefined
                  }
                >
                  {preset.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-center">
          <div className="flex items-center gap-2.5">
            <span className="font-mono-telemetry text-[9.5px] text-cyan-400">0%</span>
            <input
              type="range"
              min={0}
              max={100}
              value={heat}
              onChange={(e) => onHeatChange(Number(e.target.value))}
              className="hud-thermal-range min-w-0 flex-1"
              aria-label="Thermal Stress Layer opacity"
            />
            <span className="font-mono-telemetry text-[9.5px] text-red-400">100%</span>
          </div>

          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-slate-400">
            <span className="flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-sm bg-linear-to-br from-cyan-500 to-emerald-500" />
              Safe Zone
            </span>
            <span className="flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-sm bg-amber-500" />
              Feature Lag Risk
            </span>
            <span className="flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-sm bg-red-500 shadow-[0_0_8px_#ef4444]" />
              HSI/HIL Hotspot
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800/80 pt-2 font-mono-telemetry text-[9.5px]">
          <div className="flex flex-wrap gap-1.5">
            {assetChip(cadOk, cfg.cadSrc)}
            {assetChip(thermalOk, cfg.thermalSrc)}
          </div>
          <span className="text-slate-500">
            Curved CAN-FD harness · {vehicle === 'suv' ? 'Tata SUV 12V' : 'Agri Tractor J1939'}
          </span>
        </div>
      </div>
    </div>
  );
};

/* ========================================================================== */
/*  CENTER — Live ESP32 + IMU loop & Virtual Cluster HUD                      */
/* ========================================================================== */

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

interface LoopState {
  frame: HudFrame;
  source: LoopSource;
  seq: number;
  history: { i: number; vib: number }[];
  hz: number;
  frames: number;
  badFrames: number;
}

const SOURCE_META: Record<LoopSource, { label: string; cls: string }> = {
  serial: { label: 'LIVE ESP32 · 115200 baud', cls: 'border-emerald-500/50 bg-emerald-500/10 text-emerald-300' },
  sim: { label: 'SIMULATED HARDWARE', cls: 'border-cyan-500/50 bg-cyan-500/10 text-cyan-300' },
  backup: { label: 'SIM BACKUP · serial stalled', cls: 'border-amber-500/50 bg-amber-500/10 text-amber-300' },
  stalled: { label: 'SERIAL STALLED · no frames', cls: 'border-red-500/50 bg-red-500/10 text-red-300' },
  offline: { label: 'NO SIGNAL', cls: 'border-slate-600 bg-slate-800/60 text-slate-400' },
  lockout: { label: 'RIG FAULT LOCKOUT', cls: 'border-red-500/50 bg-red-500/10 text-red-300' },
};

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
      <path d={arcPath(60, 60, 44, START, END)} fill="none" stroke="#1F2937" strokeWidth={7} strokeLinecap="round" />
      {redline && (
        <path d={arcPath(60, 60, 44, redStart, END)} fill="none" stroke="#EF4444" strokeOpacity={0.55} strokeWidth={7} />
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
        return <line key={i} x1={x1} y1={y1} x2={x2} y2={y2} stroke="#475569" strokeWidth={1} />;
      })}
      <line x1={60} y1={60} x2={nx} y2={ny} stroke="#F8FAFC" strokeWidth={1.6} strokeLinecap="round" />
      <circle cx={60} cy={60} r={3} fill="#F8FAFC" />
      <text x={60} y={84} textAnchor="middle" fontSize={17} fontWeight={700} fill="#F1F5F9" fontFamily="JetBrains Mono, monospace">
        {value.toFixed(decimals)}
      </text>
      <text x={60} y={97} textAnchor="middle" fontSize={8} fill="#94A3B8" fontFamily="JetBrains Mono, monospace">
        {unit}
        {sub ? ` · ${sub}` : ''}
      </text>
      <text x={60} y={8} textAnchor="middle" fontSize={8} fill="#64748B" letterSpacing={1} fontFamily="JetBrains Mono, monospace">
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
  const warn = Math.abs(roll) > limit;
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
          <rect x={-60} y={-100} width={240} height={154} fill="#0C4A6E" />
          <rect x={-60} y={54} width={240} height={154} fill="#3F2A12" />
          <line x1={-60} y1={54} x2={180} y2={54} stroke="#F8FAFC" strokeWidth={1.2} />
          {[-20, -10, 10, 20].map((p) => (
            <g key={p}>
              <line x1={50} y1={54 - p * 1.4} x2={70} y2={54 - p * 1.4} stroke="#E2E8F0" strokeOpacity={0.6} />
              <text x={74} y={57 - p * 1.4} fontSize={6} fill="#E2E8F0" fillOpacity={0.6}>
                {p}
              </text>
            </g>
          ))}
        </g>
      </g>
      <circle cx={60} cy={54} r={38} fill="none" stroke={warn ? '#EF4444' : '#334155'} strokeWidth={warn ? 2.5 : 1.5} />
      {[-limit, limit].map((l) => {
        const [x1, y1] = polar(60, 54, 38, l);
        const [x2, y2] = polar(60, 54, 44, l);
        return <line key={l} x1={x1} y1={y1} x2={x2} y2={y2} stroke="#EF4444" strokeWidth={2} />;
      })}
      {(() => {
        const [x, y] = polar(60, 54, 42, -roll);
        return <circle cx={x} cy={y} r={2.6} fill={warn ? '#EF4444' : '#22D3EE'} />;
      })()}
      <path d="M 40 55 L 53 55 L 57 61 L 60 55 L 63 61 L 67 55 L 80 55" fill="none" stroke="#F59E0B" strokeWidth={2.2} strokeLinejoin="round" />
      <text x={60} y={8} textAnchor="middle" fontSize={8} fill="#64748B" letterSpacing={1} fontFamily="JetBrains Mono, monospace">
        TILT / PITCH
      </text>
      <text x={60} y={102} textAnchor="middle" fontSize={8.5} fill={warn ? '#FCA5A5' : '#CBD5E1'} fontFamily="JetBrains Mono, monospace">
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
    className={`flex flex-col items-center justify-center gap-0.5 rounded-md border px-1 py-1.5 transition-all duration-300 ease-out ${
      on ? '' : 'border-[#1F2937] bg-[#080D17] text-slate-700'
    } ${blink ? 'hud-blink' : ''}`}
    style={
      on
        ? { borderColor: `${color}AA`, backgroundColor: `${color}1A`, color, boxShadow: `0 0 14px ${color}66` }
        : undefined
    }
    title={label}
  >
    <Icon className="h-4 w-4" />
    <span className="text-center font-mono-telemetry text-[8px] leading-tight">{label}</span>
  </div>
);

interface LiveHilLoopProps {
  uid: string;
  vehicle: VehicleKind;
  nominalV: number;
  crankEpoch: number | null;
  faults: FaultState;
  hilStatus: HilHardwareStatus;
  seed: TelemetryPacket;
  safetyTelltale: TelltaleState;
  rollLimit: number;
  speedMax: number;
  rpmMax: number;
  rpmRedline: number;
}

const LiveHilLoop: React.FC<LiveHilLoopProps> = ({
  uid,
  vehicle,
  nominalV,
  crankEpoch,
  faults,
  hilStatus,
  seed,
  safetyTelltale,
  rollLimit,
  speedMax,
  rpmMax,
  rpmRedline,
}) => {
  const [simMode, setSimMode] = useState(true);
  const [serialStatus, setSerialStatus] = useState<SerialStatus>('idle');
  const [serialMsg, setSerialMsg] = useState<string | null>(null);
  const [loop, setLoop] = useState<LoopState>(() => ({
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
    history: [],
    hz: 0,
    frames: 0,
    badFrames: 0,
  }));

  const serialSupported = typeof navigator !== 'undefined' && 'serial' in navigator;
  const portRef = useRef<WebSerialPort | null>(null);
  const readerRef = useRef<ReadableStreamDefaultReader<Uint8Array> | null>(null);
  const keepReadingRef = useRef(false);
  const latestRef = useRef<{ pkt: TelemetryPacket; at: number } | null>(null);
  const statsRef = useRef({ frames: 0, bad: 0, windowFrames: 0, windowStart: 0, hz: 0 });
  const simRef = useRef({ t: 0, speed: 0, spike: 0, axBias: 0, vehicle: vehicle as VehicleKind });
  const inputsRef = useRef({ vehicle, nominalV, crankEpoch, simMode, hilStatus, crankOn: faults.crank });

  useEffect(() => {
    inputsRef.current = { vehicle, nominalV, crankEpoch, simMode, hilStatus, crankOn: faults.crank };
  });

  /* ---- Web Serial ------------------------------------------------------ */

  const readLoop = useCallback(async (port: WebSerialPort) => {
    const decoder = new TextDecoder();
    let buffer = '';
    let errorCount = 0;
    while (keepReadingRef.current && port.readable) {
      const reader = port.readable.getReader();
      readerRef.current = reader;
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          if (!value) continue;
          buffer += decoder.decode(value, { stream: true });
          let nl = buffer.indexOf('\n');
          while (nl >= 0) {
            const line = buffer.slice(0, nl).trim();
            buffer = buffer.slice(nl + 1);
            if (line) {
              const pkt = parsePacket(line);
              if (pkt) {
                latestRef.current = { pkt, at: performance.now() };
                statsRef.current.frames += 1;
                statsRef.current.windowFrames += 1;
              } else {
                statsRef.current.bad += 1;
              }
            }
            nl = buffer.indexOf('\n');
          }
          if (buffer.length > 8192) buffer = '';
        }
      } catch (err) {
        errorCount += 1;
        if (keepReadingRef.current) {
          setSerialMsg(`Serial read error: ${(err as Error).message ?? String(err)}`);
        }
        if (errorCount > 3) break;
      } finally {
        reader.releaseLock();
        readerRef.current = null;
      }
    }
    try {
      await port.close();
    } catch {
      /* port already closed / unplugged */
    }
    portRef.current = null;
    keepReadingRef.current = false;
    setSerialStatus((s) => (s === 'error' ? s : 'idle'));
  }, []);

  const connectSerial = useCallback(async () => {
    const serial = getWebSerial();
    if (!serial) {
      setSerialStatus('error');
      setSerialMsg('Web Serial API unavailable — use Chrome/Edge on localhost or HTTPS. Simulated mode stays active.');
      return;
    }
    try {
      setSerialStatus('connecting');
      setSerialMsg(null);
      const port = await serial.requestPort();
      await port.open({ baudRate: 115200 });
      portRef.current = port;
      keepReadingRef.current = true;
      statsRef.current = { frames: 0, bad: 0, windowFrames: 0, windowStart: performance.now(), hz: 0 };
      latestRef.current = null;
      setSerialStatus('connected');
      setSerialMsg('Port open @ 115200 8N1 — waiting for newline-delimited JSON…');
      void readLoop(port);
    } catch (err) {
      const e = err as DOMException;
      if (e?.name === 'NotFoundError') {
        setSerialStatus('idle');
        setSerialMsg('No port selected.');
      } else {
        setSerialStatus('error');
        setSerialMsg(`Could not open port: ${e?.message ?? String(err)}`);
      }
    }
  }, [readLoop]);

  const disconnectSerial = useCallback(async () => {
    keepReadingRef.current = false;
    try {
      await readerRef.current?.cancel();
    } catch {
      /* ignore */
    }
    setSerialMsg('Serial port released.');
  }, []);

  useEffect(
    () => () => {
      keepReadingRef.current = false;
      readerRef.current?.cancel().catch(() => undefined);
    },
    [],
  );

  /* ---- 10 Hz HUD tick (sim + serial fusion with safe backup) ------------ */

  useEffect(() => {
    const DT = 0.1;
    const id = window.setInterval(() => {
      const inp = inputsRef.current;
      const sim = simRef.current;
      const now = performance.now();
      const live = latestRef.current;
      const portOpen = portRef.current !== null;
      const serialFresh = portOpen && live !== null && now - live.at < 1500;

      const st = statsRef.current;
      if (now - st.windowStart >= 1000) {
        st.hz = (st.windowFrames * 1000) / (now - st.windowStart || 1);
        st.windowFrames = 0;
        st.windowStart = now;
      }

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

      if (serialFresh && live) {
        source = 'serial';
        raw = live.pkt;
        // Integrate high-passed longitudinal accel for a bench-plausible speed estimate.
        sim.axBias += (raw.ax - sim.axBias) * 0.02;
        sim.speed = clamp((sim.speed + (raw.ax - sim.axBias) * 9.81 * DT * 3.6) * 0.995, 0, 250);
      } else if (inp.simMode) {
        source = portOpen ? 'backup' : 'sim';
        sim.t += DT;
        const t = sim.t;
        const suv = inp.vehicle === 'suv';
        const target = suv
          ? 62 + 30 * Math.sin(t / 11) + 9 * Math.sin(t / 3.7 + 1)
          : 14 + 5 * Math.sin(t / 9) + 2 * Math.sin(t / 2.3);
        const prevSpeed = sim.speed;
        sim.speed += (target - sim.speed) * 0.09;
        const axG = (sim.speed - prevSpeed) / 3.6 / DT / 9.81 + (Math.random() - 0.5) * (suv ? 0.02 : 0.06);
        if (Math.random() < (suv ? 0.02 : 0.05)) sim.spike = suv ? 0.12 + Math.random() * 0.08 : 0.25 + Math.random() * 0.2;
        sim.spike *= 0.62;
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

      if (!raw) {
        setLoop((prev) => ({ ...prev, source, hz: st.hz, frames: st.frames, badFrames: st.bad }));
        return;
      }

      let vbat = raw.vbat;
      if (inp.crankOn && inp.crankEpoch !== null) {
        vbat = Math.min(vbat, crankProfileV(inp.nominalV, now - inp.crankEpoch));
      }
      const speed = sim.speed;
      const { rpm, gear } = driveTrain(inp.vehicle, speed);
      const frame: HudFrame = {
        speed,
        rpm: rpm + (Math.random() - 0.5) * 30,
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
      setLoop((prev) => {
        const seq = prev.seq + 1;
        const history = prev.history.length >= 80 ? prev.history.slice(-79) : prev.history.slice();
        history.push({ i: seq, vib: vibSample });
        return { frame, source, seq, history, hz: st.hz, frames: st.frames, badFrames: st.bad };
      });
    }, 100);
    return () => window.clearInterval(id);
  }, []);

  const f = loop.frame;
  const meta = SOURCE_META[loop.source];
  const vibMax = vehicle === 'suv' ? 0.25 : 0.6;
  const vibLimit = vehicle === 'suv' ? 0.1 : 0.35;
  const vRatio = clamp(f.vbat / 16, 0, 1);
  const vColor = f.vbat < 7.5 ? '#EF4444' : f.vbat < 9.5 ? '#F59E0B' : '#10B981';
  const tiltWarn = Math.abs(f.roll) > rollLimit;
  const lowV = f.vbat < 9.0;
  const safetyColor =
    safetyTelltale === 'late' ? '#EF4444' : faults.dms ? '#F59E0B' : '#10B981';

  return (
    <div className={`${panelCls} p-3`}>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className={panelTitleCls}>
          <Activity className="h-4 w-4 text-[#10B981]" />
          Live ESP32 + IMU Hardware Loop
        </div>
        <span className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 font-mono-telemetry text-[10px] ${meta.cls}`}>
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              loop.source === 'serial' || loop.source === 'sim' ? 'animate-pulse' : ''
            }`}
            style={{ backgroundColor: 'currentColor' }}
          />
          {meta.label}
        </span>
      </div>

      <div className="mb-3 flex flex-wrap items-center gap-2">
        {serialStatus === 'connected' ? (
          <button
            type="button"
            onClick={() => void disconnectSerial()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-1.5 text-[11px] font-semibold text-red-300 transition hover:bg-red-500/20"
          >
            <Unplug className="h-3.5 w-3.5" />
            Disconnect ESP32
          </button>
        ) : (
          <button
            type="button"
            onClick={() => void connectSerial()}
            disabled={serialStatus === 'connecting'}
            title={serialSupported ? 'Opens Chrome serial port picker (115200 baud)' : 'Web Serial requires Chrome/Edge'}
            className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/45 bg-emerald-500/12 px-3 py-1.5 text-[11px] font-semibold text-emerald-300 transition-all duration-300 ease-out hover:border-emerald-400/70 hover:bg-emerald-500/20 hover:shadow-[0_0_14px_rgba(16,185,129,0.28)] disabled:opacity-50"
          >
            <Usb className="h-3.5 w-3.5" />
            {serialStatus === 'connecting' ? 'Opening port…' : 'Connect ESP32/IMU (Web Serial)'}
          </button>
        )}

        <button
          type="button"
          role="switch"
          aria-checked={simMode}
          onClick={() => setSimMode((s) => !s)}
          className={`inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-[11px] font-semibold transition ${
            simMode
              ? 'border-cyan-500/50 bg-cyan-500/10 text-cyan-300'
              : 'border-[#1F2937] bg-[#0B0F17] text-slate-400 hover:text-slate-200'
          }`}
        >
          <span className={`relative h-3.5 w-6 rounded-full transition ${simMode ? 'bg-cyan-500/70' : 'bg-slate-700'}`}>
            <span
              className={`absolute top-0.5 h-2.5 w-2.5 rounded-full bg-white transition-all ${simMode ? 'left-3' : 'left-0.5'}`}
            />
          </span>
          Simulated Hardware Mode
        </button>

        <span className="ml-auto font-mono-telemetry text-[10px] text-slate-500">
          {serialStatus === 'connected'
            ? `${loop.hz.toFixed(1)} Hz · ${loop.frames} ok · ${loop.badFrames} bad`
            : serialSupported
              ? 'navigator.serial ready'
              : 'navigator.serial unavailable'}
        </span>
      </div>
      {serialMsg && (
        <div className="-mt-1 mb-2 font-mono-telemetry text-[10px] text-slate-400">› {serialMsg}</div>
      )}

      {/* Virtual Digital Cluster HUD */}
      <div className="rounded-xl border border-[#1F2937] bg-linear-to-b from-[#0B0F17] to-[#070A10] p-3 shadow-[inset_0_0_30px_rgba(6,182,212,0.06)]">
        <div className="grid grid-cols-3 gap-2">
          <div className="h-28">
            <ArcGauge value={f.speed} max={speedMax} label="SPEED" unit="km/h" color="#22D3EE" sub={f.gear} />
          </div>
          <div className="h-28">
            <ArcGauge value={f.rpm} max={rpmMax} label="RPM" unit="rpm" color="#A78BFA" redline={rpmRedline} />
          </div>
          <div className="h-28">
            <TiltGauge pitch={f.pitch} roll={f.roll} limit={rollLimit} uid={uid} />
          </div>
        </div>

        <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
          {/* Battery voltage */}
          <div className="rounded-lg border border-[#1F2937] bg-[#0B0F17] p-2">
            <div className="flex items-center justify-between font-mono-telemetry text-[9px] uppercase tracking-wider text-slate-500">
              <span>Battery Voltage</span>
              <span>ADC2_CH0</span>
            </div>
            <div className="mt-1 font-mono-telemetry text-xl font-semibold" style={{ color: vColor }}>
              {f.vbat.toFixed(2)}
              <span className="ml-1 text-[11px] text-slate-400">V</span>
            </div>
            <div className="relative mt-1.5 h-2.5 rounded-full bg-[#1F2937]">
              <div
                className="absolute inset-y-0 left-0 rounded-full transition-all duration-100"
                style={{ width: `${vRatio * 100}%`, backgroundColor: vColor, boxShadow: `0 0 8px ${vColor}` }}
              />
              <div className="absolute -top-0.5 h-3.5 w-px bg-red-400" style={{ left: `${(6.5 / 16) * 100}%` }} />
              <div className="absolute -top-0.5 h-3.5 w-px bg-amber-400" style={{ left: `${(9 / 16) * 100}%` }} />
            </div>
            <div className="mt-1 flex justify-between font-mono-telemetry text-[8.5px] text-slate-500">
              <span>6.5 V crank floor</span>
              <span>9.0 V op-min</span>
            </div>
          </div>

          {/* Vibration waveform */}
          <div className="rounded-lg border border-[#1F2937] bg-[#0B0F17] p-2">
            <div className="flex items-center justify-between font-mono-telemetry text-[9px] uppercase tracking-wider text-slate-500">
              <span className="flex items-center gap-1">
                <AudioWaveform className="h-3 w-3 text-amber-400" />
                Road Vibration (g)
              </span>
              <span className={f.vib > vibLimit ? 'text-red-300' : 'text-amber-300'}>{f.vib.toFixed(3)} g</span>
            </div>
            <div className="mt-1 h-[68px]">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={loop.history} margin={{ top: 4, right: 2, bottom: 0, left: -28 }}>
                  <defs>
                    <linearGradient id={`${uid}-vibfill`} x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#F59E0B" stopOpacity={0.55} />
                      <stop offset="100%" stopColor="#F59E0B" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <XAxis dataKey="i" hide />
                  <YAxis domain={[0, vibMax]} tick={{ fontSize: 8, fill: '#64748B' }} tickCount={3} axisLine={false} tickLine={false} />
                  <ReferenceLine y={vibLimit} stroke="#EF4444" strokeDasharray="3 3" strokeOpacity={0.7} />
                  <Area
                    type="monotone"
                    dataKey="vib"
                    stroke="#F59E0B"
                    strokeWidth={1.5}
                    fill={`url(#${uid}-vibfill)`}
                    isAnimationActive={false}
                    dot={false}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>

        {/* Telltales */}
        <div className="mt-2 grid grid-cols-[minmax(0,1.6fr)_repeat(3,minmax(0,1fr))] gap-2">
          <div
            className={`flex items-center gap-2 rounded-md border px-2 py-1.5 transition-all duration-300 ${
              safetyTelltale === 'pending' ? 'hud-blink' : ''
            }`}
            style={
              safetyTelltale === 'on' || safetyTelltale === 'late'
                ? {
                    borderColor: `${safetyColor}CC`,
                    backgroundColor: `${safetyColor}1F`,
                    color: safetyColor,
                    boxShadow: `0 0 22px ${safetyColor}88, inset 0 0 12px ${safetyColor}33`,
                  }
                : safetyTelltale === 'pending'
                  ? { borderColor: '#F59E0B66', color: '#F59E0B' }
                  : { borderColor: '#1F2937', color: '#334155' }
            }
          >
            {faults.dms ? <Eye className="h-5 w-5 shrink-0" /> : <ShieldCheck className="h-5 w-5 shrink-0" />}
            <div className="min-w-0">
              <div className="truncate text-[10px] font-bold uppercase tracking-wide">
                ASIL-B {faults.dms ? 'Drowsiness' : 'Safety'} Telltale
              </div>
              <div className="truncate font-mono-telemetry text-[9px] opacity-80">
                {safetyTelltale === 'off' && 'standby'}
                {safetyTelltale === 'pending' && 'oracle trace in flight…'}
                {safetyTelltale === 'on' && 'rendered ≤ 100 ms · ROI CRC ✓'}
                {safetyTelltale === 'late' && 'LATE render · ROI CRC ✗'}
              </div>
            </div>
          </div>
          <TelltaleTile on={lowV} color="#EF4444" icon={BatteryExclamationPoint} label="LOW VBAT" blink={lowV && f.vbat < 7.5} />
          <TelltaleTile on={tiltWarn} color="#F59E0B" icon={TriangleExclamationPoint} label="TILT" blink={tiltWarn} />
          <TelltaleTile on={faults.can} color="#A78BFA" icon={Network} label="CAN 0x2F1" />
        </div>

        <div className="mt-2 grid grid-cols-3 gap-2 font-mono-telemetry text-[9.5px] text-slate-400">
          <div className="rounded border border-[#1F2937] px-2 py-1">
            ax <span className="text-cyan-300">{f.ax.toFixed(3)}</span> g
          </div>
          <div className="rounded border border-[#1F2937] px-2 py-1">
            ay <span className="text-cyan-300">{f.ay.toFixed(3)}</span> g
          </div>
          <div className="rounded border border-[#1F2937] px-2 py-1">
            az <span className="text-cyan-300">{f.az.toFixed(3)}</span> g
          </div>
        </div>
      </div>
    </div>
  );
};

/* ========================================================================== */
/*  RIGHT — Branch inspector, fault injector & deterministic oracle           */
/* ========================================================================== */

const BranchInspector: React.FC<{
  focus: FocusKey;
  cfg: VehicleStageConfig;
  faults: FaultState;
  vehicleProfile: VehicleProfile;
  onToggleFault: (id: FaultId) => void;
}> = ({ focus, cfg, faults, vehicleProfile, onToggleFault }) => {
  if (focus.startsWith('group:')) {
    const group = BRANCH_TREE.find((g) => `group:${g.id}` === focus);
    if (!group) return null;
    const Icon = group.icon;
    return (
      <div className={`${panelCls} p-3`}>
        <div className={panelTitleCls}>
          <CircuitBoard className="h-4 w-4 text-[#06B6D4]" />
          Branch Inspector
        </div>
        <div className="mt-2 flex items-center gap-2">
          <Icon className="h-5 w-5 text-[#22D3EE]" />
          <div>
            <div className="text-sm font-semibold text-slate-100">{group.label}</div>
            <div className="font-mono-telemetry text-[10px] text-slate-500">{group.repo}</div>
          </div>
        </div>
        <div className="mt-1 text-[11px] text-slate-400">{group.owner}</div>
        <div className="mt-2 space-y-1">
          {group.children.map((c) => (
            <div key={c.id} className="flex items-center justify-between rounded border border-[#1F2937] bg-[#0B0F17] px-2 py-1">
              <span className="truncate text-[11px] text-slate-200">{c.label}</span>
              <TagChip tag={c.tag} />
            </div>
          ))}
        </div>
      </div>
    );
  }

  const leaf = LEAF_BY_ID[focus as LeafId];
  const Icon = leaf.icon;
  const ecu = leaf.profileEcuId ? vehicleProfile.ecus.find((e) => e.id === leaf.profileEcuId) : undefined;
  const zone = cfg.zones.find((z) => z.leaf === leaf.id);
  const zoneKind = zone ? zoneKindFor(zone, faults) : 'safe';
  const linkedFault = FAULTS.find((fd) => fd.leaf === leaf.id);
  const rows: [string, React.ReactNode][] = [
    ['ECU', leaf.ecu],
    ['CAN ID', ecu?.canId && leaf.id !== 'can' ? ecu.canId : leaf.canId],
    ['ASIL', ecu && ecu.active ? ecu.asil : leaf.asil],
    ['Version', `${leaf.prevVersion} → ${leaf.version}`],
    ['SHA-256', `${leaf.sha}…`],
    ['Signal', leaf.signal],
    ['Variant FW', ecu ? `${ecu.firmwareVersion}${ecu.active ? '' : ' (DNP · HIL retrofit)'}` : '—'],
  ];

  return (
    <div className={`${panelCls} p-3`}>
      <div className="flex items-center justify-between">
        <div className={panelTitleCls}>
          <CircuitBoard className="h-4 w-4 text-[#06B6D4]" />
          Branch Inspector
        </div>
        <span
          className="rounded border px-1.5 py-0.5 font-mono-telemetry text-[9px] font-semibold"
          style={{ color: ZONE_COLOR[zoneKind], borderColor: `${ZONE_COLOR[zoneKind]}66`, backgroundColor: `${ZONE_COLOR[zoneKind]}14` }}
        >
          {zoneKind === 'safe' ? 'SAFE ZONE' : zoneKind === 'lag' ? 'LAG RISK' : 'HIL HOTSPOT'}
        </span>
      </div>
      <div className="mt-2 flex items-center gap-2">
        <div
          className="flex h-8 w-8 items-center justify-center rounded-lg border"
          style={{ borderColor: `${TAG_STYLE[leaf.tag].stroke}66`, color: TAG_STYLE[leaf.tag].stroke, backgroundColor: `${TAG_STYLE[leaf.tag].stroke}14` }}
        >
          <Icon className="h-4 w-4" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-semibold text-slate-100">{leaf.label}</div>
          <div className="font-mono-telemetry text-[10px] text-slate-500">
            Oracle channel {leaf.channel} · {cfg.label}
          </div>
        </div>
        <TagChip tag={leaf.tag} />
      </div>
      <dl className="mt-2 grid grid-cols-[72px_minmax(0,1fr)] gap-x-2 gap-y-0.5 font-mono-telemetry text-[10px]">
        {rows.map(([k, v]) => (
          <React.Fragment key={k}>
            <dt className="text-slate-500">{k}</dt>
            <dd className="truncate text-slate-200">{v}</dd>
          </React.Fragment>
        ))}
      </dl>
      <p className="mt-2 text-[10.5px] leading-snug text-slate-400">{leaf.note}</p>
      {linkedFault && (
        <button
          type="button"
          onClick={() => onToggleFault(linkedFault.id)}
          className={`mt-2 w-full rounded-md border px-2 py-1 text-left font-mono-telemetry text-[10px] transition ${
            faults[linkedFault.id]
              ? 'border-red-500/50 bg-red-500/10 text-red-300'
              : 'border-[#1F2937] bg-[#0B0F17] text-slate-400 hover:text-slate-200'
          }`}
        >
          ⚡ Linked fault: {linkedFault.label} {faults[linkedFault.id] ? '(ARMED)' : ''}
        </button>
      )}
    </div>
  );
};

const FaultInjector: React.FC<{
  faults: FaultState;
  onToggle: (id: FaultId) => void;
  onClear: () => void;
  onRerun: () => void;
}> = ({ faults, onToggle, onClear, onRerun }) => {
  const armed = FAULT_ORDER.filter((f) => faults[f]).length;
  return (
    <div
      className={`${panelCls} p-3.5 transition-all duration-300 ${
        armed > 0 ? 'border-red-500/45 shadow-[0_0_24px_rgba(239,68,68,0.14)]' : ''
      }`}
    >
      <div className="mb-2.5 flex items-center justify-between">
        <div className={panelTitleCls}>
          <Flame className="h-4 w-4 text-[#EF4444]" />
          Fault Injector
        </div>
        <span
          className={`rounded border px-1.5 py-0.5 font-mono-telemetry text-[9.5px] font-semibold ${
            armed > 0
              ? 'border-red-500/50 bg-red-500/15 text-red-300'
              : 'border-slate-800 bg-[#080D17] text-slate-500'
          }`}
        >
          {armed}/4 ARMED
        </span>
      </div>
      <div className="space-y-1.5">
        {FAULTS.map((fd) => {
          const Icon = fd.icon;
          const on = faults[fd.id];
          return (
            <button
              key={fd.id}
              type="button"
              aria-pressed={on}
              onClick={() => onToggle(fd.id)}
              className={`group relative flex w-full items-start gap-2 overflow-hidden rounded-lg border px-2.5 py-2 text-left transition-all duration-300 ease-out ${
                on
                  ? 'translate-x-0.5 border-red-500/75 bg-red-500/14 shadow-[0_0_18px_rgba(239,68,68,0.28)]'
                  : 'border-slate-800/80 bg-[#080D17] hover:translate-x-0.5 hover:border-red-500/40 hover:bg-red-500/6'
              }`}
            >
              <span
                className={`pointer-events-none absolute inset-y-1 left-0 w-[3px] rounded-r transition-all duration-300 ${
                  on
                    ? 'bg-red-500 opacity-100 shadow-[0_0_10px_#EF4444]'
                    : 'bg-red-500/70 opacity-0 group-hover:opacity-75'
                }`}
              />
              <Icon className={`mt-0.5 h-4 w-4 shrink-0 transition-colors ${on ? 'text-red-400' : 'text-slate-500 group-hover:text-red-300'}`} />
              <span className="min-w-0 flex-1">
                <span className={`block text-[11.5px] font-semibold ${on ? 'text-red-100' : 'text-slate-200'}`}>
                  {fd.label}
                </span>
                <span className="block text-[9.5px] leading-snug text-slate-500">{fd.effect}</span>
              </span>
              <span
                className={`mt-0.5 shrink-0 rounded px-1.5 py-px font-mono-telemetry text-[9px] font-bold ${
                  on ? 'bg-red-500 text-white shadow-[0_0_10px_rgba(239,68,68,0.7)]' : 'bg-slate-800 text-slate-500'
                }`}
              >
                {on ? 'ARMED' : 'OFF'}
              </span>
            </button>
          );
        })}
      </div>
      <div className="mt-2.5 grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={onRerun}
          className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-cyan-500/45 bg-cyan-500/12 px-2 py-1.5 text-[11px] font-semibold text-cyan-300 transition-all duration-300 hover:border-cyan-400 hover:bg-cyan-500/20 hover:shadow-[0_0_14px_rgba(6,182,212,0.28)]"
        >
          <Play className="h-3.5 w-3.5" />
          Re-run Trace
        </button>
        <button
          type="button"
          onClick={onClear}
          className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-800 bg-[#080D17] px-2 py-1.5 text-[11px] font-semibold text-slate-400 transition-all duration-300 hover:border-slate-600 hover:text-slate-200"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          Clear Faults
        </button>
      </div>
    </div>
  );
};

const OracleConsole: React.FC<{
  trace: OracleTrace;
  faults: FaultState;
  runId: number;
  history: RunRecord[];
  onPhase: (p: TracePhase) => void;
  onComplete: (t: OracleTrace, runId: number) => void;
}> = ({ trace, faults, runId, history, onPhase, onComplete }) => {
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
  const stressInjected = faults.ffi || faults.can;
  const crimsonAlert = stressInjected || over || (done && !trace.pass);
  const ticks = [0, 250, 500, 750, 1000, scaleMax];

  return (
    <div
      className={`${panelCls} relative overflow-hidden p-3.5 transition-all duration-300 ${
        crimsonAlert ? 'hud-crimson-alert border-red-500/80 bg-[#140A10]/95' : ''
      }`}
    >
      <div className="mb-2.5 flex items-center justify-between gap-2">
        <div className={panelTitleCls}>
          <Timer className={`h-4 w-4 ${crimsonAlert ? 'text-red-400' : 'text-[#A78BFA]'}`} />
          Cross-Modal Timing Analyzer
        </div>
        {crimsonAlert ? (
          <span className="hud-blink inline-flex items-center gap-1 rounded border border-red-500/70 bg-red-500/20 px-1.5 py-0.5 font-mono-telemetry text-[9px] font-bold text-red-200">
            <span className="h-1.5 w-1.5 rounded-full bg-red-400" />
            {over || (done && !trace.pass)
              ? 'DEADLINE BREACH'
              : faults.can
                ? 'CAN 0x2F1 STRESS'
                : 'FFI GPU STRESS'}
          </span>
        ) : (
          <span className="font-mono-telemetry text-[9.5px] text-slate-500">
            replay {trace.replayHash}
          </span>
        )}
      </div>

      {/* Oscilloscope-style digital readout */}
      <div
        className={`rounded-xl border px-3 py-2.5 transition-colors duration-300 ${
          crimsonAlert
            ? 'border-red-500/50 bg-[#0D060A]'
            : 'border-slate-800 bg-[#060A12]'
        }`}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="truncate font-mono-telemetry text-[9px] uppercase tracking-wider text-slate-400">
              T(A→B→C) · {trace.trigger}
            </div>
            <div
              className={`mt-0.5 font-mono-telemetry text-3xl font-extrabold tabular-nums tracking-tight ${
                crimsonAlert
                  ? 'text-red-400'
                  : done
                    ? 'text-emerald-300'
                    : 'text-cyan-200'
              }`}
              style={{
                textShadow: crimsonAlert
                  ? '0 0 18px rgba(239,68,68,0.75)'
                  : done
                    ? '0 0 16px rgba(16,185,129,0.5)'
                    : '0 0 16px rgba(34,211,238,0.4)',
              }}
            >
              {fmt10(elapsed10).padStart(5, '0')}
              <span className="ml-1 text-sm font-semibold text-slate-500">ms</span>
            </div>
          </div>

          <div className="text-right font-mono-telemetry text-[9.5px] leading-relaxed">
            <div className="text-slate-300">
              TARGET <span className="font-bold text-red-400">≤ 100.0 ms</span>
            </div>
            <div className={margin10 < 0 ? 'font-bold text-red-400' : 'text-emerald-400'}>
              {done
                ? margin10 >= 0
                  ? `MARGIN +${fmt10(margin10)} ms`
                  : `OVER +${fmt10(Math.abs(margin10))} ms`
                : `SLOW-MO ×${SLOW_MO}`}
            </div>
          </div>
        </div>

        {/* High-contrast timing analyzer latency bar: <= 100ms ASIL Target vs Actual Measured */}
        <div className="mt-3">
          <div className="mb-1 flex items-center justify-between font-mono-telemetry text-[8.5px] uppercase tracking-wider">
            <span className="text-slate-400">≤ 100ms ASIL-B Target vs Measured</span>
            <span className={crimsonAlert ? 'font-bold text-red-300' : 'text-cyan-300'}>
              {Math.round((elapsed10 / DEADLINE_MS10) * 100)}% of budget
            </span>
          </div>

          {/* Tick ruler */}
          <div className="relative mb-1 h-3 font-mono-telemetry text-[8px] text-slate-500">
            {ticks.map((tk) => (
              <span
                key={tk}
                className={`absolute -translate-x-1/2 ${
                  tk === DEADLINE_MS10 ? 'font-bold text-red-400' : ''
                }`}
                style={{ left: pct(tk) }}
              >
                {tk === 0 ? '0' : tk === DEADLINE_MS10 ? '100ms' : `${tk / 10}`}
              </span>
            ))}
          </div>

          {/* Analyzer bar */}
          <div
            className={`relative h-6 overflow-hidden rounded-md border bg-[#05080F] ${
              crimsonAlert ? 'border-red-500/60' : 'border-slate-800'
            }`}
          >
            {/* Overshoot hazard zone (> 100ms) */}
            <div
              className="pointer-events-none absolute inset-y-0 right-0"
              style={{
                left: pct(DEADLINE_MS10),
                background:
                  'repeating-linear-gradient(-45deg, rgba(239,68,68,0.16) 0 6px, rgba(239,68,68,0.04) 6px 12px)',
              }}
            />

            {/* Channel segments A / B / C */}
            {segs.map((s) => {
              const fill = clamp((elapsed10 - s.start) / s.ms10, 0, 1);
              const segStressed =
                (s.key === 'B' && faults.can) || (s.key === 'C' && faults.ffi);
              const segColor = segStressed ? '#EF4444' : CHANNEL_COLOR[s.key];
              return (
                <div
                  key={s.key}
                  className="absolute inset-y-0 overflow-hidden"
                  style={{ left: pct(s.start), width: pct(s.ms10) }}
                >
                  <div
                    className="absolute inset-0 opacity-15"
                    style={{ backgroundColor: segColor }}
                  />
                  <div
                    className="relative h-full overflow-hidden"
                    style={{
                      width: `${fill * 100}%`,
                      backgroundColor: segColor,
                      boxShadow: `0 0 12px ${segColor}`,
                    }}
                  >
                    <span className="hud-sheen absolute inset-0" />
                  </div>
                  <span className="pointer-events-none absolute inset-0 flex items-center justify-center font-mono-telemetry text-[9px] font-black text-[#05080F]">
                    {s.ms10 > 120 ? `${s.key}` : ''}
                  </span>
                </div>
              );
            })}

            {/* Live animated playhead cursor */}
            <div
              className="pointer-events-none absolute inset-y-0 w-0.5 bg-white shadow-[0_0_8px_#FFFFFF]"
              style={{ left: pct(elapsed10) }}
            />

            {/* 100ms ASIL Target threshold fence */}
            <div
              className="pointer-events-none absolute inset-y-0 w-[2px] bg-red-500 shadow-[0_0_10px_#EF4444]"
              style={{ left: pct(DEADLINE_MS10) }}
            />
          </div>
        </div>
      </div>

      {/* Channel rows */}
      <div className="mt-3 space-y-1.5">
        {segs.map((s) => {
          const running = elapsed10 >= s.start && elapsed10 < s.start + s.ms10 && !done;
          const finished = elapsed10 >= s.start + s.ms10;
          const segElapsed = clamp(elapsed10 - s.start, 0, s.ms10);
          const stressed =
            (s.key === 'B' && faults.can) || (s.key === 'C' && faults.ffi);
          const chColor = stressed ? '#EF4444' : CHANNEL_COLOR[s.key];
          return (
            <div
              key={s.key}
              className={`rounded-lg border px-2.5 py-1.5 transition-all duration-300 ${
                stressed
                  ? 'border-red-500/55 bg-red-500/10'
                  : running
                    ? 'bg-[#080E1B]'
                    : 'border-slate-800/80 bg-[#080D17]/75'
              }`}
              style={
                running
                  ? { borderColor: `${chColor}AA`, boxShadow: `0 0 12px ${chColor}33` }
                  : undefined
              }
            >
              <div className="flex items-center gap-2">
                <span
                  className="flex h-5 w-5 shrink-0 items-center justify-center rounded font-mono-telemetry text-[10px] font-bold text-[#05080F]"
                  style={{ backgroundColor: chColor }}
                >
                  {s.key}
                </span>
                <span className="min-w-0 flex-1 truncate text-[11px] font-semibold text-slate-200">
                  {s.label}
                </span>
                <span
                  className={`font-mono-telemetry text-[11px] font-semibold tabular-nums ${
                    stressed ? 'text-red-300' : 'text-slate-100'
                  }`}
                >
                  {fmt10(segElapsed)} ms
                </span>
                {finished ? (
                  <CircleCheck
                    className={`h-3.5 w-3.5 ${stressed ? 'text-red-400' : 'text-emerald-400'}`}
                  />
                ) : running ? (
                  <span
                    className="h-2 w-2 animate-pulse rounded-full"
                    style={{ backgroundColor: chColor }}
                  />
                ) : (
                  <span className="h-2 w-2 rounded-full bg-slate-700" />
                )}
              </div>
              <div
                className="mt-0.5 truncate pl-7 font-mono-telemetry text-[9.5px] text-slate-500"
                title={s.detail}
              >
                {s.detail}
              </div>
            </div>
          );
        })}
      </div>

      {/* Verdict */}
      <div
        className={`mt-3 rounded-xl border px-3 py-2.5 transition-all duration-300 ${
          !done
            ? 'border-slate-800 bg-[#080D17]'
            : trace.pass && !stressInjected
              ? 'border-emerald-500/60 bg-emerald-500/12 shadow-[0_0_20px_rgba(16,185,129,0.22)]'
              : trace.pass && stressInjected
                ? 'border-amber-500/65 bg-amber-500/12 shadow-[0_0_20px_rgba(245,158,11,0.22)]'
                : 'border-red-500/80 bg-red-500/14 shadow-[0_0_26px_rgba(239,68,68,0.38)]'
        }`}
      >
        {!done ? (
          <div className="flex items-center gap-2 font-mono-telemetry text-[11px] text-slate-300">
            <span
              className={`h-2 w-2 animate-pulse rounded-full ${
                crimsonAlert ? 'bg-red-400' : 'bg-cyan-400'
              }`}
            />
            Analyzing A → B → C bus timing…
          </div>
        ) : (
          <div className="flex items-center gap-3">
            {trace.pass ? (
              <CircleCheck
                className={`h-7 w-7 shrink-0 ${
                  stressInjected ? 'text-amber-400' : 'text-emerald-400'
                }`}
              />
            ) : (
              <OctagonX className="h-7 w-7 shrink-0 text-red-400" />
            )}
            <div className="min-w-0 flex-1">
              <div
                className={`text-sm font-black tracking-wide ${
                  !trace.pass
                    ? 'text-red-300'
                    : stressInjected
                      ? 'text-amber-300'
                      : 'text-emerald-300'
                }`}
              >
                {!trace.pass
                  ? 'HARD FFI FAIL (> 100 ms)'
                  : stressInjected
                    ? 'FFI STRESS HELD (≤ 100 ms · WATCH)'
                    : 'PASS (≤ 100 ms ASIL-B)'}
              </div>
              <div className="font-mono-telemetry text-[10px] text-slate-400">
                {fmt10(trace.total10)} ms · margin {margin10 >= 0 ? '+' : ''}
                {fmt10(margin10)} ms · {trace.faultsLabel}
              </div>
            </div>
          </div>
        )}
      </div>

      <div className="mt-2.5 flex items-center gap-2 rounded-lg border border-cyan-500/30 bg-cyan-500/6 px-2.5 py-1.5">
        <Lock className="h-3.5 w-3.5 shrink-0 text-cyan-300" />
        <span className="text-[10px] font-semibold leading-tight text-cyan-200">
          100% Deterministic OpenCV/CRC Oracle — Zero LLM in Verdict Path
        </span>
      </div>
      <div className="mt-1.5 font-mono-telemetry text-[9px] leading-snug text-slate-500">
        verdict := (tA + tB + tC ≤ 100.0 ms) ∧ CRC32(ROI@100ms) == {hex(trace.goldenCrc, 8)}
      </div>

      {history.length > 0 && (
        <div className="mt-2.5 border-t border-slate-800/90 pt-2">
          <div className="mb-1 font-mono-telemetry text-[9px] uppercase tracking-wider text-slate-500">
            Recent Analyzer Runs
          </div>
          <div className="space-y-0.5">
            {history.slice(0, 5).map((r) => (
              <div key={r.id} className="flex items-center gap-2 font-mono-telemetry text-[9.5px]">
                <span className="w-7 text-slate-600">#{r.id}</span>
                <span className="w-7 text-slate-500">{r.vehicle === 'suv' ? 'SUV' : 'TRC'}</span>
                <span className="min-w-0 flex-1 truncate text-slate-400">{r.faultsLabel}</span>
                <span className="tabular-nums text-slate-200">{fmt10(r.total10)} ms</span>
                <span className={`w-9 text-right font-bold ${r.pass ? 'text-emerald-400' : 'text-red-400'}`}>
                  {r.pass ? 'PASS' : 'FAIL'}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

/* ========================================================================== */
/*  BOTTOM — Interactive Version Timeline & Animated Validation Progress      */
/* ========================================================================== */

const ProgressRow: React.FC<{ label: string; passed: number; total: number; color: string; extra?: string }> = ({
  label,
  passed,
  total,
  color,
  extra,
}) => {
  const pct = total ? (passed / total) * 100 : 0;
  return (
    <div>
      <div className="flex items-center justify-between font-mono-telemetry text-[10px]">
        <span className="text-slate-300">{label}</span>
        <span className="text-slate-400">
          {passed}/{total} · <span style={{ color }}>{pct.toFixed(1)}%</span>
          {extra ? <span className="text-slate-500"> · {extra}</span> : null}
        </span>
      </div>
      <div className="mt-1.5 h-2.5 overflow-hidden rounded-full border border-slate-800 bg-[#070B14]">
        <div
          className="hud-sheen relative h-full overflow-hidden rounded-full transition-all duration-700 ease-out"
          style={{ width: `${pct}%`, backgroundColor: color, boxShadow: `0 0 12px ${color}` }}
        />
      </div>
    </div>
  );
};

const VersionBar: React.FC<{
  selected: VersionId;
  onSelect: (v: VersionId) => void;
  completed: RunRecord[];
}> = ({ selected, onSelect, completed }) => {
  const selectedIdx = Math.max(
    0,
    VERSIONS.findIndex((v) => v.id === selected),
  );
  const ver = VERSIONS[selectedIdx] ?? VERSIONS[2];
  const progressPct = (selectedIdx / (VERSIONS.length - 1)) * 100;
  const isHead = ver.id === 'v2.0';
  const sessionPass = completed.filter((r) => r.pass).length;
  const sessionFail = completed.length - sessionPass;
  const hilPassed = isHead ? Math.min(ver.hilTotal, ver.hilPassed + sessionPass) : ver.hilPassed;
  const gateBlocked = isHead && sessionFail > 0;

  return (
    <div className={`${panelCls} grid grid-cols-1 gap-4 p-3.5 xl:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]`}>
      <div>
        <div className="mb-3 flex items-center justify-between">
          <div className={panelTitleCls}>
            <GitCommitHorizontal className="h-4 w-4 text-[#06B6D4]" />
            Software Version Timeline
          </div>
          <span className="font-mono-telemetry text-[10px] text-cyan-300">
            v1.0 → v1.2 → v2.0 · Active: {ver.id}
          </span>
        </div>

        <div className="relative flex items-start justify-between px-4">
          {/* Base timeline rail */}
          <div className="absolute left-12 right-12 top-[13px] h-1.5 overflow-hidden rounded-full bg-slate-800/90">
            {/* Animated progress fill */}
            <div
              className="hud-sheen relative h-full overflow-hidden rounded-full bg-linear-to-r from-cyan-600 via-cyan-400 to-emerald-400 transition-all duration-500 ease-out"
              style={{
                width: `${progressPct}%`,
                boxShadow: '0 0 14px rgba(34,211,238,0.65)',
              }}
            />
          </div>

          {VERSIONS.map((v, idx) => {
            const active = v.id === selected;
            const reached = idx <= selectedIdx;
            const head = v.id === 'v2.0';
            return (
              <button
                key={v.id}
                type="button"
                onClick={() => onSelect(v.id)}
                className="group relative z-10 flex w-28 flex-col items-center text-center transition-all duration-300 ease-out hover:-translate-y-0.5"
              >
                <span
                  className={`flex h-7 w-7 items-center justify-center rounded-full border-2 font-mono-telemetry text-[9px] font-bold transition-all duration-300 ease-out ${
                    active
                      ? 'scale-110 border-cyan-300 bg-cyan-500/25 text-cyan-100 shadow-[0_0_18px_rgba(34,211,238,0.75)]'
                      : reached
                        ? 'border-cyan-500/70 bg-[#0A1826] text-cyan-300'
                        : 'border-slate-700 bg-[#080D17] text-slate-500 group-hover:border-slate-500 group-hover:text-slate-300'
                  }`}
                >
                  {head ? <GitBranch className="h-3.5 w-3.5" /> : <CircleCheck className="h-3.5 w-3.5" />}
                </span>
                <span
                  className={`mt-1.5 font-mono-telemetry text-xs font-bold transition-colors ${
                    active ? 'text-white' : reached ? 'text-cyan-200/80' : 'text-slate-400'
                  }`}
                >
                  {v.id}
                  {head ? ' · HEAD' : ''}
                </span>
                <span className="text-[10px] text-slate-400">{v.title}</span>
                <span className="font-mono-telemetry text-[9px] text-slate-600">{v.date}</span>
              </button>
            );
          })}
        </div>

        <div className="mt-2.5 rounded-lg border border-slate-800/80 bg-[#080D17] px-2.5 py-1.5 text-[10.5px] text-slate-300">
          <span className="font-mono-telemetry font-semibold text-cyan-300">{ver.id}</span> — {ver.notes}
        </div>
      </div>

      <div className="flex flex-col justify-between">
        <div className="mb-2.5 flex items-center justify-between">
          <div className={panelTitleCls}>
            <ShieldCheck className="h-4 w-4 text-[#10B981]" />
            SIL / HIL Validation Progress
          </div>
          <span
            className={`rounded border px-2 py-0.5 font-mono-telemetry text-[9.5px] font-bold ${
              !isHead
                ? 'border-emerald-500/45 bg-emerald-500/12 text-emerald-300'
                : gateBlocked
                  ? 'border-red-500/60 bg-red-500/15 text-red-300'
                  : 'border-amber-500/45 bg-amber-500/12 text-amber-300'
            }`}
          >
            {!isHead ? 'RELEASED' : gateBlocked ? `GATE BLOCKED · ${sessionFail} FFI FAIL` : 'IN VALIDATION'}
          </span>
        </div>
        <div className="space-y-3">
          <ProgressRow label="SIL (virtual ECU / XiL)" passed={ver.silPassed} total={ver.silTotal} color="#22D3EE" />
          <ProgressRow
            label="HIL (ESP32 rig + oracle)"
            passed={hilPassed}
            total={ver.hilTotal}
            color={gateBlocked ? '#EF4444' : '#10B981'}
            extra={isHead ? `session +${sessionPass} / ✗${sessionFail}` : undefined}
          />
        </div>
      </div>
    </div>
  );
};

/* ========================================================================== */
/*  Root module                                                               */
/* ========================================================================== */

interface DigitalTwinHILProps {
  profile: VehicleProfile;
  hilStatus: HilHardwareStatus;
  telemetry: TelemetryPacket;
}

const vehicleForProfile = (id: VehicleProfile['id']): VehicleKind | null =>
  id === 'agri-tractor' ? 'tractor' : id === 'tata-suv' ? 'suv' : null;

export const DigitalTwinHIL: React.FC<DigitalTwinHILProps> = ({ profile, hilStatus, telemetry }) => {
  const uid = `dt${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;

  const [vehicle, setVehicle] = useState<VehicleKind>(() => vehicleForProfile(profile.id) ?? 'suv');
  const [syncedProfileId, setSyncedProfileId] = useState(profile.id);
  const [runId, setRunId] = useState(1);

  // Follow the global header profile selector (adjust-state-during-render pattern).
  if (syncedProfileId !== profile.id) {
    setSyncedProfileId(profile.id);
    const next = vehicleForProfile(profile.id);
    if (next && next !== vehicle) {
      setVehicle(next);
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
  const [heat, setHeat] = useState(35);
  const [faults, setFaults] = useState<FaultState>(NO_FAULTS);
  const [crankEpoch, setCrankEpoch] = useState<number | null>(null);
  const [phase, setPhase] = useState<TracePhase>('idle');
  const [completed, setCompleted] = useState<RunRecord[]>([]);
  const [version, setVersion] = useState<VersionId>('v2.0');

  const focus = hovered ?? selected;
  const focusLeaves = useMemo(() => new Set(leavesForFocus(focus)), [focus]);
  const primaryLeaf = focus.startsWith('group:') ? null : (focus as LeafId);
  const cfg = STAGES[vehicle];
  const vehicleProfile = VEHICLE_PROFILES.find((p) => p.id === cfg.profileId) ?? profile;
  const trace = useMemo(() => computeTrace(vehicle, faults), [vehicle, faults]);

  const lastTrace = completed[0];
  const safetyTelltale: TelltaleState =
    phase === 'idle' || phase === 'A' || phase === 'B' || phase === 'C'
      ? 'pending'
      : trace.pass
        ? 'on'
        : 'late';

  const handleVehicle = (v: VehicleKind) => {
    if (v === vehicle) return;
    setVehicle(v);
    setRunId((r) => r + 1);
  };

  const toggleFault = useCallback(
    (id: FaultId) => {
      const nextOn = !faults[id];
      setFaults((prev) => ({ ...prev, [id]: nextOn }));
      if (id === 'crank') setCrankEpoch(nextOn ? performance.now() : null);
      setRunId((r) => r + 1);
      const leaf = FAULTS.find((f) => f.id === id)?.leaf;
      if (leaf && nextOn) setSelected(leaf);
    },
    [faults],
  );

  const clearFaults = () => {
    setFaults(NO_FAULTS);
    setCrankEpoch(null);
    setRunId((r) => r + 1);
  };

  const handleComplete = useCallback(
    (t: OracleTrace, id: number) => {
      setCompleted((prev) =>
        prev.some((r) => r.id === id)
          ? prev
          : [
              { id, vehicle: t.key.startsWith('suv') ? 'suv' : 'tractor', faultsLabel: t.faultsLabel, total10: t.total10, pass: t.pass, replayHash: t.replayHash },
              ...prev,
            ],
      );
    },
    [],
  );

  const handleSelect = (key: FocusKey) => {
    setSelected(key);
    if (key.startsWith('group:')) {
      const gid = key.slice(6) as GroupId;
      setExpanded((e) => ({ ...e, [gid]: true }));
    } else {
      const gid = BRANCH_TREE.find((g) => g.children.some((c) => c.id === key))?.id;
      if (gid) setExpanded((e) => ({ ...e, [gid]: true }));
    }
  };

  return (
    <div className="space-y-4">
      {/* Module header */}
      <div className={`${panelCls} flex flex-wrap items-center justify-between gap-3 px-4 py-3`}>
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex h-2 w-2 rounded-full bg-[#06B6D4] shadow-[0_0_8px_#06B6D4]" />
            <h2 className="text-base font-semibold text-slate-100">1. Digital Twin &amp; Live HIL</h2>
            <span className="rounded border border-cyan-500/30 bg-cyan-500/10 px-2 py-0.5 font-mono-telemetry text-[11px] text-[#06B6D4]">
              CAD X-Ray · Thermal · ESP32 IMU · Deterministic Oracle
            </span>
          </div>
          <p className="mt-1 text-xs text-slate-400">
            Hover a software branch to trace its ECU hotspot and harness on{' '}
            <span className="font-medium text-slate-200">{vehicleProfile.label}</span> — then inject faults and watch the
            A → B → C latency chain against the 100 ms ASIL-B budget.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 font-mono-telemetry text-[10.5px] text-slate-400">
          <span className="rounded border border-[#1F2937] bg-[#0B0F17] px-2 py-1">
            RIG <span className="text-slate-200">{vehicleProfile.hilRigPort}</span>
          </span>
          <span className="rounded border border-[#1F2937] bg-[#0B0F17] px-2 py-1">
            {vehicleProfile.voltageRail.isoStandard}
          </span>
          {lastTrace && (
            <span
              className={`rounded border px-2 py-1 font-bold ${
                lastTrace.pass ? 'border-emerald-500/40 text-emerald-300' : 'border-red-500/50 text-red-300'
              }`}
            >
              LAST #{lastTrace.id} {lastTrace.pass ? 'PASS' : 'FAIL'} {fmt10(lastTrace.total10)} ms
            </span>
          )}
        </div>
      </div>

      {/* 3-column workbench */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[240px_minmax(0,1fr)] xl:grid-cols-[225px_minmax(0,1fr)_295px] 2xl:grid-cols-[265px_minmax(0,1fr)_355px]">
        <div className="lg:row-span-2 xl:row-span-1">
          <BranchTree
            expanded={expanded}
            onToggleGroup={(id) => setExpanded((e) => ({ ...e, [id]: !e[id] }))}
            focusLeaves={focusLeaves}
            focus={focus}
            selected={selected}
            onHover={setHovered}
            onSelect={handleSelect}
            vehicleProfile={vehicleProfile}
          />
        </div>

        <div className="min-w-0 space-y-4">
          <CadStage
            uid={uid}
            cfg={cfg}
            vehicle={vehicle}
            onVehicleChange={handleVehicle}
            focusLeaves={focusLeaves}
            primaryLeaf={primaryLeaf}
            faults={faults}
            phase={phase}
            tracePass={trace.pass}
            heat={heat}
            onHeatChange={setHeat}
            onHover={setHovered}
            onSelect={handleSelect}
            vehicleProfile={vehicleProfile}
          />
          <LiveHilLoop
            uid={uid}
            vehicle={vehicle}
            nominalV={vehicleProfile.voltageRail.nominalV}
            crankEpoch={crankEpoch}
            faults={faults}
            hilStatus={hilStatus}
            seed={telemetry}
            safetyTelltale={safetyTelltale}
            rollLimit={cfg.rollLimitDeg}
            speedMax={cfg.speedMax}
            rpmMax={cfg.rpmMax}
            rpmRedline={cfg.rpmRedline}
          />
        </div>

        <div className="min-w-0 space-y-4 lg:col-start-2 xl:col-start-auto">
          <BranchInspector
            focus={focus}
            cfg={cfg}
            faults={faults}
            vehicleProfile={vehicleProfile}
            onToggleFault={toggleFault}
          />
          <FaultInjector
            faults={faults}
            onToggle={toggleFault}
            onClear={clearFaults}
            onRerun={() => setRunId((r) => r + 1)}
          />
          <OracleConsole
            trace={trace}
            faults={faults}
            runId={runId}
            history={completed}
            onPhase={setPhase}
            onComplete={handleComplete}
          />
        </div>
      </div>

      {/* Bottom bar */}
      <VersionBar selected={version} onSelect={setVersion} completed={completed} />
    </div>
  );
};

export default DigitalTwinHIL;
