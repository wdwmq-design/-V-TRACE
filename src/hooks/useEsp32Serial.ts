import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import type { TelemetryPacket } from '../data/accoladeData';

/* ========================================================================== */
/*  Web Serial API Minimal DOM Typings                                        */
/* ========================================================================== */

interface SerialPortOpenOptions {
  baudRate: number;
  bufferSize?: number;
  dataBits?: 7 | 8;
  stopBits?: 1 | 2;
  parity?: 'none' | 'even' | 'odd';
  flowControl?: 'none' | 'hardware';
}

interface WebSerialPort extends EventTarget {
  open(options: SerialPortOpenOptions): Promise<void>;
  close(): Promise<void>;
  readonly readable: ReadableStream<Uint8Array> | null;
}

interface WebSerial extends EventTarget {
  requestPort(options?: {
    filters?: { usbVendorId?: number; usbProductId?: number }[];
  }): Promise<WebSerialPort>;
}

const getNavigatorSerial = (): WebSerial | undefined => {
  if (typeof navigator === 'undefined') return undefined;
  return (navigator as Navigator & { serial?: WebSerial }).serial;
};

/* ========================================================================== */
/*  Public Hook & Shared Context Types                                        */
/* ========================================================================== */

export type Esp32ConnectionState =
  | 'disconnected'
  | 'connecting'
  | 'connected'
  | 'error';

export interface ParsedEsp32Line {
  packet: TelemetryPacket;
  explicitImu: boolean | null;
  allZeroAccel: boolean;
}

export interface Esp32SerialState {
  supported: boolean;
  status: Esp32ConnectionState;
  isReceiving: boolean;
  isLive: boolean;
  packetsReceived: number;
  hz: number;
  imuStatus: boolean | null;
  lastRawJson: string;
  latestPacket: TelemetryPacket | null;
  statusMessage: string | null;
  connect: () => Promise<boolean>;
  disconnect: () => Promise<void>;
}

export interface HilStatusContextValue {
  esp32: Esp32SerialState;
  simMode: boolean;
  setSimMode: React.Dispatch<React.SetStateAction<boolean>>;
}

export const HilStatusContext = createContext<HilStatusContextValue | null>(null);

export const useHilStatus = (): HilStatusContextValue | null =>
  useContext(HilStatusContext);

/* ========================================================================== */
/*  Resilient ESP32 JSON Telemetry Parser                                     */
/* ========================================================================== */

const toFiniteNumber = (val: unknown): number | undefined => {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string' && val.trim() !== '') {
    const parsed = Number(val);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
};

const toOptionalBoolean = (val: unknown): boolean | null => {
  if (typeof val === 'boolean') return val;
  if (val === 1 || val === '1' || val === 'true') return true;
  if (val === 0 || val === '0' || val === 'false') return false;
  return null;
};

const TELEMETRY_MARKER_KEYS = [
  'pitch',
  'roll',
  'vib',
  'ax',
  'ay',
  'az',
  'vbat',
  'imu',
  'imuOk',
  'mpu',
] as const;

/**
 * Extracts and validates an ESP32 JSON telemetry packet from a complete serial line.
 * Non-JSON boot logs (e.g. `ets Jul 29 2019...`, `rst:0x1...`) return `null` cleanly.
 */
const parseEsp32TelemetryLine = (
  rawLine: string,
  fallbackVbat: number,
  prevMagRef: { current: number },
): { parsed: ParsedEsp32Line; cleanJson: string } | null => {
  const trimmed = rawLine.trim();
  if (!trimmed) return null;

  // Locate JSON object boundaries so boot prefixes on reset lines never crash parsing
  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace === -1 || lastBrace <= firstBrace) {
    return null;
  }

  const candidate = trimmed.slice(firstBrace, lastBrace + 1);
  let obj: unknown;
  try {
    obj = JSON.parse(candidate);
  } catch {
    return null;
  }

  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    return null;
  }

  const record = obj as Record<string, unknown>;
  const hasTelemetryField = TELEMETRY_MARKER_KEYS.some((k) => k in record);
  if (!hasTelemetryField) {
    return null;
  }

  const rawAx = toFiniteNumber(record.ax) ?? toFiniteNumber(record.accelX);
  const rawAy = toFiniteNumber(record.ay) ?? toFiniteNumber(record.accelY);
  const rawAz = toFiniteNumber(record.az) ?? toFiniteNumber(record.accelZ);
  const rawPitch = toFiniteNumber(record.pitch);
  const rawRoll = toFiniteNumber(record.roll);
  const rawVib =
    toFiniteNumber(record.vib) ??
    toFiniteNumber(record.vibration) ??
    toFiniteNumber(record.shake);
  const rawVbat = toFiniteNumber(record.vbat);
  const rawTs = toFiniteNumber(record.ts) ?? Date.now();

  const explicitImu =
    toOptionalBoolean(record.imu) ??
    toOptionalBoolean(record.imuOk) ??
    toOptionalBoolean(record.mpu);

  // Derive missing orientation or acceleration components if firmware sends a subset
  let ax = rawAx ?? 0;
  let ay = rawAy ?? 0;
  let az = rawAz ?? (explicitImu === false ? 0 : 1);

  if (
    rawAx === undefined &&
    rawAy === undefined &&
    rawAz === undefined &&
    (rawPitch !== undefined || rawRoll !== undefined)
  ) {
    const pRad = ((rawPitch ?? 0) * Math.PI) / 180;
    const rRad = ((rawRoll ?? 0) * Math.PI) / 180;
    ax = Number((-Math.sin(pRad)).toFixed(3));
    ay = Number((Math.sin(rRad) * Math.cos(pRad)).toFixed(3));
    az = Number((Math.cos(rRad) * Math.cos(pRad)).toFixed(3));
  }

  const pitch =
    rawPitch ??
    Number(((Math.atan2(-ax, Math.hypot(ay, az)) * 180) / Math.PI).toFixed(2));
  const roll =
    rawRoll ?? Number(((Math.atan2(ay, az) * 180) / Math.PI).toFixed(2));

  const accelMag = Math.hypot(ax, ay, az);
  const computedVib = Math.abs(accelMag - prevMagRef.current);
  prevMagRef.current = accelMag;

  const vib = rawVib ?? Number(computedVib.toFixed(3));
  const vbat = rawVbat ?? fallbackVbat;
  const allZeroAccel =
    ax === 0 && ay === 0 && az === 0 && pitch === 0 && roll === 0;

  return {
    cleanJson: candidate,
    parsed: {
      packet: {
        ax,
        ay,
        az,
        pitch,
        roll,
        vib,
        vbat,
        ts: rawTs,
      },
      explicitImu,
      allZeroAccel,
    },
  };
};

/* ========================================================================== */
/*  Recoverable Serial Stream Error Detection                                 */
/* ========================================================================== */

const isRecoverableSerialError = (err: unknown): boolean => {
  const name = (err as DOMException | undefined)?.name ?? '';
  return (
    name === 'BufferOverrunError' ||
    name === 'FramingError' ||
    name === 'BreakError' ||
    name === 'ParityError'
  );
};

/* ========================================================================== */
/*  Dedicated ESP32 + IMU Web Serial Hook                                     */
/* ========================================================================== */

export interface UseEsp32SerialOptions {
  nominalV: number;
  onConnected?: () => void;
}

export function useEsp32Serial({
  nominalV,
  onConnected,
}: UseEsp32SerialOptions): Esp32SerialState {
  const supported =
    typeof navigator !== 'undefined' && 'serial' in navigator;

  const [status, setStatus] = useState<Esp32ConnectionState>('disconnected');
  const [isReceiving, setIsReceiving] = useState(false);
  const [packetsReceived, setPacketsReceived] = useState(0);
  const [hz, setHz] = useState(0);
  const [imuStatus, setImuStatus] = useState<boolean | null>(null);
  const [lastRawJson, setLastRawJson] = useState('');
  const [latestPacket, setLatestPacket] = useState<TelemetryPacket | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const nominalVRef = useRef(nominalV);
  const onConnectedRef = useRef(onConnected);
  useEffect(() => {
    nominalVRef.current = nominalV;
    onConnectedRef.current = onConnected;
  });

  // Stream & port lifecycle refs
  const portRef = useRef<WebSerialPort | null>(null);
  const readerRef = useRef<ReadableStreamDefaultReader<string> | null>(null);
  const readableClosedRef = useRef<Promise<void> | null>(null);
  const readLoopPromiseRef = useRef<Promise<void> | null>(null);
  const closingPromiseRef = useRef<Promise<void> | null>(null);
  const keepReadingRef = useRef(false);
  const mountedRef = useRef(true);

  // High-rate telemetry accumulation refs (flushed smoothly to UI)
  const packetCountRef = useRef(0);
  const packetTimestampsRef = useRef<number[]>([]);
  const lastPacketAtRef = useRef(0);
  const latestPacketRef = useRef<TelemetryPacket | null>(null);
  const lastRawJsonRef = useRef('');
  const imuStatusRef = useRef<boolean | null>(null);
  const zeroStreakRef = useRef(0);
  const prevMagRef = useRef(1.0);
  const dirtyRef = useRef(false);

  const computeRollingHz = useCallback((now: number): number => {
    const cutoff = now - 1000;
    const timestamps = packetTimestampsRef.current;
    while (timestamps.length > 0 && timestamps[0] < cutoff) {
      timestamps.shift();
    }
    return timestamps.length;
  }, []);

  const flushUiState = useCallback(() => {
    if (!mountedRef.current) return;
    const now = performance.now();
    const fresh =
      lastPacketAtRef.current > 0 && now - lastPacketAtRef.current < 2000;
    const currentHz = fresh ? computeRollingHz(now) : 0;

    setPacketsReceived(packetCountRef.current);
    setHz(currentHz);
    setIsReceiving(fresh);
    setImuStatus(imuStatusRef.current);
    setLastRawJson(lastRawJsonRef.current);
    if (latestPacketRef.current) {
      setLatestPacket(latestPacketRef.current);
    }
    dirtyRef.current = false;
  }, [computeRollingHz]);

  /**
   * Safely cancels active reader, awaits TextDecoderStream pipe closure,
   * awaits read-loop exit, and closes the physical SerialPort without lock errors.
   */
  const closeActivePort = useCallback(async () => {
    if (closingPromiseRef.current) {
      await closingPromiseRef.current;
      return;
    }

    const performClose = async () => {
      keepReadingRef.current = false;

      const activeReader = readerRef.current;
      readerRef.current = null;
      if (activeReader) {
        try {
          await activeReader.cancel();
        } catch {
          // Ignore cancel error if stream already closed
        }
      }

      const closedPipe = readableClosedRef.current;
      readableClosedRef.current = null;
      if (closedPipe) {
        try {
          await closedPipe;
        } catch {
          // Expected rejection when reader.cancel() aborts pipeTo
        }
      }

      const loopPromise = readLoopPromiseRef.current;
      readLoopPromiseRef.current = null;
      if (loopPromise) {
        try {
          await loopPromise;
        } catch {
          // Ignore loop exit error
        }
      }

      const activePort = portRef.current;
      portRef.current = null;
      if (activePort) {
        try {
          await activePort.close();
        } catch {
          // Port may already be closed if physically unplugged
        }
      }
    };

    const task = performClose();
    closingPromiseRef.current = task;
    try {
      await task;
    } finally {
      closingPromiseRef.current = null;
    }
  }, []);

  const startReadLoop = useCallback(
    (port: WebSerialPort): Promise<void> => {
      const run = async () => {
        let lineBuffer = '';

        while (keepReadingRef.current && port.readable) {
          const textDecoder = new TextDecoderStream();
          const readableStreamClosed = port.readable.pipeTo(
            textDecoder.writable as WritableStream<Uint8Array>,
          );
          // Prevent unhandled promise rejection when reader.cancel() aborts pipeTo
          readableStreamClosed.catch(() => undefined);
          readableClosedRef.current = readableStreamClosed;

          const reader = textDecoder.readable.getReader();
          readerRef.current = reader;

          let recoverStream = false;

          try {
            for (;;) {
              const { value, done } = await reader.read();
              if (done || !keepReadingRef.current) break;
              if (!value) continue;

              lineBuffer += value;
              // Guard against unbounded memory if device streams raw bytes without newlines
              if (lineBuffer.length > 16384) {
                const lastNl = lineBuffer.lastIndexOf('\n');
                lineBuffer = lastNl >= 0 ? lineBuffer.slice(lastNl + 1) : '';
              }

              const lines = lineBuffer.split(/\r?\n/);
              lineBuffer = lines.pop() ?? '';

              for (const line of lines) {
                const result = parseEsp32TelemetryLine(
                  line,
                  nominalVRef.current,
                  prevMagRef,
                );
                if (!result) {
                  // Gracefully ignore non-JSON ESP32 boot/log lines
                  continue;
                }

                const now = performance.now();
                packetCountRef.current += 1;
                lastPacketAtRef.current = now;
                packetTimestampsRef.current.push(now);
                latestPacketRef.current = result.parsed.packet;
                lastRawJsonRef.current = result.cleanJson;

                if (result.parsed.explicitImu !== null) {
                  zeroStreakRef.current = 0;
                  imuStatusRef.current = result.parsed.explicitImu;
                } else if (result.parsed.allZeroAccel) {
                  zeroStreakRef.current += 1;
                  if (zeroStreakRef.current >= 4) {
                    imuStatusRef.current = false;
                  }
                } else {
                  zeroStreakRef.current = 0;
                  imuStatusRef.current = true;
                }

                dirtyRef.current = true;
                // Immediately flush the very first packet so UI reacts in <50ms
                if (packetCountRef.current === 1) {
                  flushUiState();
                }
              }
            }
          } catch (err) {
            if (!keepReadingRef.current) {
              break;
            }
            if (isRecoverableSerialError(err) && port.readable) {
              // ESP32 boot ROM 74880-baud burst or brief framing glitch: reset line buffer & re-pipe
              lineBuffer = '';
              recoverStream = true;
            } else {
              if (mountedRef.current) {
                const msg =
                  (err as Error | undefined)?.message ?? String(err);
                setStatus('disconnected');
                setIsReceiving(false);
                setHz(0);
                setStatusMessage(`ESP32 connection lost: ${msg}`);
              }
              break;
            }
          } finally {
            try {
              reader.releaseLock();
            } catch {
              // Already unlocked
            }
            if (readerRef.current === reader) {
              readerRef.current = null;
            }
            try {
              await readableStreamClosed;
            } catch {
              // Ignore stream abort
            }
            if (readableClosedRef.current === readableStreamClosed) {
              readableClosedRef.current = null;
            }
          }

          if (recoverStream && keepReadingRef.current) {
            await new Promise<void>((resolve) => {
              window.setTimeout(resolve, 25);
            });
          }
        }

        // If loop exited unexpectedly (not via explicit disconnect()), ensure port is closed cleanly
        if (keepReadingRef.current) {
          keepReadingRef.current = false;
          const activePort = portRef.current;
          portRef.current = null;
          if (activePort) {
            try {
              await activePort.close();
            } catch {
              // Ignore
            }
          }
          if (mountedRef.current) {
            setStatus((prev) => (prev === 'error' ? prev : 'disconnected'));
            setIsReceiving(false);
            setHz(0);
          }
        }
      };

      const promise = run();
      readLoopPromiseRef.current = promise;
      return promise;
    },
    [flushUiState],
  );

  const connect = useCallback(async (): Promise<boolean> => {
    const serial = getNavigatorSerial();
    if (!serial) {
      setStatus('error');
      setStatusMessage(
        'Web Serial API requires Google Chrome or Microsoft Edge on localhost/HTTPS.',
      );
      return false;
    }

    // Ensure any previous session is completely torn down before opening a port
    await closeActivePort();

    try {
      setStatus('connecting');
      setStatusMessage('Select your ESP32 USB-UART COM port…');

      const port = await serial.requestPort();

      try {
        await port.open({ baudRate: 115200, bufferSize: 4096 });
      } catch (openErr) {
        const domErr = openErr as DOMException | undefined;
        if (domErr?.name === 'InvalidStateError') {
          // Recover cleanly if browser still considered port open
          await port.close().catch(() => undefined);
          await port.open({ baudRate: 115200, bufferSize: 4096 });
        } else {
          throw openErr;
        }
      }

      // Reset session diagnostics
      portRef.current = port;
      keepReadingRef.current = true;
      packetCountRef.current = 0;
      packetTimestampsRef.current = [];
      lastPacketAtRef.current = 0;
      latestPacketRef.current = null;
      lastRawJsonRef.current = '';
      imuStatusRef.current = null;
      zeroStreakRef.current = 0;
      prevMagRef.current = 1.0;
      dirtyRef.current = false;

      setPacketsReceived(0);
      setHz(0);
      setIsReceiving(false);
      setImuStatus(null);
      setLastRawJson('');
      setStatus('connected');
      setStatusMessage(
        'Connected @ 115200 baud (buffer 4096 B) — streaming ESP32 telemetry.',
      );

      // Automatically turn OFF Simulated Hardware Mode so real ESP32 takes full control
      onConnectedRef.current?.();

      void startReadLoop(port);
      return true;
    } catch (err) {
      const domErr = err as DOMException | undefined;
      if (domErr?.name === 'NotFoundError' || domErr?.name === 'AbortError') {
        setStatus('disconnected');
        setStatusMessage('Port selection cancelled.');
        return false;
      }
      setStatus('error');
      setStatusMessage(
        `Unable to open ESP32 serial port: ${domErr?.message ?? String(err)}`,
      );
      return false;
    }
  }, [closeActivePort, startReadLoop]);

  const disconnect = useCallback(async (): Promise<void> => {
    await closeActivePort();
    if (!mountedRef.current) return;
    setStatus('disconnected');
    setIsReceiving(false);
    setHz(0);
    setImuStatus(null);
    setStatusMessage('ESP32 disconnected cleanly — COM port unlocked.');
  }, [closeActivePort]);

  // Smooth 20 Hz UI state sync + staleness watchdog while connected
  useEffect(() => {
    if (status !== 'connected') return;
    const timer = window.setInterval(() => {
      if (dirtyRef.current) {
        flushUiState();
      } else {
        const now = performance.now();
        const fresh =
          lastPacketAtRef.current > 0 && now - lastPacketAtRef.current < 2000;
        const currentHz = fresh ? computeRollingHz(now) : 0;
        setIsReceiving(fresh);
        setHz(currentHz);
      }
    }, 50);
    return () => window.clearInterval(timer);
  }, [status, flushUiState, computeRollingHz]);

  // Listen for physical USB cable unplug (`disconnect` event)
  useEffect(() => {
    const serial = getNavigatorSerial();
    if (!serial) return;

    const handleUsbDisconnect = (event: Event) => {
      if (portRef.current && event.target && event.target !== portRef.current) {
        return;
      }
      if (!portRef.current && status !== 'connected') {
        return;
      }
      void closeActivePort().then(() => {
        if (!mountedRef.current) return;
        setStatus('disconnected');
        setIsReceiving(false);
        setHz(0);
        setImuStatus(null);
        setStatusMessage('ESP32 USB cable unplugged — HIL disconnected.');
      });
    };

    serial.addEventListener('disconnect', handleUsbDisconnect);
    return () => {
      serial.removeEventListener('disconnect', handleUsbDisconnect);
    };
  }, [closeActivePort, status]);

  // Ensure port is cleanly closed if root unmounts
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      keepReadingRef.current = false;
      void closeActivePort();
    };
  }, [closeActivePort]);

  const isLive = status === 'connected' && isReceiving;

  return {
    supported,
    status,
    isReceiving,
    isLive,
    packetsReceived,
    hz,
    imuStatus,
    lastRawJson,
    latestPacket,
    statusMessage,
    connect,
    disconnect,
  };
}
