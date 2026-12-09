/* global DiagnosticsSchema, ALARM_NAME, RETRY_ALARM_NAME */
/* exported LocalDiagnostics */

const DIAGNOSTICS_ENABLED_KEY = 'diagnosticsEnabledV1';
const DIAGNOSTIC_EVENTS_KEY = 'diagnosticEventsV1';

class LocalDiagnostics {
  constructor(storage, now = Date.now) {
    this.storage = storage;
    this.now = now;
    this.queue = Promise.resolve();
  }

  // Only the worker writes these keys. Queue capture, opt-out, clear and export together.
  serialize(task) {
    const result = this.queue.then(task);
    this.queue = result.catch(() => {});
    return result;
  }

  async readState() {
    const stored = await this.storage.get([DIAGNOSTICS_ENABLED_KEY, DIAGNOSTIC_EVENTS_KEY]);
    const enabled = stored[DIAGNOSTICS_ENABLED_KEY] === true;
    const original = stored[DIAGNOSTIC_EVENTS_KEY];
    const events = enabled ? DiagnosticsSchema.prune(original, this.now()) : [];
    if (original !== undefined && events.length === 0) {
      await this.storage.remove(DIAGNOSTIC_EVENTS_KEY);
    } else if (events.length && JSON.stringify(events) !== JSON.stringify(original)) {
      await this.storage.set({ [DIAGNOSTIC_EVENTS_KEY]: events });
    }
    return { enabled, events };
  }

  refresh() {
    return this.serialize(() => this.readState());
  }

  setEnabled(enabled) {
    return this.serialize(async () => {
      await this.storage.set({ [DIAGNOSTICS_ENABLED_KEY]: enabled });
      if (!enabled) await this.storage.remove(DIAGNOSTIC_EVENTS_KEY);
      return enabled;
    });
  }

  clear() {
    return this.serialize(() => this.storage.remove(DIAGNOSTIC_EVENTS_KEY));
  }

  recordSyncResult({ status }) {
    if (!DiagnosticsSchema.syncStatuses.includes(status)) return Promise.resolve();
    return this.serialize(async () => {
      const { enabled, events } = await this.readState();
      if (!enabled) return;
      const now = this.now();
      const event = { schemaVersion: 1, timestamp: new Date(now).toISOString(), code: status };
      await this.storage.set({ [DIAGNOSTIC_EVENTS_KEY]: DiagnosticsSchema.prune([...events, event], now) });
    });
  }

  async readProfile(manager) {
    const inbox = await manager.getCachedNotifications();
    const { profileId, notifications, syncHealth } = inbox;
    const counts = {
      notifications: notifications.length,
      unread: notifications.filter(notification => notification.read !== true).length,
      issueStates: 0,
      desktopMappings: 0
    };
    if (!profileId) return { active: false, serverFingerprint: null, counts, syncHealth };

    const profileState = manager.profileState;
    const context = await manager.captureConfigContext();
    const profile = await profileState.assertActiveProfile(profileId);
    const [issueStates, mappings, digest] = await Promise.all([
      profileState.read(profileId, 'issueStates', {}),
      profileState.read(profileId, 'desktopMappings', []),
      profileState.sha256(`mewmew-diagnostic-server-v1\n${profile.bindingId}\n${profile.serverScope}`)
    ]);
    await manager.assertProfileContext(context, profileId);
    counts.issueStates = Object.keys(issueStates || {}).length;
    counts.desktopMappings = Array.isArray(mappings) ? mappings.length : 0;
    return { active: true, serverFingerprint: digest.slice(0, 16), counts, syncHealth };
  }

  snapshot(manager) {
    return this.serialize(async () => {
      const { enabled, events } = await this.readState();
      const revision = manager.configRevision;
      const getAlarm = name => new Promise(resolve => chrome.alarms.get(name, resolve));
      const [profile, periodic, retry] = await Promise.all([
        this.readProfile(manager), getAlarm(ALARM_NAME), getAlarm(RETRY_ALARM_NAME)
      ]);
      if (revision !== manager.configRevision) throw new Error('diagnosticsUnsafe');

      const { redmineUrl, apiKey } = manager.settings;
      const { permissionRequest } = manager.getConfiguredHostPermissionState();
      const hostAccessGranted = permissionRequest ? await chrome.permissions.contains(permissionRequest) : false;
      if (revision !== manager.configRevision) throw new Error('diagnosticsUnsafe');
      const manifest = chrome.runtime.getManifest();
      const transportScheme = redmineUrl.startsWith('https:') ? 'https'
        : redmineUrl.startsWith('http:') ? 'http' : null;
      const errorCode = profile.syncHealth?.lastErrorCode;
      const snapshot = {
        schemaVersion: 1,
        generatedAt: new Date(this.now()).toISOString(),
        extension: { version: manifest.version, manifestVersion: manifest.manifest_version },
        configuration: {
          redmineConfigured: Boolean(redmineUrl),
          apiKeyConfigured: Boolean(apiKey),
          transportScheme,
          hostAccessGranted
        },
        permissions: (manifest.permissions || []).filter(permission => DiagnosticsSchema.permissions.includes(permission)),
        alarms: { periodicActive: Boolean(periodic), retryAt: DiagnosticsSchema.timestamp(retry?.scheduledTime) },
        sync: {
          stale: profile.syncHealth?.stale === true,
          lastSuccessAt: DiagnosticsSchema.timestamp(profile.syncHealth?.lastSuccessAt),
          lastErrorCode: DiagnosticsSchema.safeErrors.includes(errorCode) ? errorCode : (errorCode ? 'unknown' : null)
        },
        profile: { active: profile.active, serverFingerprint: profile.serverFingerprint },
        counts: profile.counts,
        diagnostics: { enabled, maxEvents: DiagnosticsSchema.maxEvents, retentionDays: DiagnosticsSchema.retentionDays },
        events
      };
      if (!DiagnosticsSchema.isSnapshot(snapshot)) throw new Error('diagnosticsUnsafe');
      return snapshot;
    });
  }

  handleMessage(request, sender, manager, sendResponse) {
    if (!['getDiagnostics', 'setDiagnosticsEnabled', 'clearDiagnosticEvents'].includes(request?.action)) {
      return null;
    }
    if (!chrome.runtime.id || sender?.id !== chrome.runtime.id) {
      sendResponse({ success: false, error: 'unauthorizedDiagnostics' });
      return false;
    }
    const changesSetting = request.action === 'setDiagnosticsEnabled';
    const validFields = Object.keys(request).every(key => key === 'action' || (changesSetting && key === 'enabled'));
    if (!validFields || (changesSetting && typeof request.enabled !== 'boolean')) {
      sendResponse({ success: false, error: 'diagnosticsUnsafe' });
      return false;
    }

    let operation;
    if (request.action === 'getDiagnostics') {
      operation = this.snapshot(manager).then(diagnostics => ({ success: true, diagnostics }));
    } else if (request.action === 'setDiagnosticsEnabled') {
      operation = this.setEnabled(request.enabled).then(enabled => ({ success: true, enabled }));
    } else {
      operation = this.clear().then(() => ({ success: true }));
    }
    operation.then(sendResponse, () => sendResponse({ success: false, error: 'diagnosticsUnsafe' }));
    return true;
  }
}
