/*
 * Accolade Electronics — ESP32 + MPU6050 HIL Telemetry Streamer
 * Streams TelemetryPacket JSON lines over Serial at 115200 baud every 50ms (20 Hz).
 * Packet schema: { ax, ay, az, pitch, roll, vib, vbat, imu, ts }
 */

#include <Wire.h>
#include <math.h>

static const uint8_t MPU6050_ADDR_PRIMARY = 0x68;
static const uint8_t MPU6050_ADDR_ALT = 0x69;
static const int VBAT_ADC_PIN = 34;
static const unsigned long STREAM_INTERVAL_MS = 50;

// Voltage divider calibration for 12V/24V rail sensing on ESP32 3.3V ADC
static const float ADC_MAX = 4095.0f;
static const float ADC_VREF = 3.3f;
static const float VBAT_DIVIDER_RATIO = 5.0f;

uint8_t activeMpuAddr = MPU6050_ADDR_PRIMARY;
bool mpuInitialized = false;
unsigned long lastStreamMs = 0;
float prevAccelMag = 1.0f;

bool writeMPURegister(uint8_t addr, uint8_t reg, uint8_t value) {
  Wire.beginTransmission(addr);
  Wire.write(reg);
  Wire.write(value);
  return Wire.endTransmission(true) == 0;
}

bool probeAndInitMPU() {
  const uint8_t candidates[2] = { MPU6050_ADDR_PRIMARY, MPU6050_ADDR_ALT };
  for (int i = 0; i < 2; i++) {
    uint8_t addr = candidates[i];
    // Wake up MPU6050 (clear sleep bit in PWR_MGMT_1 = 0x6B)
    if (writeMPURegister(addr, 0x6B, 0x00)) {
      // Configure accelerometer +/- 4g (AFS_SEL = 1 -> 8192 LSB/g)
      if (writeMPURegister(addr, 0x1C, 0x08)) {
        activeMpuAddr = addr;
        mpuInitialized = true;
        return true;
      }
    }
  }
  mpuInitialized = false;
  return false;
}

bool readMPURawAccel(int16_t &rawX, int16_t &rawY, int16_t &rawZ) {
  if (!mpuInitialized && !probeAndInitMPU()) {
    return false;
  }

  Wire.beginTransmission(activeMpuAddr);
  Wire.write(0x3B); // ACCEL_XOUT_H
  if (Wire.endTransmission(false) != 0) {
    mpuInitialized = false;
    return false;
  }

  uint8_t received = Wire.requestFrom(activeMpuAddr, (uint8_t)6, (uint8_t)true);
  if (received != 6) {
    mpuInitialized = false;
    return false;
  }

  rawX = (int16_t)((Wire.read() << 8) | Wire.read());
  rawY = (int16_t)((Wire.read() << 8) | Wire.read());
  rawZ = (int16_t)((Wire.read() << 8) | Wire.read());

  // Reject bus-float all-zero or all-0xFFFF reads when SDA/SCL wiring is loose
  if ((rawX == 0 && rawY == 0 && rawZ == 0) ||
      (rawX == -1 && rawY == -1 && rawZ == -1)) {
    mpuInitialized = false;
    return false;
  }

  return true;
}

void setup() {
  Serial.begin(115200);
  Wire.begin(21, 22); // ESP32 default SDA=21, SCL=22
  Wire.setClock(400000);

  probeAndInitMPU();

  analogReadResolution(12);
  delay(100);
}

void loop() {
  unsigned long now = millis();
  if (now - lastStreamMs < STREAM_INTERVAL_MS) {
    return;
  }
  lastStreamMs = now;

  int16_t rawX = 0, rawY = 0, rawZ = 0;
  bool imuOk = readMPURawAccel(rawX, rawY, rawZ);

  float ax = 0.0f;
  float ay = 0.0f;
  float az = 0.0f;
  float pitch = 0.0f;
  float roll = 0.0f;
  float vib = 0.0f;

  if (imuOk) {
    // Convert raw values to g (+/- 4g range -> 8192.0 LSB/g)
    ax = rawX / 8192.0f;
    ay = rawY / 8192.0f;
    az = rawZ / 8192.0f;

    // Pitch and roll in degrees
    pitch = atan2f(-ax, sqrtf(ay * ay + az * az)) * 180.0f / PI;
    roll = atan2f(ay, az) * 180.0f / PI;

    // High-frequency vibration proxy from delta acceleration magnitude
    float accelMag = sqrtf(ax * ax + ay * ay + az * az);
    vib = fabsf(accelMag - prevAccelMag);
    prevAccelMag = accelMag;
  }

  // Read battery rail voltage
  int rawAdc = analogRead(VBAT_ADC_PIN);
  float vbat = (rawAdc / ADC_MAX) * ADC_VREF * VBAT_DIVIDER_RATIO;

  // Stream exact TelemetryPacket JSON line @ 115200 baud
  Serial.print("{\"ax\":");
  Serial.print(ax, 3);
  Serial.print(",\"ay\":");
  Serial.print(ay, 3);
  Serial.print(",\"az\":");
  Serial.print(az, 3);
  Serial.print(",\"pitch\":");
  Serial.print(pitch, 2);
  Serial.print(",\"roll\":");
  Serial.print(roll, 2);
  Serial.print(",\"vib\":");
  Serial.print(vib, 3);
  Serial.print(",\"vbat\":");
  Serial.print(vbat, 2);
  Serial.print(",\"imu\":");
  Serial.print(imuOk ? "true" : "false");
  Serial.print(",\"ts\":");
  Serial.print(now);
  Serial.println("}");
}
