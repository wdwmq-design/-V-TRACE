import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Background,
  BackgroundVariant,
  Controls,
  Handle,
  Position,
  ReactFlow,
  type Edge,
  type Node,
  type NodeProps,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import {
  AlertTriangle,
  CheckCircle2,
  FileCheck2,
  GitBranch,
  Lock,
  Play,
  ShieldCheck,
  Timer,
} from 'lucide-react';
import type { VehicleProfile } from '../data/accoladeData';

/* ──────────────────────────────────────────────────────────────────────────
 * 150% VARIANT MODEL  (ISO/IEC 26550 — feature model + presence conditions)
 * ────────────────────────────────────────────────────────────────────────── */

type Asil = 'QM' | 'ASIL-A' | 'ASIL-B';
type VariantClass = '2W' | 'EV 3W' | 'Tata PV SUV' | 'CV Truck' | 'Agri Tractor';

interface Variant {
  id: string;
  code: string; // e.g. PV-V4
  name: string;
  cls: VariantClass;
  features: string[]; // selected 100% features bound for this variant
  dbc: string[]; // CAN IDs present in this variant's DBC
}

interface FeatureModule {
  id: string;
  name: string;
  asil: Asil;
  requires: string[]; // presence condition = AND of required features
  signals: string[]; // CAN signals produced / consumed
}

interface CanSignal {
  id: string; // CAN ID, e.g. 0x2F1
  name: string;
}

interface ChangeRequest {
  id: string;
  label: string;
  summary: string;
  changedModules: string[];
  expectedImpact: string[];
}

interface TestBudget {
  locked: number; // ASIL-B / AIS-184 safety tests — never pruned
  qmExhaustive: number; // QM tests before combinatorial reduction
  qmCit: number; // QM tests after 2-wise CIT
}

const TESTS_PER_VARIANT = 200;

const VARIANTS: Variant[] = [
  { id: 'V1', code: '2W-V1', name: '2W Commuter Cluster', cls: '2W', features: ['2W', 'CLUSTER', 'FUEL_SENDER'], dbc: ['0x320', '0x110', '0x220'] },
  { id: 'V2', code: 'EV-3W-V2', name: 'EV 3W Base', cls: 'EV 3W', features: ['EV3W', 'CLUSTER', 'HI_MR_LOCALE'], dbc: ['0x320', '0x110'] },
  { id: 'V3', code: 'EV-3W-V3', name: 'EV 3W Cargo Pro', cls: 'EV 3W', features: ['EV3W', 'CLUSTER'], dbc: ['0x320', '0x110'] },
  { id: 'V4', code: 'PV-V4', name: 'Tata PV SUV Premium', cls: 'Tata PV SUV', features: ['PV', 'CLUSTER', 'DMS_HW', 'AIS140'], dbc: ['0x320', '0x110', '0x2A1', '0x2F1', '0x4FA'] },
  { id: 'V5', code: 'PV-V5', name: 'Tata PV SUV Mid', cls: 'Tata PV SUV', features: ['PV', 'CLUSTER', 'AIS140'], dbc: ['0x320', '0x110', '0x4FA'] },
  { id: 'V6', code: 'PV-V6', name: 'Tata PV SUV Entry', cls: 'Tata PV SUV', features: ['PV', 'CLUSTER'], dbc: ['0x320', '0x110'] },
  { id: 'V7', code: 'CV-V7', name: 'CV Truck Heavy (DMS)', cls: 'CV Truck', features: ['CV', 'DMS_HW', 'AIS140', 'FUEL_SENDER'], dbc: ['0x110', '0x2A1', '0x2F1', '0x4FA', '0x220'] },
  { id: 'V8', code: 'CV-V8', name: 'CV Truck Light', cls: 'CV Truck', features: ['CV', 'AIS140', 'FUEL_SENDER'], dbc: ['0x110', '0x4FA', '0x220'] },
  { id: 'V9', code: 'AG-V9', name: 'Agri Tractor 50HP', cls: 'Agri Tractor', features: ['TRACTOR', 'IMU_TILT', 'FUEL_SENDER'], dbc: ['0x110', '0x185', '0x220'] },
  { id: 'V10', code: 'AG-V10', name: 'Agri Tractor 75HP', cls: 'Agri Tractor', features: ['TRACTOR', 'IMU_TILT', 'FUEL_SENDER'], dbc: ['0x110', '0x185', '0x220'] },
];

const MODULES: FeatureModule[] = [
  { id: 'FM-DMS-ALERT', name: 'AIS-184 DMS Alert Override', asil: 'ASIL-B', requires: ['DMS_HW'], signals: ['0x2A1', '0x2F1'] },
  { id: 'FM-GW-SCALE', name: 'Gateway CAN Scaling Table', asil: 'ASIL-B', requires: ['DMS_HW'], signals: ['0x2F1'] },
  { id: 'FM-FONT-HIMR', name: 'Hindi/Marathi Cluster Font Pack', asil: 'QM', requires: ['CLUSTER', 'HI_MR_LOCALE'], signals: ['0x320'] },
  { id: 'FM-CLUSTER-RT', name: 'Tell-Tale & Speedo Renderer', asil: 'ASIL-A', requires: ['CLUSTER'], signals: ['0x320', '0x110'] },
  { id: 'FM-TILT-CAL', name: 'Tilt-Angle Threshold Calibration', asil: 'ASIL-B', requires: ['IMU_TILT'], signals: ['0x185'] },
  { id: 'FM-VBAT', name: 'VBAT & Crank-Dip Supervisor', asil: 'ASIL-B', requires: [], signals: ['0x110'] },
  { id: 'FM-AIS140', name: 'AIS-140/184 Emergency Packager', asil: 'ASIL-A', requires: ['AIS140'], signals: ['0x4FA'] },
  { id: 'FM-FUEL-LUT', name: 'Fuel Slosh Damping LUT', asil: 'QM', requires: ['FUEL_SENDER'], signals: ['0x220'] },
];

const SIGNALS: CanSignal[] = [
  { id: '0x2A1', name: 'DMS_DriverState' },
  { id: '0x2F1', name: 'DMS_AlertScale' },
  { id: '0x320', name: 'Cluster_LocaleCfg' },
  { id: '0x185', name: 'IMU_TiltAngle' },
  { id: '0x110', name: 'BCM_VBAT_Sense' },
  { id: '0x4FA', name: 'TCU_EmergencyPkt' },
  { id: '0x220', name: 'FuelLevel_Raw' },
];

const CRS: ChangeRequest[] = [
  {
    id: 'CR-2026-041',
    label: 'CR-2026-041: Update AIS-184 DMS alert override & CAN 0x2F1 scaling on PV-V4 & CV-V7',
    summary: 'AIS-184 DMS alert override + CAN 0x2F1 scaling',
    changedModules: ['FM-DMS-ALERT', 'FM-GW-SCALE'],
    expectedImpact: ['V4', 'V7'],
  },
  {
    id: 'CR-2026-042',
    label: 'CR-2026-042: Add Regional Hindi/Marathi Cluster Font Pack on EV-3W Base (V2)',
    summary: 'Hindi/Marathi cluster font pack',
    changedModules: ['FM-FONT-HIMR'],
    expectedImpact: ['V2'],
  },
  {
    id: 'CR-2026-043',
    label: 'CR-2026-043: Tractor Tilt-Angle Threshold Calibration Update (V9, V10)',
    summary: 'Tractor tilt-angle threshold calibration',
    changedModules: ['FM-TILT-CAL'],
    expectedImpact: ['V9', 'V10'],
  },
];

/** Per-CR regression budget for each impacted variant (naive = 200 tests per variant). */
const TEST_BUDGETS: Record<string, Record<string, TestBudget>> = {
  'CR-2026-041': {
    V4: { locked: 228, qmExhaustive: 150, qmCit: 82 },
    V7: { locked: 232, qmExhaustive: 142, qmCit: 78 },
  },
  'CR-2026-042': {
    V2: { locked: 46, qmExhaustive: 120, qmCit: 54 },
  },
  'CR-2026-043': {
    V9: { locked: 176, qmExhaustive: 60, qmCit: 34 },
    V10: { locked: 176, qmExhaustive: 60, qmCit: 34 },
  },
};

/* ──────────────────────────────────────────────────────────────────────────
 * DETERMINISTIC DELTA SLICER (pure graph reachability — no ML, no sampling)
 * ────────────────────────────────────────────────────────────────────────── */

interface ImpactPath {
  module: string;
  signal: string;
  variant: string;
}

interface SliceResult {
  crId: string;
  impacted: string[];
  skipped: string[];
  paths: ImpactPath[];
  elapsedMs: number;
}

const isPresent = (m: FeatureModule, v: Variant): boolean =>
  m.requires.every((f) => v.features.includes(f));

function sliceDelta(cr: ChangeRequest): SliceResult {
  const t0 = performance.now();
  const paths: ImpactPath[] = [];
  const impacted = new Set<string>();
  for (const mid of cr.changedModules) {
    const mod = MODULES.find((m) => m.id === mid);
    if (!mod) continue;
    for (const v of VARIANTS) {
      if (!isPresent(mod, v)) continue; // presence condition false → edge cut
      for (const s of mod.signals) {
        if (!v.dbc.includes(s)) continue; // signal not in DBC → edge cut
        paths.push({ module: mod.id, signal: s, variant: v.id });
        impacted.add(v.id);
      }
    }
  }
  const t1 = performance.now();
  return {
    crId: cr.id,
    impacted: VARIANTS.filter((v) => impacted.has(v.id)).map((v) => v.id),
    skipped: VARIANTS.filter((v) => !impacted.has(v.id)).map((v) => v.id),
    paths,
    elapsedMs: t1 - t0,
  };
}

/** Stable FNV-1a digest so assessors can re-derive the proof fingerprint. */
function fnv1a(input: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

interface ProofRow {
  variant: Variant;
  steps: string[];
  verdict: string;
  digest: string;
}

function buildProof(cr: ChangeRequest, v: Variant): ProofRow {
  const steps: string[] = [];
  for (const mid of cr.changedModules) {
    const mod = MODULES.find((m) => m.id === mid);
    if (!mod) continue;
    const missing = mod.requires.filter((f) => !v.features.includes(f));
    if (missing.length > 0) {
      steps.push(
        `${mod.id}: PC(${mod.requires.join(' ∧ ')}) = FALSE for ${v.code} (missing ${missing.join(', ')}) ⇒ module ∉ Variant(${v.id})`,
      );
    }
    for (const s of mod.signals) {
      const inDbc = v.dbc.includes(s);
      if (missing.length > 0) {
        steps.push(
          `${mod.id} → ${s}: ${inDbc ? `${s} ∈ DBC(${v.id}) but has no changed producer` : `${s} ∉ DBC(${v.id})`} ⇒ edge cut`,
        );
      } else if (!inDbc) {
        steps.push(`${mod.id} → ${s}: ${s} ∉ DBC(${v.id}) ⇒ edge cut`);
      }
    }
  }
  const verdict = `Reach(${cr.id} → ${v.id}) = ∅`;
  const digest = fnv1a([cr.id, v.id, ...steps, verdict].join('|'));
  return { variant: v, steps, verdict, digest };
}

/* ──────────────────────────────────────────────────────────────────────────
 * REACT FLOW GRAPH
 * ────────────────────────────────────────────────────────────────────────── */

type Reveal = 0 | 1 | 2 | 3; // 0 idle, 1 CR→module, 2 module→signal, 3 signal→variant

interface CrData extends Record<string, unknown> {
  cr: ChangeRequest;
  selected: boolean;
}
interface ModuleData extends Record<string, unknown> {
  mod: FeatureModule;
  state: 'idle' | 'hot' | 'dim';
}
interface SignalData extends Record<string, unknown> {
  sig: CanSignal;
  state: 'idle' | 'hot' | 'dim';
}
interface VariantData extends Record<string, unknown> {
  variant: Variant;
  state: 'idle' | 'impacted' | 'skipped';
}

const ASIL_CLASS: Record<Asil, string> = {
  QM: 'border-slate-500/40 bg-slate-500/10 text-slate-300',
  'ASIL-A': 'border-sky-500/40 bg-sky-500/10 text-sky-300',
  'ASIL-B': 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300',
};

const handleStyle: React.CSSProperties = { background: '#475569', border: 'none', width: 6, height: 6 };

const CrNode: React.FC<NodeProps<Node<CrData>>> = ({ data }) => (
  <div
    className={`w-[270px] rounded-[2px] border px-3 py-2 transition ${
      data.selected
        ? 'border-[#38D2E8] bg-[#12262F] shadow-[0_0_16px_rgba(56,210,232,0.35)]'
        : 'border-[#202830] bg-[#0B0F12] opacity-50'
    }`}
  >
    <div className="font-mono-telemetry text-[11px] font-semibold text-[#38D2E8]">{data.cr.id}</div>
    <div className="text-[11px] leading-tight text-[#CBD6DF]">{data.cr.summary}</div>
    <Handle type="source" position={Position.Right} style={handleStyle} />
  </div>
);

const ModuleNode: React.FC<NodeProps<Node<ModuleData>>> = ({ data }) => (
  <div
    className={`w-[250px] rounded-[2px] border px-3 py-2 transition ${
      data.state === 'hot'
        ? 'border-[#E8A233] bg-[#362814] shadow-[0_0_16px_rgba(232,162,51,0.45)]'
        : 'border-[#202830] bg-[#11161A]'
    } ${data.state === 'dim' ? 'opacity-30' : ''}`}
  >
    <Handle type="target" position={Position.Left} style={handleStyle} />
    <div className="flex items-center justify-between gap-2">
      <span className="font-mono-telemetry text-[10px] text-[#83929E]">{data.mod.id}</span>
      <span className={`rounded-[2px] border px-1 font-mono-telemetry text-[9px] ${ASIL_CLASS[data.mod.asil]}`}>
        {data.mod.asil}
      </span>
    </div>
    <div className="text-[11px] leading-tight text-[#DCE4EA]">{data.mod.name}</div>
    <Handle type="source" position={Position.Right} style={handleStyle} />
  </div>
);

const SignalNode: React.FC<NodeProps<Node<SignalData>>> = ({ data }) => (
  <div
    className={`w-[170px] rounded-[2px] border px-2 py-1.5 transition ${
      data.state === 'hot'
        ? 'border-[#E8A233] bg-[#362814] shadow-[0_0_14px_rgba(232,162,51,0.45)]'
        : 'border-[#202830] bg-[#0B0F12]'
    } ${data.state === 'dim' ? 'opacity-30' : ''}`}
  >
    <Handle type="target" position={Position.Left} style={handleStyle} />
    <div className="font-mono-telemetry text-[11px] font-semibold text-[#38D2E8]">{data.sig.id}</div>
    <div className="font-mono-telemetry text-[10px] text-[#83929E]">{data.sig.name}</div>
    <Handle type="source" position={Position.Right} style={handleStyle} />
  </div>
);

const VariantNode: React.FC<NodeProps<Node<VariantData>>> = ({ data }) => {
  const { variant, state } = data;
  const base =
    state === 'impacted'
      ? 'border-[#DC3C3C] bg-[#2C1215] shadow-[0_0_18px_rgba(220,60,60,0.48)]'
      : state === 'skipped'
        ? 'border-[#202830] bg-[#0B0F12] opacity-35 grayscale'
        : 'border-[#202830] bg-[#11161A]';
  return (
    <div className={`w-[270px] rounded-[2px] border px-3 py-1.5 transition ${base}`}>
      <Handle type="target" position={Position.Left} style={handleStyle} />
      <div className="flex items-center justify-between gap-2">
        <span className="font-mono-telemetry text-[11px] font-semibold text-[#E8F1F6]">
          {variant.id} · {variant.code}
        </span>
        <span className="font-mono-telemetry text-[9px] text-[#83929E]">{variant.cls}</span>
      </div>
      <div className="text-[11px] leading-tight text-[#CBD6DF]">{variant.name}</div>
      {state === 'skipped' && (
        <div className="mt-0.5 font-mono-telemetry text-[9px] font-semibold tracking-wide text-[#83929E]">
          SKIPPED — MATHEMATICALLY UNREACHABLE
        </div>
      )}
      {state === 'impacted' && (
        <div className="mt-0.5 font-mono-telemetry text-[9px] font-semibold tracking-wide text-[#F89A9A]">
          IMPACTED — DELTA REGRESSION SCHEDULED
        </div>
      )}
    </div>
  );
};

const NODE_TYPES = { cr: CrNode, module: ModuleNode, signal: SignalNode, variant: VariantNode };

const COL_X = { cr: 0, module: 380, signal: 740, variant: 1020 };
const CANVAS_H = 760;
const columnY = (index: number, count: number, rowH: number): number =>
  CANVAS_H / 2 - (count * rowH) / 2 + index * rowH;

function buildGraph(
  selectedCr: ChangeRequest,
  result: SliceResult | null,
  reveal: Reveal,
): { nodes: Node[]; edges: Edge[] } {
  const showResult = result !== null && reveal >= 1;
  const hotModules = new Set(result?.paths.map((p) => p.module) ?? []);
  const hotSignals = new Set(result?.paths.map((p) => p.signal) ?? []);
  const impacted = new Set(result?.impacted ?? []);

  const nodes: Node[] = [];

  CRS.forEach((cr, i) => {
    nodes.push({
      id: `cr-${cr.id}`,
      type: 'cr',
      position: { x: COL_X.cr, y: columnY(i, CRS.length, 110) },
      data: { cr, selected: cr.id === selectedCr.id } satisfies CrData,
      draggable: false,
    });
  });

  MODULES.forEach((mod, i) => {
    let state: ModuleData['state'] = 'idle';
    if (showResult) state = hotModules.has(mod.id) ? 'hot' : 'dim';
    nodes.push({
      id: mod.id,
      type: 'module',
      position: { x: COL_X.module, y: columnY(i, MODULES.length, 80) },
      data: { mod, state } satisfies ModuleData,
      draggable: false,
    });
  });

  SIGNALS.forEach((sig, i) => {
    let state: SignalData['state'] = 'idle';
    if (showResult && reveal >= 2) state = hotSignals.has(sig.id) ? 'hot' : 'dim';
    nodes.push({
      id: `sig-${sig.id}`,
      type: 'signal',
      position: { x: COL_X.signal, y: columnY(i, SIGNALS.length, 90) },
      data: { sig, state } satisfies SignalData,
      draggable: false,
    });
  });

  VARIANTS.forEach((variant, i) => {
    let state: VariantData['state'] = 'idle';
    if (showResult && reveal >= 3) state = impacted.has(variant.id) ? 'impacted' : 'skipped';
    nodes.push({
      id: `var-${variant.id}`,
      type: 'variant',
      position: { x: COL_X.variant, y: columnY(i, VARIANTS.length, 66) },
      data: { variant, state } satisfies VariantData,
      draggable: false,
    });
  });

  const edges: Edge[] = [];
  const idleStyle = { stroke: '#334155', strokeWidth: 1, opacity: 0.45 };
  const dimStyle = { stroke: '#1E293B', strokeWidth: 1, opacity: 0.18 };

  // [OEM CR] -> [150% Feature Modules]
  for (const cr of CRS) {
    for (const mid of cr.changedModules) {
      const live = showResult && cr.id === selectedCr.id;
      const preselect = !showResult && cr.id === selectedCr.id;
      edges.push({
        id: `e-cr-${cr.id}-${mid}`,
        source: `cr-${cr.id}`,
        target: mid,
        animated: live,
        className: live ? 'vt-edge-amber' : undefined,
        style: live
          ? { stroke: '#F59E0B', strokeWidth: 2.5 }
          : preselect
            ? { stroke: '#06B6D4', strokeWidth: 1.5, opacity: 0.7 }
            : showResult
              ? dimStyle
              : idleStyle,
      });
    }
  }

  // [Feature Modules] -> [CAN Signals / DBC]
  for (const mod of MODULES) {
    for (const s of mod.signals) {
      const live =
        showResult && reveal >= 2 && !!result?.paths.some((p) => p.module === mod.id && p.signal === s);
      edges.push({
        id: `e-ms-${mod.id}-${s}`,
        source: mod.id,
        target: `sig-${s}`,
        animated: live,
        className: live ? 'vt-edge-amber' : undefined,
        style: live ? { stroke: '#F59E0B', strokeWidth: 2.5 } : showResult ? dimStyle : idleStyle,
      });
    }
  }

  // [CAN Signals / DBC] -> [Variants]
  for (const v of VARIANTS) {
    for (const s of v.dbc) {
      const live =
        showResult && reveal >= 3 && !!result?.paths.some((p) => p.signal === s && p.variant === v.id);
      edges.push({
        id: `e-sv-${s}-${v.id}`,
        source: `sig-${s}`,
        target: `var-${v.id}`,
        animated: live,
        className: live ? 'vt-edge-crimson' : undefined,
        style: live ? { stroke: '#EF4444', strokeWidth: 2.8 } : showResult ? dimStyle : idleStyle,
      });
    }
  }

  return { nodes, edges };
}

/* ──────────────────────────────────────────────────────────────────────────
 * MAIN MODULE
 * ────────────────────────────────────────────────────────────────────────── */

interface VarTraceDNAProps {
  profile?: VehicleProfile;
}

const fmt = (n: number): string => n.toLocaleString('en-IN');

export const VarTraceDNA: React.FC<VarTraceDNAProps> = () => {
  const [crId, setCrId] = useState<string>(CRS[0].id);
  const [result, setResult] = useState<SliceResult | null>(null);
  const [reveal, setReveal] = useState<Reveal>(0);
  const timers = useRef<number[]>([]);

  const selectedCr = useMemo(() => CRS.find((c) => c.id === crId) ?? CRS[0], [crId]);

  const clearTimers = useCallback(() => {
    timers.current.forEach((t) => window.clearTimeout(t));
    timers.current = [];
  }, []);

  useEffect(() => clearTimers, [clearTimers]);

  const selectCr = (id: string) => {
    clearTimers();
    setCrId(id);
    setResult(null);
    setReveal(0);
  };

  const runSlice = () => {
    clearTimers();
    const res = sliceDelta(selectedCr); // deterministic compute happens synchronously
    setResult(res);
    setReveal(1);
    timers.current.push(window.setTimeout(() => setReveal(2), 350));
    timers.current.push(window.setTimeout(() => setReveal(3), 700));
  };

  const { nodes, edges } = useMemo(
    () => buildGraph(selectedCr, result, reveal),
    [selectedCr, result, reveal],
  );

  /* KPIs */
  const naiveTests = VARIANTS.length * TESTS_PER_VARIANT;
  const kpi = useMemo(() => {
    if (!result) return null;
    const budgets = TEST_BUDGETS[result.crId] ?? {};
    let locked = 0;
    let qmExhaustive = 0;
    let qmCit = 0;
    for (const vid of result.impacted) {
      const b = budgets[vid];
      if (!b) continue;
      locked += b.locked;
      qmExhaustive += b.qmExhaustive;
      qmCit += b.qmCit;
    }
    const total = locked + qmCit;
    return {
      locked,
      qmExhaustive,
      qmCit,
      total,
      savedPct: Math.round((1 - total / naiveTests) * 100),
    };
  }, [result, naiveTests]);

  const proofs = useMemo(
    () => (result ? result.skipped.map((vid) => buildProof(selectedCr, VARIANTS.find((v) => v.id === vid)!)) : []),
    [result, selectedCr],
  );

  const complete = result !== null && reveal === 3;
  const withinBudget = result ? result.elapsedMs < 200 : false;
  const impactMatchesExpectation =
    result !== null &&
    result.impacted.length === selectedCr.expectedImpact.length &&
    result.impacted.every((v) => selectedCr.expectedImpact.includes(v));

  return (
    <div className="space-y-4">
      <style>{`
        .vt-edge-amber .react-flow__edge-path { filter: drop-shadow(0 0 5px rgba(232,162,51,0.95)); }
        .vt-edge-crimson .react-flow__edge-path { filter: drop-shadow(0 0 6px rgba(220,60,60,1)); }
        .vt-flow .react-flow__controls-button { background:#11161A; border-bottom:1px solid #202830; fill:#cbd5e1; }
        .vt-flow .react-flow__controls-button:hover { background:#1C242B; }
        .vt-flow .react-flow__attribution { background: rgba(10,14,17,0.75); color:#64748b; }
        .vt-flow .react-flow__attribution a { color:#64748b; }
      `}</style>

      {/* Header + OEM CR simulator */}
      <div className="rounded-[3px] border border-[#202830] bg-[#11161A] p-4">
        <div className="flex flex-wrap items-center gap-2">
          <GitBranch className="h-4 w-4 text-[#38D2E8]" />
          <h2 className="text-sm font-semibold uppercase tracking-wider text-[#E6EFF5]">3. VarTrace-XIL DNA</h2>
          <span className="rounded-[2px] border border-[#38D2E8]/40 bg-[#12262F] px-2 py-0.5 font-mono-telemetry text-[10.5px] text-[#7CE7F7]">
            ISO/IEC 26550 · 150% Variant Delta Slicing · V1–V10
          </span>
        </div>

        <div className="mt-4 text-[11px] font-semibold uppercase tracking-wider text-[#7D8D9A]">
          OEM Change Request Simulator
        </div>
        <div className="mt-2 grid grid-cols-1 gap-2 lg:grid-cols-3" role="radiogroup" aria-label="OEM change request presets">
          {CRS.map((cr) => {
            const active = cr.id === crId;
            return (
              <button
                key={cr.id}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => selectCr(cr.id)}
                className={`rounded-[2px] border px-3 py-2 text-left text-xs leading-snug transition ${
                  active
                    ? 'border-[#38D2E8] bg-[#12262F] text-[#EFF7FB]'
                    : 'border-[#202830] bg-[#0B0F12] text-[#8E9CA7] hover:border-[#364552]'
                }`}
              >
                {cr.label}
              </button>
            );
          })}
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={runSlice}
            className="inline-flex items-center gap-2 rounded-[2px] border border-[#E8A233] bg-[#362814] px-4 py-2 text-xs font-semibold text-[#F6D594] transition hover:bg-[#463419]"
          >
            <Play className="h-3.5 w-3.5" />
            Run Deterministic Delta Slice (&lt;200ms)
          </button>
          {result && (
            <span
              className={`inline-flex items-center gap-1.5 rounded border px-2 py-1 font-mono-telemetry text-[11px] ${
                withinBudget
                  ? 'border-emerald-500/40 bg-emerald-500/10 text-[#10B981]'
                  : 'border-red-500/40 bg-red-500/10 text-[#EF4444]'
              }`}
            >
              <Timer className="h-3.5 w-3.5" />
              Slice computed in {result.elapsedMs.toFixed(2)} ms · {result.paths.length} proven paths ·{' '}
              {result.impacted.length} impacted / {result.skipped.length} skipped
            </span>
          )}
          {complete && !impactMatchesExpectation && (
            <span className="inline-flex items-center gap-1 text-[11px] text-[#EF4444]">
              <AlertTriangle className="h-3.5 w-3.5" /> Slice differs from OEM-declared scope — review
            </span>
          )}
        </div>
      </div>

      {/* Knowledge graph */}
      <div className="rounded-[3px] border border-[#202830] bg-[#11161A] p-3">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2 px-1">
          <div className="grid w-full flex-1 grid-cols-4 gap-3 font-mono-telemetry text-[10px] uppercase tracking-wider text-[#83929E] sm:max-w-[75%]">
            <span>[OEM CR]</span>
            <span>[150% Feature Modules]</span>
            <span>[CAN Signals / DBC]</span>
            <span>[Variants V1–V10]</span>
          </div>
          <div className="flex items-center gap-3 font-mono-telemetry text-[10px] text-[#83929E]">
            <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-[#E8A233] shadow-[0_0_6px_#E8A233]" /> propagation</span>
            <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-[#DC3C3C] shadow-[0_0_6px_#DC3C3C]" /> impacted variant</span>
            <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-slate-600" /> skipped</span>
          </div>
        </div>
        <div className="vt-flow h-[620px] w-full overflow-hidden rounded-[2px] border border-[#202830] bg-[#06090C]">
          <ReactFlow
            nodes={nodes}
            edges={edges}
            nodeTypes={NODE_TYPES}
            fitView
            fitViewOptions={{ padding: 0.05 }}
            nodesDraggable={false}
            nodesConnectable={false}
            elementsSelectable={false}
            minZoom={0.3}
            maxZoom={1.5}
          >
            <Background variant={BackgroundVariant.Dots} gap={22} size={1} color="#1E272F" />
            <Controls showInteractive={false} />
          </ReactFlow>
        </div>
      </div>

      {/* Safety lock & KPI panel */}
      <div className="rounded-[3px] border border-[#202830] bg-[#11161A] p-4">
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-4 w-4 text-[#10B981]" />
          <h3 className="text-sm font-semibold text-slate-100">Safety Lock &amp; Audit Proof</h3>
        </div>

        <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2">
          <div className="rounded-lg border border-red-500/30 bg-red-500/5 p-3">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Naive Full Regression
            </div>
            <div className="mt-1 font-mono-telemetry text-2xl font-bold text-[#EF4444]">
              {fmt(naiveTests)} tests
            </div>
            <div className="text-xs text-slate-400">(10 variants × {TESTS_PER_VARIANT} tests)</div>
          </div>
          <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-3">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              VarTrace-XIL Delta Slice
            </div>
            {kpi && complete ? (
              <>
                <div className="mt-1 font-mono-telemetry text-2xl font-bold text-[#10B981]">
                  {fmt(kpi.total)} tests
                </div>
                <div className="text-xs text-emerald-300">
                  -{kpi.savedPct}% HIL bench hours saved ({fmt(naiveTests - kpi.total)} tests avoided)
                </div>
              </>
            ) : (
              <>
                <div className="mt-1 font-mono-telemetry text-2xl font-bold text-slate-500">— tests</div>
                <div className="text-xs text-slate-500">Run the delta slice to compute.</div>
              </>
            )}
          </div>
        </div>

        <div className="mt-3 flex flex-col gap-2">
          <div className="inline-flex flex-wrap items-center gap-2 rounded-lg border border-emerald-500/50 bg-emerald-500/10 px-3 py-2 text-xs font-semibold text-[#10B981] shadow-[0_0_14px_rgba(16,185,129,0.25)]">
            <Lock className="h-4 w-4" />
            100% ASIL-B / AIS-184 Safety Tests LOCKED (Never Pruned by AI)
            {kpi && complete && (
              <span className="font-mono-telemetry text-[11px] font-normal text-emerald-300">
                — {fmt(kpi.locked)} / {fmt(kpi.locked)} retained
              </span>
            )}
          </div>
          <div className="inline-flex flex-wrap items-center gap-2 rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-3 py-2 text-xs font-semibold text-[#06B6D4]">
            <CheckCircle2 className="h-4 w-4" />
            2-Wise CIT Optimization Applied to QM Variants Only
            {kpi && complete && (
              <span className="font-mono-telemetry text-[11px] font-normal text-cyan-300">
                — QM tests {fmt(kpi.qmExhaustive)} → {fmt(kpi.qmCit)}
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Audit justification table */}
      <div className="rounded-[3px] border border-[#202830] bg-[#11161A] p-4">
        <div className="flex flex-wrap items-center gap-2">
          <FileCheck2 className="h-4 w-4 text-[#06B6D4]" />
          <h3 className="text-sm font-semibold text-slate-100">Audit Justification Table</h3>
          <span className="rounded border border-slate-600/50 bg-slate-500/10 px-2 py-0.5 font-mono-telemetry text-[10px] text-slate-300">
            ASPICE 4.0 SWE.6 / SUP.10 · ISO 26262-8 §8 (change impact) · ISO/IEC 26550
          </span>
        </div>

        {!complete || !result ? (
          <p className="mt-3 text-xs text-slate-500">
            Select an OEM change request and run the deterministic delta slice. A dependency-graph proof is generated
            for every skipped variant.
          </p>
        ) : (
          <>
            <p className="mt-2 text-xs text-slate-400">
              <span className="font-mono-telemetry text-slate-200">{result.crId}</span> — impacted and re-verified:{' '}
              <span className="font-mono-telemetry text-[#EF4444]">{result.impacted.join(', ')}</span>. Every variant
              below was excluded only because no path{' '}
              <span className="font-mono-telemetry">CR → Module → CAN Signal → Variant</span> exists (module presence
              condition false and/or signal ∉ variant DBC). No variant was excluded by sampling or ML heuristics.
            </p>
            <div className="mt-3 overflow-x-auto rounded-[2px] border border-[#202830]">
              <table className="w-full min-w-[860px] border-collapse text-left text-xs">
                <thead className="bg-[#0B0F12] text-[10px] uppercase tracking-wider text-[#83929E]">
                  <tr>
                    <th className="px-3 py-2 font-semibold">Variant</th>
                    <th className="px-3 py-2 font-semibold">Class</th>
                    <th className="px-3 py-2 font-semibold">Dependency-graph proof</th>
                    <th className="px-3 py-2 font-semibold">Verdict</th>
                    <th className="px-3 py-2 font-semibold">Proof digest</th>
                  </tr>
                </thead>
                <tbody>
                  {proofs.map((p) => (
                    <tr key={p.variant.id} className="border-t border-[#1F2937] align-top">
                      <td className="px-3 py-2">
                        <div className="font-mono-telemetry font-semibold text-slate-100">
                          {p.variant.id} · {p.variant.code}
                        </div>
                        <div className="text-[11px] text-slate-400">{p.variant.name}</div>
                      </td>
                      <td className="px-3 py-2 text-slate-300">{p.variant.cls}</td>
                      <td className="px-3 py-2">
                        <ul className="space-y-0.5 font-mono-telemetry text-[10.5px] leading-snug text-slate-300">
                          {p.steps.map((s, i) => (
                            <li key={i}>{s}</li>
                          ))}
                        </ul>
                      </td>
                      <td className="px-3 py-2">
                        <div className="font-mono-telemetry text-[11px] text-slate-200">{p.verdict}</div>
                        <span className="mt-1 inline-block rounded border border-slate-500/40 bg-slate-500/10 px-1.5 py-0.5 font-mono-telemetry text-[9px] font-semibold text-slate-300">
                          SKIPPED — MATHEMATICALLY UNREACHABLE
                        </span>
                      </td>
                      <td className="px-3 py-2 font-mono-telemetry text-[11px] text-[#06B6D4]">{p.digest}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
