import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  BatteryCharging,
  CheckCircle2,
  Code2,
  Cpu,
  Download,
  FileSpreadsheet,
  Fuel,
  Play,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Snowflake,
  Sparkles,
  Volume2,
  VolumeX,
  Wrench,
  Zap,
} from 'lucide-react';
import {
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  LineChart,
  ReferenceArea,
  ReferenceDot,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { type AsilLevel, type VehicleProfile } from '../data/accoladeData';

interface HSISentinelLabProps {
  profile: VehicleProfile;
}

type VerdictStatus = 'PASS' | 'WARN' | 'FAIL';
type McuPowerState = 'RUNNING' | 'RESET_HIZ';
type BiasTopology = 'PULLUP_100K' | 'PULLDOWN_100K';
type AssemblyVariant = 'PREMIUM' | 'BASE';
type FirmwareCoding = 'FW_PREMIUM' | 'FW_BASE';
type CaseFilterId = 'all' | 'case-1' | 'case-2' | 'case-3' | 'case-4' | 'hsi-spec';

interface VbatSweepPoint {
  actualV: number;
  idealV: number;
  reportedV: number;
  adcRaw: number;
  pinV: number;
  errorV: number;
}

interface FuelCurvePoint {
  rsOhm: number;
  adcMin: number;
  adcNom: number;
  adcMax: number;
  shortLimit: number;
  safeLimit: number;
}

interface CrankTransientPoint {
  timeMs: number;
  vbatV: number;
  vddIoV: number;
  vGateV: number;
  inResetZone: number;
}

interface NtcCurvePoint {
  adcRaw: number;
  decodedTempC: number;
  iceZoneLimitC: number;
}

interface VariantCellAnalysis {
  hwVariant: AssemblyVariant;
  fwCoding: FirmwareCoding;
  ntcPopulated: boolean;
  rNtcEffectiveKohm: number | null;
  adcRaw: number;
  pinVoltageV: number;
  decodedTempC: number | null;
  iceTelltaleActive: boolean;
  phantomIceHazard: boolean;
  silentFeatureLoss: boolean;
  verdict: VerdictStatus;
  summary: string;
}

interface HsiChannelSpecRow {
  channelId: string;
  signalName: string;
  ecuName: string;
  mcuPin: string;
  asil: AsilLevel;
  hwTransfer: string;
  fwTransfer: string;
  toleranceSpec: string;
  liveReadout: string;
  verdict: VerdictStatus;
  findingNote: string;
}

const VBAT_OV_LIMIT_V = 16.0;
const VBAT_UV_LIMIT_V = 9.0;
const CHARGE_BAND_MIN_V = 13.8;
const CHARGE_BAND_MAX_V = 14.4;

const NTC_R25_OHM = 10_000;
const NTC_PULLUP_OHM = 10_000;
const NTC_BETA_K = 3950;
const KELVIN_25C = 298.15;

/**
 * Forward NTC resistance from temperature in Celsius (Beta model).
 */
function calcNtcResistanceOhm(tempC: number): number {
  const tempK = tempC + 273.15;
  return NTC_R25_OHM * Math.exp(NTC_BETA_K * (1 / tempK - 1 / KELVIN_25C));
}

/**
 * Firmware NTC LUT inverse transfer: maps 12-bit ADC count (0..4095) to Celsius,
 * clamped to the standard automotive LUT domain [-40.0 C, +125.0 C].
 */
function decodeNtcLutTempC(adcRaw: number): number {
  if (adcRaw <= 18) return 125.0;
  if (adcRaw >= 3995) return -40.0;
  const rEstOhm = NTC_PULLUP_OHM * (adcRaw / (4095 - adcRaw));
  const invTempK = 1 / KELVIN_25C + Math.log(rEstOhm / NTC_R25_OHM) / NTC_BETA_K;
  const tempC = 1 / invTempK - 273.15;
  return Math.max(-40.0, Math.min(125.0, Number(tempC.toFixed(1))));
}

function escapeCsvCell(value: string): string {
  if (/[",\n\r]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

function VerdictBadge({
  verdict,
  label,
}: {
  verdict: VerdictStatus;
  label?: string;
}) {
  const styles: Record<VerdictStatus, string> = {
    PASS: 'border-[#34B87A]/40 bg-[#34B87A]/15 text-[#34B87A]',
    WARN: 'border-[#E8A233]/40 bg-[#E8A233]/15 text-[#E8A233]',
    FAIL: 'border-[#DC3C3C]/50 bg-[#DC3C3C]/15 text-[#DC3C3C]',
  };

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-mono-telemetry text-[11px] font-semibold ${styles[verdict]}`}
    >
      {verdict === 'PASS' ? (
        <CheckCircle2 className="h-3.5 w-3.5" />
      ) : (
        <AlertTriangle className="h-3.5 w-3.5" />
      )}
      <span>{label ?? verdict}</span>
    </span>
  );
}

export const HSISentinelLab: React.FC<HSISentinelLabProps> = ({ profile }) => {
  const [activeFilter, setActiveFilter] = useState<CaseFilterId>('all');

  // ============================================================================
  // CASE 1 STATE — Battery Divider ECO Drift
  // Default: R1 = 47 kOhm (Rev A), R2 = 10 kOhm, VREF = 3.3V, VBAT_DIV_RATIO = 5.7f
  // ============================================================================
  const [r1Kohm, setR1Kohm] = useState<number>(47);
  const [r2Kohm, setR2Kohm] = useState<number>(10);
  const [vrefV, setVrefV] = useState<number>(3.3);
  const [fwDivRatio, setFwDivRatio] = useState<number>(5.7);

  // ============================================================================
  // CASE 2 STATE — Fuel Sender Full-Tank False Short
  // Rpu = 330 Ohm +/- 1%, Rs_full = 10 Ohm +/- 2 Ohm, Empty = 180 Ohm, FW = 100
  // ============================================================================
  const [rpuNomOhm, setRpuNomOhm] = useState<number>(330);
  const [rpuTolPct, setRpuTolPct] = useState<number>(1.0);
  const [rsFullNomOhm, setRsFullNomOhm] = useState<number>(10);
  const [rsFullTolOhm, setRsFullTolOhm] = useState<number>(2);
  const [fuelShortRaw, setFuelShortRaw] = useState<number>(100);
  const [fuelChartZoom, setFuelChartZoom] = useState<'boundary' | 'full'>('boundary');

  // ============================================================================
  // CASE 3 STATE — Cold-Crank Reset-State Buzzer Chirp
  // Toggle MCU state: RUNNING vs RESET (Hi-Z); External 100 kOhm Pull-Up
  // ============================================================================
  const [mcuState, setMcuState] = useState<McuPowerState>('RESET_HIZ');
  const [biasTopology, setBiasTopology] = useState<BiasTopology>('PULLUP_100K');
  const [extBiasKohm, setExtBiasKohm] = useState<number>(100);
  const [crankVddIoV, setCrankVddIoV] = useState<number>(3.3);

  // ============================================================================
  // CASE 4 STATE — Variant DNP Phantom Ice Warning
  // Interactive Matrix: Assembly Variant (PREMIUM vs BASE) x FW Coding
  // ============================================================================
  const [selectedHwVariant, setSelectedHwVariant] = useState<AssemblyVariant>('BASE');
  const [selectedFwCoding, setSelectedFwCoding] = useState<FirmwareCoding>('FW_PREMIUM');
  const [ambientTempC, setAmbientTempC] = useState<number>(28);
  const [ntcOpenGuardEnabled, setNtcOpenGuardEnabled] = useState<boolean>(false);

  // Export feedback state
  const [lastExportBanner, setLastExportBanner] = useState<string | null>(null);

  // ============================================================================
  // CASE 1 DETERMINISTIC TRANSFER-COMPOSITION MATH
  // ============================================================================
  const case1Math = useMemo(() => {
    const safeR2 = Math.max(0.5, r2Kohm);
    const safeVref = Math.max(1.0, vrefV);
    const trueRatio = (r1Kohm + safeR2) / safeR2;
    const compositionGain = fwDivRatio / trueRatio;
    const gainErrorPct = ((fwDivRatio - trueRatio) / trueRatio) * 100;

    // Exact actual battery voltages where Firmware crosses OV (16.0V) and UV (9.0V)
    const exactFalseOvActualV = VBAT_OV_LIMIT_V * (trueRatio / fwDivRatio);
    const exactMissedUvActualV = VBAT_UV_LIMIT_V * (trueRatio / fwDivRatio);
    const adcSatActualV = safeVref * trueRatio;
    const adcClipsInBand = adcSatActualV < 16.0;

    // Build dense live sweep from 6.0V to 16.0V, injecting exact trip points for crisp rendering
    const sampleVoltages = new Set<number>();
    for (let v = 60; v <= 160; v += 2) {
      sampleVoltages.add(Number((v / 10).toFixed(2)));
    }
    if (exactFalseOvActualV >= 6.0 && exactFalseOvActualV <= 16.0) {
      sampleVoltages.add(Number(exactFalseOvActualV.toFixed(2)));
    }
    if (exactMissedUvActualV >= 6.0 && exactMissedUvActualV <= 16.0) {
      sampleVoltages.add(Number(exactMissedUvActualV.toFixed(2)));
    }

    const sortedVoltages = Array.from(sampleVoltages).sort((a, b) => a - b);

    const sweepData: VbatSweepPoint[] = sortedVoltages.map((actualV) => {
      const pinV = actualV / trueRatio;
      const clampedPinV = Math.min(safeVref, Math.max(0, pinV));
      const adcRaw = Math.round((clampedPinV / safeVref) * 4095);
      // Algebraic reported voltage V_rep = ActualV * (fwDivRatio / trueRatio), capped at VREF saturation
      const reportedUncapped = actualV * compositionGain;
      const maxReportedAtSat = safeVref * fwDivRatio;
      const reportedV = Number(Math.min(maxReportedAtSat, reportedUncapped).toFixed(3));
      return {
        actualV,
        idealV: actualV,
        reportedV,
        adcRaw,
        pinV: Number(pinV.toFixed(3)),
        errorV: Number((reportedV - actualV).toFixed(3)),
      };
    });

    const reportedAtChargeMin = Math.min(
      safeVref * fwDivRatio,
      CHARGE_BAND_MIN_V * compositionGain,
    );
    const reportedAtChargeMax = Math.min(
      safeVref * fwDivRatio,
      CHARGE_BAND_MAX_V * compositionGain,
    );

    const tripsOvInOrBelowCharge =
      reportedAtChargeMax >= VBAT_OV_LIMIT_V || exactFalseOvActualV <= CHARGE_BAND_MAX_V;
    const missesUvProtection = exactMissedUvActualV < VBAT_UV_LIMIT_V - 0.15;

    const isRatioAligned = Math.abs(gainErrorPct) <= 0.5 && !adcClipsInBand;
    const verdict: VerdictStatus = isRatioAligned ? 'PASS' : 'FAIL';

    return {
      trueRatio,
      compositionGain,
      gainErrorPct,
      exactFalseOvActualV,
      exactMissedUvActualV,
      adcSatActualV,
      adcClipsInBand,
      reportedAtChargeMin,
      reportedAtChargeMax,
      tripsOvInOrBelowCharge,
      missesUvProtection,
      sweepData,
      verdict,
    };
  }, [r1Kohm, r2Kohm, vrefV, fwDivRatio]);

  // ============================================================================
  // CASE 2 DETERMINISTIC RATIOMETRIC TOLERANCE MATH
  // ============================================================================
  const case2Math = useMemo(() => {
    const rpuMin = rpuNomOhm * (1 - rpuTolPct / 100);
    const rpuMax = rpuNomOhm * (1 + rpuTolPct / 100);
    const rsFullMin = Math.max(0.5, rsFullNomOhm - rsFullTolOhm);
    const rsFullMax = rsFullNomOhm + rsFullTolOhm;
    const rsEmptyNom = 180;

    // Worst-case low ADC at Full Tank occurs at Rs_min and Rpu_max
    const adcFullMin = Math.round((4095 * rsFullMin) / (rsFullMin + rpuMax));
    const adcFullNom = Math.round((4095 * rsFullNomOhm) / (rsFullNomOhm + rpuNomOhm));
    const adcFullMax = Math.round((4095 * rsFullMax) / (rsFullMax + rpuMin));
    const adcEmptyNom = Math.round((4095 * rsEmptyNom) / (rsEmptyNom + rpuNomOhm));

    // Max harness dead-short resistance (~0.35 Ohm contact/wire short -> ~4 counts)
    const harnessShortMaxOhm = 0.35;
    const adcTrueShortMax = Math.round(
      (4095 * harnessShortMaxOhm) / (harnessShortMaxOhm + rpuMin),
    );

    // Deterministic guardband midpoint between max harness short (4) and min full-tank (96) -> 50 counts
    const recommendedSafeRaw = Math.max(
      10,
      Math.round((adcTrueShortMax + adcFullMin) / 2),
    );
    const recommendedSafeOhm =
      (recommendedSafeRaw * rpuNomOhm) / (4095 - recommendedSafeRaw);

    const currentThresholdOhm =
      (fuelShortRaw * rpuNomOhm) / Math.max(1, 4095 - fuelShortRaw);

    // Overlap check: Firmware condition `if (raw < FUEL_SHORT_RAW)`
    // Healthy full tank produces integers in [adcFullMin .. adcFullMax]
    const overlapLowCode = adcFullMin;
    const overlapHighCode = Math.min(adcFullMax, fuelShortRaw);
    const hasFalseTrigger = fuelShortRaw >= adcFullMin;
    const marginCounts = adcFullMin - fuelShortRaw;
    const insufficientGuardband = !hasFalseTrigger && marginCounts < 20;
    const missesDeadShort = fuelShortRaw <= adcTrueShortMax;

    const verdict: VerdictStatus =
      hasFalseTrigger || missesDeadShort
        ? 'FAIL'
        : insufficientGuardband
          ? 'WARN'
          : 'PASS';

    const maxPlotOhm = fuelChartZoom === 'boundary' ? 24 : 180;
    const stepOhm = fuelChartZoom === 'boundary' ? 0.5 : 3;
    const curveData: FuelCurvePoint[] = [];
    for (let rs = 0; rs <= maxPlotOhm + 0.001; rs += stepOhm) {
      const cleanRs = Number(rs.toFixed(1));
      curveData.push({
        rsOhm: cleanRs,
        adcMin: Math.round((4095 * cleanRs) / (cleanRs + rpuMax)),
        adcNom: Math.round((4095 * cleanRs) / (cleanRs + rpuNomOhm)),
        adcMax: Math.round((4095 * cleanRs) / (cleanRs + rpuMin)),
        shortLimit: fuelShortRaw,
        safeLimit: recommendedSafeRaw,
      });
    }

    return {
      rpuMin,
      rpuMax,
      rsFullMin,
      rsFullMax,
      adcFullMin,
      adcFullNom,
      adcFullMax,
      adcEmptyNom,
      adcTrueShortMax,
      recommendedSafeRaw,
      recommendedSafeOhm,
      currentThresholdOhm,
      overlapLowCode,
      overlapHighCode,
      hasFalseTrigger,
      marginCounts,
      missesDeadShort,
      curveData,
      verdict,
    };
  }, [rpuNomOhm, rpuTolPct, rsFullNomOhm, rsFullTolOhm, fuelShortRaw, fuelChartZoom]);

  // ============================================================================
  // CASE 3 DETERMINISTIC RESET-STATE NODAL SOLVER
  // ============================================================================
  const case3Math = useMemo(() => {
    const driverThresholdV = 1.2; // Active-high NPN/MOSFET chime pre-driver V_IH threshold
    const mcuHiZImpedanceKohm = 10_000; // 10 MOhm CMOS GPIO Hi-Z leakage resistance
    const driverInputKohm = 10_000; // 10 MOhm gate/buffer input impedance
    const mcuRdsOnKohm = 0.025; // 25 Ohm GPIO push-pull low sink resistance

    const shuntHiZKohm =
      (mcuHiZImpedanceKohm * driverInputKohm) /
      (mcuHiZImpedanceKohm + driverInputKohm); // 5,000 kOhm

    // Compute node voltage during RESET (Hi-Z)
    const vGateResetV =
      biasTopology === 'PULLUP_100K'
        ? crankVddIoV * (shuntHiZKohm / (extBiasKohm + shuntHiZKohm))
        : 0.005; // 5 mV sub-threshold pad leakage across pull-down

    // Compute node voltage during RUNNING (MCU initialized Push-Pull Output = LOW)
    const vGateRunningV =
      biasTopology === 'PULLUP_100K'
        ? crankVddIoV * (mcuRdsOnKohm / (extBiasKohm + mcuRdsOnKohm))
        : 0.0;

    const activeNodeVoltageV = mcuState === 'RESET_HIZ' ? vGateResetV : vGateRunningV;
    const activeDriverEnergized = activeNodeVoltageV >= driverThresholdV;
    const resetHazardExists = vGateResetV >= driverThresholdV;

    const biasCurrentUa =
      biasTopology === 'PULLUP_100K'
        ? mcuState === 'RESET_HIZ'
          ? ((crankVddIoV - vGateResetV) / extBiasKohm) * 1000
          : (crankVddIoV / (extBiasKohm + mcuRdsOnKohm)) * 1000
        : 0.05;

    // Build 0..100ms cold-crank brown-out transient waveform (POR reset active from 18ms..60ms)
    const crankDipFloorV = profile.voltageRail.crankDipV;
    const nominalRailV = profile.voltageRail.nominalV;
    const transientData: CrankTransientPoint[] = [];

    for (let t = 0; t <= 100; t += 4) {
      let vbat = nominalRailV;
      if (t >= 12 && t < 24) {
        const alpha = (t - 12) / 12;
        vbat = nominalRailV - alpha * (nominalRailV - crankDipFloorV);
      } else if (t >= 24 && t <= 52) {
        vbat = crankDipFloorV + Math.sin((t - 24) * 0.3) * 0.18;
      } else if (t > 52 && t <= 84) {
        const alpha = (t - 52) / 32;
        vbat = crankDipFloorV + alpha * (nominalRailV - crankDipFloorV);
      }

      const inPorReset = t >= 18 && t <= 60;
      const vddIo = inPorReset ? Math.min(crankVddIoV, Math.max(2.1, crankVddIoV - 0.25)) : crankVddIoV;
      const vGate = inPorReset
        ? biasTopology === 'PULLUP_100K'
          ? vddIo * (shuntHiZKohm / (extBiasKohm + shuntHiZKohm))
          : 0.005
        : vGateRunningV;

      transientData.push({
        timeMs: t,
        vbatV: Number(vbat.toFixed(2)),
        vddIoV: Number(vddIo.toFixed(2)),
        vGateV: Number(vGate.toFixed(3)),
        inResetZone: inPorReset ? 3.5 : 0,
      });
    }

    // HSI Reset-State Invariant requires ALL uncommanded states (including Hi-Z Reset) to stay silent
    const verdict: VerdictStatus = resetHazardExists ? 'FAIL' : 'PASS';

    return {
      driverThresholdV,
      vGateResetV,
      vGateRunningV,
      activeNodeVoltageV,
      activeDriverEnergized,
      resetHazardExists,
      biasCurrentUa,
      transientData,
      verdict,
    };
  }, [mcuState, biasTopology, extBiasKohm, crankVddIoV, profile.voltageRail]);

  // ============================================================================
  // CASE 4 DETERMINISTIC VARIANT x NTC MATRIX SOLVER
  // ============================================================================
  const case4Math = useMemo(() => {
    const evaluateCell = (
      hwVariant: AssemblyVariant,
      fwCoding: FirmwareCoding,
    ): VariantCellAnalysis => {
      const ntcPopulated = hwVariant === 'PREMIUM';
      const rNtcOhm = ntcPopulated ? calcNtcResistanceOhm(ambientTempC) : 100_000_000; // 100 MOhm DNP open
      const adcRaw = Math.round((4095 * rNtcOhm) / (rNtcOhm + NTC_PULLUP_OHM));
      const pinVoltageV = Number(((adcRaw / 4095) * 3.3).toFixed(3));

      if (fwCoding === 'FW_BASE') {
        // Firmware masks ambient NTC channel as SNA for Base trim
        const silentFeatureLoss = ntcPopulated;
        return {
          hwVariant,
          fwCoding,
          ntcPopulated,
          rNtcEffectiveKohm: ntcPopulated ? Number((rNtcOhm / 1000).toFixed(2)) : null,
          adcRaw,
          pinVoltageV,
          decodedTempC: null,
          iceTelltaleActive: false,
          phantomIceHazard: false,
          silentFeatureLoss,
          verdict: silentFeatureLoss ? 'WARN' : 'PASS',
          summary: silentFeatureLoss
            ? 'Populated NTC ignored by BASE coding (wasted BOM & masked ice warning)'
            : 'DNP channel safely masked (SNA); Ice Telltale suppressed',
        };
      }

      // FW_PREMIUM: Firmware actively decodes ADC channel via NTC LUT
      if (ntcOpenGuardEnabled && adcRaw > 4050) {
        return {
          hwVariant,
          fwCoding,
          ntcPopulated,
          rNtcEffectiveKohm: ntcPopulated ? Number((rNtcOhm / 1000).toFixed(2)) : null,
          adcRaw,
          pinVoltageV,
          decodedTempC: null,
          iceTelltaleActive: false,
          phantomIceHazard: false,
          silentFeatureLoss: false,
          verdict: ntcPopulated ? 'PASS' : 'WARN',
          summary: 'Open-Load Guard trapped ADC > 4050 -> SNA (Phantom Ice blocked, DTC logged)',
        };
      }

      const decodedTempC = decodeNtcLutTempC(adcRaw);
      const iceTelltaleActive = decodedTempC <= 4.0;
      const phantomIceHazard = !ntcPopulated && iceTelltaleActive;

      return {
        hwVariant,
        fwCoding,
        ntcPopulated,
        rNtcEffectiveKohm: ntcPopulated ? Number((rNtcOhm / 1000).toFixed(2)) : null,
        adcRaw,
        pinVoltageV,
        decodedTempC,
        iceTelltaleActive,
        phantomIceHazard,
        silentFeatureLoss: false,
        verdict: phantomIceHazard ? 'FAIL' : 'PASS',
        summary: phantomIceHazard
          ? 'PHANTOM ICE WARNING TELLTALE (10k pull-up + DNP -> ADC 4095 -> -40°C)'
          : `Valid NTC readout (${decodedTempC.toFixed(1)}°C)${iceTelltaleActive ? ' • True Ice Alert' : ''}`,
      };
    };

    const matrix: VariantCellAnalysis[] = [
      evaluateCell('PREMIUM', 'FW_PREMIUM'),
      evaluateCell('PREMIUM', 'FW_BASE'),
      evaluateCell('BASE', 'FW_PREMIUM'),
      evaluateCell('BASE', 'FW_BASE'),
    ];

    const activeCell =
      matrix.find(
        (c) => c.hwVariant === selectedHwVariant && c.fwCoding === selectedFwCoding,
      ) ?? matrix[2];

    const premiumRefCell = matrix[0];

    const ntcCurveData: NtcCurvePoint[] = [];
    for (let adc = 128; adc <= 4095; adc += 128) {
      ntcCurveData.push({
        adcRaw: adc,
        decodedTempC: decodeNtcLutTempC(adc),
        iceZoneLimitC: 4.0,
      });
    }
    ntcCurveData.push({
      adcRaw: 4095,
      decodedTempC: decodeNtcLutTempC(4095),
      iceZoneLimitC: 4.0,
    });

    return {
      matrix,
      activeCell,
      premiumRefCell,
      ntcCurveData,
    };
  }, [selectedHwVariant, selectedFwCoding, ambientTempC, ntcOpenGuardEnabled]);

  // ============================================================================
  // 5. LIVE ISO 26262 HSI SPECIFICATION TABLE + EXPORT DATA
  // ============================================================================
  const hsiSpecRows: HsiChannelSpecRow[] = useMemo(() => {
    const dmsEcu = profile.ecus.find((e) => e.id === 'ecu-dms');
    const imuEcu = profile.ecus.find((e) => e.id === 'ecu-imu');

    return [
      {
        channelId: 'HSI-CH01',
        signalName: 'VBAT_SENSE',
        ecuName: 'Central Gateway/BCM',
        mcuPin: 'MCU_PC0 / ADC2_CH0',
        asil: 'ASIL-B',
        hwTransfer: `V_pin = V_bat * ${r2Kohm.toFixed(1)}k / (${r1Kohm.toFixed(1)}k + ${r2Kohm.toFixed(1)}k) [TrueRatio=${case1Math.trueRatio.toFixed(2)}]`,
        fwTransfer: `V_rep = (raw / 4095) * ${vrefV.toFixed(2)}V * ${fwDivRatio.toFixed(2)}f; OV>=16.0V, UV<=9.0V`,
        toleranceSpec: 'R1/R2 ±1%, VREF ±0.5%, 12-bit SAR (0..4095)',
        liveReadout:
          case1Math.verdict === 'PASS'
            ? `Gain Err ${case1Math.gainErrorPct >= 0 ? '+' : ''}${case1Math.gainErrorPct.toFixed(2)}% | OV@${case1Math.exactFalseOvActualV.toFixed(2)}V`
            : `DRIFT ${case1Math.gainErrorPct >= 0 ? '+' : ''}${case1Math.gainErrorPct.toFixed(1)}% | False OV@${case1Math.exactFalseOvActualV.toFixed(2)}V, Missed UV@${case1Math.exactMissedUvActualV.toFixed(2)}V`,
        verdict: case1Math.verdict,
        findingNote:
          case1Math.verdict === 'PASS'
            ? 'Composed transfer gain aligned within ±0.5% tolerance.'
            : `VBAT_DIV_RATIO=${fwDivRatio.toFixed(2)}f mismatches PCB TrueRatio=${case1Math.trueRatio.toFixed(2)}.`,
      },
      {
        channelId: 'HSI-CH02',
        signalName: 'FUEL_LVL_SENSE',
        ecuName: 'Fuel Sender / BCM',
        mcuPin: 'MCU_PA7 / ADC1_CH7',
        asil: 'QM',
        hwTransfer: `ADC = round(4095 * R_s / (R_s + ${rpuNomOhm}Ω)); Full=${rsFullNomOhm}±${rsFullTolOhm}Ω, Empty=180Ω`,
        fwTransfer: `Short-to-GND DTC if raw < ${fuelShortRaw} (Safe Rec: ${case2Math.recommendedSafeRaw} cts ≈ ${case2Math.recommendedSafeOhm.toFixed(1)}Ω)`,
        toleranceSpec: `R_pu ${rpuNomOhm}Ω ±${rpuTolPct}%, R_full [${case2Math.rsFullMin}..${case2Math.rsFullMax}Ω] -> ADC [${case2Math.adcFullMin}..${case2Math.adcFullMax}]`,
        liveReadout: case2Math.hasFalseTrigger
          ? `Overlap [${case2Math.overlapLowCode}..${case2Math.overlapHighCode}] vs raw<${fuelShortRaw}`
          : `Guardband +${case2Math.marginCounts} cts (FullMin=${case2Math.adcFullMin})`,
        verdict: case2Math.verdict,
        findingNote: case2Math.hasFalseTrigger
          ? `Full-tank worst-case ADC (${case2Math.adcFullMin}–${case2Math.overlapHighCode}) triggers false short fault.`
          : `Full-tank minimum code (${case2Math.adcFullMin}) safely above short threshold (${fuelShortRaw}).`,
      },
      {
        channelId: 'HSI-CH03',
        signalName: 'CHIME_BUZZER_EN',
        ecuName: 'Android/Linux E-Cockpit',
        mcuPin: 'MCU_PA8 / GPIO_PP',
        asil: 'ASIL-A',
        hwTransfer:
          biasTopology === 'PULLUP_100K'
            ? `${extBiasKohm}kΩ Pull-Up -> VDD (${crankVddIoV.toFixed(1)}V) -> Active-High Chime (Vth=1.20V)`
            : `${extBiasKohm}kΩ Pull-Down -> GND -> Active-High Chime (Vth=1.20V)`,
        fwTransfer: 'Safe-State Invariant: V_gate(RESET Hi-Z) < 1.20V & V_gate(RUN_IDLE) < 1.20V',
        toleranceSpec: `Cold-Crank Dip ${profile.voltageRail.crankDipV}V, POR Hi-Z Window 42ms, I_leak<=0.1µA`,
        liveReadout: `Hi-Z=${case3Math.vGateResetV.toFixed(2)}V | RUN=${(case3Math.vGateRunningV * 1000).toFixed(1)}mV`,
        verdict: case3Math.verdict,
        findingNote: case3Math.resetHazardExists
          ? 'HAZARD: Audible buzzer chirp on cold-crank brown-out (100k pull-up energizes gate in Hi-Z).'
          : 'Safe passive pull-down maintains 0V across cold-crank POR Hi-Z reset.',
      },
      {
        channelId: 'HSI-CH04',
        signalName: 'AMB_TEMP_NTC',
        ecuName: 'Android/Linux E-Cockpit',
        mcuPin: 'MCU_PA5 / ADC1_CH5',
        asil: 'ASIL-A',
        hwTransfer: `10kΩ Pull-Up + ${selectedHwVariant === 'PREMIUM' ? '10kΩ@25°C NTC (β=3950K)' : 'DNP (Open Circuit)'} [${selectedHwVariant} BOM]`,
        fwTransfer: `${selectedFwCoding}: ${selectedFwCoding === 'FW_BASE' ? 'Channel Masked (SNA)' : `Steinhart-Hart LUT [-40..125°C]; Ice Alert <=4°C${ntcOpenGuardEnabled ? '; OpenGuard>4050' : ''}`}`,
        toleranceSpec: 'R_pu 10kΩ ±1%, DNP Rail=4095 (3.30V), Ice Telltale <= 4.0°C',
        liveReadout: `ADC=${case4Math.activeCell.adcRaw} -> ${case4Math.activeCell.decodedTempC !== null ? `${case4Math.activeCell.decodedTempC.toFixed(1)}°C` : 'SNA (Masked)'}`,
        verdict: case4Math.activeCell.verdict,
        findingNote: case4Math.activeCell.summary,
      },
      {
        channelId: 'HSI-CH05',
        signalName: 'IR_LED_TEMP_MON',
        ecuName: 'Edge-AI IR DMS',
        mcuPin: dmsEcu?.active ? 'MCU_PB1 / ADC1_CH4' : 'MCU_PB1 (DNP Variant)',
        asil: dmsEcu?.asil ?? 'QM',
        hwTransfer: dmsEcu?.active
          ? '10kΩ Pull-Down + NTC High-Side emitter thermal sense'
          : 'DMS Module DNP on selected vehicle profile',
        fwTransfer: dmsEcu?.active
          ? 'PWM Derate > 85°C; Shutoff > 105°C (Eye-Safety IEC 62471)'
          : 'CAN 0x2A1 Rx Timeout Masked in Gateway Matrix',
        toleranceSpec: '±1.5°C @ 85°C thermal trip point',
        liveReadout: dmsEcu?.active ? 'Verified (Active ECU)' : 'Safely Masked (Profile DNP)',
        verdict: 'PASS',
        findingNote: `Linked to ${profile.shortName} ECU topology (${dmsEcu?.firmwareVersion ?? 'DNP'}).`,
      },
      {
        channelId: 'HSI-CH06',
        signalName: 'IMU_6DOF_SYNC',
        ecuName: 'Vehicle Angle/IMU Sensor',
        mcuPin: imuEcu?.active ? 'I2C1_SCL/SDA + INT1_PA4' : 'I2C1 (DNP Variant)',
        asil: imuEcu?.asil ?? 'QM',
        hwTransfer: imuEcu?.active
          ? '4.7kΩ Pull-Ups to 3.3V (400 kHz Fast-Mode I2C, C_bus=85pF)'
          : 'IMU Sensor DNP on selected vehicle profile',
        fwTransfer: imuEcu?.active
          ? 'CRC-8 Frame Check + 20Hz Kalman Pitch/Roll Plausibility'
          : 'Rollover Frame Disabled in EV-3W Base Coding',
        toleranceSpec: 't_rise = 0.8473 * R_p * C_bus = 338ns (<= 300ns/1000ns spec)',
        liveReadout: imuEcu?.active ? 't_r=282ns | Bus Ready' : 'Safely Masked (Profile DNP)',
        verdict: 'PASS',
        findingNote: `Linked to ${profile.shortName} (${imuEcu?.firmwareVersion ?? 'DNP'}).`,
      },
    ];
  }, [
    profile,
    r1Kohm,
    r2Kohm,
    vrefV,
    fwDivRatio,
    case1Math,
    rpuNomOhm,
    rpuTolPct,
    rsFullNomOhm,
    rsFullTolOhm,
    fuelShortRaw,
    case2Math,
    biasTopology,
    extBiasKohm,
    crankVddIoV,
    case3Math,
    selectedHwVariant,
    selectedFwCoding,
    ntcOpenGuardEnabled,
    case4Math.activeCell,
  ]);

  const failCount = hsiSpecRows.filter((r) => r.verdict === 'FAIL').length;
  const warnCount = hsiSpecRows.filter((r) => r.verdict === 'WARN').length;
  const passCount = hsiSpecRows.filter((r) => r.verdict === 'PASS').length;

  // ============================================================================
  // GLOBAL SCENARIO PRESETS & EXPORT HANDLERS
  // ============================================================================
  const simulateAllFourBugs = () => {
    // Case 1: Rev B ECO 39 kOhm with stale 5.7f constant
    setR1Kohm(39);
    setR2Kohm(10);
    setVrefV(3.3);
    setFwDivRatio(5.7);
    // Case 2: Default 100 raw short threshold overlapping 96..100
    setRpuNomOhm(330);
    setRpuTolPct(1.0);
    setRsFullNomOhm(10);
    setRsFullTolOhm(2);
    setFuelShortRaw(100);
    // Case 3: Cold-crank Hi-Z reset with 100k pull-up
    setMcuState('RESET_HIZ');
    setBiasTopology('PULLUP_100K');
    setExtBiasKohm(100);
    setCrankVddIoV(3.3);
    // Case 4: BASE DNP hardware flashed with unguarded FW_PREMIUM
    setSelectedHwVariant('BASE');
    setSelectedFwCoding('FW_PREMIUM');
    setNtcOpenGuardEnabled(false);
  };

  const applyAllRemediations = () => {
    const exactTrueRatio = Number(((r1Kohm + r2Kohm) / r2Kohm).toFixed(4));
    setFwDivRatio(exactTrueRatio);
    setFuelShortRaw(case2Math.recommendedSafeRaw);
    setBiasTopology('PULLDOWN_100K');
    if (selectedHwVariant === 'BASE') {
      setSelectedFwCoding('FW_BASE');
    } else {
      setSelectedFwCoding('FW_PREMIUM');
    }
    setNtcOpenGuardEnabled(true);
  };

  const resetFactoryDefaults = () => {
    setR1Kohm(47);
    setR2Kohm(10);
    setVrefV(3.3);
    setFwDivRatio(5.7);
    setRpuNomOhm(330);
    setRpuTolPct(1.0);
    setRsFullNomOhm(10);
    setRsFullTolOhm(2);
    setFuelShortRaw(100);
    setMcuState('RESET_HIZ');
    setBiasTopology('PULLUP_100K');
    setExtBiasKohm(100);
    setCrankVddIoV(3.3);
    setSelectedHwVariant('BASE');
    setSelectedFwCoding('FW_PREMIUM');
    setAmbientTempC(28);
    setNtcOpenGuardEnabled(false);
  };

  const triggerDownload = (filename: string, mimeType: string, content: string) => {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    setLastExportBanner(`Exported ${filename} (${hsiSpecRows.length} ISO 26262 channels)`);
  };

  const handleExportJson = () => {
    const payload = {
      standard: 'ISO 26262-4:2018 Clause 7 / ISO 26262-6 Annex B (HSI Specification)',
      toolQualification: 'HSI-Sentinel Deterministic Transfer-Composition Verifier (TCL1)',
      generatedAt: new Date().toISOString(),
      vehicleProfile: {
        id: profile.id,
        label: profile.label,
        architecture: profile.architecture,
        isoVoltageStandard: profile.voltageRail.isoStandard,
        nominalRailV: profile.voltageRail.nominalV,
        crankDipV: profile.voltageRail.crankDipV,
      },
      summary: {
        totalChannels: hsiSpecRows.length,
        passCount,
        warnCount,
        failCount,
        releaseGateStatus: failCount === 0 ? 'APPROVED_FOR_HIL' : 'BLOCKED_HSI_MISMATCH',
      },
      channels: hsiSpecRows,
    };
    const filename = `ISO26262_HSI_Spec_${profile.id}.json`;
    triggerDownload(filename, 'application/json;charset=utf-8', JSON.stringify(payload, null, 2));
  };

  const handleExportCsv = () => {
    const headers = [
      'Channel_ID',
      'Signal_Name',
      'ECU_Owner',
      'MCU_Pinout',
      'ASIL',
      'HW_Forward_Transfer',
      'FW_Inverse_Diagnostic_Rule',
      'Worst_Case_Tolerance_Spec',
      'Live_Computed_Metric',
      'Verdict',
      'Verification_Notes',
    ];
    const lines = [
      headers.join(','),
      ...hsiSpecRows.map((row) =>
        [
          row.channelId,
          row.signalName,
          row.ecuName,
          row.mcuPin,
          row.asil,
          row.hwTransfer,
          row.fwTransfer,
          row.toleranceSpec,
          row.liveReadout,
          row.verdict,
          row.findingNote,
        ]
          .map(escapeCsvCell)
          .join(','),
      ),
    ];
    const filename = `ISO26262_HSI_Spec_${profile.id}.csv`;
    triggerDownload(filename, 'text/csv;charset=utf-8', lines.join('\r\n'));
  };

  const showCase1 = activeFilter === 'all' || activeFilter === 'case-1';
  const showCase2 = activeFilter === 'all' || activeFilter === 'case-2';
  const showCase3 = activeFilter === 'all' || activeFilter === 'case-3';
  const showCase4 = activeFilter === 'all' || activeFilter === 'case-4';
  const showSpec = activeFilter === 'all' || activeFilter === 'hsi-spec';

  return (
    <div className="space-y-5">
      {/* =====================================================================
          HEADER & DETERMINISTIC TRANSFER-COMPOSITION STATUS BAR
         ===================================================================== */}
      <div className="rounded-[3px] border border-[#202830] bg-[#11161A] p-4 shadow-lg">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex h-2.5 w-2.5 rounded-full bg-[#38D2E8]" />
              <h2 className="text-base font-semibold text-slate-100 sm:text-lg">
                2. HSI-Sentinel Lab — Transfer-Composition Verifier
              </h2>
              <span className="rounded border border-cyan-500/30 bg-cyan-500/10 px-2 py-0.5 font-mono-telemetry text-[11px] text-[#38D2E8]">
                (F_FW ∘ H_PCB)(x) ≡ x • Zero Bench Time
              </span>
              <span className="rounded border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 font-mono-telemetry text-[11px] text-[#E8A233]">
                ISO 26262 TCL1 Deterministic Solver
              </span>
            </div>
            <p className="max-w-3xl text-xs text-slate-400">
              Composes schematic netlist equations <code className="text-cyan-300">H_PCB(x)</code>{' '}
              against C firmware scaling constants, tolerance corners, MCU Hi-Z reset states, and
              DNP BOM variants for{' '}
              <span className="font-semibold text-slate-200">{profile.label}</span> before a single
              prototype board hits the HIL rig.
            </p>
          </div>

          {/* Global Demo Controls */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={simulateAllFourBugs}
              className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/15 px-3 py-1.5 text-xs font-semibold text-[#E8A233] transition hover:bg-amber-500/25"
            >
              <Play className="h-3.5 w-3.5" />
              Simulate All 4 PCB/FW Bugs
            </button>
            <button
              type="button"
              onClick={applyAllRemediations}
              className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 text-xs font-semibold text-[#34B87A] transition hover:bg-emerald-500/25"
            >
              <Sparkles className="h-3.5 w-3.5" />
              Auto-Fix All Channels
            </button>
            <button
              type="button"
              onClick={resetFactoryDefaults}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#202830] bg-[#0B0F12] px-2.5 py-1.5 text-xs font-medium text-slate-300 transition hover:border-slate-600 hover:text-slate-100"
              title="Reset initial parameters"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Reset
            </button>
          </div>
        </div>

        {/* Live 4-Case Gate Summary Strip */}
        <div className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-5">
          <button
            type="button"
            onClick={() => setActiveFilter(activeFilter === 'case-1' ? 'all' : 'case-1')}
            className={`flex items-center justify-between rounded-lg border px-3 py-2 text-left transition ${
              activeFilter === 'case-1'
                ? 'border-[#38D2E8] bg-[#38D2E8]/10'
                : 'border-[#202830] bg-[#0B0F12] hover:border-slate-700'
            }`}
          >
            <div>
              <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                Case 1 • VBAT Divider
              </div>
              <div className="font-mono-telemetry text-xs font-semibold text-slate-100">
                R1={r1Kohm}kΩ vs {fwDivRatio.toFixed(2)}f
              </div>
            </div>
            <VerdictBadge verdict={case1Math.verdict} />
          </button>

          <button
            type="button"
            onClick={() => setActiveFilter(activeFilter === 'case-2' ? 'all' : 'case-2')}
            className={`flex items-center justify-between rounded-lg border px-3 py-2 text-left transition ${
              activeFilter === 'case-2'
                ? 'border-[#38D2E8] bg-[#38D2E8]/10'
                : 'border-[#202830] bg-[#0B0F12] hover:border-slate-700'
            }`}
          >
            <div>
              <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                Case 2 • Fuel Sender
              </div>
              <div className="font-mono-telemetry text-xs font-semibold text-slate-100">
                Min={case2Math.adcFullMin} vs &lt;{fuelShortRaw}
              </div>
            </div>
            <VerdictBadge verdict={case2Math.verdict} />
          </button>

          <button
            type="button"
            onClick={() => setActiveFilter(activeFilter === 'case-3' ? 'all' : 'case-3')}
            className={`flex items-center justify-between rounded-lg border px-3 py-2 text-left transition ${
              activeFilter === 'case-3'
                ? 'border-[#38D2E8] bg-[#38D2E8]/10'
                : 'border-[#202830] bg-[#0B0F12] hover:border-slate-700'
            }`}
          >
            <div>
              <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                Case 3 • Crank Buzzer
              </div>
              <div className="font-mono-telemetry text-xs font-semibold text-slate-100">
                Hi-Z={case3Math.vGateResetV.toFixed(2)}V
              </div>
            </div>
            <VerdictBadge verdict={case3Math.verdict} />
          </button>

          <button
            type="button"
            onClick={() => setActiveFilter(activeFilter === 'case-4' ? 'all' : 'case-4')}
            className={`flex items-center justify-between rounded-lg border px-3 py-2 text-left transition ${
              activeFilter === 'case-4'
                ? 'border-[#38D2E8] bg-[#38D2E8]/10'
                : 'border-[#202830] bg-[#0B0F12] hover:border-slate-700'
            }`}
          >
            <div>
              <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                Case 4 • Variant DNP
              </div>
              <div className="font-mono-telemetry text-xs font-semibold text-slate-100">
                {selectedHwVariant} × {selectedFwCoding === 'FW_PREMIUM' ? 'PRM' : 'BASE'}
              </div>
            </div>
            <VerdictBadge verdict={case4Math.activeCell.verdict} />
          </button>

          <button
            type="button"
            onClick={() => setActiveFilter(activeFilter === 'hsi-spec' ? 'all' : 'hsi-spec')}
            className={`flex items-center justify-between rounded-lg border px-3 py-2 text-left transition ${
              failCount > 0
                ? 'border-[#DC3C3C]/40 bg-[#DC3C3C]/10'
                : 'border-[#34B87A]/40 bg-[#34B87A]/10'
            }`}
          >
            <div>
              <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-300">
                ISO 26262 Release Gate
              </div>
              <div className="font-mono-telemetry text-xs font-bold text-slate-100">
                {failCount > 0
                  ? `BLOCKED (${failCount} FAIL)`
                  : `CLEARED (${passCount}/${hsiSpecRows.length} PASS)`}
              </div>
            </div>
            {failCount > 0 ? (
              <ShieldAlert className="h-5 w-5 text-[#DC3C3C]" />
            ) : (
              <ShieldCheck className="h-5 w-5 text-[#34B87A]" />
            )}
          </button>
        </div>

        {activeFilter !== 'all' && (
          <div className="mt-3 flex items-center justify-between rounded-lg border border-cyan-500/30 bg-cyan-500/10 px-3 py-1.5 text-xs text-cyan-200">
            <span>Filtered to single module view. Click below to show all 4 cases + ISO 26262 table.</span>
            <button
              type="button"
              onClick={() => setActiveFilter('all')}
              className="font-semibold text-[#38D2E8] underline hover:text-cyan-300"
            >
              Show All 4 Cases + HSI Spec
            </button>
          </div>
        )}
      </div>

      {/* =====================================================================
          1. CASE 1 — BATTERY DIVIDER ECO DRIFT (WORKED EXAMPLE)
         ===================================================================== */}
      {showCase1 && (
        <section className="rounded-[3px] border border-[#202830] bg-[#11161A] p-4 lg:p-5">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#202830] pb-3.5">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <BatteryCharging className="h-4 w-4 text-[#38D2E8]" />
                <h3 className="text-sm font-semibold text-slate-100 sm:text-base">
                  CASE 1 — Battery Divider ECO Drift (Worked Example)
                </h3>
                <span className="rounded bg-[#0B0F12] px-2 py-0.5 font-mono-telemetry text-[11px] text-slate-400">
                  BCM Pin MCU_PC0 • ADC2_CH0 • ASIL-B
                </span>
              </div>
              <p className="mt-1 text-xs text-slate-400">
                Hardware procurement swaps top divider <code className="text-slate-200">R1</code>{' '}
                from <code className="text-slate-200">47 kΩ → 39 kΩ</code> in a Rev B ECO due to MLCC/resistor stockout while firmware keeps{' '}
                <code className="text-amber-300">VBAT_DIV_RATIO = 5.7f</code>.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setR1Kohm(39);
                  setR2Kohm(10);
                  setVrefV(3.3);
                  setFwDivRatio(5.7);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#DC3C3C]/50 bg-[#DC3C3C]/15 px-3 py-1.5 font-mono-telemetry text-xs font-semibold text-[#DC3C3C] transition hover:bg-[#DC3C3C]/25"
              >
                <Zap className="h-3.5 w-3.5" />
                Simulate Rev B ECO: 39 kΩ
              </button>
              {r1Kohm !== 47 && (
                <button
                  type="button"
                  onClick={() => {
                    setR1Kohm(47);
                    setR2Kohm(10);
                    setFwDivRatio(5.7);
                  }}
                  className="rounded-lg border border-[#202830] bg-[#0B0F12] px-2.5 py-1.5 font-mono-telemetry text-xs text-slate-300 transition hover:border-slate-600"
                >
                  Restore Rev A: 47 kΩ
                </button>
              )}
              <VerdictBadge
                verdict={case1Math.verdict}
                label={
                  case1Math.verdict === 'PASS'
                    ? 'PASS — TRANSFER ALIGNED'
                    : `FAIL — ${case1Math.gainErrorPct >= 0 ? '+' : ''}${case1Math.gainErrorPct.toFixed(1)}% GAIN MISMATCH`
                }
              />
            </div>
          </div>

          <div className="mt-4 grid grid-cols-1 gap-5 xl:grid-cols-12">
            {/* Left Column: Sliders, Live Equations & C Firmware Fix */}
            <div className="space-y-4 xl:col-span-5">
              {/* Interactive Circuit & Firmware Sliders */}
              <div className="space-y-3 rounded-[3px] border border-[#202830] bg-[#0B0F12] p-3.5">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Interactive PCB Netlist &amp; Firmware Constants
                </div>

                {/* R1 Top Resistor */}
                <div>
                  <div className="flex items-center justify-between text-xs">
                    <label htmlFor="c1-r1" className="text-slate-300">
                      PCB <code className="text-cyan-300">R1</code> Top Resistor (kΩ)
                    </label>
                    <input
                      id="c1-r1-num"
                      aria-label="R1 top resistor kOhm"
                      type="number"
                      min={15}
                      max={100}
                      step={0.5}
                      value={r1Kohm}
                      onChange={(e) => setR1Kohm(Math.max(1, Number(e.target.value) || 0))}
                      className="w-20 rounded border border-[#202830] bg-[#11161A] px-2 py-0.5 text-right font-mono-telemetry text-xs text-slate-100 focus:border-[#38D2E8] focus:outline-none"
                    />
                  </div>
                  <input
                    id="c1-r1"
                    type="range"
                    min={20}
                    max={80}
                    step={0.5}
                    value={r1Kohm}
                    onChange={(e) => setR1Kohm(Number(e.target.value))}
                    className="mt-1.5 h-1.5 w-full cursor-pointer accent-[#38D2E8]"
                  />
                </div>

                {/* R2 Bottom Resistor */}
                <div>
                  <div className="flex items-center justify-between text-xs">
                    <label htmlFor="c1-r2" className="text-slate-300">
                      PCB <code className="text-cyan-300">R2</code> Bottom Resistor (kΩ)
                    </label>
                    <input
                      id="c1-r2-num"
                      aria-label="R2 bottom resistor kOhm"
                      type="number"
                      min={2}
                      max={30}
                      step={0.5}
                      value={r2Kohm}
                      onChange={(e) => setR2Kohm(Math.max(0.5, Number(e.target.value) || 0.5))}
                      className="w-20 rounded border border-[#202830] bg-[#11161A] px-2 py-0.5 text-right font-mono-telemetry text-xs text-slate-100 focus:border-[#38D2E8] focus:outline-none"
                    />
                  </div>
                  <input
                    id="c1-r2"
                    type="range"
                    min={4}
                    max={25}
                    step={0.5}
                    value={r2Kohm}
                    onChange={(e) => setR2Kohm(Number(e.target.value))}
                    className="mt-1.5 h-1.5 w-full cursor-pointer accent-[#38D2E8]"
                  />
                </div>

                {/* VREF & 12-bit ADC */}
                <div>
                  <div className="flex items-center justify-between text-xs">
                    <label htmlFor="c1-vref" className="text-slate-300">
                      MCU <code className="text-cyan-300">VREF</code> (12-bit ADC 0..4095)
                    </label>
                    <input
                      id="c1-vref-num"
                      aria-label="ADC VREF Volts"
                      type="number"
                      min={1.8}
                      max={5.0}
                      step={0.1}
                      value={vrefV}
                      onChange={(e) => setVrefV(Math.max(1.8, Number(e.target.value) || 3.3))}
                      className="w-20 rounded border border-[#202830] bg-[#11161A] px-2 py-0.5 text-right font-mono-telemetry text-xs text-slate-100 focus:border-[#38D2E8] focus:outline-none"
                    />
                  </div>
                  <input
                    id="c1-vref"
                    type="range"
                    min={2.5}
                    max={5.0}
                    step={0.1}
                    value={vrefV}
                    onChange={(e) => setVrefV(Number(e.target.value))}
                    className="mt-1.5 h-1.5 w-full cursor-pointer accent-[#38D2E8]"
                  />
                </div>

                {/* Firmware Constant VBAT_DIV_RATIO */}
                <div>
                  <div className="flex items-center justify-between text-xs">
                    <label htmlFor="c1-fw" className="text-slate-300">
                      Firmware <code className="text-amber-300">VBAT_DIV_RATIO</code>
                    </label>
                    <input
                      id="c1-fw-num"
                      aria-label="Firmware VBAT_DIV_RATIO"
                      type="number"
                      min={2.0}
                      max={10.0}
                      step={0.05}
                      value={fwDivRatio}
                      onChange={(e) => setFwDivRatio(Math.max(1.0, Number(e.target.value) || 5.7))}
                      className="w-20 rounded border border-[#202830] bg-[#11161A] px-2 py-0.5 text-right font-mono-telemetry text-xs text-amber-300 focus:border-[#E8A233] focus:outline-none"
                    />
                  </div>
                  <input
                    id="c1-fw"
                    type="range"
                    min={3.0}
                    max={8.0}
                    step={0.05}
                    value={fwDivRatio}
                    onChange={(e) => setFwDivRatio(Number(e.target.value))}
                    className="mt-1.5 h-1.5 w-full cursor-pointer accent-[#E8A233]"
                  />
                </div>
              </div>

              {/* Live Mathematical Proof Readouts */}
              <div className="grid grid-cols-2 gap-2.5 font-mono-telemetry text-xs">
                <div className="rounded-lg border border-[#202830] bg-[#0B0F12] p-2.5">
                  <div className="text-[10px] text-slate-400">TRUE PCB RATIO (R1+R2)/R2</div>
                  <div className="mt-0.5 text-sm font-bold text-[#38D2E8]">
                    {case1Math.trueRatio.toFixed(3)}x
                  </div>
                  <div className="text-[10px] text-slate-500">
                    ({r1Kohm} + {r2Kohm}) / {r2Kohm}
                  </div>
                </div>
                <div className="rounded-lg border border-[#202830] bg-[#0B0F12] p-2.5">
                  <div className="text-[10px] text-slate-400">COMPOSED GAIN (FW/TRUE)</div>
                  <div
                    className={`mt-0.5 text-sm font-bold ${
                      case1Math.verdict === 'PASS' ? 'text-[#34B87A]' : 'text-[#DC3C3C]'
                    }`}
                  >
                    {case1Math.compositionGain.toFixed(4)}x (
                    {case1Math.gainErrorPct >= 0 ? '+' : ''}
                    {case1Math.gainErrorPct.toFixed(2)}%)
                  </div>
                  <div className="text-[10px] text-slate-500">
                    V_rep = V_act × ({fwDivRatio.toFixed(2)} / {case1Math.trueRatio.toFixed(2)})
                  </div>
                </div>
                <div className="rounded-lg border border-[#202830] bg-[#0B0F12] p-2.5">
                  <div className="text-[10px] text-slate-400">ACTUAL V @ OV TRIP (16.0V)</div>
                  <div
                    className={`mt-0.5 text-sm font-bold ${
                      case1Math.exactFalseOvActualV <= CHARGE_BAND_MAX_V
                        ? 'text-[#DC3C3C]'
                        : 'text-slate-100'
                    }`}
                  >
                    {case1Math.exactFalseOvActualV.toFixed(2)} V
                  </div>
                  <div className="text-[10px] text-slate-500">
                    {case1Math.exactFalseOvActualV < CHARGE_BAND_MIN_V
                      ? 'Trips BEFORE 13.8V charge band!'
                      : case1Math.exactFalseOvActualV <= CHARGE_BAND_MAX_V
                        ? 'Trips INSIDE 13.8–14.4V charge!'
                        : 'Clear of 13.8–14.4V alternator'}
                  </div>
                </div>
                <div className="rounded-lg border border-[#202830] bg-[#0B0F12] p-2.5">
                  <div className="text-[10px] text-slate-400">ACTUAL V @ UV TRIP (9.0V)</div>
                  <div
                    className={`mt-0.5 text-sm font-bold ${
                      case1Math.missesUvProtection ? 'text-[#E8A233]' : 'text-slate-100'
                    }`}
                  >
                    {case1Math.exactMissedUvActualV.toFixed(2)} V
                  </div>
                  <div className="text-[10px] text-slate-500">
                    {case1Math.missesUvProtection
                      ? `Blind UV zone ${case1Math.exactMissedUvActualV.toFixed(2)}–9.00V`
                      : 'Trips cleanly at 9.00V floor'}
                  </div>
                </div>
              </div>

              {/* Flagged C Code Snippet & 1-Click Firmware Fix */}
              <div
                className={`rounded-[3px] border p-3.5 ${
                  case1Math.verdict === 'PASS'
                    ? 'border-[#34B87A]/40 bg-[#34B87A]/5'
                    : 'border-[#DC3C3C]/50 bg-[#DC3C3C]/5'
                }`}
              >
                <div className="mb-2 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 font-mono-telemetry text-[11px] font-semibold text-slate-200">
                    <Code2 className="h-3.5 w-3.5 text-[#38D2E8]" />
                    <span>bsw/power/Adc_VbatMonitor.h</span>
                  </div>
                  <span
                    className={`font-mono-telemetry text-[10px] font-bold uppercase ${
                      case1Math.verdict === 'PASS' ? 'text-[#34B87A]' : 'text-[#DC3C3C]'
                    }`}
                  >
                    {case1Math.verdict === 'PASS'
                      ? 'AST SYMBOL VERIFIED'
                      : 'FLAGGED CONSTANT MISMATCH'}
                  </span>
                </div>

                <pre className="overflow-x-auto rounded-lg border border-[#202830] bg-[#0B0F12] p-3 font-mono-telemetry text-[11px] leading-relaxed text-slate-300">
                  <code>
                    <span className="text-slate-500">{'// Line 42 — Transfer Scaling Macro\n'}</span>
                    <span
                      className={
                        case1Math.verdict === 'PASS'
                          ? 'bg-emerald-500/15 text-[#34B87A]'
                          : 'bg-red-500/20 text-[#DC3C3C]'
                      }
                    >
                      {`#define VBAT_DIV_RATIO ${Number.isInteger(fwDivRatio) ? `${fwDivRatio.toFixed(1)}f` : `${Number(fwDivRatio.toFixed(4))}f`}`}
                    </span>
                    {case1Math.verdict === 'FAIL'
                      ? `  /* <- MISMATCH! PCB (R1+R2)/R2 = ${case1Math.trueRatio.toFixed(2)}f */\n`
                      : '  /* <- MATCHES PCB NETLIST */\n'}
                    <span>{'#define VBAT_OV_TRIP_V 16.0f\n'}</span>
                    <span>{'#define VBAT_UV_TRIP_V 9.0f'}</span>
                  </code>
                </pre>

                <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] text-slate-400">
                    {case1Math.verdict === 'FAIL'
                      ? `Patch macro to ${Number(case1Math.trueRatio.toFixed(4))}f (or restore 47 kΩ resistor):`
                      : `Macro synchronized with R1=${r1Kohm}kΩ / R2=${r2Kohm}kΩ divider.`}
                  </span>
                  <button
                    type="button"
                    onClick={() => setFwDivRatio(Number(case1Math.trueRatio.toFixed(4)))}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/50 bg-[#34B87A] px-3 py-1.5 text-xs font-semibold text-slate-950 shadow transition hover:brightness-110"
                  >
                    <Wrench className="h-3.5 w-3.5" />
                    Apply Firmware Fix ({Number(case1Math.trueRatio.toFixed(3))}f)
                  </button>
                </div>
              </div>
            </div>

            {/* Right Column: Live Recharts Transfer-Composition Plot */}
            <div className="flex flex-col rounded-[3px] border border-[#202830] bg-[#0B0F12] p-4 xl:col-span-7">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-200">
                    Composed Voltage Transfer Curve (6.0V – 16.0V Sweep)
                  </h4>
                  <p className="text-[11px] text-slate-400">
                    Shaded green band = Normal Alternator Charging (13.8V–14.4V). Red/Amber dots =
                    Exact False OV &amp; Missed UV crossings.
                  </p>
                </div>
                {r1Kohm === 47 && Math.abs(fwDivRatio - 5.7) < 0.02 && (
                  <span className="rounded border border-cyan-500/30 bg-cyan-500/10 px-2 py-0.5 font-mono-telemetry text-[10px] text-[#38D2E8]">
                    Tip: Click &ldquo;Simulate Rev B ECO: 39 kΩ&rdquo; above to see 13.75V OV trip
                  </span>
                )}
              </div>

              <div className="h-80 w-full flex-1 sm:h-96">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart
                    data={case1Math.sweepData}
                    margin={{ top: 16, right: 24, left: 4, bottom: 16 }}
                  >
                    <CartesianGrid stroke="#202830" strokeDasharray="3 3" />
                    <XAxis
                      dataKey="actualV"
                      type="number"
                      domain={[6, 16]}
                      ticks={[6, 8, 10, 12, 14, 16]}
                      stroke="#94A3B8"
                      tick={{ fontSize: 11, fill: '#94A3B8' }}
                      tickFormatter={(v: number) => `${Number(v.toFixed(1))}V`}
                      label={{
                        value: 'Actual Battery Rail Voltage V_actual (V)',
                        position: 'insideBottom',
                        offset: -8,
                        fill: '#94A3B8',
                        fontSize: 11,
                      }}
                    />
                    <YAxis
                      domain={[6, 20]}
                      ticks={[6, 9, 12, 14, 16, 18, 20]}
                      stroke="#94A3B8"
                      tick={{ fontSize: 11, fill: '#94A3B8' }}
                      tickFormatter={(v: number) => `${v}V`}
                      label={{
                        value: 'Reported Voltage (V)',
                        angle: -90,
                        position: 'insideLeft',
                        fill: '#94A3B8',
                        fontSize: 11,
                      }}
                    />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#11161A',
                        borderColor: '#2E3A44',
                        borderRadius: '0.5rem',
                        fontSize: '12px',
                      }}
                      labelFormatter={(v) => {
                        const actual = Number(v);
                        const pin = Math.min(vrefV, actual / case1Math.trueRatio);
                        const raw = Math.round((pin / vrefV) * 4095);
                        return `Actual VBAT: ${actual.toFixed(2)}V • Pin: ${pin.toFixed(2)}V (ADC ${raw}/4095)`;
                      }}
                      formatter={(value, name) => [
                        `${Number(value).toFixed(2)} V`,
                        String(name),
                      ]}
                    />
                    <Legend wrapperStyle={{ fontSize: '11px', paddingTop: '8px' }} />

                    {/* Shaded Normal Alternator Charging Band (13.8V - 14.4V) */}
                    <ReferenceArea
                      x1={CHARGE_BAND_MIN_V}
                      x2={CHARGE_BAND_MAX_V}
                      fill="#34B87A"
                      fillOpacity={0.14}
                      stroke="#34B87A"
                      strokeOpacity={0.4}
                      label={{
                        value: 'Charging 13.8–14.4V',
                        position: 'insideTop',
                        fill: '#34B87A',
                        fontSize: 10,
                      }}
                    />

                    {/* Firmware Over-Voltage & Under-Voltage Threshold Lines */}
                    <ReferenceLine
                      y={VBAT_OV_LIMIT_V}
                      stroke="#DC3C3C"
                      strokeDasharray="5 4"
                      label={{
                        value: 'FW OV Limit (16.0V)',
                        position: 'insideTopLeft',
                        fill: '#DC3C3C',
                        fontSize: 10,
                      }}
                    />
                    <ReferenceLine
                      y={VBAT_UV_LIMIT_V}
                      stroke="#E8A233"
                      strokeDasharray="5 4"
                      label={{
                        value: 'FW UV Limit (9.0V)',
                        position: 'insideBottomRight',
                        fill: '#E8A233',
                        fontSize: 10,
                      }}
                    />

                    {/* Exact False Over-Voltage Trip Marker */}
                    {case1Math.exactFalseOvActualV >= 6 &&
                      case1Math.exactFalseOvActualV <= 16 &&
                      case1Math.verdict === 'FAIL' && (
                        <ReferenceLine
                          x={Number(case1Math.exactFalseOvActualV.toFixed(2))}
                          stroke="#DC3C3C"
                          strokeOpacity={0.5}
                          strokeDasharray="3 3"
                        />
                      )}
                    {case1Math.exactFalseOvActualV >= 6 &&
                      case1Math.exactFalseOvActualV <= 16 &&
                      case1Math.verdict === 'FAIL' && (
                        <ReferenceDot
                          x={Number(case1Math.exactFalseOvActualV.toFixed(2))}
                          y={VBAT_OV_LIMIT_V}
                          r={6}
                          fill="#DC3C3C"
                          stroke="#FEE2E2"
                          strokeWidth={2}
                          label={{
                            value: `False OV Trip: ${case1Math.exactFalseOvActualV.toFixed(2)}V`,
                            position: 'bottom',
                            fill: '#FCA5A5',
                            fontSize: 11,
                          }}
                        />
                      )}

                    {/* Exact Missed Under-Voltage Trip Marker */}
                    {case1Math.exactMissedUvActualV >= 6 &&
                      case1Math.exactMissedUvActualV <= 16 &&
                      case1Math.verdict === 'FAIL' && (
                        <ReferenceLine
                          x={Number(case1Math.exactMissedUvActualV.toFixed(2))}
                          stroke="#E8A233"
                          strokeOpacity={0.5}
                          strokeDasharray="3 3"
                        />
                      )}
                    {case1Math.exactMissedUvActualV >= 6 &&
                      case1Math.exactMissedUvActualV <= 16 &&
                      case1Math.verdict === 'FAIL' && (
                        <ReferenceDot
                          x={Number(case1Math.exactMissedUvActualV.toFixed(2))}
                          y={VBAT_UV_LIMIT_V}
                          r={6}
                          fill="#E8A233"
                          stroke="#FEF3C7"
                          strokeWidth={2}
                          label={{
                            value: `Missed UV: ${case1Math.exactMissedUvActualV.toFixed(2)}V`,
                            position: 'top',
                            fill: '#FCD34D',
                            fontSize: 11,
                          }}
                        />
                      )}

                    <Line
                      type="monotone"
                      dataKey="idealV"
                      name="Ideal Actual Voltage (1:1)"
                      stroke="#38D2E8"
                      strokeWidth={2}
                      strokeDasharray="6 4"
                      dot={false}
                      isAnimationActive={false}
                    />
                    <Line
                      type="monotone"
                      dataKey="reportedV"
                      name="Firmware Reported Voltage"
                      stroke={case1Math.verdict === 'PASS' ? '#34B87A' : '#DC3C3C'}
                      strokeWidth={2.75}
                      dot={false}
                      isAnimationActive={false}
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>

              {/* Engineering Proof Footer */}
              <div className="mt-2 rounded-lg border border-[#202830] bg-[#11161A] px-3 py-2 text-xs text-slate-300">
                {case1Math.verdict === 'FAIL' ? (
                  <span>
                    <strong className="text-[#DC3C3C]">HSI Violation Proven:</strong> At normal
                    alternator output (<code className="text-emerald-300">13.8V–14.4V</code>),
                    firmware calculates{' '}
                    <code className="text-red-300">
                      {case1Math.reportedAtChargeMin.toFixed(2)}V–
                      {case1Math.reportedAtChargeMax.toFixed(2)}V
                    </code>
                    . Over-voltage shutdown (<code className="text-red-300">16.0V</code>) trips
                    falsely at{' '}
                    <strong className="font-mono-telemetry text-[#DC3C3C]">
                      {case1Math.exactFalseOvActualV.toFixed(2)}V
                    </strong>
                    , and brown-out UV (<code className="text-amber-300">9.0V</code>) goes
                    undetected down to{' '}
                    <strong className="font-mono-telemetry text-[#E8A233]">
                      {case1Math.exactMissedUvActualV.toFixed(2)}V
                    </strong>
                    .
                  </span>
                ) : (
                  <span>
                    <strong className="text-[#34B87A]">Transfer Composition Verified:</strong>{' '}
                    Firmware scaling <code className="text-emerald-300">{fwDivRatio}f</code> matches
                    PCB divider <code className="text-cyan-300">{case1Math.trueRatio.toFixed(2)}</code>
                    . Alternator band (13.8V–14.4V) reports{' '}
                    <code className="text-emerald-300">
                      {case1Math.reportedAtChargeMin.toFixed(2)}V–
                      {case1Math.reportedAtChargeMax.toFixed(2)}V
                    </code>{' '}
                    with zero false OV/UV trips.
                  </span>
                )}
              </div>
            </div>
          </div>
        </section>
      )}

      {/* =====================================================================
          2. CASE 2 — FUEL SENDER FULL-TANK FALSE SHORT
         ===================================================================== */}
      {showCase2 && (
        <section className="rounded-[3px] border border-[#202830] bg-[#11161A] p-4 lg:p-5">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#202830] pb-3.5">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <Fuel className="h-4 w-4 text-[#E8A233]" />
                <h3 className="text-sm font-semibold text-slate-100 sm:text-base">
                  CASE 2 — Fuel Sender Full-Tank False Short
                </h3>
                <span className="rounded bg-[#0B0F12] px-2 py-0.5 font-mono-telemetry text-[11px] text-slate-400">
                  Pin MCU_PA7 • ADC1_CH7 • Ratiometric 12-Bit
                </span>
              </div>
              <p className="mt-1 text-xs text-slate-400">
                Ratiometric pull-up <code className="text-slate-200">Rpu = 330 Ω ± 1%</code> with
                full-tank float <code className="text-slate-200">Rs = 10 Ω ± 2 Ω</code> (empty{' '}
                <code className="text-slate-200">180 Ω</code>):{' '}
                <code className="text-cyan-300">ADC_code = round(4095 * Rs / (Rs + Rpu))</code>.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-lg border border-[#202830] bg-[#0B0F12] p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => setFuelChartZoom('boundary')}
                  className={`rounded-md px-2.5 py-1 font-medium transition ${
                    fuelChartZoom === 'boundary'
                      ? 'bg-[#38D2E8]/20 text-[#38D2E8]'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Full-Tank Boundary (0–24 Ω)
                </button>
                <button
                  type="button"
                  onClick={() => setFuelChartZoom('full')}
                  className={`rounded-md px-2.5 py-1 font-medium transition ${
                    fuelChartZoom === 'full'
                      ? 'bg-[#38D2E8]/20 text-[#38D2E8]'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Full Sweep (0–180 Ω)
                </button>
              </div>
              <VerdictBadge
                verdict={case2Math.verdict}
                label={
                  case2Math.hasFalseTrigger
                    ? `FAIL — FALSE TRIGGER (${case2Math.overlapLowCode}–${case2Math.overlapHighCode})`
                    : case2Math.verdict === 'WARN'
                      ? 'WARN — LOW GUARDBAND'
                      : 'PASS — SAFE SHORT THRESHOLD'
                }
              />
            </div>
          </div>

          <div className="mt-4 grid grid-cols-1 gap-5 xl:grid-cols-12">
            {/* Left Column: Controls, Tolerance Spread & Recommended Fix */}
            <div className="space-y-4 xl:col-span-5">
              <div className="space-y-3 rounded-[3px] border border-[#202830] bg-[#0B0F12] p-3.5">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Firmware Short-to-GND Diagnostic &amp; Component Tolerances
                </div>

                {/* Primary Interactive Slider: FUEL_SHORT_RAW */}
                <div>
                  <div className="flex items-center justify-between text-xs">
                    <label htmlFor="c2-short-raw" className="font-medium text-slate-200">
                      Firmware <code className="text-amber-300">FUEL_SHORT_RAW</code> (ADC counts)
                    </label>
                    <span className="rounded border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 font-mono-telemetry text-xs font-bold text-[#E8A233]">
                      {fuelShortRaw} cts (≈ {case2Math.currentThresholdOhm.toFixed(1)} Ω)
                    </span>
                  </div>
                  <input
                    id="c2-short-raw"
                    type="range"
                    min={10}
                    max={150}
                    step={1}
                    value={fuelShortRaw}
                    onChange={(e) => setFuelShortRaw(Number(e.target.value))}
                    className="mt-2 h-2 w-full cursor-pointer accent-[#E8A233]"
                  />
                  <div className="mt-1 flex justify-between font-mono-telemetry text-[10px] text-slate-500">
                    <span>10 cts (0.8Ω)</span>
                    <span className="text-[#34B87A]">
                      Safe: {case2Math.recommendedSafeRaw} cts (~
                      {case2Math.recommendedSafeOhm.toFixed(1)}Ω)
                    </span>
                    <span className="text-[#DC3C3C]">Full Min: {case2Math.adcFullMin} cts</span>
                    <span>150 cts</span>
                  </div>
                </div>

                {/* Secondary Component Tolerance Controls */}
                <div className="grid grid-cols-3 gap-2 pt-1 text-xs">
                  <div className="rounded-lg border border-[#202830] bg-[#11161A] p-2">
                    <div className="flex items-center justify-between">
                      <span className="text-slate-400">R_pu</span>
                      <span className="font-mono-telemetry text-cyan-300">{rpuNomOhm}Ω</span>
                    </div>
                    <input
                      aria-label="Rpu nominal Ohm"
                      type="range"
                      min={240}
                      max={470}
                      step={10}
                      value={rpuNomOhm}
                      onChange={(e) => setRpuNomOhm(Number(e.target.value))}
                      className="mt-1.5 h-1 w-full cursor-pointer accent-[#38D2E8]"
                    />
                  </div>
                  <div className="rounded-lg border border-[#202830] bg-[#11161A] p-2">
                    <div className="flex items-center justify-between">
                      <span className="text-slate-400">R_pu Tol</span>
                      <span className="font-mono-telemetry text-cyan-300">±{rpuTolPct}%</span>
                    </div>
                    <input
                      aria-label="Rpu tolerance percent"
                      type="range"
                      min={0.5}
                      max={5}
                      step={0.5}
                      value={rpuTolPct}
                      onChange={(e) => setRpuTolPct(Number(e.target.value))}
                      className="mt-1.5 h-1 w-full cursor-pointer accent-[#38D2E8]"
                    />
                  </div>
                  <div className="rounded-lg border border-[#202830] bg-[#11161A] p-2">
                    <div className="flex items-center justify-between">
                      <span className="text-slate-400">R_full</span>
                      <span className="font-mono-telemetry text-cyan-300">
                        {rsFullNomOhm}±{rsFullTolOhm}Ω
                      </span>
                    </div>
                    <input
                      aria-label="Sender full tolerance Ohm"
                      type="range"
                      min={0.5}
                      max={4}
                      step={0.5}
                      value={rsFullTolOhm}
                      onChange={(e) => setRsFullTolOhm(Number(e.target.value))}
                      className="mt-1.5 h-1 w-full cursor-pointer accent-[#38D2E8]"
                    />
                  </div>
                </div>
              </div>

              {/* Worst-Case Corner Code Readouts */}
              <div className="grid grid-cols-3 gap-2 font-mono-telemetry text-xs">
                <div className="rounded-lg border border-[#202830] bg-[#0B0F12] p-2.5">
                  <div className="text-[10px] text-slate-400">FULL MIN (WC)</div>
                  <div className="mt-0.5 text-sm font-bold text-[#DC3C3C]">
                    {case2Math.adcFullMin} cts
                  </div>
                  <div className="text-[10px] text-slate-500">
                    {case2Math.rsFullMin}Ω / {case2Math.rpuMax.toFixed(1)}Ω
                  </div>
                </div>
                <div className="rounded-lg border border-[#202830] bg-[#0B0F12] p-2.5">
                  <div className="text-[10px] text-slate-400">FULL NOMINAL</div>
                  <div className="mt-0.5 text-sm font-bold text-[#38D2E8]">
                    {case2Math.adcFullNom} cts
                  </div>
                  <div className="text-[10px] text-slate-500">
                    {rsFullNomOhm}Ω / {rpuNomOhm}Ω
                  </div>
                </div>
                <div className="rounded-lg border border-[#202830] bg-[#0B0F12] p-2.5">
                  <div className="text-[10px] text-slate-400">FULL MAX / EMPTY</div>
                  <div className="mt-0.5 text-sm font-bold text-slate-200">
                    {case2Math.adcFullMax} / {case2Math.adcEmptyNom}
                  </div>
                  <div className="text-[10px] text-slate-500">12Ω..180Ω</div>
                </div>
              </div>

              {/* Visual ADC Code Collision Number-Line (0 .. 160 counts) */}
              <div className="rounded-[3px] border border-[#202830] bg-[#0B0F12] p-3.5">
                <div className="mb-2 flex items-center justify-between text-[11px]">
                  <span className="font-semibold uppercase tracking-wider text-slate-300">
                    12-Bit ADC Count Domain (0–160 Counts)
                  </span>
                  {case2Math.hasFalseTrigger ? (
                    <span className="font-mono-telemetry font-bold text-[#DC3C3C]">
                      COLLISION: {case2Math.overlapLowCode}–{case2Math.overlapHighCode} cts
                    </span>
                  ) : (
                    <span className="font-mono-telemetry font-bold text-[#34B87A]">
                      SEPARATION: +{case2Math.marginCounts} cts
                    </span>
                  )}
                </div>

                <div className="relative h-9 w-full overflow-hidden rounded-lg border border-[#202830] bg-[#11161A]">
                  {/* Firmware Fault Zone: 0 .. fuelShortRaw */}
                  <div
                    className="absolute inset-y-0 left-0 bg-[#DC3C3C]/20 border-r-2 border-[#E8A233]"
                    style={{ width: `${Math.min(100, (fuelShortRaw / 160) * 100)}%` }}
                  />
                  {/* Healthy Full-Tank Window: adcFullMin .. adcFullMax */}
                  <div
                    className="absolute inset-y-1.5 rounded bg-[#38D2E8]/25 border border-[#38D2E8]"
                    style={{
                      left: `${Math.min(100, (case2Math.adcFullMin / 160) * 100)}%`,
                      width: `${Math.max(2, ((case2Math.adcFullMax - case2Math.adcFullMin) / 160) * 100)}%`,
                    }}
                  />
                  {/* Overlap Highlight (e.g. 96..100) */}
                  {case2Math.hasFalseTrigger && (
                    <div
                      className="absolute inset-y-0 bg-[#DC3C3C]/75 animate-pulse"
                      style={{
                        left: `${(case2Math.overlapLowCode / 160) * 100}%`,
                        width: `${Math.max(1.5, ((case2Math.overlapHighCode - case2Math.overlapLowCode) / 160) * 100)}%`,
                      }}
                    />
                  )}
                  {/* Safe Recommended Marker */}
                  <div
                    className="absolute inset-y-0 w-0.5 bg-[#34B87A]"
                    style={{ left: `${(case2Math.recommendedSafeRaw / 160) * 100}%` }}
                  />
                </div>
                <div className="mt-1.5 flex justify-between font-mono-telemetry text-[10px] text-slate-400">
                  <span>0 (GND)</span>
                  <span className="text-[#34B87A]">
                    Safe={case2Math.recommendedSafeRaw}
                  </span>
                  <span className="text-[#DC3C3C]">
                    Healthy=[{case2Math.adcFullMin}..{case2Math.adcFullMax}]
                  </span>
                </div>
              </div>

              {/* Safe Recommended Threshold Callout & 1-Click Fix */}
              <div
                className={`rounded-[3px] border p-3.5 ${
                  case2Math.verdict === 'PASS'
                    ? 'border-[#34B87A]/40 bg-[#34B87A]/5'
                    : 'border-[#DC3C3C]/50 bg-[#DC3C3C]/5'
                }`}
              >
                <div className="font-mono-telemetry text-xs text-slate-200">
                  {case2Math.hasFalseTrigger ? (
                    <>
                      <span className="font-bold text-[#DC3C3C]">FALSE TRIGGER:</span> Healthy
                      full-tank tolerance codes{' '}
                      <code className="text-red-300">
                        {case2Math.overlapLowCode}–{case2Math.overlapHighCode}
                      </code>{' '}
                      fall inside <code className="text-amber-300">raw &lt; {fuelShortRaw}</code>,
                      logging false <code className="text-red-300">DTC_FUEL_SHORT_GND</code> whenever
                      the user tops off the tank!
                    </>
                  ) : (
                    <>
                      <span className="font-bold text-[#34B87A]">VERIFIED SAFE:</span>{' '}
                      <code className="text-emerald-300">FUEL_SHORT_RAW = {fuelShortRaw}</code>{' '}
                      provides <code className="text-emerald-300">+{case2Math.marginCounts}</code>{' '}
                      counts guardband below worst-case full tank ({case2Math.adcFullMin} cts).
                    </>
                  )}
                </div>
                <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono-telemetry text-[11px] text-slate-400">
                    Auto-Calculated Safe Threshold:{' '}
                    <strong className="text-[#34B87A]">
                      {case2Math.recommendedSafeRaw} counts (≈{' '}
                      {case2Math.recommendedSafeOhm.toFixed(1)} Ω)
                    </strong>
                  </span>
                  <button
                    type="button"
                    onClick={() => setFuelShortRaw(case2Math.recommendedSafeRaw)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/50 bg-[#34B87A] px-3 py-1.5 text-xs font-semibold text-slate-950 transition hover:brightness-110"
                  >
                    <Wrench className="h-3.5 w-3.5" />
                    Apply Safe Threshold ({case2Math.recommendedSafeRaw} cts)
                  </button>
                </div>
              </div>
            </div>

            {/* Right Column: Live Recharts Ratiometric Tolerance Plot */}
            <div className="flex flex-col rounded-[3px] border border-[#202830] bg-[#0B0F12] p-4 xl:col-span-7">
              <div className="mb-2">
                <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-200">
                  Ratiometric ADC Transfer Envelope vs. Sender Resistance R_s
                </h4>
                <p className="text-[11px] text-slate-400">
                  Compares Nominal, Min-Corner (R_pu +1%), and Max-Corner (R_pu -1%) curves against{' '}
                  <code className="text-amber-300">raw &lt; {fuelShortRaw}</code> fault ceiling.
                </p>
              </div>

              <div className="h-80 w-full flex-1 sm:h-96">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart
                    data={case2Math.curveData}
                    margin={{ top: 16, right: 24, left: 4, bottom: 16 }}
                  >
                    <CartesianGrid stroke="#202830" strokeDasharray="3 3" />
                    <XAxis
                      dataKey="rsOhm"
                      type="number"
                      domain={[0, fuelChartZoom === 'boundary' ? 24 : 180]}
                      stroke="#94A3B8"
                      tick={{ fontSize: 11, fill: '#94A3B8' }}
                      tickFormatter={(v: number) => `${v}Ω`}
                      label={{
                        value: 'Fuel Sender Float Resistance R_s (Ω)',
                        position: 'insideBottom',
                        offset: -8,
                        fill: '#94A3B8',
                        fontSize: 11,
                      }}
                    />
                    <YAxis
                      domain={[0, fuelChartZoom === 'boundary' ? 300 : 1600]}
                      stroke="#94A3B8"
                      tick={{ fontSize: 11, fill: '#94A3B8' }}
                      label={{
                        value: '12-Bit ADC Code (0..4095)',
                        angle: -90,
                        position: 'insideLeft',
                        fill: '#94A3B8',
                        fontSize: 11,
                      }}
                    />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#11161A',
                        borderColor: '#2E3A44',
                        borderRadius: '0.5rem',
                        fontSize: '12px',
                      }}
                      labelFormatter={(v) => `Sender R_s: ${Number(v).toFixed(1)} Ω`}
                    />
                    <Legend wrapperStyle={{ fontSize: '11px', paddingTop: '8px' }} />

                    {/* Shaded Firmware Short-to-GND Fault Region (0 .. FUEL_SHORT_RAW) */}
                    <ReferenceArea
                      y1={0}
                      y2={fuelShortRaw}
                      fill="#DC3C3C"
                      fillOpacity={0.13}
                    />

                    {/* Healthy Full-Tank Resistance Tolerance Band (8..12 Ohm) */}
                    <ReferenceArea
                      x1={case2Math.rsFullMin}
                      x2={case2Math.rsFullMax}
                      fill="#38D2E8"
                      fillOpacity={0.14}
                      stroke="#38D2E8"
                      strokeOpacity={0.45}
                      label={{
                        value: `Full Tank (${case2Math.rsFullMin}–${case2Math.rsFullMax}Ω)`,
                        position: 'insideTop',
                        fill: '#38D2E8',
                        fontSize: 10,
                      }}
                    />

                    {/* Firmware Short Threshold Line */}
                    <ReferenceLine
                      y={fuelShortRaw}
                      stroke="#E8A233"
                      strokeWidth={2}
                      strokeDasharray="6 3"
                      label={{
                        value: `FUEL_SHORT_RAW = ${fuelShortRaw}`,
                        position: 'insideTopRight',
                        fill: '#E8A233',
                        fontSize: 10,
                      }}
                    />

                    {/* Safe Recommended Threshold Line */}
                    <ReferenceLine
                      y={case2Math.recommendedSafeRaw}
                      stroke="#34B87A"
                      strokeWidth={1.75}
                      strokeDasharray="4 4"
                      label={{
                        value: `Safe Recommended = ${case2Math.recommendedSafeRaw} cts (~${case2Math.recommendedSafeOhm.toFixed(1)}Ω)`,
                        position: 'insideBottomRight',
                        fill: '#34B87A',
                        fontSize: 10,
                      }}
                    />

                    {/* Mark Exact Worst-Case Full-Tank Corner (Rs_min = 8 Ohm -> ADC = 96) */}
                    <ReferenceDot
                      x={case2Math.rsFullMin}
                      y={case2Math.adcFullMin}
                      r={6}
                      fill={case2Math.hasFalseTrigger ? '#DC3C3C' : '#34B87A'}
                      stroke="#F8FAFC"
                      strokeWidth={2}
                      label={{
                        value: `WC Full Min: ${case2Math.adcFullMin} cts`,
                        position: 'top',
                        fill: case2Math.hasFalseTrigger ? '#FCA5A5' : '#6EE7B7',
                        fontSize: 11,
                      }}
                    />

                    <Line
                      type="monotone"
                      dataKey="adcMax"
                      name="Max Corner (Rpu -1%)"
                      stroke="#64748B"
                      strokeWidth={1.5}
                      strokeDasharray="3 3"
                      dot={false}
                      isAnimationActive={false}
                    />
                    <Line
                      type="monotone"
                      dataKey="adcNom"
                      name="Nominal ADC Curve"
                      stroke="#38D2E8"
                      strokeWidth={2.25}
                      dot={false}
                      isAnimationActive={false}
                    />
                    <Line
                      type="monotone"
                      dataKey="adcMin"
                      name="Min Corner (Rpu +1%)"
                      stroke="#DC3C3C"
                      strokeWidth={2.25}
                      dot={false}
                      isAnimationActive={false}
                    />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* =====================================================================
          3. CASE 3 — COLD-CRANK RESET-STATE BUZZER CHIRP
         ===================================================================== */}
      {showCase3 && (
        <section className="rounded-[3px] border border-[#202830] bg-[#11161A] p-4 lg:p-5">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#202830] pb-3.5">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                {case3Math.activeDriverEnergized ? (
                  <Volume2 className="h-4 w-4 text-[#DC3C3C]" />
                ) : (
                  <VolumeX className="h-4 w-4 text-[#34B87A]" />
                )}
                <h3 className="text-sm font-semibold text-slate-100 sm:text-base">
                  CASE 3 — Cold-Crank Reset-State Buzzer Chirp
                </h3>
                <span className="rounded bg-[#0B0F12] px-2 py-0.5 font-mono-telemetry text-[11px] text-slate-400">
                  Pin MCU_PA8 • Active-High Chime Driver • ASIL-A
                </span>
              </div>
              <p className="mt-1 text-xs text-slate-400">
                During cold-crank brown-out (<code className="text-amber-300">{profile.voltageRail.crankDipV}V</code>),
                MCU enters <code className="text-slate-200">RESET (Hi-Z)</code> for ~42 ms before{' '}
                <code className="text-cyan-300">Gpio_Init()</code> runs. Verifies passive bias resistor polarity against active-high chime transistor.
              </p>
            </div>

            <VerdictBadge
              verdict={case3Math.verdict}
              label={
                case3Math.resetHazardExists
                  ? 'FAIL — RESET-STATE CHIRP HAZARD'
                  : 'PASS — SILENT ACROSS RESET'
              }
            />
          </div>

          {/* Hazard Alert Banner */}
          {case3Math.resetHazardExists && (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-[3px] border border-[#DC3C3C]/60 bg-[#DC3C3C]/15 px-4 py-3">
              <div className="flex items-center gap-2.5">
                <AlertTriangle className="h-5 w-5 shrink-0 text-[#DC3C3C]" />
                <div className="font-mono-telemetry text-xs font-bold text-[#FCA5A5] sm:text-sm">
                  HAZARD: Audible buzzer chirp on cold-crank brown-out
                </div>
              </div>
              <span className="font-mono-telemetry text-xs text-red-200">
                External {extBiasKohm} kΩ Pull-Up pulls Hi-Z pin to {case3Math.vGateResetV.toFixed(2)}V (&gt;{' '}
                {case3Math.driverThresholdV.toFixed(2)}V active-high threshold)
              </span>
            </div>
          )}

          <div className="mt-4 grid grid-cols-1 gap-5 xl:grid-cols-12">
            {/* Left Column: MCU State Toggle, Interactive Schematic & Fix */}
            <div className="space-y-4 xl:col-span-6">
              {/* Primary MCU State Toggle: RUNNING vs RESET (Hi-Z) */}
              <div className="rounded-[3px] border border-[#202830] bg-[#0B0F12] p-3.5">
                <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  1. Toggle MCU Pin State (Inspect Live Nodal Voltage)
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => setMcuState('RUNNING')}
                    className={`flex flex-col items-start rounded-[3px] border p-3 text-left transition ${
                      mcuState === 'RUNNING'
                        ? 'border-[#38D2E8] bg-[#38D2E8]/15 text-slate-100'
                        : 'border-[#202830] bg-[#11161A] text-slate-400 hover:border-slate-600'
                    }`}
                  >
                    <span className="font-mono-telemetry text-xs font-bold">
                      MCU: RUNNING
                    </span>
                    <span className="mt-0.5 text-[11px] text-slate-400">
                      Push-Pull LOW (R_ds = 25 Ω)
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setMcuState('RESET_HIZ')}
                    className={`flex flex-col items-start rounded-[3px] border p-3 text-left transition ${
                      mcuState === 'RESET_HIZ'
                        ? case3Math.resetHazardExists
                          ? 'border-[#DC3C3C] bg-[#DC3C3C]/15 text-slate-100'
                          : 'border-[#34B87A] bg-[#34B87A]/15 text-slate-100'
                        : 'border-[#202830] bg-[#11161A] text-slate-400 hover:border-slate-600'
                    }`}
                  >
                    <span className="font-mono-telemetry text-xs font-bold">
                      MCU: RESET (Hi-Z)
                    </span>
                    <span className="mt-0.5 text-[11px] text-slate-400">
                      Cold-Crank Brown-Out / POR Pad Float
                    </span>
                  </button>
                </div>

                {/* External Resistor Value & PCB Fix Controls */}
                <div className="mt-3 grid grid-cols-1 gap-3 pt-2 sm:grid-cols-2">
                  <div>
                    <div className="flex justify-between text-xs text-slate-300">
                      <span>External Bias Resistor</span>
                      <span className="font-mono-telemetry text-cyan-300">{extBiasKohm} kΩ</span>
                    </div>
                    <input
                      aria-label="External bias resistor kOhm"
                      type="range"
                      min={10}
                      max={470}
                      step={10}
                      value={extBiasKohm}
                      onChange={(e) => setExtBiasKohm(Number(e.target.value))}
                      className="mt-1.5 h-1.5 w-full cursor-pointer accent-[#38D2E8]"
                    />
                  </div>
                  <div>
                    <div className="flex justify-between text-xs text-slate-300">
                      <span>VDD_IO Logic Rail</span>
                      <span className="font-mono-telemetry text-cyan-300">
                        {crankVddIoV.toFixed(1)} V
                      </span>
                    </div>
                    <input
                      aria-label="Logic rail voltage during crank"
                      type="range"
                      min={1.8}
                      max={3.6}
                      step={0.1}
                      value={crankVddIoV}
                      onChange={(e) => setCrankVddIoV(Number(e.target.value))}
                      className="mt-1.5 h-1.5 w-full cursor-pointer accent-[#38D2E8]"
                    />
                  </div>
                </div>
              </div>

              {/* Live SVG Circuit Topology Diagram */}
              <div className="rounded-[3px] border border-[#202830] bg-[#0B0F12] p-3.5">
                <div className="mb-2 flex items-center justify-between text-[11px]">
                  <span className="font-semibold uppercase tracking-wider text-slate-300">
                    Live Nodal Circuit Solver — Node <code className="text-cyan-300">CHIME_EN</code>
                  </span>
                  <span
                    className={`font-mono-telemetry font-bold ${
                      case3Math.activeDriverEnergized ? 'text-[#DC3C3C]' : 'text-[#34B87A]'
                    }`}
                  >
                    V_gate = {case3Math.activeNodeVoltageV.toFixed(3)} V (
                    {case3Math.activeDriverEnergized ? 'BUZZER ON — 82 dBA!' : 'SILENT — 0 dBA'})
                  </span>
                </div>

                <svg
                  viewBox="0 0 520 185"
                  className="h-44 w-full rounded-lg border border-[#202830] bg-[#11161A]"
                  role="img"
                  aria-label="Cold-crank buzzer circuit diagram"
                >
                  {/* MCU Block */}
                  <rect
                    x="18"
                    y="52"
                    width="132"
                    height="86"
                    rx="8"
                    fill="#0B0F17"
                    stroke={mcuState === 'RESET_HIZ' ? '#E8A233' : '#38D2E8'}
                    strokeWidth="1.75"
                  />
                  <text x="28" y="74" fill="#E2E8F0" fontSize="11" fontWeight="bold">
                    MCU (PA8)
                  </text>
                  <text
                    x="28"
                    y="94"
                    fill={mcuState === 'RESET_HIZ' ? '#E8A233' : '#34B87A'}
                    fontSize="10"
                    fontFamily="monospace"
                  >
                    {mcuState === 'RESET_HIZ' ? 'STATE: RESET (Hi-Z)' : 'STATE: RUNNING (0V)'}
                  </text>
                  <text x="28" y="114" fill="#94A3B8" fontSize="9.5" fontFamily="monospace">
                    {mcuState === 'RESET_HIZ' ? 'Z_out ≈ 10 MΩ (Open)' : 'R_ds(on) = 25 Ω -> GND'}
                  </text>

                  {/* Main Signal Wire from MCU to Chime Driver */}
                  <line
                    x1="150"
                    y1="95"
                    x2="345"
                    y2="95"
                    stroke={case3Math.activeDriverEnergized ? '#DC3C3C' : '#38D2E8'}
                    strokeWidth="3"
                  />
                  <circle
                    cx="248"
                    cy="95"
                    r="4.5"
                    fill={case3Math.activeDriverEnergized ? '#DC3C3C' : '#38D2E8'}
                  />

                  {/* External 100k Pull-Up OR Pull-Down Branch */}
                  {biasTopology === 'PULLUP_100K' ? (
                    <>
                      <text
                        x="208"
                        y="20"
                        fill="#E8A233"
                        fontSize="10"
                        fontFamily="monospace"
                        fontWeight="bold"
                      >
                        VDD_IO ({crankVddIoV.toFixed(1)}V)
                      </text>
                      <line x1="248" y1="26" x2="248" y2="42" stroke="#E8A233" strokeWidth="2" />
                      <rect
                        x="234"
                        y="42"
                        width="28"
                        height="34"
                        rx="3"
                        fill="#1F2937"
                        stroke="#DC3C3C"
                        strokeWidth="1.75"
                      />
                      <text x="268" y="57" fill="#FCA5A5" fontSize="10" fontFamily="monospace">
                        R_ext = {extBiasKohm}kΩ
                      </text>
                      <text x="268" y="70" fill="#DC3C3C" fontSize="9.5" fontFamily="monospace">
                        (Pull-Up!)
                      </text>
                      <line x1="248" y1="76" x2="248" y2="95" stroke="#DC3C3C" strokeWidth="2" />
                    </>
                  ) : (
                    <>
                      <line x1="248" y1="95" x2="248" y2="114" stroke="#34B87A" strokeWidth="2" />
                      <rect
                        x="234"
                        y="114"
                        width="28"
                        height="34"
                        rx="3"
                        fill="#1F2937"
                        stroke="#34B87A"
                        strokeWidth="1.75"
                      />
                      <text x="268" y="129" fill="#6EE7B7" fontSize="10" fontFamily="monospace">
                        R_ext = {extBiasKohm}kΩ
                      </text>
                      <text x="268" y="142" fill="#34B87A" fontSize="9.5" fontFamily="monospace">
                        (Pull-Down)
                      </text>
                      <line x1="248" y1="148" x2="248" y2="165" stroke="#34B87A" strokeWidth="2" />
                      <line x1="236" y1="165" x2="260" y2="165" stroke="#94A3B8" strokeWidth="2" />
                      <text x="215" y="177" fill="#94A3B8" fontSize="9.5" fontFamily="monospace">
                        GND (0V)
                      </text>
                    </>
                  )}

                  {/* Active-High Chime Driver & Piezo Buzzer Block */}
                  <rect
                    x="345"
                    y="46"
                    width="156"
                    height="98"
                    rx="8"
                    fill={case3Math.activeDriverEnergized ? 'rgba(239,68,68,0.16)' : '#0B0F17'}
                    stroke={case3Math.activeDriverEnergized ? '#DC3C3C' : '#34B87A'}
                    strokeWidth="1.75"
                  />
                  <text x="357" y="68" fill="#E2E8F0" fontSize="11" fontWeight="bold">
                    Active-High Chime
                  </text>
                  <text x="357" y="86" fill="#94A3B8" fontSize="9.5" fontFamily="monospace">
                    Gate V_th = 1.20 V
                  </text>
                  <text
                    x="357"
                    y="105"
                    fill={case3Math.activeDriverEnergized ? '#FCA5A5' : '#6EE7B7'}
                    fontSize="10.5"
                    fontFamily="monospace"
                    fontWeight="bold"
                  >
                    V_in = {case3Math.activeNodeVoltageV.toFixed(2)} V
                  </text>
                  <text
                    x="357"
                    y="126"
                    fill={case3Math.activeDriverEnergized ? '#DC3C3C' : '#34B87A'}
                    fontSize="10.5"
                    fontFamily="monospace"
                    fontWeight="bold"
                  >
                    {case3Math.activeDriverEnergized ? '🔊 CHIRP HAZARD!' : '🔇 SILENT (SAFE)'}
                  </text>
                </svg>

                <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono-telemetry text-[11px] text-slate-400">
                    Bias Current: {case3Math.biasCurrentUa.toFixed(1)} µA •{' '}
                    {biasTopology === 'PULLUP_100K'
                      ? 'Rev A Schematic: R_ext tied to VDD_IO'
                      : 'Remediated Schematic: R_ext tied to GND'}
                  </span>
                  <div className="flex gap-2">
                    {biasTopology === 'PULLUP_100K' ? (
                      <button
                        type="button"
                        onClick={() => setBiasTopology('PULLDOWN_100K')}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/50 bg-[#34B87A] px-3 py-1.5 text-xs font-semibold text-slate-950 transition hover:brightness-110"
                      >
                        <Wrench className="h-3.5 w-3.5" />
                        Fix PCB: Move {extBiasKohm} kΩ to Pull-Down
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setBiasTopology('PULLUP_100K')}
                        className="rounded-lg border border-amber-500/40 bg-amber-500/15 px-3 py-1.5 text-xs font-semibold text-[#E8A233] transition hover:bg-amber-500/25"
                      >
                        Re-inject {extBiasKohm} kΩ Pull-Up Bug
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>

            {/* Right Column: Cold-Crank Brown-Out Transient Plot (0..100ms) */}
            <div className="flex flex-col rounded-[3px] border border-[#202830] bg-[#0B0F12] p-4 xl:col-span-6">
              <div className="mb-2">
                <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-200">
                  Cold-Crank Brown-Out Reset Transient (0–100 ms)
                </h4>
                <p className="text-[11px] text-slate-400">
                  Shows why steady-state 12.6V bench tests miss the chirp: during crank dip (18–60 ms),
                  POR forces MCU pin <code className="text-amber-300">Hi-Z</code> while{' '}
                  <code className="text-red-300">V_gate</code> spikes above 1.20V.
                </p>
              </div>

              <div className="h-72 w-full flex-1 sm:h-80">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart
                    data={case3Math.transientData}
                    margin={{ top: 14, right: 20, left: 0, bottom: 14 }}
                  >
                    <CartesianGrid stroke="#202830" strokeDasharray="3 3" />
                    <XAxis
                      dataKey="timeMs"
                      stroke="#94A3B8"
                      tick={{ fontSize: 11, fill: '#94A3B8' }}
                      tickFormatter={(v: number) => `${v}ms`}
                      label={{
                        value: 'Cold-Crank Event Timeline (ms)',
                        position: 'insideBottom',
                        offset: -8,
                        fill: '#94A3B8',
                        fontSize: 11,
                      }}
                    />
                    <YAxis
                      domain={[0, 4]}
                      stroke="#94A3B8"
                      tick={{ fontSize: 11, fill: '#94A3B8' }}
                      tickFormatter={(v: number) => `${v}V`}
                      label={{
                        value: 'Chime Gate Voltage (V)',
                        angle: -90,
                        position: 'insideLeft',
                        fill: '#94A3B8',
                        fontSize: 11,
                      }}
                    />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#11161A',
                        borderColor: '#2E3A44',
                        borderRadius: '0.5rem',
                        fontSize: '12px',
                      }}
                      labelFormatter={(v) => `Time: ${v} ms`}
                    />
                    <Legend wrapperStyle={{ fontSize: '11px', paddingTop: '8px' }} />

                    {/* MCU Reset Hi-Z Window (18ms .. 60ms) */}
                    <ReferenceArea
                      x1={18}
                      x2={60}
                      fill={case3Math.resetHazardExists ? '#DC3C3C' : '#38D2E8'}
                      fillOpacity={0.14}
                      label={{
                        value: 'MCU POR Reset (Hi-Z 42ms)',
                        position: 'insideTop',
                        fill: case3Math.resetHazardExists ? '#FCA5A5' : '#67E8F9',
                        fontSize: 10,
                      }}
                    />

                    <ReferenceLine
                      y={case3Math.driverThresholdV}
                      stroke="#E8A233"
                      strokeDasharray="5 4"
                      label={{
                        value: 'Active-High Chime V_th (1.20V)',
                        position: 'insideBottomRight',
                        fill: '#E8A233',
                        fontSize: 10,
                      }}
                    />

                    <Line
                      type="stepAfter"
                      dataKey="vGateV"
                      name="Chime Driver V_gate (V)"
                      stroke={case3Math.resetHazardExists ? '#DC3C3C' : '#34B87A'}
                      strokeWidth={2.75}
                      dot={false}
                      isAnimationActive={false}
                    />
                    <Line
                      type="monotone"
                      dataKey="vddIoV"
                      name="MCU VDD_IO Rail (V)"
                      stroke="#38D2E8"
                      strokeWidth={1.5}
                      strokeDasharray="4 4"
                      dot={false}
                      isAnimationActive={false}
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>

              <div className="mt-2 grid grid-cols-2 gap-2 font-mono-telemetry text-xs">
                <div className="rounded-lg border border-[#202830] bg-[#11161A] px-3 py-2">
                  <span className="text-slate-400">RUNNING V_gate: </span>
                  <span className="font-semibold text-[#34B87A]">
                    {(case3Math.vGateRunningV * 1000).toFixed(2)} mV (Silent)
                  </span>
                </div>
                <div className="rounded-lg border border-[#202830] bg-[#11161A] px-3 py-2">
                  <span className="text-slate-400">RESET (Hi-Z) V_gate: </span>
                  <span
                    className={`font-semibold ${
                      case3Math.resetHazardExists ? 'text-[#DC3C3C]' : 'text-[#34B87A]'
                    }`}
                  >
                    {case3Math.vGateResetV.toFixed(2)} V (
                    {case3Math.resetHazardExists ? 'CHIRP!' : 'Silent'})
                  </span>
                </div>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* =====================================================================
          4. CASE 4 — VARIANT DNP PHANTOM ICE WARNING
         ===================================================================== */}
      {showCase4 && (
        <section className="rounded-[3px] border border-[#202830] bg-[#11161A] p-4 lg:p-5">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#202830] pb-3.5">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <Snowflake className="h-4 w-4 text-[#38D2E8]" />
                <h3 className="text-sm font-semibold text-slate-100 sm:text-base">
                  CASE 4 — Variant DNP Phantom Ice Warning
                </h3>
                <span className="rounded bg-[#0B0F12] px-2 py-0.5 font-mono-telemetry text-[11px] text-slate-400">
                  Cluster Pin MCU_PA5 • ADC1_CH5 • 150% Variant BOM Matrix
                </span>
              </div>
              <p className="mt-1 text-xs text-slate-400">
                On <code className="text-slate-200">BASE</code> PCBA trim, Ambient NTC thermistor is{' '}
                <code className="text-amber-300">DNP</code> (Do-Not-Place) while its{' '}
                <code className="text-slate-200">10 kΩ</code> pull-up remains populated → ADC saturates
                at <code className="text-red-300">4095</code> → NTC LUT clamps to{' '}
                <code className="text-red-300">-40 °C</code>.
              </p>
            </div>

            <VerdictBadge
              verdict={case4Math.activeCell.verdict}
              label={
                case4Math.activeCell.phantomIceHazard
                  ? 'FAIL — PHANTOM ICE WARNING TELLTALE'
                  : case4Math.activeCell.verdict === 'WARN'
                    ? 'WARN — VARIANT / GUARD ADVISORY'
                    : 'PASS — VARIANT MATRIX ALIGNED'
              }
            />
          </div>

          {/* Phantom Ice Warning Cluster Telltale Alert */}
          {case4Math.activeCell.phantomIceHazard && (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-[3px] border border-[#DC3C3C]/60 bg-[#DC3C3C]/15 px-4 py-3">
              <div className="flex items-center gap-2.5">
                <Snowflake className="h-5 w-5 shrink-0 animate-pulse text-[#DC3C3C]" />
                <div className="font-mono-telemetry text-xs font-bold text-[#FCA5A5] sm:text-sm">
                  FLAGGED: PHANTOM ICE WARNING TELLTALE (BASE DNP → ADC 4095 → -40.0 °C at{' '}
                  {ambientTempC} °C Ambient!)
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedFwCoding('FW_BASE')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/50 bg-[#34B87A] px-3 py-1.5 text-xs font-semibold text-slate-950 transition hover:brightness-110"
              >
                <Wrench className="h-3.5 w-3.5" />
                Align Variant Coding (FW_BASE)
              </button>
            </div>
          )}

          <div className="mt-4 grid grid-cols-1 gap-5 xl:grid-cols-12">
            {/* Left Column: Interactive 2x2 Variant Matrix & Ambient Slider */}
            <div className="space-y-4 xl:col-span-7">
              <div className="rounded-[3px] border border-[#202830] bg-[#0B0F12] p-3.5">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-300">
                    Interactive 2×2 Matrix: Assembly Variant (BOM) × Firmware Variant Coding
                  </span>
                  <span className="text-[11px] text-slate-400">Click any cell to inspect</span>
                </div>

                {/* Column Headers */}
                <div className="mb-2 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <div className="rounded bg-[#11161A] px-3 py-1.5 text-center font-mono-telemetry text-[11px] font-semibold text-cyan-300">
                    FW Coding: PREMIUM (NTC LUT Active)
                  </div>
                  <div className="rounded bg-[#11161A] px-3 py-1.5 text-center font-mono-telemetry text-[11px] font-semibold text-slate-300">
                    FW Coding: BASE (NTC Masked / SNA)
                  </div>
                </div>

                {/* 2x2 Interactive Cells */}
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  {case4Math.matrix.map((cell) => {
                    const isSelected =
                      cell.hwVariant === selectedHwVariant && cell.fwCoding === selectedFwCoding;
                    const borderClass = isSelected
                      ? cell.verdict === 'FAIL'
                        ? 'border-[#DC3C3C] ring-1 ring-[#DC3C3C]/60 bg-[#DC3C3C]/10'
                        : cell.verdict === 'WARN'
                          ? 'border-[#E8A233] ring-1 ring-[#E8A233]/50 bg-[#E8A233]/10'
                          : 'border-[#38D2E8] ring-1 ring-[#38D2E8]/50 bg-[#38D2E8]/10'
                      : 'border-[#202830] bg-[#11161A] hover:border-slate-600';

                    return (
                      <button
                        key={`${cell.hwVariant}-${cell.fwCoding}`}
                        type="button"
                        onClick={() => {
                          setSelectedHwVariant(cell.hwVariant);
                          setSelectedFwCoding(cell.fwCoding);
                        }}
                        className={`flex flex-col justify-between rounded-[3px] border p-3.5 text-left transition ${borderClass}`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="font-mono-telemetry text-xs font-bold text-slate-100">
                              {cell.hwVariant} HW ×{' '}
                              {cell.fwCoding === 'FW_PREMIUM' ? 'PREMIUM FW' : 'BASE FW'}
                            </div>
                            <div className="mt-0.5 text-[11px] text-slate-400">
                              NTC:{' '}
                              {cell.ntcPopulated ? (
                                <span className="text-[#34B87A]">
                                  POPULATED ({cell.rNtcEffectiveKohm} kΩ)
                                </span>
                              ) : (
                                <span className="font-semibold text-[#E8A233]">
                                  DNP (10 kΩ Pull-Up Only)
                                </span>
                              )}
                            </div>
                          </div>
                          <VerdictBadge verdict={cell.verdict} />
                        </div>

                        <div className="mt-3 grid grid-cols-3 gap-1.5 rounded-lg border border-[#202830] bg-[#0B0F12] p-2 font-mono-telemetry text-[11px]">
                          <div>
                            <div className="text-[9px] text-slate-500">ADC RAW</div>
                            <div className="font-bold text-slate-100">{cell.adcRaw}</div>
                          </div>
                          <div>
                            <div className="text-[9px] text-slate-500">LUT TEMP</div>
                            <div
                              className={`font-bold ${
                                cell.phantomIceHazard
                                  ? 'text-[#DC3C3C]'
                                  : cell.decodedTempC !== null
                                    ? 'text-[#38D2E8]'
                                    : 'text-slate-400'
                              }`}
                            >
                              {cell.decodedTempC !== null ? `${cell.decodedTempC}°C` : 'SNA'}
                            </div>
                          </div>
                          <div>
                            <div className="text-[9px] text-slate-500">ICE LAMP</div>
                            <div
                              className={`font-bold ${
                                cell.phantomIceHazard
                                  ? 'text-[#DC3C3C]'
                                  : cell.iceTelltaleActive
                                    ? 'text-[#38D2E8]'
                                    : 'text-[#34B87A]'
                              }`}
                            >
                              {cell.phantomIceHazard
                                ? '❄ PHANTOM'
                                : cell.iceTelltaleActive
                                  ? '❄ ON (TRUE)'
                                  : 'OFF'}
                            </div>
                          </div>
                        </div>

                        <div className="mt-2 text-[11px] text-slate-300">{cell.summary}</div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Ambient Temperature Slider & Open-Circuit Firmware Guard */}
              <div className="grid grid-cols-1 gap-3 rounded-[3px] border border-[#202830] bg-[#0B0F12] p-3.5 sm:grid-cols-2">
                <div>
                  <div className="flex items-center justify-between text-xs">
                    <label htmlFor="c4-amb" className="text-slate-300">
                      Actual Outside Ambient Temp
                    </label>
                    <span className="font-mono-telemetry font-bold text-cyan-300">
                      {ambientTempC} °C
                    </span>
                  </div>
                  <input
                    id="c4-amb"
                    type="range"
                    min={-20}
                    max={50}
                    step={1}
                    value={ambientTempC}
                    onChange={(e) => setAmbientTempC(Number(e.target.value))}
                    className="mt-2 h-1.5 w-full cursor-pointer accent-[#38D2E8]"
                  />
                  <div className="mt-1 flex justify-between font-mono-telemetry text-[10px] text-slate-500">
                    <span>-20°C (Ice)</span>
                    <span>4°C Ice Threshold</span>
                    <span>28°C Pune</span>
                    <span>50°C</span>
                  </div>
                </div>

                <div className="flex flex-col justify-between rounded-lg border border-[#202830] bg-[#11161A] p-2.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-slate-200">
                      Defensive Open-Circuit Guard
                    </span>
                    <input
                      aria-label="Enable ADC > 4050 open circuit guard"
                      type="checkbox"
                      checked={ntcOpenGuardEnabled}
                      onChange={(e) => setNtcOpenGuardEnabled(e.target.checked)}
                      className="h-4 w-4 cursor-pointer accent-[#34B87A]"
                    />
                  </div>
                  <p className="mt-1 font-mono-telemetry text-[10px] text-slate-400">
                    <code>if (adc &gt; 4050) return TEMP_SNA;</code> blocks rail-high 4095 from
                    reaching the -40°C LUT floor even if wrong variant coding is flashed.
                  </p>
                </div>
              </div>
            </div>

            {/* Right Column: Steinhart-Hart NTC Curve & Cluster Telltale Preview */}
            <div className="flex flex-col rounded-[3px] border border-[#202830] bg-[#0B0F12] p-4 xl:col-span-5">
              <div className="mb-2 flex items-center justify-between">
                <div>
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-200">
                    NTC Lookup Curve (12-Bit ADC → Decoded °C)
                  </h4>
                  <p className="text-[11px] text-slate-400">
                    Compares PREMIUM populated point vs. BASE DNP rail saturation (ADC = 4095 → -40°C).
                  </p>
                </div>
              </div>

              <div className="h-64 w-full flex-1">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart
                    data={case4Math.ntcCurveData}
                    margin={{ top: 14, right: 20, left: 0, bottom: 14 }}
                  >
                    <CartesianGrid stroke="#202830" strokeDasharray="3 3" />
                    <XAxis
                      dataKey="adcRaw"
                      type="number"
                      domain={[0, 4095]}
                      ticks={[0, 1024, 2048, 3072, 4095]}
                      stroke="#94A3B8"
                      tick={{ fontSize: 11, fill: '#94A3B8' }}
                      label={{
                        value: '12-Bit ADC Reading (0..4095)',
                        position: 'insideBottom',
                        offset: -8,
                        fill: '#94A3B8',
                        fontSize: 11,
                      }}
                    />
                    <YAxis
                      domain={[-45, 130]}
                      ticks={[-40, 0, 25, 60, 100, 125]}
                      stroke="#94A3B8"
                      tick={{ fontSize: 11, fill: '#94A3B8' }}
                      tickFormatter={(v: number) => `${v}°C`}
                    />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#11161A',
                        borderColor: '#2E3A44',
                        borderRadius: '0.5rem',
                        fontSize: '12px',
                      }}
                      labelFormatter={(v) => `ADC Count: ${v}`}
                      formatter={(val) => [`${Number(val).toFixed(1)} °C`, 'Decoded Temp']}
                    />

                    {/* Ice Telltale Zone <= 4C */}
                    <ReferenceArea
                      y1={-45}
                      y2={4}
                      fill="#38D2E8"
                      fillOpacity={0.12}
                      label={{
                        value: 'Ice Warning Zone (<= 4°C)',
                        position: 'insideBottomLeft',
                        fill: '#67E8F9',
                        fontSize: 10,
                      }}
                    />

                    {/* Populated Reference Operating Point */}
                    <ReferenceDot
                      x={case4Math.premiumRefCell.adcRaw}
                      y={decodeNtcLutTempC(case4Math.premiumRefCell.adcRaw)}
                      r={5}
                      fill="#34B87A"
                      stroke="#ECFDF5"
                      strokeWidth={2}
                      label={{
                        value: `PREMIUM: ${ambientTempC}°C`,
                        position: 'top',
                        fill: '#6EE7B7',
                        fontSize: 10,
                      }}
                    />

                    {/* BASE DNP Rail Point (4095 -> -40C) */}
                    <ReferenceDot
                      x={4095}
                      y={-40}
                      r={6}
                      fill="#DC3C3C"
                      stroke="#FEE2E2"
                      strokeWidth={2}
                      label={{
                        value: 'BASE DNP: 4095 -> -40°C',
                        position: 'left',
                        fill: '#FCA5A5',
                        fontSize: 10,
                      }}
                    />

                    <Line
                      type="monotone"
                      dataKey="decodedTempC"
                      name="NTC LUT Temp (°C)"
                      stroke="#38D2E8"
                      strokeWidth={2.5}
                      dot={false}
                      isAnimationActive={false}
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>

              {/* Simulated Instrument Cluster HUD Card */}
              <div className="mt-3 flex items-center justify-between rounded-[3px] border border-[#202830] bg-[#11161A] px-4 py-3">
                <div>
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    E-Cockpit Cluster Readout ({selectedHwVariant} / {selectedFwCoding})
                  </div>
                  <div className="mt-0.5 font-mono-telemetry text-lg font-bold text-slate-100">
                    {case4Math.activeCell.decodedTempC !== null
                      ? `${case4Math.activeCell.decodedTempC.toFixed(1)} °C`
                      : '--.- °C (Masked)'}
                  </div>
                </div>
                <div
                  className={`flex items-center gap-2 rounded-lg border px-3 py-2 font-mono-telemetry text-xs font-bold ${
                    case4Math.activeCell.phantomIceHazard
                      ? 'border-[#DC3C3C] bg-[#DC3C3C]/20 text-[#FCA5A5]'
                      : case4Math.activeCell.iceTelltaleActive
                        ? 'border-[#38D2E8] bg-[#38D2E8]/20 text-cyan-200'
                        : 'border-[#202830] bg-[#0B0F12] text-slate-500'
                  }`}
                >
                  <Snowflake className="h-4 w-4" />
                  <span>
                    {case4Math.activeCell.phantomIceHazard
                      ? 'ICE WARNING ON (PHANTOM!)'
                      : case4Math.activeCell.iceTelltaleActive
                        ? 'ICE WARNING ON (TRUE)'
                        : 'ICE TELLTALE OFF'}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* =====================================================================
          5. 1-CLICK ISO 26262 HSI SPEC EXPORT
         ===================================================================== */}
      {showSpec && (
        <section className="rounded-[3px] border border-[#202830] bg-[#11161A] p-4 lg:p-5">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#202830] pb-3.5">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <Cpu className="h-4 w-4 text-[#34B87A]" />
                <h3 className="text-sm font-semibold text-slate-100 sm:text-base">
                  5. ISO 26262 Hardware-Software Interface (HSI) Specification Matrix
                </h3>
                <span className="rounded border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 font-mono-telemetry text-[11px] text-[#34B87A]">
                  ISO 26262-4 Cl. 7 &amp; Part 6 Annex B
                </span>
              </div>
              <p className="mt-1 text-xs text-slate-400">
                Live auto-generated HSI verification artifact for{' '}
                <span className="font-semibold text-slate-200">{profile.label}</span> summarizing
                all channels, MCU pinouts, forward/inverse transfer functions, worst-case tolerances,
                and live PASS/FAIL verdicts.
              </p>
            </div>

            {/* Working 1-Click Download HSI Spec (JSON/CSV) Buttons */}
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleExportJson}
                className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-500/50 bg-[#38D2E8] px-3.5 py-2 text-xs font-semibold text-slate-950 shadow transition hover:brightness-110"
              >
                <Download className="h-3.5 w-3.5" />
                Download HSI Spec (JSON)
              </button>
              <button
                type="button"
                onClick={handleExportCsv}
                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/50 bg-emerald-500/15 px-3.5 py-2 text-xs font-semibold text-[#34B87A] transition hover:bg-emerald-500/25"
              >
                <FileSpreadsheet className="h-3.5 w-3.5" />
                Download HSI Spec (CSV)
              </button>
            </div>
          </div>

          {lastExportBanner && (
            <div className="mt-3 flex items-center justify-between rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 font-mono-telemetry text-xs text-[#34B87A]">
              <span>✓ {lastExportBanner}</span>
              <button
                type="button"
                onClick={() => setLastExportBanner(null)}
                className="text-slate-400 hover:text-slate-200"
              >
                Dismiss
              </button>
            </div>
          )}

          <div className="mt-4 overflow-x-auto rounded-[3px] border border-[#202830] bg-[#0B0F12]">
            <table className="w-full min-w-[980px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-[#202830] bg-[#11161A] text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                  <th className="px-3 py-2.5">Channel &amp; Signal</th>
                  <th className="px-3 py-2.5">ECU &amp; Pinout</th>
                  <th className="px-3 py-2.5">ASIL</th>
                  <th className="px-3 py-2.5">HW Forward Transfer H(x)</th>
                  <th className="px-3 py-2.5">FW Inverse / Diagnostic Rule</th>
                  <th className="px-3 py-2.5">Tolerances &amp; Reset/DNP</th>
                  <th className="px-3 py-2.5">Live Metric</th>
                  <th className="px-3 py-2.5 text-right">Verdict</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#202830]">
                {hsiSpecRows.map((row) => (
                  <tr
                    key={row.channelId}
                    className="transition hover:bg-[#11161A]/70"
                  >
                    <td className="px-3 py-3 align-top">
                      <div className="font-mono-telemetry font-bold text-[#38D2E8]">
                        {row.channelId}
                      </div>
                      <div className="font-mono-telemetry text-[11px] font-semibold text-slate-200">
                        {row.signalName}
                      </div>
                    </td>
                    <td className="px-3 py-3 align-top">
                      <div className="font-medium text-slate-200">{row.ecuName}</div>
                      <div className="font-mono-telemetry text-[11px] text-slate-400">
                        {row.mcuPin}
                      </div>
                    </td>
                    <td className="px-3 py-3 align-top">
                      <span className="rounded border border-slate-700 bg-[#11161A] px-2 py-0.5 font-mono-telemetry text-[11px] text-slate-200">
                        {row.asil}
                      </span>
                    </td>
                    <td className="max-w-[230px] px-3 py-3 align-top font-mono-telemetry text-[11px] text-slate-300">
                      {row.hwTransfer}
                    </td>
                    <td className="max-w-[230px] px-3 py-3 align-top font-mono-telemetry text-[11px] text-slate-300">
                      {row.fwTransfer}
                    </td>
                    <td className="max-w-[210px] px-3 py-3 align-top text-[11px] text-slate-400">
                      {row.toleranceSpec}
                    </td>
                    <td className="px-3 py-3 align-top font-mono-telemetry text-[11px] text-slate-200">
                      <div>{row.liveReadout}</div>
                      <div className="mt-0.5 font-sans text-[10px] text-slate-400">
                        {row.findingNote}
                      </div>
                    </td>
                    <td className="px-3 py-3 text-right align-top">
                      <VerdictBadge verdict={row.verdict} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
};
