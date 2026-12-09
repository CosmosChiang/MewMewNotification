/* global NotificationManager, registerRuntimeListeners */

importScripts(
  'scripts/shared/config-manager.js',
  'scripts/shared/profile-state-manager.js',
  'scripts/shared/i18n.js',
  'scripts/background/redmine-api.js',
  'scripts/background/notification-service.js',
  'scripts/background/runtime-listeners.js'
);

const notificationManager = new NotificationManager();
const ensurePeriodicAlarm = registerRuntimeListeners(notificationManager);

// Module load only repairs the periodic alarm; it never starts synchronization.
ensurePeriodicAlarm().catch(error => console.error('Failed to ensure periodic alarm:', error));
