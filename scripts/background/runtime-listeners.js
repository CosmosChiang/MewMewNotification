/* global HOST_PERMISSION_RECOVERY_NOTIFICATION_ID, RETRY_ALARM_NAME, RedmineAPI */
/* exported registerRuntimeListeners, ALARM_NAME */

const ALARM_NAME = 'redmine-notification-check';

function registerRuntimeListeners(notificationManager, diagnostics) {
  async function ensurePeriodicAlarm() {
    await notificationManager.loadSettings({ notifyPermissionRecovery: true });
    const intervalMinutes = notificationManager.settings.checkInterval || 15;
    const currentAlarm = await new Promise(resolve => chrome.alarms.get(ALARM_NAME, resolve));
    if (currentAlarm && Number(currentAlarm.periodInMinutes) === Number(intervalMinutes)) {
      return { changed: false, alarm: currentAlarm };
    }

    if (currentAlarm) {
      await new Promise(resolve => chrome.alarms.clear(ALARM_NAME, () => resolve()));
    }
    chrome.alarms.create(ALARM_NAME, { periodInMinutes: intervalMinutes });
    return { changed: true, periodInMinutes: intervalMinutes };
  }

  // Extension event listeners
  chrome.runtime.onInstalled.addListener(() => {
    console.log('MewMewNotification extension installed');
    ensurePeriodicAlarm()
      .then(() => notificationManager.requestSync('installed'))
      .catch(error => console.error('Install synchronization failed:', error));
  });

  chrome.runtime.onStartup.addListener(() => {
    console.log('MewMewNotification extension started');
    void diagnostics.refresh().catch(() => console.warn('Could not prune local diagnostic events'));
    ensurePeriodicAlarm()
      .then(() => notificationManager.requestSync('startup'))
      .catch(error => console.error('Startup synchronization failed:', error));
  });

  // Alarm listener for periodic checks
  chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === ALARM_NAME) {
      console.log('Alarm triggered: periodic notification check');
      notificationManager.requestSync('alarm');
    } else if (alarm.name === RETRY_ALARM_NAME) {
      notificationManager.requestSync('retryAlarm');
    }
  });

  // Storage change listener to update settings and language
  chrome.storage.onChanged.addListener((changes, namespace) => {
    const connectionChanged = namespace === 'sync' && changes.redmineUrl
      || namespace === 'local' && (changes.apiKey || changes.credentialBindingV1);
    const preferenceChanged = namespace === 'sync'
      && Object.keys(changes).some(key => globalThis.ConfigManager.getSyncSettingKeys().includes(key));
    if (connectionChanged) notificationManager.invalidateConnection();
    if (connectionChanged || preferenceChanged) {
      notificationManager.settingsRevision += 1;
      notificationManager.settingsLoaded = false;
      notificationManager.loadSettings().then(async () => {
        if (namespace === 'sync' && changes.checkInterval) await ensurePeriodicAlarm();
        if (namespace === 'sync' && changes.maxNotifications) {
          const inbox = await notificationManager.getCachedNotifications();
          if (inbox.profileId && !inbox.syncHealth?.stale) {
            notificationManager.updateBadgeFromHistory(inbox.notifications);
          }
        }
      }).catch(error => console.error('Failed to reload settings:', error));
    }
    if (namespace === 'sync' && changes.language) {
      notificationManager.loadLanguage();
    }
  });

  // Message handlers
  chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    const diagnosticResponse = diagnostics.handleMessage(request, sender, notificationManager, sendResponse);
    if (diagnosticResponse !== null) return diagnosticResponse;

    const getErrorMessage = error => error?.message || String(error);

    const handleAsyncResponse = (task, errorMapper = getErrorMessage) => {
      (async () => {
        try {
          const result = await task();
          sendResponse(result);
        } catch (error) {
          console.error(`Message handler failed for action: ${request.action}`, error);
          const fallbackErrorMessage = getErrorMessage(error);
          let mappedErrorMessage;

          try {
            mappedErrorMessage = errorMapper(error);
          } catch (mappingError) {
            mappedErrorMessage = getErrorMessage(mappingError) || fallbackErrorMessage;
          }

          sendResponse({
            success: false,
            error: mappedErrorMessage || fallbackErrorMessage
          });
        }
      })();

      return true;
    };

    switch (request.action) {
      case 'getNotifications':
        return handleAsyncResponse(() => notificationManager.getCachedNotifications());

      case 'getCachedNotifications':
        return handleAsyncResponse(() => notificationManager.getCachedNotifications());

      case 'markAsRead':
        return handleAsyncResponse(async () => {
          if (!request.profileId) throw new Error('profileMismatch');
          await notificationManager.markAsRead(request.notificationId, request.profileId);
          return { success: true };
        });

      case 'markAllAsRead':
        return handleAsyncResponse(async () => {
          if (!request.profileId) throw new Error('profileMismatch');
          await notificationManager.markAllAsRead(request.profileId);
          return { success: true };
        });

      case 'testConnection':
        if (!request.redmineUrl || !request.apiKey) {
          sendResponse({ success: false, error: notificationManager.translate('missingRequiredSettings') });
          return;
        }

        const api = new RedmineAPI(request.redmineUrl, request.apiKey);
        return handleAsyncResponse(() => api.testConnection());

      case 'refreshNotifications':
        return handleAsyncResponse(async () => {
          const syncResult = await notificationManager.requestSync('popup');
          return { ...syncResult, ...await notificationManager.getCachedNotifications() };
        });

      case 'forceRefreshNotifications':
        return handleAsyncResponse(async () => {
          const syncResult = await notificationManager.forceRefreshNotifications();
          return { ...syncResult, ...await notificationManager.getCachedNotifications() };
        });

      case 'clearNotificationHistory':
        return handleAsyncResponse(async () => {
          if (!request.profileId) throw new Error('profileMismatch');
          await notificationManager.clearNotificationHistory(request.profileId);
          return { success: true };
        });

      case 'getIssueActionContext':
        return handleAsyncResponse(
          () => notificationManager.getIssueActionContext(request.issueId, request.profileId, request.notificationId),
          error => notificationManager.resolveIssueActionError(error)
        );

      case 'applyIssueChanges':
        return handleAsyncResponse(
          () => notificationManager.applyIssueChanges(request.issueId, request.changes, request.profileId, request.notificationId, {
            allowRetryAfterVerification: request.allowRetryAfterVerification === true
          }),
          error => notificationManager.resolveIssueActionError(error)
        );

      case 'getSettings':
        // Add a debug endpoint to check current settings
        return handleAsyncResponse(async () => {
          await notificationManager.loadSettings();
          const alarm = await new Promise(resolve => {
            chrome.alarms.get(ALARM_NAME, currentAlarm => {
              resolve(currentAlarm);
            });
          });

          const safeSettings = {
            ...notificationManager.settings,
            apiKey: notificationManager.settings.apiKey ? '[CONFIGURED]' : '[NOT_CONFIGURED]'
          };

          return {
            success: true,
            settings: safeSettings,
            alarmActive: !!alarm,
            alarmInfo: alarm || null
          };
        });

      case 'getNotificationProjects':
        return handleAsyncResponse(async () => {
          const result = await notificationManager.getNotificationProjects({
            forceRefresh: request.forceRefresh === true
          });
          return {
            success: true,
            ...result
          };
        });

      default:
        sendResponse({
          success: false,
          error: `Unknown action: ${request.action}`
        });
        return false;
    }
  });

  // Notification click handler
  chrome.notifications.onClicked.addListener((notificationId) => {
    if (notificationId === HOST_PERMISSION_RECOVERY_NOTIFICATION_ID && chrome.runtime.openOptionsPage) {
      chrome.runtime.openOptionsPage();
      return;
    }

    notificationManager.handleDesktopClick(notificationId)
      .catch(error => console.error('Desktop notification click failed:', error));
  });

  chrome.notifications.onButtonClicked?.addListener((notificationId, buttonIndex) => {
    notificationManager.handleDesktopButton(notificationId, buttonIndex)
      .catch(error => console.error('Desktop notification button failed:', error));
  });

  chrome.notifications.onClosed?.addListener(notificationId => {
    notificationManager.removeDesktopMapping(notificationId)
      .catch(error => console.error('Desktop notification cleanup failed:', error));
  });

  return ensurePeriodicAlarm;
}
