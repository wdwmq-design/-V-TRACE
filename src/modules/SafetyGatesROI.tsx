import React, { useMemo, useState } from 'react';
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertOctagon,
  Calculator,
  CheckCircle2,
  Download,
  FileLock2,
  GitPullRequest,
  Layers,
  Lock,
  ShieldCheck,
} from 'lucide-react';
import { type VehicleProfile } from '../data/accoladeData';

interface SafetyGatesROIProps {
  profile: VehicleProfile;
}

type SubTab = 'firewall' | 'gates' | 'roi';

const card = 'rounded-xl border border-[#1F2937] bg-[#111827] p-4';

/* ───────────────────────── Sub-tab 1 ───────────────────────── */

type Scenario = 'none' | 'qm' | 'asil';

const FirewallTab: React.FC = () => {
  const [scenario, setScenario] = useState<Scenario>('none');

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <button
          onClick={() => setScenario('qm')}
          className={`rounded-xl border p-4 text-left text-sm font-semibold transition ${
            scenario === 'qm'
              ? 'border-emerald-500 bg-emerald-500/10 text-emerald-300'
              : 'border-[#1F2937] bg-[#111827] text-slate-200 hover:border-emerald-500/60'
          }`}
        >
          Trigger Harmless UI Button Shift (QM)
        </button>
        <button
          onClick={() => setScenario('asil')}
          className={`rounded-xl border p-4 text-left text-sm font-semibold transition ${
            scenario === 'asil'
              ? 'border-red-600 bg-red-600/10 text-red-300'
              : 'border-[#1F2937] bg-[#111827] text-slate-200 hover:border-red-600/60'
          }`}
        >
          Trigger ASIL-B Telltale Timing Failure
        </button>
      </div>

      {scenario === 'none' && (
        <div className={`${card} text-xs text-slate-400`}>
          Select a failure scenario to watch the TCL1 Guarded Repair Bot classify the change and route it to the
          correct human gate.
        </div>
      )}

      {scenario === 'qm' && (
        <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/5 p-4">
          <div className="flex items-center gap-2 text-sm font-semibold text-emerald-300">
            <GitPullRequest className="h-4 w-4" /> TCL1 Guarded Repair Bot opened a Pull Request — waiting at Gate 2
            (V&amp;V Peer Review)
          </div>
          <pre className="mt-3 overflow-x-auto rounded-lg bg-black/40 p-3 font-mono-telemetry text-[11px] leading-5">
            <span className="text-slate-400">{'--- a/hmi/infotainment/home_screen.xml\n+++ b/hmi/infotainment/home_screen.xml\n@@ -42,7 +42,7 @@\n'}</span>
            <span className="text-red-400">{'-  <Button id="btn_nav" x="412" y="188" />\n'}</span>
            <span className="text-emerald-400">{'+  <Button id="btn_nav" x="416" y="188" />\n'}</span>
            <span className="text-slate-400">{'   <Button id="btn_media" x="520" y="188" />'}</span>
          </pre>
          <div className="mt-2 text-[11px] text-slate-400">
            Classification: QM · Safety-relevance: none · Merge requires human approval — no autonomous merge.
          </div>
        </div>
      )}

      {scenario === 'asil' && (
        <div className="rounded-xl border-2 border-red-600 bg-red-700/10 p-4">
          <div className="flex items-center gap-2 text-sm font-bold text-red-400">
            <AlertOctagon className="h-5 w-5" /> AUTO-REPAIR HARD BLOCKED
          </div>
          <div className="mt-2 rounded-lg bg-red-700/20 px-3 py-2 font-mono-telemetry text-sm font-semibold text-red-300">
            ISO 26262-8 Violation: Zero Autonomous AI on Safety Logic
          </div>
          <ul className="mt-3 space-y-1 text-xs text-slate-300">
            <li>• Failure: ASIL-B telltale (brake warning) latency 187 ms &gt; 150 ms budget</li>
            <li>• Repair Bot patch generation: <span className="text-red-400">DENIED</span></li>
            <li>
              • Escalated to <span className="font-semibold text-red-300">Gate 3 — Lead V&amp;V Anomaly Disposition</span>
            </li>
          </ul>
        </div>
      )}

      <div className={card}>
        <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
          <Layers className="h-4 w-4 text-[#06B6D4]" /> TCL1 Log Clustering
        </div>
        <div className="mt-3 grid grid-cols-3 items-center gap-3 text-center">
          <div className="rounded-lg bg-black/30 p-3">
            <div className="font-mono-telemetry text-3xl font-bold text-slate-300">42</div>
            <div className="text-[11px] text-slate-400">raw cascading variant failure logs</div>
          </div>
          <div className="text-2xl text-slate-500">→</div>
          <div className="rounded-lg border border-cyan-500/40 bg-cyan-500/10 p-3">
            <div className="font-mono-telemetry text-3xl font-bold text-[#06B6D4]">1</div>
            <div className="text-[11px] text-slate-300">PTP-synchronized root-cause cluster</div>
          </div>
        </div>
        <div className="mt-3 rounded-lg border border-[#1F2937] bg-black/30 p-3 text-xs text-slate-300">
          <div className="mb-1 font-semibold text-slate-100">AI-drafted Jira ticket (draft — human review required)</div>
          <div className="font-mono-telemetry text-[11px] text-slate-400">
            VTRK-1042 · Priority: High · Component: Cluster-ECU CAN gateway
          </div>
          <p className="mt-1">
            Root cause: PTP-aligned timestamps show a single CAN gateway scheduling jitter at t0 propagating to 41
            downstream variant failures. Recommend gateway task-period audit; ASIL-tagged signals routed to Gate 3.
          </p>
        </div>
      </div>
    </div>
  );
};

/* ───────────────────────── Sub-tab 2 ───────────────────────── */

const GATES = [
  { id: 1, role: 'Systems Eng', scope: 'CR & ASIL Scope' },
  { id: 2, role: 'V&V Peer Review', scope: 'Test Logic' },
  { id: 3, role: 'Lead V&V', scope: 'Anomaly Disposition' },
  { id: 4, role: 'Independent Safety Manager', scope: 'Release Sign-Off' },
];

const sha256Hex = async (text: string): Promise<string> => {
  const buf = await window.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
};

const GatesTab: React.FC<{ profile: VehicleProfile }> = ({ profile }) => {
  const [signed, setSigned] = useState<(string | null)[]>([null, null, null, null]);
  const [digest, setDigest] = useState<string | null>(null);
  const [payload, setPayload] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const nextGate = signed.findIndex((s) => s === null);

  const sign = async (idx: number) => {
    const next = [...signed];
    next[idx] = new Date().toISOString();
    setSigned(next);
    if (idx === 3) {
      try {
        const body = {
          standard: ['ASPICE 4.0', 'ISO 26262'],
          vehicleProfile: profile?.label ?? 'unknown',
          approvals: GATES.map((g, i) => ({
            gate: g.id,
            role: g.role,
            scope: g.scope,
            signedAt: next[i],
          })),
          generatedAt: new Date().toISOString(),
        };
        const canonical = JSON.stringify(body);
        const hash = await sha256Hex(canonical);
        setDigest(hash);
        setPayload(JSON.stringify({ evidence: body, sha256: hash, hashedOver: 'JSON.stringify(evidence)' }, null, 2));
      } catch (e) {
        setError(e instanceof Error ? e.message : 'SHA-256 computation failed (secure context required).');
      }
    }
  };

  const download = () => {
    if (!payload) return;
    const url = URL.createObjectURL(new Blob([payload], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'ASPICE4_ISO26262_Evidence_Pack.json';
    a.click();
    URL.revokeObjectURL(url);
  };

  const reset = () => {
    setSigned([null, null, null, null]);
    setDigest(null);
    setPayload(null);
    setError(null);
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
        {GATES.map((g, i) => {
          const done = signed[i] !== null;
          const active = i === nextGate;
          return (
            <div
              key={g.id}
              className={`rounded-xl border p-3 ${
                done
                  ? 'border-emerald-500/50 bg-emerald-500/10'
                  : active
                    ? 'border-cyan-500/60 bg-[#111827]'
                    : 'border-[#1F2937] bg-[#111827] opacity-60'
              }`}
            >
              <div className="flex items-center gap-1 text-xs font-semibold text-slate-200">
                {done ? <CheckCircle2 className="h-4 w-4 text-emerald-400" /> : <Lock className="h-4 w-4 text-slate-500" />}
                Gate {g.id}
              </div>
              <div className="mt-1 text-xs text-slate-300">{g.role}</div>
              <div className="text-[11px] text-slate-500">{g.scope}</div>
              {done ? (
                <div className="mt-2 font-mono-telemetry text-[10px] text-emerald-300">{signed[i]}</div>
              ) : (
                <button
                  disabled={!active}
                  onClick={() => void sign(i)}
                  className="mt-2 w-full rounded-md bg-cyan-600 px-2 py-1 text-xs font-semibold text-white disabled:cursor-not-allowed disabled:bg-slate-700 disabled:text-slate-400"
                >
                  Sign &amp; Approve
                </button>
              )}
            </div>
          );
        })}
      </div>

      <div className={card}>
        <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
          <FileLock2 className="h-4 w-4 text-[#10B981]" /> SHA-256 Audit Vault
        </div>
        <div className="mt-2 break-all rounded-lg bg-black/40 p-3 font-mono-telemetry text-[11px] text-slate-300">
          {digest ?? 'Locked — digest is computed once Gate 4 is signed.'}
        </div>
        {error && <div className="mt-2 text-xs text-red-400">{error}</div>}
        <div className="mt-3 flex flex-wrap gap-2">
          <button
            disabled={!digest}
            onClick={download}
            className="inline-flex items-center gap-2 rounded-md bg-emerald-600 px-3 py-2 text-xs font-semibold text-white disabled:cursor-not-allowed disabled:bg-slate-700 disabled:text-slate-400"
          >
            <Download className="h-4 w-4" /> Download Signed ASPICE 4.0 / ISO 26262 Evidence Pack (JSON)
          </button>
          <button onClick={reset} className="rounded-md border border-[#1F2937] px-3 py-2 text-xs text-slate-300">
            Reset
          </button>
        </div>
      </div>
    </div>
  );
};

/* ───────────────────────── Sub-tab 3 ───────────────────────── */

// Calibrated so Base Case (10 var, 36 cyc, 640 h) reproduces the exact headline numbers.
const REF_EFFORT = 10 * 36 * 640;
const MANUAL_3Y = 708.0;
const HYBRID_FIXED = 106.2; // incremental build investment (₹L)
const HYBRID_VAR = 418.0; // hybrid variable 3-yr cost at base (₹L)
const COTS_FIXED = 200.0;
const COTS_VAR = 510.3;
const HYBRID_EFFORT_FACTOR = 288 / 640; // -55% effort

const PRESETS = [
  { label: 'Pilot (2 Variants, ~₹48–55L)', v: 2, c: 12 },
  { label: 'Low (4 Var, 18 Cyc)', v: 4, c: 18 },
  { label: 'Base Case (10 Var, 36 Cyc)', v: 10, c: 36 },
  { label: 'SDV/OTA Scale (20 Var, 72 Cyc)', v: 20, c: 72 },
];

const GANTT = [
  { label: 'Pilot', start: 1, end: 2, color: 'bg-cyan-600' },
  { label: 'HIL Bridge & AI Triage', start: 3, end: 4, color: 'bg-emerald-600' },
  { label: 'ADAS / Multi-OEM Scale', start: 5, end: 6, color: 'bg-amber-600' },
];

const RoiTab: React.FC = () => {
  const [variants, setVariants] = useState(10);
  const [cycles, setCycles] = useState(36);
  const [hours, setHours] = useState(640);

  const m = useMemo(() => {
    const r = (variants * cycles * hours) / REF_EFFORT;
    const manual = MANUAL_3Y * r;
    const hybrid = HYBRID_FIXED + HYBRID_VAR * r;
    const cots = COTS_FIXED + COTS_VAR * r;
    const savings = manual - hybrid;
    const roi = (savings / HYBRID_FIXED) * 100;
    const monthly = (MANUAL_3Y - HYBRID_VAR) * r / 36;
    const breakEven = monthly > 0 ? HYBRID_FIXED / monthly : null;
    const series = Array.from({ length: 37 }, (_, mo) => ({
      month: mo,
      Manual: +((manual * mo) / 36).toFixed(1),
      Hybrid: +(HYBRID_FIXED + (HYBRID_VAR * r * mo) / 36).toFixed(1),
      COTS: +(COTS_FIXED + (COTS_VAR * r * mo) / 36).toFixed(1),
    }));
    return { manual, hybrid, cots, savings, roi, breakEven, series };
  }, [variants, cycles, hours]);

  const isBase = variants === 10 && cycles === 36 && hours === 640;
  const fmt = (n: number) => `₹${n.toFixed(1)}L`;

  return (
    <div className="space-y-4">
      <div className="text-[11px] italic text-slate-500">
        [Illustrative Engineering Model — To be calibrated in Month-1 Baseline Audit]
      </div>

      <div className="flex flex-wrap gap-2">
        {PRESETS.map((p) => (
          <button
            key={p.label}
            onClick={() => {
              setVariants(p.v);
              setCycles(p.c);
              setHours(640);
            }}
            className={`rounded-md border px-3 py-1.5 text-xs font-medium ${
              variants === p.v && cycles === p.c
                ? 'border-cyan-500 bg-cyan-500/10 text-cyan-300'
                : 'border-[#1F2937] bg-[#111827] text-slate-300 hover:border-cyan-500/50'
            }`}
          >
            {p.label}
          </button>
        ))}
      </div>

      <div className={`${card} grid grid-cols-1 gap-4 md:grid-cols-3`}>
        <label className="text-xs text-slate-300">
          Variants: <span className="font-mono-telemetry text-slate-100">{variants}</span>
          <input type="range" min={2} max={25} value={variants} onChange={(e) => setVariants(+e.target.value)} className="mt-1 w-full" />
        </label>
        <label className="text-xs text-slate-300">
          Cycles / Yr: <span className="font-mono-telemetry text-slate-100">{cycles}</span>
          <input type="range" min={12} max={80} value={cycles} onChange={(e) => setCycles(+e.target.value)} className="mt-1 w-full" />
        </label>
        <label className="text-xs text-slate-300">
          Manual Hours / Cycle: <span className="font-mono-telemetry text-slate-100">{hours}h</span> → Hybrid{' '}
          <span className="font-mono-telemetry text-emerald-300">{Math.round(hours * HYBRID_EFFORT_FACTOR)}h</span>{' '}
          (−55% effort)
          <input type="range" min={200} max={1000} step={10} value={hours} onChange={(e) => setHours(+e.target.value)} className="mt-1 w-full" />
        </label>
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 lg:grid-cols-6">
        {[
          { k: '3-Yr TCO Hybrid', v: fmt(m.hybrid), c: 'text-[#10B981]' },
          { k: '3-Yr TCO Manual', v: fmt(m.manual), c: 'text-slate-200' },
          { k: '3-Yr TCO COTS', v: fmt(m.cots), c: 'text-slate-200' },
          { k: 'Net Savings', v: fmt(m.savings), c: m.savings >= 0 ? 'text-[#10B981]' : 'text-red-400' },
          { k: 'Incremental ROI', v: `${Math.round(m.roi)}%`, c: m.roi >= 0 ? 'text-[#06B6D4]' : 'text-red-400' },
          {
            k: 'Break-Even (post go-live)',
            v: m.breakEven ? `${m.breakEven.toFixed(1)} mo` : 'n/a',
            c: 'text-amber-300',
          },
        ].map((x) => (
          <div key={x.k} className={card}>
            <div className="text-[11px] text-slate-400">{x.k}</div>
            <div className={`mt-1 font-mono-telemetry text-lg font-bold ${x.c}`}>{x.v}</div>
          </div>
        ))}
      </div>
      {isBase && (
        <div className="text-[11px] text-slate-500">
          Base Case: 13.2-month post-go-live break-even (5.8 months at High Volume).
        </div>
      )}

      <div className={card}>
        <div className="mb-2 flex items-center gap-2 text-sm font-semibold text-slate-100">
          <Calculator className="h-4 w-4 text-[#06B6D4]" /> 3-Year Cumulative TCO Break-Even (₹ Lakh)
        </div>
        <div className="h-64 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={m.series}>
              <CartesianGrid stroke="#1F2937" strokeDasharray="3 3" />
              <XAxis dataKey="month" stroke="#64748b" fontSize={11} />
              <YAxis stroke="#64748b" fontSize={11} />
              <Tooltip contentStyle={{ background: '#0B1220', border: '1px solid #1F2937', fontSize: 12 }} />
              <Legend />
              <Line type="monotone" dataKey="Manual" stroke="#94a3b8" dot={false} strokeWidth={2} />
              <Line type="monotone" dataKey="Hybrid" stroke="#10B981" dot={false} strokeWidth={2.5} />
              <Line type="monotone" dataKey="COTS" stroke="#f59e0b" dot={false} strokeWidth={2} />
            </LineChart>
          </ResponsiveContainer>
        </div>
      </div>

      <div className={card}>
        <div className="mb-2 text-sm font-semibold text-slate-100">6-Month Phased Rollout</div>
        <div className="grid grid-cols-6 gap-1 text-center text-[10px] text-slate-400">
          {[1, 2, 3, 4, 5, 6].map((mo) => (
            <div key={mo}>
              M{mo}
              <div className="mx-auto mt-1 rounded bg-cyan-500/10 px-1 py-0.5 font-mono-telemetry text-cyan-300">G-M{mo}</div>
            </div>
          ))}
        </div>
        <div className="mt-2 space-y-1">
          {GANTT.map((g) => (
            <div key={g.label} className="grid grid-cols-6 gap-1">
              <div
                style={{ gridColumn: `${g.start} / ${g.end + 1}` }}
                className={`${g.color} rounded px-2 py-1 text-[11px] font-medium text-white`}
              >
                M{g.start}–{g.end}: {g.label}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};

/* ───────────────────────── Shell ───────────────────────── */

export const SafetyGatesROI: React.FC<SafetyGatesROIProps> = ({ profile }) => {
  const [tab, setTab] = useState<SubTab>('firewall');

  const tabs: { id: SubTab; label: string }[] = [
    { id: 'firewall', label: '1. TCL1 AI Safety Firewall' },
    { id: 'gates', label: '2. Human Gates & SHA-256 Vault' },
    { id: 'roi', label: '3. Build-vs-Buy ROI & Roadmap' },
  ];

  return (
    <div className="space-y-4">
      <div className={card}>
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-4 w-4 text-[#10B981]" />
          <h2 className="text-base font-semibold text-slate-100">4. Safety Gates &amp; ROI</h2>
          <span className="rounded border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 font-mono-telemetry text-[11px] text-[#10B981]">
            ISO 26262-8 TCL1 • 4 Human Gates • SHA-256 Audit
          </span>
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        {tabs.map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            className={`rounded-md border px-3 py-1.5 text-xs font-semibold ${
              tab === t.id
                ? 'border-cyan-500 bg-cyan-500/10 text-cyan-300'
                : 'border-[#1F2937] bg-[#111827] text-slate-400 hover:text-slate-200'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'firewall' && <FirewallTab />}
      {tab === 'gates' && <GatesTab profile={profile} />}
      {tab === 'roi' && <RoiTab />}
    </div>
  );
};
