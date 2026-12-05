export interface TelemetryPacket {
  ax: number;
  ay: number;
  az: number;
  pitch: number;
  roll: number;
  vib: number;
  vbat: number;
  ts: number;
}

export type VehicleProfileId =
  | 'tata-suv'
  | 'agri-tractor'
  | 'cv-truck'
  | 'ev-3wheeler';

export type AsilLevel = 'QM' | 'ASIL-A' | 'ASIL-B' | 'ASIL-C' | 'ASIL-D';

export type EcuName =
  | 'Edge-AI IR DMS'
  | 'Android/Linux E-Cockpit'
  | 'Central Gateway/BCM'
  | 'AIS-140/184 Telematics'
  | 'Vehicle Angle/IMU Sensor'
  | 'Fuel Sender';

export interface EcuConfig {
  id: string;
  name: EcuName;
  active: boolean;
  canId: string;
  asil: AsilLevel;
  firmwareVersion: string;
  branch: SoftwareBranchId;
  hsiAdcChannel?: string;
}

export interface VoltageRailSpec {
  nominalV: number;
  operatingMinV: number;
  operatingMaxV: number;
  crankDipV: number;
  logicRailV: number;
  adcRefV: number;
  isoStandard: string;
}

export interface VehicleProfile {
  id: VehicleProfileId;
  label: string;
  shortName: string;
  architecture: string;
  oemTier: string;
  hilRigPort: string;
  voltageRail: VoltageRailSpec;
  ecus: EcuConfig[];
  baselineValidationHours: number;
  xilAcceleratedHours: number;
}

export type SoftwareBranchId =
  | 'adas'
  | 'digital-cockpit'
  | 'power-sensors'
  | 'connectivity';

export interface SoftwareModuleNode {
  id: string;
  name: string;
  version: string;
  asil: AsilLevel;
  targetEcus: EcuName[];
  sha256Prefix: string;
}

export interface SoftwareBranch {
  id: SoftwareBranchId;
  name: string;
  ownerTeam: string;
  repoPath: string;
  modules: SoftwareModuleNode[];
}

export type WorkbenchTabId =
  | 'digital-twin-hil'
  | 'hsi-sentinel'
  | 'vartrace-dna'
  | 'safety-gates-roi';

export type HilHardwareStatus = 'ONLINE_STREAMING' | 'SIMULATED_SIL' | 'FAULT_LOCKOUT';

export const VEHICLE_PROFILES: VehicleProfile[] = [
  {
    id: 'tata-suv',
    label: 'Tata SUV (12V Premium)',
    shortName: 'Tata SUV 12V',
    architecture: '12V Zonal CAN-FD + Automotive Ethernet',
    oemTier: 'Passenger UV • Flagship ADAS + Cockpit',
    hilRigPort: 'HIL-PUNE-RIG-01 (COM4 @ 115200)',
    voltageRail: {
      nominalV: 12.6,
      operatingMinV: 9.0,
      operatingMaxV: 16.0,
      crankDipV: 6.2,
      logicRailV: 3.3,
      adcRefV: 3.3,
      isoStandard: 'ISO 16750-2 (12V)',
    },
    ecus: [
      {
        id: 'ecu-dms',
        name: 'Edge-AI IR DMS',
        active: true,
        canId: '0x2A1',
        asil: 'ASIL-B',
        firmwareVersion: 'v4.8.2-dms',
        branch: 'adas',
        hsiAdcChannel: 'ADC1_CH4 (IR-LED Temp)',
      },
      {
        id: 'ecu-cockpit',
        name: 'Android/Linux E-Cockpit',
        active: true,
        canId: '0x310',
        asil: 'ASIL-A',
        firmwareVersion: 'v12.1.0-cockpit',
        branch: 'digital-cockpit',
      },
      {
        id: 'ecu-bcm',
        name: 'Central Gateway/BCM',
        active: true,
        canId: '0x100',
        asil: 'ASIL-B',
        firmwareVersion: 'v7.4.1-gw',
        branch: 'power-sensors',
        hsiAdcChannel: 'ADC2_CH0 (VBAT_SENSE)',
      },
      {
        id: 'ecu-telematics',
        name: 'AIS-140/184 Telematics',
        active: true,
        canId: '0x4F0',
        asil: 'QM',
        firmwareVersion: 'v3.2.5-tcu',
        branch: 'connectivity',
      },
      {
        id: 'ecu-imu',
        name: 'Vehicle Angle/IMU Sensor',
        active: true,
        canId: '0x185',
        asil: 'ASIL-B',
        firmwareVersion: 'v2.9.0-imu',
        branch: 'adas',
        hsiAdcChannel: 'I2C1_MPU6050 / SPI2',
      },
      {
        id: 'ecu-fuel',
        name: 'Fuel Sender',
        active: true,
        canId: '0x220',
        asil: 'QM',
        firmwareVersion: 'v1.6.3-fuel',
        branch: 'power-sensors',
        hsiAdcChannel: 'ADC1_CH7 (10-180 Ohm)',
      },
    ],
    baselineValidationHours: 420,
    xilAcceleratedHours: 68,
  },
  {
    id: 'agri-tractor',
    label: 'Agri Tractor (Off-Road Rugged)',
    shortName: 'Agri Tractor',
    architecture: '12V/24V Dual-Battery Rugged J1939 CAN',
    oemTier: 'Off-Highway • High-Vibration Rollover & Implement Control',
    hilRigPort: 'HIL-PUNE-RIG-02 (COM5 @ 115200)',
    voltageRail: {
      nominalV: 13.8,
      operatingMinV: 8.5,
      operatingMaxV: 18.0,
      crankDipV: 5.8,
      logicRailV: 5.0,
      adcRefV: 3.3,
      isoStandard: 'ISO 16750-2 + IP69K Thermal',
    },
    ecus: [
      {
        id: 'ecu-dms',
        name: 'Edge-AI IR DMS',
        active: false,
        canId: '0x2A1',
        asil: 'QM',
        firmwareVersion: 'DNP',
        branch: 'adas',
      },
      {
        id: 'ecu-cockpit',
        name: 'Android/Linux E-Cockpit',
        active: true,
        canId: '0x312',
        asil: 'QM',
        firmwareVersion: 'v9.4.0-rugged',
        branch: 'digital-cockpit',
      },
      {
        id: 'ecu-bcm',
        name: 'Central Gateway/BCM',
        active: true,
        canId: '0x104',
        asil: 'ASIL-A',
        firmwareVersion: 'v6.1.8-gw',
        branch: 'power-sensors',
        hsiAdcChannel: 'ADC2_CH0 (VBAT_SENSE)',
      },
      {
        id: 'ecu-telematics',
        name: 'AIS-140/184 Telematics',
        active: true,
        canId: '0x4F2',
        asil: 'QM',
        firmwareVersion: 'v3.2.5-tcu',
        branch: 'connectivity',
      },
      {
        id: 'ecu-imu',
        name: 'Vehicle Angle/IMU Sensor',
        active: true,
        canId: '0x188',
        asil: 'ASIL-C',
        firmwareVersion: 'v3.1.2-tilt',
        branch: 'adas',
        hsiAdcChannel: 'I2C1_MPU6050 (Rollover)',
      },
      {
        id: 'ecu-fuel',
        name: 'Fuel Sender',
        active: true,
        canId: '0x224',
        asil: 'QM',
        firmwareVersion: 'v1.7.0-slosh',
        branch: 'power-sensors',
        hsiAdcChannel: 'ADC1_CH7 (240-33 Ohm)',
      },
    ],
    baselineValidationHours: 310,
    xilAcceleratedHours: 52,
  },
  {
    id: 'cv-truck',
    label: 'CV Truck (24V AIS-184)',
    shortName: 'CV Truck 24V',
    architecture: '24V Heavy Commercial J1939 + AIS-184 DMS',
    oemTier: 'Heavy CV • Mandatory AIS-184 Drowsiness & Telematics',
    hilRigPort: 'HIL-PUNE-RIG-03 (COM6 @ 115200)',
    voltageRail: {
      nominalV: 24.4,
      operatingMinV: 16.0,
      operatingMaxV: 32.0,
      crankDipV: 11.5,
      logicRailV: 3.3,
      adcRefV: 3.3,
      isoStandard: 'ISO 16750-2 (24V) + AIS-184',
    },
    ecus: [
      {
        id: 'ecu-dms',
        name: 'Edge-AI IR DMS',
        active: true,
        canId: '0x2A5',
        asil: 'ASIL-B',
        firmwareVersion: 'v4.9.0-ais184',
        branch: 'adas',
        hsiAdcChannel: 'ADC1_CH4 (IR-LED Temp)',
      },
      {
        id: 'ecu-cockpit',
        name: 'Android/Linux E-Cockpit',
        active: true,
        canId: '0x318',
        asil: 'ASIL-A',
        firmwareVersion: 'v11.2.4-cv',
        branch: 'digital-cockpit',
      },
      {
        id: 'ecu-bcm',
        name: 'Central Gateway/BCM',
        active: true,
        canId: '0x108',
        asil: 'ASIL-B',
        firmwareVersion: 'v7.5.0-gw24',
        branch: 'power-sensors',
        hsiAdcChannel: 'ADC2_CH0 (24V_DIV)',
      },
      {
        id: 'ecu-telematics',
        name: 'AIS-140/184 Telematics',
        active: true,
        canId: '0x4F8',
        asil: 'ASIL-A',
        firmwareVersion: 'v4.0.1-ais140',
        branch: 'connectivity',
      },
      {
        id: 'ecu-imu',
        name: 'Vehicle Angle/IMU Sensor',
        active: true,
        canId: '0x18C',
        asil: 'ASIL-B',
        firmwareVersion: 'v2.9.4-imu',
        branch: 'adas',
        hsiAdcChannel: 'I2C1_MPU6050 / CAN',
      },
      {
        id: 'ecu-fuel',
        name: 'Fuel Sender',
        active: true,
        canId: '0x228',
        asil: 'QM',
        firmwareVersion: 'v1.8.1-dual',
        branch: 'power-sensors',
        hsiAdcChannel: 'ADC1_CH7 (Dual-Tank)',
      },
    ],
    baselineValidationHours: 480,
    xilAcceleratedHours: 74,
  },
  {
    id: 'ev-3wheeler',
    label: 'EV 3-Wheeler (Base DNP)',
    shortName: 'EV 3W Base',
    architecture: '12V Aux / 48V Traction CAN 2.0B (Cost-Optimized)',
    oemTier: 'Last-Mile EV • Base Cluster & Telematics (DMS DNP)',
    hilRigPort: 'HIL-PUNE-RIG-04 (COM7 @ 115200)',
    voltageRail: {
      nominalV: 12.2,
      operatingMinV: 9.5,
      operatingMaxV: 14.8,
      crankDipV: 8.8,
      logicRailV: 3.3,
      adcRefV: 3.3,
      isoStandard: 'AIS-156 + LV-124 Aux',
    },
    ecus: [
      {
        id: 'ecu-dms',
        name: 'Edge-AI IR DMS',
        active: false,
        canId: '0x2A1',
        asil: 'QM',
        firmwareVersion: 'DNP',
        branch: 'adas',
      },
      {
        id: 'ecu-cockpit',
        name: 'Android/Linux E-Cockpit',
        active: true,
        canId: '0x320',
        asil: 'QM',
        firmwareVersion: 'v8.0.2-lite',
        branch: 'digital-cockpit',
      },
      {
        id: 'ecu-bcm',
        name: 'Central Gateway/BCM',
        active: true,
        canId: '0x110',
        asil: 'ASIL-A',
        firmwareVersion: 'v5.3.0-ev',
        branch: 'power-sensors',
        hsiAdcChannel: 'ADC2_CH0 (AUX_12V)',
      },
      {
        id: 'ecu-telematics',
        name: 'AIS-140/184 Telematics',
        active: true,
        canId: '0x4FA',
        asil: 'QM',
        firmwareVersion: 'v3.2.5-tcu',
        branch: 'connectivity',
      },
      {
        id: 'ecu-imu',
        name: 'Vehicle Angle/IMU Sensor',
        active: false,
        canId: '0x185',
        asil: 'QM',
        firmwareVersion: 'DNP',
        branch: 'adas',
      },
      {
        id: 'ecu-fuel',
        name: 'Fuel Sender',
        active: false,
        canId: '0x220',
        asil: 'QM',
        firmwareVersion: 'DNP (SoC BMS)',
        branch: 'power-sensors',
      },
    ],
    baselineValidationHours: 210,
    xilAcceleratedHours: 36,
  },
];

export const SOFTWARE_BRANCH_TREE: SoftwareBranch[] = [
  {
    id: 'adas',
    name: 'ADAS',
    ownerTeam: 'Pune Vision & Sensor Fusion Team',
    repoPath: 'accolade/adas-stack/main',
    modules: [
      {
        id: 'mod-dms-infer',
        name: 'DMS Gaze & Drowsiness NPU Kernel',
        version: 'v4.9.0',
        asil: 'ASIL-B',
        targetEcus: ['Edge-AI IR DMS'],
        sha256Prefix: '9f84c2a1',
      },
      {
        id: 'mod-imu-kalman',
        name: '6-DOF Tilt & Rollover Kalman Filter',
        version: 'v3.1.2',
        asil: 'ASIL-C',
        targetEcus: ['Vehicle Angle/IMU Sensor'],
        sha256Prefix: '3d71e09b',
      },
    ],
  },
  {
    id: 'digital-cockpit',
    name: 'Digital Cockpit',
    ownerTeam: 'HMI & Cluster Graphics Team',
    repoPath: 'accolade/cockpit-os/release-12',
    modules: [
      {
        id: 'mod-cluster-rt',
        name: 'Tell-Tale & Speedo Render Daemon',
        version: 'v12.1.0',
        asil: 'ASIL-A',
        targetEcus: ['Android/Linux E-Cockpit'],
        sha256Prefix: '7c20b4f8',
      },
      {
        id: 'mod-dms-overlay',
        name: 'ADAS Warning Chime & HUD Bridge',
        version: 'v4.2.1',
        asil: 'ASIL-A',
        targetEcus: ['Android/Linux E-Cockpit', 'Edge-AI IR DMS'],
        sha256Prefix: '5a19d3e2',
      },
    ],
  },
  {
    id: 'power-sensors',
    name: 'Power & Sensors',
    ownerTeam: 'HSI & Low-Level BSW Team',
    repoPath: 'accolade/bsw-hsi/autosar-lite',
    modules: [
      {
        id: 'mod-adc-vbat',
        name: 'VBAT Divider & Crank-Dip Supervisor',
        version: 'v7.5.0',
        asil: 'ASIL-B',
        targetEcus: ['Central Gateway/BCM'],
        sha256Prefix: 'e14b88c0',
      },
      {
        id: 'mod-fuel-lut',
        name: 'Resistive Fuel Sender Slosh Damping LUT',
        version: 'v1.8.1',
        asil: 'QM',
        targetEcus: ['Fuel Sender', 'Central Gateway/BCM'],
        sha256Prefix: '0b62f7a4',
      },
    ],
  },
  {
    id: 'connectivity',
    name: 'Connectivity',
    ownerTeam: 'Telematics & V2X Cloud Team',
    repoPath: 'accolade/ais-telematics/v4',
    modules: [
      {
        id: 'mod-ais140-pkt',
        name: 'AIS-140 / AIS-184 Emergency & MQTT Packager',
        version: 'v4.0.1',
        asil: 'ASIL-A',
        targetEcus: ['AIS-140/184 Telematics'],
        sha256Prefix: '8c94a11d',
      },
      {
        id: 'mod-can-secoc',
        name: 'Central Gateway SecOC & UDS Bootloader',
        version: 'v7.4.1',
        asil: 'ASIL-B',
        targetEcus: ['Central Gateway/BCM', 'AIS-140/184 Telematics'],
        sha256Prefix: '2f05c9e7',
      },
    ],
  },
];

export const DEFAULT_TELEMETRY_PACKET: TelemetryPacket = {
  ax: 0.012,
  ay: -0.008,
  az: 0.998,
  pitch: 0.69,
  roll: -0.46,
  vib: 0.014,
  vbat: 12.62,
  ts: 0,
};
