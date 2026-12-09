/* global LocalDiagnostics, NotificationManager, registerRuntimeListeners */

importScripts(
  'scripts/shared/config-manager.js',
  'scripts/shared/profile-state-manager.js',
  'scripts/shared/i18n.js',
  'scripts/background/redmine-api.js',
  'scripts/background/notification-service.js',
  'scripts/background/runtime-listeners.js',
  'scripts/shared/diagnostics-schema.js',
  'scripts/background/local-diagnostics.js'
);

const diagnostics = new LocalDiagnostics(chrome.storage.local);
const notificationManager = new NotificationManager({
  recordSyncResult: result => diagnostics.recordSyncResult(result)
});
const ensurePeriodicAlarm = registerRuntimeListeners(notificationManager, diagnostics);

// Module load only repairs the periodic alarm; it never starts synchronization.
ensurePeriodicAlarm().catch(error => console.error('Failed to ensure periodic alarm:', error));
