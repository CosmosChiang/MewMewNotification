const { isSnapshot, prune, maxEvents, retentionDays } = require('./diagnostics-schema.js');

const generatedAt = '2026-12-10T00:00:00.000Z';
const safeEvent = { schemaVersion: 1, timestamp: generatedAt, code: 'success' };

function createSnapshot() {
  return {
    schemaVersion: 1,
    generatedAt,
    extension: { version: '1.5.5', manifestVersion: 3 },
    configuration: {
      redmineConfigured: false,
      apiKeyConfigured: false,
      transportScheme: null,
      hostAccessGranted: false
    },
    permissions: ['alarms', 'storage'],
    alarms: { periodicActive: true, retryAt: null },
    sync: { stale: false, lastSuccessAt: null, lastErrorCode: null },
    profile: { active: false, serverFingerprint: null },
    counts: { notifications: 0, unread: 0, issueStates: 0, desktopMappings: 0 },
    diagnostics: { enabled: true, maxEvents, retentionDays },
    events: [safeEvent]
  };
}

test('accepts a snapshot with only the defined diagnostic fields', () => {
  expect(isSnapshot(createSnapshot())).toBe(true);
});

test.each([
  ['unexpected credential key', { configuration: { ...createSnapshot().configuration, apiKey: 'credential' } }],
  ['raw sync error', { sync: { ...createSnapshot().sync, lastErrorCode: 'server.example request failed' } }],
  ['arbitrary event code', { events: [{ ...safeEvent, code: 'credential_value' }] }],
  ['arbitrary event payload', { events: [{ ...safeEvent, message: 'private title' }] }],
  ['event while disabled', { diagnostics: { ...createSnapshot().diagnostics, enabled: false } }],
  ['oversized events', { events: Array.from({ length: maxEvents + 1 }, () => safeEvent) }],
  ['raw server scope in fingerprint', { profile: { active: true, serverFingerprint: 'https://redmine.example' } }]
])('rejects a snapshot containing %s', (_description, invalidFields) => {
  expect(isSnapshot({ ...createSnapshot(), ...invalidFields })).toBe(false);
});

test('drops expired, future, and malformed stored events', () => {
  const now = Date.parse(generatedAt);
  expect(prune([
    { ...safeEvent, timestamp: '2026-12-02T23:59:59.999Z' },
    { ...safeEvent, timestamp: '2026-12-10T00:00:00.001Z' },
    { ...safeEvent, details: 'untrusted' },
    safeEvent
  ], now)).toEqual([safeEvent]);
});
