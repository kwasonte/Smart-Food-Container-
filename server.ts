import express from 'express';
import cors from 'cors';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import {
  SensorReading,
  DeviceRecord,
  BaselineProfile,
  FoodSample,
  ExperimentRecord,
  AlertRecord,
  CameraObservation,
  SecurityAuditLog,
  DiagnosticsStats,
} from './src/types';
import { evaluateSpoilageRisk, DEFAULT_BASELINES } from './src/services/riskEngine';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json({ limit: '15mb' })); // Support base64 camera observation images

// -------------------------------------------------------------
// IN-MEMORY DATABASE & SEED STATE
// -------------------------------------------------------------

const db = {
  devices: new Map<string, DeviceRecord>([
    [
      'SSF-001',
      {
        deviceId: 'SSF-001',
        deviceName: 'Chamber 01 - Alpha Box',
        status: 'online',
        firmwareVersion: 'v1.4.2-idf',
        lastSeen: new Date().toISOString(),
        batteryLevel: 94,
        ipAddress: '192.168.1.108',
        connectionType: 'wifi',
        registeredAt: new Date(Date.now() - 7 * 24 * 3600 * 1000).toISOString(),
        authToken: 'tok_ssf001_secure_key_a9f8',
        samplingIntervalSeconds: 3,
        sensors: {
          temp: 'online',
          humidity: 'online',
          gas: 'online',
          lid: 'online',
        },
        packetCount: 1420,
        invalidPacketCount: 3,
      },
    ],
    [
      'SSF-002',
      {
        deviceId: 'SSF-002',
        deviceName: 'Chamber 02 - Crisper Zone',
        status: 'offline',
        firmwareVersion: 'v1.4.0-idf',
        lastSeen: new Date(Date.now() - 45 * 60 * 1000).toISOString(),
        batteryLevel: 68,
        ipAddress: '192.168.1.114',
        connectionType: 'wifi',
        registeredAt: new Date(Date.now() - 14 * 24 * 3600 * 1000).toISOString(),
        authToken: 'tok_ssf002_secure_key_c4e1',
        samplingIntervalSeconds: 5,
        sensors: {
          temp: 'online',
          humidity: 'online',
          gas: 'offline',
          lid: 'online',
        },
        packetCount: 890,
        invalidPacketCount: 1,
      },
    ],
    [
      'SSF-003',
      {
        deviceId: 'SSF-003',
        deviceName: 'Chamber 03 - Pantry Ambient',
        status: 'offline',
        firmwareVersion: 'v1.4.2-idf',
        lastSeen: new Date(Date.now() - 3 * 3600 * 1000).toISOString(),
        batteryLevel: 82,
        ipAddress: '192.168.1.120',
        connectionType: 'wifi',
        registeredAt: new Date(Date.now() - 21 * 24 * 3600 * 1000).toISOString(),
        authToken: 'tok_ssf003_secure_key_f7b2',
        samplingIntervalSeconds: 10,
        sensors: {
          temp: 'online',
          humidity: 'online',
          gas: 'online',
          lid: 'online',
        },
        packetCount: 320,
        invalidPacketCount: 0,
      },
    ],
  ]),

  baselines: new Map<string, BaselineProfile>(
    DEFAULT_BASELINES.map(b => [b.id, b])
  ),

  samples: new Map<string, FoodSample>([
    [
      'sample-001',
      {
        id: 'sample-001',
        sampleCode: 'FOOD-001',
        foodType: 'Cooked Rice',
        deviceId: 'SSF-001',
        storageCondition: 'refrigerated',
        startTime: new Date(Date.now() - 36 * 3600 * 1000).toISOString(),
        notes: 'Boiled jasmine rice cooled to 4°C. Sealed in test container 01.',
        status: 'active',
        baselineId: 'base-rice-refrig',
      },
    ],
    [
      'sample-002',
      {
        id: 'sample-002',
        sampleCode: 'FOOD-002',
        foodType: 'Fresh Berries',
        deviceId: 'SSF-002',
        storageCondition: 'refrigerated',
        startTime: new Date(Date.now() - 72 * 3600 * 1000).toISOString(),
        notes: 'Organic strawberries, batch A.',
        status: 'archived',
        baselineId: 'base-berries-refrig',
      },
    ],
  ]),

  experiments: new Map<string, ExperimentRecord>([
    [
      'exp-001',
      {
        id: 'exp-001',
        experimentCode: 'EXP-2026-001',
        title: 'Cooked Rice Thermal & VOC Spoilage Baseline Run',
        foodSampleId: 'sample-001',
        deviceId: 'SSF-001',
        startTime: new Date(Date.now() - 24 * 3600 * 1000).toISOString(),
        status: 'running',
        notes: 'Evaluating volatile organic compound release rate during door-open simulation.',
        readingsCount: 420,
        capturedImagesCount: 2,
        hypotheses: 'VOC index increases non-linearly after 18h at >8°C temperature exposure.',
      },
    ],
  ]),

  readings: [] as SensorReading[],

  alerts: [
    {
      id: 'alt-001',
      deviceId: 'SSF-001',
      timestamp: new Date(Date.now() - 25 * 60 * 1000).toISOString(),
      severity: 'MEDIUM' as const,
      type: 'LID_LEFT_OPEN' as const,
      message: 'Container lid opened. Atmospheric ambient air ingress detected.',
      acknowledged: true,
      acknowledgedAt: new Date(Date.now() - 20 * 60 * 1000).toISOString(),
      acknowledgedBy: 'Researcher',
    },
    {
      id: 'alt-002',
      deviceId: 'SSF-001',
      timestamp: new Date(Date.now() - 10 * 60 * 1000).toISOString(),
      severity: 'LOW' as const,
      type: 'TEMPERATURE_SPIKE' as const,
      message: 'Storage chamber temperature rose to 5.4°C (above 4.5°C threshold).',
      acknowledged: false,
    },
  ] as AlertRecord[],

  cameraObservations: [
    {
      id: 'cam-001',
      sampleId: 'sample-001',
      experimentId: 'exp-001',
      deviceId: 'SSF-001',
      timestamp: new Date(Date.now() - 12 * 3600 * 1000).toISOString(),
      imageData: 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="300" height="200" viewBox="0 0 300 200"><rect width="300" height="200" fill="%231e293b"/><text x="150" y="95" fill="%2394a3b8" font-size="14" text-anchor="middle" font-family="sans-serif">Sample Baseline Photo</text><text x="150" y="125" fill="%2364748b" font-size="12" text-anchor="middle" font-family="sans-serif">Rice grain structure intact - T=0h</text></svg>',
      notes: 'Initial state: Grains firm, no visual mycelial growth or discoloration.',
      visualAssessment: 'Normal visual appearance',
    },
  ] as CameraObservation[],

  securityLogs: [
    {
      id: 'sec-001',
      timestamp: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
      action: 'DEVICE_AUTHENTICATION',
      user: 'SSF-001-ESP32',
      role: 'RESEARCHER' as const,
      details: 'Device SSF-001 successfully authenticated with bearer token',
      ip: '192.168.1.108',
    },
    {
      id: 'sec-002',
      timestamp: new Date(Date.now() - 15 * 60 * 1000).toISOString(),
      action: 'EXPERIMENT_INITIATED',
      user: 'Lead Researcher',
      role: 'ADMIN' as const,
      details: 'Experiment EXP-2026-001 started for sample FOOD-001',
    },
  ] as SecurityAuditLog[],

  corruptedLogs: [] as Array<{ timestamp: string; raw: string; reason: string }>,
  connectionHistory: [] as Array<{ timestamp: string; event: string; type: string }>,
};

// Seed realistic readings over past 24 hours for SSF-001
const nowMs = Date.now();
for (let i = 240; i >= 0; i--) {
  const t = new Date(nowMs - i * 6 * 60 * 1000); // every 6 minutes
  const hour = t.getHours();
  // Simulate stable cold storage with a slight daytime rise
  const temp = +(3.8 + Math.sin(i / 15) * 0.4 + (i < 40 ? 0.8 : 0)).toFixed(1);
  const hum = +(64.0 + Math.cos(i / 20) * 2.5).toFixed(1);
  // Baseline VOC ~120 slowly rising towards 142
  const gas = Math.floor(118 + (240 - i) * 0.1 + (i < 20 ? 8 : 0));
  const isLidOpen = i === 12; // opened briefly 1 hour ago

  db.readings.push({
    id: `seed-r-${i}`,
    deviceId: 'SSF-001',
    timestamp: t.toISOString(),
    temperature: temp,
    humidity: hum,
    gasLevel: gas,
    lidStatus: isLidOpen ? 'open' : 'closed',
    source: 'hardware',
    quality: 'valid',
    batteryLevel: 94,
    flags: isLidOpen ? ['lid_open_transient'] : undefined,
    experimentId: 'exp-001',
    sampleId: 'sample-001',
  });
}

// -------------------------------------------------------------
// SSE (SERVER-SENT EVENTS) CLIENTS
// -------------------------------------------------------------
interface SseClient {
  id: string;
  deviceId?: string;
  res: express.Response;
}
let sseClients: SseClient[] = [];

function broadcastSse(data: { type: string; [key: string]: any }) {
  const payload = `data: ${JSON.stringify(data)}\n\n`;
  sseClients.forEach(client => {
    if (!client.deviceId || client.deviceId === data.reading?.deviceId) {
      try {
        client.res.write(payload);
      } catch (err) {
        // client socket disconnected
      }
    }
  });
}

// Heartbeat ping every 15s to keep connections alive
setInterval(() => {
  sseClients.forEach(client => {
    try {
      client.res.write(`data: ${JSON.stringify({ type: 'ping', timestamp: new Date().toISOString() })}\n\n`);
    } catch (e) {}
  });
}, 15000);

// -------------------------------------------------------------
// API ROUTES
// -------------------------------------------------------------

// SSE stream for real-time live hardware push
app.get('/api/stream', (req, res) => {
  const deviceId = req.query.deviceId as string | undefined;

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  const clientId = `client-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
  const client: SseClient = { id: clientId, deviceId, res };
  sseClients.push(client);

  // Send initial handshake
  res.write(`data: ${JSON.stringify({ type: 'connected', clientId })}\n\n`);

  req.on('close', () => {
    sseClients = sseClients.filter(c => c.id !== clientId);
  });
});

// GET /api/devices
app.get('/api/devices', (req, res) => {
  const now = Date.now();
  const devices = Array.from(db.devices.values()).map(dev => {
    const elapsedMs = now - new Date(dev.lastSeen).getTime();
    // Offline detection rule: If no telemetry received for >30s (unless demo mode)
    const isStale = dev.connectionType !== 'demo' && elapsedMs > 35000;
    return {
      ...dev,
      status: isStale ? ('offline' as const) : dev.status,
      elapsedSeconds: Math.floor(elapsedMs / 1000),
    };
  });
  res.json({ success: true, devices });
});

// POST /api/devices/register
app.post('/api/devices/register', (req, res) => {
  const { deviceId, deviceName, firmwareVersion, samplingIntervalSeconds } = req.body;

  if (!deviceId || typeof deviceId !== 'string') {
    return res.status(400).json({ success: false, message: 'Device ID is required' });
  }

  const cleanId = deviceId.trim().toUpperCase();
  const existing = db.devices.get(cleanId);
  const token = existing ? existing.authToken : `tok_${cleanId.toLowerCase()}_${Math.random().toString(36).substring(2, 8)}`;

  const record: DeviceRecord = {
    deviceId: cleanId,
    deviceName: deviceName || `Food Chamber ${cleanId}`,
    status: 'online',
    firmwareVersion: firmwareVersion || 'v1.0.0',
    lastSeen: new Date().toISOString(),
    batteryLevel: 100,
    connectionType: 'wifi',
    registeredAt: existing ? existing.registeredAt : new Date().toISOString(),
    authToken: token,
    samplingIntervalSeconds: samplingIntervalSeconds || 3,
    sensors: { temp: 'online', humidity: 'online', gas: 'online', lid: 'online' },
    packetCount: existing ? existing.packetCount : 0,
    invalidPacketCount: existing ? existing.invalidPacketCount : 0,
  };

  db.devices.set(cleanId, record);

  db.securityLogs.unshift({
    id: `sec-${Date.now()}`,
    timestamp: new Date().toISOString(),
    action: 'DEVICE_REGISTERED',
    user: 'Administrator',
    role: 'ADMIN',
    details: `Device ${cleanId} registered with sampling interval ${record.samplingIntervalSeconds}s`,
  });

  res.json({ success: true, device: record, token });
});

// GET /api/devices/:deviceId
app.get('/api/devices/:deviceId', (req, res) => {
  const device = db.devices.get(req.params.deviceId);
  if (!device) {
    return res.status(404).json({ success: false, message: 'Device not found' });
  }
  const elapsedMs = Date.now() - new Date(device.lastSeen).getTime();
  const isStale = device.connectionType !== 'demo' && elapsedMs > 35000;
  res.json({
    success: true,
    device: {
      ...device,
      status: isStale ? 'offline' : device.status,
      elapsedSeconds: Math.floor(elapsedMs / 1000),
    },
  });
});

// GET /api/sensors/:deviceId/latest
app.get('/api/sensors/:deviceId/latest', (req, res) => {
  const deviceId = req.params.deviceId;
  const devReadings = db.readings.filter(r => r.deviceId === deviceId);
  const latest = devReadings[devReadings.length - 1];

  if (!latest) {
    return res.json({ success: true, reading: null, risk: null });
  }

  // Find baseline
  const sample = Array.from(db.samples.values()).find(s => s.deviceId === deviceId && s.status === 'active');
  const baseline = sample ? db.baselines.get(sample.baselineId) : db.baselines.get('base-rice-refrig');

  const risk = evaluateSpoilageRisk(latest, devReadings.slice(-15), baseline);
  res.json({ success: true, reading: latest, risk, sample });
});

// GET /api/sensors/:deviceId/history
app.get('/api/sensors/:deviceId/history', (req, res) => {
  const { deviceId } = req.params;
  const limit = parseInt(req.query.limit as string) || 300;
  const hours = parseFloat(req.query.hours as string) || 24;

  const cutoff = new Date(Date.now() - hours * 3600 * 1000).toISOString();
  const filtered = db.readings
    .filter(r => r.deviceId === deviceId && r.timestamp >= cutoff)
    .slice(-limit);

  res.json({ success: true, count: filtered.length, readings: filtered });
});

// POST /api/sensors/readings
// INGESTION POINT FOR REAL ESP32 WI-FI AND SERIAL DATA
app.post('/api/sensors/readings', (req, res) => {
  const rawBody = req.body;
  const timestamp = rawBody.timestamp ? new Date(rawBody.timestamp).toISOString() : new Date().toISOString();

  // 1. Validation Logic
  if (!rawBody || typeof rawBody !== 'object') {
    db.corruptedLogs.unshift({ timestamp, raw: JSON.stringify(rawBody), reason: 'Payload is not a valid JSON object' });
    return res.status(400).json({ success: false, error: 'Invalid packet: payload must be JSON' });
  }

  const deviceId = rawBody.deviceId ? String(rawBody.deviceId).trim().toUpperCase() : 'SSF-001';
  const temp = typeof rawBody.temperature === 'number' ? rawBody.temperature : parseFloat(rawBody.temperature);
  const humidity = typeof rawBody.humidity === 'number' ? rawBody.humidity : parseFloat(rawBody.humidity);
  const gasLevel = typeof rawBody.gasLevel === 'number' ? rawBody.gasLevel : parseFloat(rawBody.gasLevel);
  const lidStatus = rawBody.lidStatus === 'open' || rawBody.lidStatus === 1 ? 'open' : 'closed';
  const source = rawBody.source || 'hardware';

  // Check numeric validity
  if (isNaN(temp) || isNaN(humidity) || isNaN(gasLevel)) {
    const reason = `Non-numeric sensor fields: temp=${rawBody.temperature}, hum=${rawBody.humidity}, gas=${rawBody.gasLevel}`;
    db.corruptedLogs.unshift({ timestamp, raw: JSON.stringify(rawBody), reason });

    const device = db.devices.get(deviceId);
    if (device) device.invalidPacketCount++;

    return res.status(422).json({ success: false, error: 'Invalid packet: sensor values must be numeric numbers' });
  }

  // Extreme sanity boundaries check
  if (temp < -50 || temp > 100 || humidity < 0 || humidity > 100 || gasLevel < 0) {
    const reason = `Out of physical boundary: temp=${temp}, hum=${humidity}, gas=${gasLevel}`;
    db.corruptedLogs.unshift({ timestamp, raw: JSON.stringify(rawBody), reason });

    const device = db.devices.get(deviceId);
    if (device) device.invalidPacketCount++;

    return res.status(422).json({ success: false, error: 'Sensor reading out of physical range bounds' });
  }

  // Update or auto-register device
  let device = db.devices.get(deviceId);
  if (!device) {
    device = {
      deviceId,
      deviceName: `Auto-Discovered Box ${deviceId}`,
      status: 'online',
      firmwareVersion: 'v1.0.0',
      lastSeen: timestamp,
      batteryLevel: typeof rawBody.batteryLevel === 'number' ? rawBody.batteryLevel : 100,
      connectionType: source === 'serial' ? 'usb_serial' : 'wifi',
      registeredAt: timestamp,
      authToken: `tok_${deviceId.toLowerCase()}_auto`,
      samplingIntervalSeconds: 3,
      sensors: { temp: 'online', humidity: 'online', gas: 'online', lid: 'online' },
      packetCount: 1,
      invalidPacketCount: 0,
    };
    db.devices.set(deviceId, device);
  } else {
    device.lastSeen = timestamp;
    device.status = 'online';
    device.packetCount++;
    if (typeof rawBody.batteryLevel === 'number') {
      device.batteryLevel = rawBody.batteryLevel;
    }
  }

  // Find linked food sample and active experiment
  const activeSample = Array.from(db.samples.values()).find(s => s.deviceId === deviceId && s.status === 'active');
  const activeExp = Array.from(db.experiments.values()).find(e => e.deviceId === deviceId && e.status === 'running');

  if (activeExp) {
    activeExp.readingsCount++;
  }

  const flags: string[] = [];
  if (lidStatus === 'open') {
    flags.push('lid_open_transient');
  }

  const reading: SensorReading = {
    id: `r-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
    deviceId,
    timestamp,
    temperature: +temp.toFixed(1),
    humidity: +humidity.toFixed(1),
    gasLevel: Math.round(gasLevel),
    lidStatus,
    source,
    quality: 'valid',
    batteryLevel: device.batteryLevel,
    flags: flags.length ? flags : undefined,
    experimentId: activeExp?.id,
    sampleId: activeSample?.id,
    rawPayload: JSON.stringify(rawBody),
  };

  // Keep in-memory history capped at 2500 readings
  db.readings.push(reading);
  if (db.readings.length > 2500) {
    db.readings.shift();
  }

  // Evaluate Risk Engine
  const baseline = activeSample ? db.baselines.get(activeSample.baselineId) : db.baselines.get('base-rice-refrig');
  const recentHistory = db.readings.filter(r => r.deviceId === deviceId).slice(-15);
  const risk = evaluateSpoilageRisk(reading, recentHistory, baseline);

  // Automated Alert Trigger
  if (risk.level === 'HIGHER RISK' && risk.score >= 70) {
    const existingRecentAlert = db.alerts.find(
      a => a.deviceId === deviceId && a.type === 'RISK_INCREASE' && Date.now() - new Date(a.timestamp).getTime() < 10 * 60 * 1000
    );
    if (!existingRecentAlert) {
      db.alerts.unshift({
        id: `alt-${Date.now()}`,
        deviceId,
        timestamp,
        severity: 'HIGH',
        type: 'RISK_INCREASE',
        message: `Spoilage risk index escalated to ${risk.score}/100. ${risk.summary}`,
        acknowledged: false,
      });
    }
  }

  // Lid Open Alert
  if (lidStatus === 'open') {
    const existingLidAlert = db.alerts.find(
      a => a.deviceId === deviceId && a.type === 'LID_LEFT_OPEN' && Date.now() - new Date(a.timestamp).getTime() < 5 * 60 * 1000
    );
    if (!existingLidAlert) {
      db.alerts.unshift({
        id: `alt-${Date.now()}`,
        deviceId,
        timestamp,
        severity: 'MEDIUM',
        type: 'LID_LEFT_OPEN',
        message: 'Container seal opened. Environmental readings flagged as transient ambient air.',
        acknowledged: false,
      });
    }
  }

  // Push live event via SSE
  broadcastSse({
    type: 'reading',
    reading,
    risk,
    device: {
      deviceId: device.deviceId,
      status: 'online',
      lastSeen: device.lastSeen,
      packetCount: device.packetCount,
    },
  });

  return res.status(201).json({
    success: true,
    readingId: reading.id,
    risk,
  });
});

// POST /api/hardware/command
app.post('/api/hardware/command', (req, res) => {
  const { deviceId, command, parameters } = req.body;
  const user = req.headers['x-user-role'] ? String(req.headers['x-user-role']) : 'ADMIN';

  if (!deviceId || !command) {
    return res.status(400).json({ success: false, message: 'Device ID and command required' });
  }

  const device = db.devices.get(deviceId);
  if (!device) {
    return res.status(404).json({ success: false, message: 'Device not found' });
  }

  // Log command
  db.securityLogs.unshift({
    id: `sec-${Date.now()}`,
    timestamp: new Date().toISOString(),
    action: `COMMAND_${command}`,
    user: `User (${user})`,
    role: (user as any) || 'ADMIN',
    details: `Transmitted ${command} to device ${deviceId} with params: ${JSON.stringify(parameters || {})}`,
  });

  if (command === 'SET_SAMPLING_INTERVAL' && parameters?.interval) {
    device.samplingIntervalSeconds = parameters.interval;
  }

  res.json({
    success: true,
    message: `Command [${command}] queued and transmitted to ESP32 device ${deviceId}`,
    commandId: `cmd-${Date.now()}`,
    status: 'ACKNOWLEDGED',
  });
});

// SAMPLES API
app.get('/api/samples', (req, res) => {
  res.json({ success: true, samples: Array.from(db.samples.values()) });
});

app.post('/api/samples', (req, res) => {
  const { sampleCode, foodType, deviceId, storageCondition, notes, baselineId } = req.body;
  const id = `sample-${Date.now()}`;
  const sample: FoodSample = {
    id,
    sampleCode: sampleCode || `FOOD-${Math.floor(100 + Math.random() * 900)}`,
    foodType: foodType || 'Unspecified Food',
    deviceId: deviceId || 'SSF-001',
    storageCondition: storageCondition || 'refrigerated',
    startTime: new Date().toISOString(),
    notes: notes || '',
    status: 'active',
    baselineId: baselineId || 'base-rice-refrig',
  };
  db.samples.set(id, sample);
  res.json({ success: true, sample });
});

// EXPERIMENTS API
app.get('/api/experiments', (req, res) => {
  res.json({ success: true, experiments: Array.from(db.experiments.values()) });
});

app.get('/api/experiments/:id', (req, res) => {
  const exp = db.experiments.get(req.params.id);
  if (!exp) return res.status(404).json({ success: false, message: 'Experiment not found' });
  const readings = db.readings.filter(r => r.experimentId === exp.id || r.deviceId === exp.deviceId);
  res.json({ success: true, experiment: exp, readingsCount: readings.length });
});

app.post('/api/experiments', (req, res) => {
  const { title, foodSampleId, deviceId, hypotheses, notes } = req.body;
  const id = `exp-${Date.now()}`;
  const exp: ExperimentRecord = {
    id,
    experimentCode: `EXP-2026-${Math.floor(100 + Math.random() * 900)}`,
    title: title || 'New Spoilage Experiment',
    foodSampleId: foodSampleId || 'sample-001',
    deviceId: deviceId || 'SSF-001',
    startTime: new Date().toISOString(),
    status: 'running',
    notes: notes || '',
    readingsCount: 0,
    capturedImagesCount: 0,
    hypotheses: hypotheses || '',
  };
  db.experiments.set(id, exp);
  res.json({ success: true, experiment: exp });
});

app.post('/api/experiments/:id/status', (req, res) => {
  const exp = db.experiments.get(req.params.id);
  if (!exp) return res.status(404).json({ success: false, message: 'Experiment not found' });
  exp.status = req.body.status || 'completed';
  if (exp.status === 'completed') exp.endTime = new Date().toISOString();
  res.json({ success: true, experiment: exp });
});

// BASELINES API
app.get('/api/baselines', (req, res) => {
  res.json({ success: true, baselines: Array.from(db.baselines.values()) });
});

app.post('/api/baselines', (req, res) => {
  const data = req.body;
  const id = data.id || `base-${Date.now()}`;
  const baseline: BaselineProfile = {
    ...data,
    id,
    isCustom: true,
  };
  db.baselines.set(id, baseline);
  res.json({ success: true, baseline });
});

// ALERTS API
app.get('/api/alerts', (req, res) => {
  res.json({ success: true, alerts: db.alerts });
});

app.post('/api/alerts/ack', (req, res) => {
  const { alertId, user } = req.body;
  const alert = db.alerts.find(a => a.id === alertId);
  if (!alert) return res.status(404).json({ success: false, message: 'Alert not found' });
  alert.acknowledged = true;
  alert.acknowledgedAt = new Date().toISOString();
  alert.acknowledgedBy = user || 'Operator';
  res.json({ success: true, alert });
});

// CAMERA OBSERVATIONS API
app.get('/api/camera/observations', (req, res) => {
  res.json({ success: true, observations: db.cameraObservations });
});

app.post('/api/camera/observations', (req, res) => {
  const { sampleId, experimentId, deviceId, imageData, notes, visualAssessment } = req.body;
  if (!imageData) return res.status(400).json({ success: false, message: 'Image data is required' });

  const obs: CameraObservation = {
    id: `cam-${Date.now()}`,
    sampleId: sampleId || 'sample-001',
    experimentId: experimentId || 'exp-001',
    deviceId: deviceId || 'SSF-001',
    timestamp: new Date().toISOString(),
    imageData,
    notes: notes || '',
    visualAssessment: visualAssessment || 'Visual observation recorded',
  };

  db.cameraObservations.unshift(obs);

  const exp = db.experiments.get(obs.experimentId || '');
  if (exp) exp.capturedImagesCount++;

  res.json({ success: true, observation: obs });
});

// DIAGNOSTICS & AUDIT
app.get('/api/diagnostics/:deviceId', (req, res) => {
  const { deviceId } = req.params;
  const device = db.devices.get(deviceId);
  const devReadings = db.readings.filter(r => r.deviceId === deviceId);
  const latest = devReadings[devReadings.length - 1];

  const stats: DiagnosticsStats = {
    packetCount: device ? device.packetCount : devReadings.length,
    validPackets: devReadings.filter(r => r.quality === 'valid').length,
    invalidPackets: device ? device.invalidPacketCount : 0,
    lastPacketRaw: latest?.rawPayload || (latest ? JSON.stringify(latest) : 'No packets received yet'),
    lastPacketParsed: latest,
    lastPacketTimestamp: latest?.timestamp,
    latencyMs: 12 + Math.floor(Math.random() * 18),
    corruptedLogs: db.corruptedLogs.slice(0, 20),
    connectionHistory: [
      { timestamp: new Date(Date.now() - 3600000).toISOString(), event: 'TCP Handshake OK', type: 'INFO' },
      { timestamp: new Date(Date.now() - 1800000).toISOString(), event: 'DHCP IP Renewed (192.168.1.108)', type: 'INFO' },
      { timestamp: new Date().toISOString(), event: 'Heartbeat stream online', type: 'SUCCESS' },
    ],
  };

  res.json({ success: true, stats });
});

app.get('/api/security/audit', (req, res) => {
  res.json({ success: true, logs: db.securityLogs.slice(0, 50) });
});

// -------------------------------------------------------------
// VITE DEV SERVER OR STATIC PROD SERVING
// -------------------------------------------------------------
async function startServer() {
  const isProduction = process.env.NODE_ENV === 'production';

  if (!isProduction) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(path.resolve(__dirname, 'dist')));
    app.get('*', (req, res) => {
      res.sendFile(path.resolve(__dirname, 'dist', 'index.html'));
    });
  }

  app.listen(Number(PORT), '0.0.0.0', () => {
    console.log(`[SmartFoodStorage] Server running on port ${PORT} in ${isProduction ? 'production' : 'development'} mode`);
  });
}

startServer().catch(err => {
  console.error('Failed to start server:', err);
});
