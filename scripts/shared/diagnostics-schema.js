/* exported DiagnosticsSchema */
const DiagnosticsSchema = (() => {
  const maxEvents = 100;
  const retentionDays = 7;
  const retentionMs = retentionDays * 24 * 60 * 60 * 1000;
  const syncStatuses = ['success', 'failure', 'retryScheduled'];
  const safeErrors = [
    'missingRequiredSettings', 'syncFailed', 'rateLimited', 'rateLimitRetryExceeded',
    'hostPermissionRequired', 'connectionTimeout', 'networkError', 'profileMismatch', 'unknown'
  ];
  const permissions = ['alarms', 'background', 'notifications', 'storage'];

  function timestamp(value) {
    if (typeof value !== 'string' && typeof value !== 'number') return null;
    const date = new Date(value);
    return Number.isFinite(date.getTime()) ? date.toISOString() : null;
  }

  function isTimestamp(value) {
    return typeof value === 'string' && timestamp(value) === value;
  }

  function exactKeys(value, keys) {
    return value && typeof value === 'object' && !Array.isArray(value)
      && Object.keys(value).length === keys.length
      && keys.every(key => Object.hasOwn(value, key));
  }

  function isEvent(event) {
    return exactKeys(event, ['schemaVersion', 'timestamp', 'code'])
      && event.schemaVersion === 1 && isTimestamp(event.timestamp)
      && syncStatuses.includes(event.code);
  }

  function prune(events, now) {
    if (!Array.isArray(events)) return [];
    return events.filter(event => {
      if (!isEvent(event)) return false;
      const time = Date.parse(event.timestamp);
      return time >= now - retentionMs && time <= now;
    }).sort((a, b) => a.timestamp.localeCompare(b.timestamp)).slice(-maxEvents);
  }

  function isSnapshot(snapshot) {
    if (!exactKeys(snapshot, [
      'schemaVersion', 'generatedAt', 'extension', 'configuration', 'permissions',
      'alarms', 'sync', 'profile', 'counts', 'diagnostics', 'events'
    ])) return false;

    const { extension, configuration, alarms, sync, profile, counts, diagnostics, events } = snapshot;
    return snapshot.schemaVersion === 1 && isTimestamp(snapshot.generatedAt)
      && exactKeys(extension, ['version', 'manifestVersion'])
      && typeof extension.version === 'string' && /^\d+(?:\.\d+){0,3}$/.test(extension.version)
      && extension.manifestVersion === 3
      && exactKeys(configuration, ['redmineConfigured', 'apiKeyConfigured', 'transportScheme', 'hostAccessGranted'])
      && ['redmineConfigured', 'apiKeyConfigured', 'hostAccessGranted'].every(key => typeof configuration[key] === 'boolean')
      && ['http', 'https', null].includes(configuration.transportScheme)
      && Array.isArray(snapshot.permissions)
      && snapshot.permissions.length <= permissions.length
      && new Set(snapshot.permissions).size === snapshot.permissions.length
      && Array.from(snapshot.permissions).every(value => permissions.includes(value))
      && exactKeys(alarms, ['periodicActive', 'retryAt'])
      && typeof alarms.periodicActive === 'boolean'
      && (alarms.retryAt === null || isTimestamp(alarms.retryAt))
      && exactKeys(sync, ['stale', 'lastSuccessAt', 'lastErrorCode'])
      && typeof sync.stale === 'boolean'
      && (sync.lastSuccessAt === null || isTimestamp(sync.lastSuccessAt))
      && (sync.lastErrorCode === null || safeErrors.includes(sync.lastErrorCode))
      && exactKeys(profile, ['active', 'serverFingerprint'])
      && typeof profile.active === 'boolean'
      && (profile.active
        ? typeof profile.serverFingerprint === 'string' && /^[a-f0-9]{16}$/.test(profile.serverFingerprint)
        : profile.serverFingerprint === null)
      && exactKeys(counts, ['notifications', 'unread', 'issueStates', 'desktopMappings'])
      && Object.values(counts).every(count => Number.isSafeInteger(count) && count >= 0)
      && counts.unread <= counts.notifications
      && exactKeys(diagnostics, ['enabled', 'maxEvents', 'retentionDays'])
      && typeof diagnostics.enabled === 'boolean'
      && diagnostics.maxEvents === maxEvents && diagnostics.retentionDays === retentionDays
      && Array.isArray(events) && events.length <= maxEvents
      && (diagnostics.enabled || events.length === 0)
      && Array.from(events).every(isEvent);
  }

  return { maxEvents, retentionDays, syncStatuses, safeErrors, permissions, timestamp, prune, isSnapshot };
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = DiagnosticsSchema;
}
