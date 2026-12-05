/*
 * Accolade Electronics — ESP32 + MPU6050 HIL Telemetry Streamer
 * Streams TelemetryPacket JSON lines over Serial at 115200 baud every 50ms.
 * Packet schema: { ax, ay, az, pitch, roll, vib, vbat, ts }
 */

#include <Wire.h>
#include <math.h>

static const uint8_t MPU6050_ADDR = 0x68;
static const int VBAT_ADC_PIN = 34;
static const unsigned long STREAM_INTERVAL_MS = 50;

// Voltage divider calibration for 12V/24V rail sensing on ESP32 3.3V ADC
static const float ADC_MAX = 4095.0f;
static const float ADC_VREF = 3.3f;
static const float VBAT_DIVIDER_RATIO = 5.0f;

unsigned long lastStreamMs = 0;
float prevAccelMag = 1.0f;

void writeMPURegister(uint8_t reg, uint8_t value) {
  Wire.beginTransmission(MPU6050_ADDR);
  Wire.write(reg);
  Wire.write(value);
  Wire.endTransmission(true);
}

void readMPURawAccel(int16_t &rawX, int16_t &rawY, int16_t &rawZ) {
  Wire.beginTransmission(MPU6050_ADDR);
  Wire.write(0x3B); // ACCEL_XOUT_H
  Wire.endTransmission(false);
  Wire.requestFrom(MPU6050_ADDR, (uint8_t)6, (uint8_t)true);

  rawX = (Wire.read() << 8) | Wire.read();
  rawY = (Wire.read() << 8) | Wire.read();
  rawZ = (Wire.read() << 8) | Wire.read();
}

void setup() {
  Serial.begin(115200);
  Wire.begin(21, 22); // ESP32 default SDA=21, SCL=22

  // Wake up MPU6050 (clear sleep bit in PWR_MGMT_1)
  writeMPURegister(0x6B, 0x00);
  // Configure accelerometer +/- 4g (AFS_SEL = 1 -> 8192 LSB/g)
  writeMPURegister(0x1C, 0x08);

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
  readMPURawAccel(rawX, rawY, rawZ);

  // Convert raw values to g (+/- 4g range -> 8192.0 LSB/g)
  float ax = rawX / 8192.0f;
  float ay = rawY / 8192.0f;
  float az = rawZ / 8192.0f;

  // Pitch and roll in degrees
  float pitch = atan2f(-ax, sqrtf(ay * ay + az * az)) * 180.0f / PI;
  float roll = atan2f(ay, az) * 180.0f / PI;

  // High-frequency vibration proxy from delta acceleration magnitude
  float accelMag = sqrtf(ax * ax + ay * ay + az * az);
  float vib = fabsf(accelMag - prevAccelMag);
  prevAccelMag = accelMag;

  // Read battery rail voltage
  int rawAdc = analogRead(VBAT_ADC_PIN);
  float vbat = (rawAdc / ADC_MAX) * ADC_VREF * VBAT_DIVIDER_RATIO;

  // Stream exact TelemetryPacket JSON line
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
  Serial.print(",\"ts\":");
  Serial.print(now);
  Serial.println("}");
}
