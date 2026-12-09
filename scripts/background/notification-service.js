/* global RedmineAPI, MAX_REQUEST_RETRIES */
/* exported NotificationManager, HOST_PERMISSION_RECOVERY_NOTIFICATION_ID, RETRY_ALARM_NAME, RETRY_METADATA_KEY */

const HOST_PERMISSION_RECOVERY_NOTIFICATION_ID = 'host-permission-recovery';
const NOTIFICATION_HISTORY_STORAGE_KEY = 'notificationHistory';
const MAX_NOTIFICATION_HISTORY_ITEMS = 100;
const NOTIFICATION_PROJECT_CACHE_STORAGE_KEY = 'notificationProjectMetadataCache';
const NOTIFICATION_PROJECT_CACHE_TTL_MS = 5 * 60 * 1000;
const MAX_READ_NOTIFICATIONS = 1000;
const RETRY_ALARM_NAME = 'redmine-notification-retry';
const RETRY_METADATA_KEY = 'notificationRetryV1';
const MAX_ISSUE_STATES = 5000;
const FULL_RECONCILIATION_INTERVAL_MS = 24 * 60 * 60 * 1000;
const DESKTOP_MAPPING_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_DESKTOP_MAPPINGS = 100;

class NotificationManager {
  constructor({ recordSyncResult } = {}) {
    this.recordSyncResult = recordSyncResult;
    this.notifications = new Map();
    this.notificationHistoryStorageKey = NOTIFICATION_HISTORY_STORAGE_KEY;
    this.notificationHistoryLimit = MAX_NOTIFICATION_HISTORY_ITEMS;
    this.settings = this.getDefaultSettings();
    this.settingsLoaded = false;
    this.settingsLoadPromise = undefined;
    this.settingsRevision = 0;
    this.configRevision = 0;
    this.credentialBindingId = undefined;
    this.i18n = new globalThis.I18nManager();
    const profileStateManagerClass = globalThis.ProfileStateManager;
    this.profileState = profileStateManagerClass ? new profileStateManagerClass(chrome.storage) : null;
    this.activeProfile = null;
    this.checkPromise = null;
    this.profileMutations = new Map();
    this.activeIssueWrites = new Set();
    this.loadSettings().catch(error => {
      console.error('Failed to preload settings:', error);
    });
    this.loadLanguage();
  }

  getDefaultSettings() {
    const configManagerClass = globalThis.ConfigManager;
    if (configManagerClass?.normalizeRuntimeSettings) {
      return configManagerClass.normalizeRuntimeSettings({}, {});
    }

    return {
      redmineUrl: '',
      apiKey: '',
      checkInterval: 15,
      enableNotifications: true,
      enableSound: true,
      maxNotifications: 50,
      readNotifications: [],
      onlyMyProjects: true,
      includeWatchedIssues: false
    };
  }

  async loadLanguage() {
    return this.i18n.loadLanguage();
  }

  translate(key, substitutions = []) {
    return this.i18n.translate(key, substitutions);
  }

  getFallbackTranslation(key, fallbackMessage) {
    return this.i18n.getTranslations()[key]?.message || fallbackMessage;
  }

  normalizeStorageResult(result) {
    const configManagerClass = globalThis.ConfigManager;
    return configManagerClass?.normalizeStorageResult
      ? configManagerClass.normalizeStorageResult(result)
      : (result && typeof result === 'object' ? result : {});
  }

  normalizeProjectMetadataRecord(project) {
    if (!project || typeof project !== 'object' || !Number.isInteger(project.id)) {
      return undefined;
    }

    const trimmedName = typeof project.name === 'string' ? project.name.trim() : '';
    if (!trimmedName) {
      return undefined;
    }

    return {
      id: project.id,
      name: trimmedName,
      identifier: typeof project.identifier === 'string' ? project.identifier.trim() : ''
    };
  }

  normalizeProjectMetadataRecords(projects) {
    if (!Array.isArray(projects)) {
      return [];
    }

    return projects
      .map(project => this.normalizeProjectMetadataRecord(project))
      .filter(Boolean)
      .sort((left, right) => left.name.localeCompare(right.name) || left.id - right.id);
  }

  async loadCachedNotificationProjects(redmineUrl, profileId = this.activeProfile?.profileId) {
    if (profileId && this.profileState) {
      const cacheEntry = await this.profileState.read(profileId, 'projectCache', null);
      if (!cacheEntry || cacheEntry.redmineUrl !== redmineUrl) return undefined;
      const fetchedAt = Number(cacheEntry.fetchedAt);
      if (!Number.isFinite(fetchedAt) || Date.now() - fetchedAt > NOTIFICATION_PROJECT_CACHE_TTL_MS) return undefined;
      return { cached: true, projects: this.normalizeProjectMetadataRecords(cacheEntry.projects) };
    }
    const result = this.normalizeStorageResult(
      await chrome.storage.local.get([NOTIFICATION_PROJECT_CACHE_STORAGE_KEY])
    );
    const cacheEntry = result[NOTIFICATION_PROJECT_CACHE_STORAGE_KEY];
    if (!cacheEntry || typeof cacheEntry !== 'object' || cacheEntry.redmineUrl !== redmineUrl) {
      return undefined;
    }

    const fetchedAt = Number.isFinite(cacheEntry.fetchedAt)
      ? cacheEntry.fetchedAt
      : Date.parse(cacheEntry.fetchedAt);
    if (!Number.isFinite(fetchedAt) || Date.now() - fetchedAt > NOTIFICATION_PROJECT_CACHE_TTL_MS) {
      return undefined;
    }

    return {
      cached: true,
      projects: this.normalizeProjectMetadataRecords(cacheEntry.projects)
    };
  }

  async saveNotificationProjectsCache(redmineUrl, projects, profileId = this.activeProfile?.profileId) {
    const normalizedProjects = this.normalizeProjectMetadataRecords(projects);
    const cacheEntry = { redmineUrl, fetchedAt: Date.now(), projects: normalizedProjects };
    if (profileId && this.profileState) {
      await this.profileState.write(profileId, 'projectCache', cacheEntry);
    } else {
      await chrome.storage.local.set({ [NOTIFICATION_PROJECT_CACHE_STORAGE_KEY]: cacheEntry });
    }

    return normalizedProjects;
  }

  parseHistoryDate(value) {
    const date = value instanceof Date ? value : new Date(value);
    return Number.isNaN(date.getTime()) ? new Date(0) : date;
  }

  normalizeChangeSummary(changeSummary) {
    if (!Array.isArray(changeSummary)) {
      return [];
    }

    return changeSummary
      .filter(item => item && typeof item === 'object' && typeof item.field === 'string')
      .map(item => ({
        field: item.field,
        from: item.from === undefined || item.from === null ? '' : String(item.from),
        to: item.to === undefined || item.to === null ? '' : String(item.to)
      }));
  }

  normalizeIssueSnapshot(snapshot) {
    if (!snapshot || typeof snapshot !== 'object') {
      return undefined;
    }

    return {
      subject: typeof snapshot.subject === 'string' ? snapshot.subject : '',
      status: typeof snapshot.status === 'string' ? snapshot.status : '',
      priority: typeof snapshot.priority === 'string' ? snapshot.priority : '',
      assigneeId: Number.isInteger(snapshot.assigneeId) ? snapshot.assigneeId : undefined,
      assigneeName: typeof snapshot.assigneeName === 'string' ? snapshot.assigneeName : '',
      updatedOn: Number.isFinite(snapshot.updatedOn) ? snapshot.updatedOn : 0
    };
  }

  normalizeNotificationHistoryRecord(record) {
    if (!record || typeof record !== 'object') {
      return undefined;
    }

    const id = typeof record.id === 'string' ? record.id : '';
    if (!id) {
      return undefined;
    }

    const updatedOn = this.parseHistoryDate(record.updatedOn);

    return {
      id,
      profileId: typeof record.profileId === 'string' ? record.profileId : '',
      issueId: Number.isInteger(record.issueId) ? record.issueId : undefined,
      title: typeof record.title === 'string' ? record.title : '',
      project: typeof record.project === 'string' ? record.project : '',
      author: typeof record.author === 'string' ? record.author : '',
      status: typeof record.status === 'string' ? record.status : '',
      priority: typeof record.priority === 'string' ? record.priority : '',
      assigneeId: Number.isInteger(record.assigneeId) ? record.assigneeId : undefined,
      assigneeName: typeof record.assigneeName === 'string' ? record.assigneeName : '',
      projectId: Number.isInteger(record.projectId) ? record.projectId : undefined,
      updatedOn,
      url: typeof record.url === 'string' ? record.url : '',
      read: record.read === true,
      isUpdated: record.isUpdated === true,
      bundleCount: Number.isSafeInteger(record.bundleCount) && record.bundleCount > 0
        ? record.bundleCount
        : 1,
      sourceType: typeof record.sourceType === 'string' ? record.sourceType : 'unknown',
      changeSummary: this.normalizeChangeSummary(record.changeSummary),
      lastSeenState: this.normalizeIssueSnapshot(record.lastSeenState)
    };
  }

  serializeNotificationHistoryRecord(record) {
    const normalizedRecord = this.normalizeNotificationHistoryRecord(record);
    if (!normalizedRecord) {
      return undefined;
    }

    return {
      ...normalizedRecord,
      updatedOn: normalizedRecord.updatedOn.toISOString()
    };
  }

  applyNotificationHistoryRetention(records) {
    return (Array.isArray(records) ? records : [])
      .map(record => this.normalizeNotificationHistoryRecord(record))
      .filter(Boolean)
      .sort((left, right) => right.updatedOn - left.updatedOn)
      .slice(0, this.notificationHistoryLimit);
  }

  withProfileMutation(profileId, task) {
    const key = profileId ?? null;
    const previous = this.profileMutations.get(key) || Promise.resolve();
    const current = previous.catch(() => {}).then(task);
    this.profileMutations.set(key, current);
    return current.finally(() => {
      if (this.profileMutations.get(key) === current) this.profileMutations.delete(key);
    });
  }

  async loadNotificationHistory(profileId = this.activeProfile?.profileId) {
    if (this.profileState) {
      if (!profileId) return [];
      const serverScope = this.activeProfile?.profileId === profileId ? this.activeProfile.serverScope : null;
      const history = await this.profileState.read(profileId, 'history', []);
      const scopedHistory = serverScope && Array.isArray(history)
        ? history.filter(record => record?.profileId === profileId
          && this.profileState.matchesIssueUrl(serverScope, record.url, record.issueId))
        : history;
      return this.applyNotificationHistoryRetention(scopedHistory);
    }
    const result = this.normalizeStorageResult(
      await chrome.storage.local.get([this.notificationHistoryStorageKey])
    );
    const history = Array.isArray(result[this.notificationHistoryStorageKey])
      ? result[this.notificationHistoryStorageKey]
      : [];

    return this.applyNotificationHistoryRetention(history);
  }

  async saveNotificationHistory(history) {
    const retainedHistory = this.applyNotificationHistoryRetention(history);
    const serializedHistory = retainedHistory
      .map(record => this.serializeNotificationHistoryRecord(record))
      .filter(Boolean);

    if (this.profileState) {
      await this.profileState.write(this.activeProfile?.profileId, 'history', serializedHistory);
    } else {
      await chrome.storage.local.set({ [this.notificationHistoryStorageKey]: serializedHistory });
    }

    return retainedHistory;
  }

  async mergeNotificationHistory(notifications, { readNotificationIds = [] } = {}) {
    const existingHistory = await this.loadNotificationHistory();
    const historyById = new Map(existingHistory.map(record => [record.id, record]));
    const readNotificationSet = new Set(Array.isArray(readNotificationIds) ? readNotificationIds : []);

    (Array.isArray(notifications) ? notifications : []).forEach(notification => {
      const normalizedNotification = this.normalizeNotificationHistoryRecord(notification);
      if (!normalizedNotification) {
        return;
      }

      const existingRecord = historyById.get(normalizedNotification.id);
      const reconciledReadState = normalizedNotification.isUpdated
        ? normalizedNotification.read
        : normalizedNotification.read || existingRecord?.read === true || readNotificationSet.has(normalizedNotification.id);

      historyById.set(normalizedNotification.id, {
        ...existingRecord,
        ...normalizedNotification,
        read: reconciledReadState
      });
    });

    return this.saveNotificationHistory(Array.from(historyById.values()));
  }

  async loadSettings({ notifyPermissionRecovery = false } = {}) {
    if (this.settingsLoadPromise) {
      return this.settingsLoadPromise;
    }

    this.settingsLoadPromise = (async () => {
      let revision;
      do {
        revision = this.settingsRevision;
        await this.loadSettingsInternal({ notifyPermissionRecovery });
      } while (revision !== this.settingsRevision);
    })();

    try {
      return await this.settingsLoadPromise;
    } finally {
      this.settingsLoadPromise = undefined;
    }
  }

  async loadSettingsInternal({ notifyPermissionRecovery = false } = {}) {
    const settingsAtStart = this.settings;
    const revision = this.settingsRevision;
    const configManagerClass = globalThis.ConfigManager;
    if (configManagerClass?.migrateLegacyApiKey) {
      await configManagerClass.migrateLegacyApiKey();
    }

    const [syncResult, localResult] = await Promise.all([
      chrome.storage.sync.get(
        configManagerClass?.getSyncSettingKeys
          ? configManagerClass.getSyncSettingKeys()
          : [
              'redmineUrl',
              'checkInterval',
              'enableNotifications',
              'enableSound',
              'maxNotifications',
              'readNotifications',
              'onlyMyProjects',
              'includeWatchedIssues'
            ]
      ),
      chrome.storage.local.get(['apiKey', 'credentialBindingV1'])
    ]);

    const loadedSettings = configManagerClass?.normalizeRuntimeSettings
      ? configManagerClass.normalizeRuntimeSettings(syncResult, localResult)
      : this.getDefaultSettings();
    // Do not let an older asynchronous load overwrite settings explicitly replaced
    // while storage reads were in flight (for example immediately after saving credentials).
    if (revision !== this.settingsRevision || this.settings !== settingsAtStart) return;
    const bindingId = localResult?.credentialBindingV1?.bindingId;
    if (settingsAtStart.redmineUrl !== loadedSettings.redmineUrl || settingsAtStart.apiKey !== loadedSettings.apiKey
        || this.credentialBindingId !== bindingId) {
      this.invalidateConnection();
    }
    this.credentialBindingId = bindingId;
    this.settings = loadedSettings;
    this.settingsLoaded = true;

    await this.syncHostPermissionRecoveryState({ notify: notifyPermissionRecovery });

    console.log('Settings loaded:', {
      redmineUrl: this.settings.redmineUrl ? '[CONFIGURED]' : '[NOT_CONFIGURED]',
      apiKey: this.settings.apiKey ? '[CONFIGURED]' : '[NOT_CONFIGURED]',
      checkInterval: this.settings.checkInterval,
      enableNotifications: this.settings.enableNotifications,
      enableSound: this.settings.enableSound,
      maxNotifications: this.settings.maxNotifications,
      onlyMyProjects: this.settings.onlyMyProjects,
      includeWatchedIssues: this.settings.includeWatchedIssues,
      notificationProjectRules: this.settings.notificationProjectRules,
      notificationChangeFilters: this.settings.notificationChangeFilters,
      notificationQuietHours: this.settings.notificationQuietHours,
      notificationBundling: this.settings.notificationBundling
    });
  }

  async ensureSettingsLoaded() {
    if (this.settingsLoaded) {
      return this.settings;
    }

    await this.loadSettings();
    return this.settings;
  }

  invalidateConnection() {
    this.configRevision += 1;
    this.activeProfile = null;
    this.notifications.clear();
    this.updateBadge(0);
  }

  async captureConfigContext() {
    await this.ensureSettingsLoaded();
    const { redmineUrl, apiKey } = this.settings;
    if (!redmineUrl || !apiKey) throw new Error('missingRequiredSettings');
    const server = globalThis.ConfigManager.validateRedmineUrl(redmineUrl);
    if (!server.valid) throw new Error(server.messageKey);
    return Object.freeze({
      redmineUrl: server.normalizedUrl,
      apiKey,
      serverScope: server.normalizedUrl,
      bindingId: this.credentialBindingId,
      revision: this.configRevision,
      settings: Object.freeze({ ...this.settings })
    });
  }

  assertConfigContext(context) {
    if (context.revision !== this.configRevision || context.apiKey !== this.settings.apiKey
        || context.serverScope !== globalThis.ConfigManager.validateRedmineUrl(this.settings.redmineUrl).normalizedUrl
        || context.bindingId !== this.credentialBindingId) {
      const error = new Error('profileMismatch');
      error.code = 'profileMismatch';
      throw error;
    }
  }

  async assertProfileContext(context, profileId) {
    this.assertConfigContext(context);
    if (!this.profileState) return;
    if (!profileId || this.activeProfile?.profileId !== profileId) {
      const error = new Error('profileMismatch');
      error.code = 'profileMismatch';
      throw error;
    }
    await this.profileState.assertActiveProfile(profileId);
    this.assertConfigContext(context);
  }

  async resolveActiveProfile(apiClient, context) {
    if (!this.profileState) return null;
    const connection = context || await this.captureConfigContext();
    const api = apiClient || await this.createApiClient(connection);
    const user = await api.getCurrentUser();
    this.assertConfigContext(connection);
    const identity = await this.profileState.createProfileIdentity(
      connection.redmineUrl, user.id, connection.apiKey, connection.bindingId
    );
    return this.withProfileMutation(identity.profileId, async () => {
      this.assertConfigContext(connection);
      if (this.activeProfile?.profileId === identity.profileId) return this.activeProfile;
      if (this.activeProfile?.profileId) await this.clearRetryMetadata();
      const active = await this.profileState.initializeAndActivate(identity, () => this.assertConfigContext(connection));
      this.assertConfigContext(connection);
      this.activeProfile = active;
      this.notifications.clear();
      return active;
    });
  }

  async restoreActiveProfile(context) {
    if (!this.profileState) return null;
    await this.ensureSettingsLoaded();
    if (!this.settings.redmineUrl || !this.settings.apiKey) return null;
    const connection = context || await this.captureConfigContext();
    this.assertConfigContext(connection);
    const restored = await this.profileState.restoreActiveProfile(connection.redmineUrl);
    this.assertConfigContext(connection);
    if (restored) {
      this.activeProfile = restored;
    }
    return restored;
  }

  async requireProfile(profileId, context) {
    if (!this.profileState) return this.activeProfile;
    const connection = context || await this.captureConfigContext();
    if (!this.activeProfile) await this.restoreActiveProfile(connection);
    if (!profileId && !this.activeProfile) await this.resolveActiveProfile(undefined, connection);
    await this.assertProfileContext(connection, profileId || this.activeProfile?.profileId);
    return this.activeProfile;
  }

  async assertNotificationOwnership(notificationId, profileId, context, issueId) {
    if (!this.profileState) return this.activeProfile;
    if (!profileId || !notificationId) throw new Error('profileMismatch');
    const profile = await this.requireProfile(profileId, context);
    const history = await this.loadNotificationHistory();
    const record = this.notifications.get(notificationId) || history.find(item => item.id === notificationId);
    if (!record || record.profileId !== profile.profileId
        || (issueId !== undefined && record.issueId !== Number(issueId))
        || (context && this.profileState.matchesIssueUrl
          && !this.profileState.matchesIssueUrl(context.serverScope, record.url, record.issueId))) {
      throw new Error('profileMismatch');
    }
    if (context) await this.assertProfileContext(context, profile.profileId);
    return profile;
  }

  resolveErrorMessage(message) {
    const translated = this.translate(message);
    if (translated !== message) {
      return translated;
    }

    const configManagerClass = globalThis.ConfigManager;
    if (configManagerClass?.redactSensitiveText) {
      const sanitizedMessage = configManagerClass.redactSensitiveText(message);
      if (sanitizedMessage) {
        return sanitizedMessage;
      }
    }

    return message;
  }

  getConfiguredHostPermissionState(settings = this.settings) {
    if (!settings?.redmineUrl || !settings?.apiKey) {
      return { configured: false };
    }

    const configManagerClass = globalThis.ConfigManager;
    const validation = configManagerClass?.validateRedmineUrl
      ? configManagerClass.validateRedmineUrl(settings.redmineUrl)
      : { valid: true, originPattern: undefined };

    if (!validation.valid) {
      return {
        configured: true,
        valid: false,
        errorMessage: validation.messageKey || 'invalidUrlFormat'
      };
    }

    return {
      configured: true,
      valid: true,
      validation,
      permissionRequest: validation.originPattern
        ? { origins: [validation.originPattern] }
        : undefined
    };
  }

  async notifyHostPermissionRecovery(normalizedUrl) {
    if (!chrome.notifications?.create || !chrome.storage?.local) {
      return;
    }

    const result = this.normalizeStorageResult(
      await chrome.storage.local.get(['hostPermissionRecoveryNotifiedFor'])
    );
    if (result.hostPermissionRecoveryNotifiedFor === normalizedUrl) {
      return;
    }

    chrome.notifications.create(
      HOST_PERMISSION_RECOVERY_NOTIFICATION_ID,
      {
        type: 'basic',
        iconUrl: 'icons/icon48.png',
        title: this.getFallbackTranslation('extName', 'MewMewNotification'),
        message: this.getFallbackTranslation(
          'hostPermissionRequired',
          'Grant host access for the configured Redmine server before syncing'
        ),
        contextMessage: normalizedUrl
      },
      () => {
        if (chrome.runtime.lastError) {
          console.error('Failed to create host permission recovery notification:', chrome.runtime.lastError);
        }
      }
    );

    await chrome.storage.local.set({
      hostPermissionRecoveryNotifiedFor: normalizedUrl
    });
  }

  async clearHostPermissionRecoveryState() {
    if (!chrome.storage?.local) {
      return;
    }

    const result = this.normalizeStorageResult(
      await chrome.storage.local.get(['lastErrorCode'])
    );

    await chrome.storage.local.remove([
      'hostPermissionRecoveryRequired',
      'hostPermissionRecoveryUrl',
      'hostPermissionRecoveryOrigin',
      'hostPermissionRecoveryNotifiedFor'
    ]);

    if (chrome.notifications?.clear) {
      chrome.notifications.clear(HOST_PERMISSION_RECOVERY_NOTIFICATION_ID, () => {});
    }

    if (result.lastErrorCode === 'hostPermissionRequired') {
      await chrome.storage.local.set({
        lastError: null,
        lastErrorCode: null,
        lastErrorTime: null,
        shouldRetry: null
      });

      const unreadCount = Array.from(this.notifications.values()).filter(notification => !notification.read).length;
      this.updateBadge(unreadCount);
      chrome.action.setTitle({
        title: this.getFallbackTranslation('extName', 'MewMewNotification')
      });
    }
  }

  async syncHostPermissionRecoveryState({ notify = false } = {}) {
    const permissionState = this.getConfiguredHostPermissionState();
    if (!permissionState.configured || !permissionState.valid || !chrome.permissions?.contains || !permissionState.permissionRequest) {
      await this.clearHostPermissionRecoveryState();
      return;
    }

    const hasPermission = await chrome.permissions.contains(permissionState.permissionRequest);
    if (hasPermission) {
      await this.clearHostPermissionRecoveryState();
      return;
    }

    const errorMessage = this.getFallbackTranslation(
      'hostPermissionRequired',
      'Grant host access for the configured Redmine server before syncing'
    );

    await chrome.storage.local.set({
      hostPermissionRecoveryRequired: true,
      hostPermissionRecoveryUrl: permissionState.validation.normalizedUrl,
      hostPermissionRecoveryOrigin: permissionState.validation.originPattern,
      lastError: errorMessage,
      lastErrorCode: 'hostPermissionRequired',
      lastErrorTime: Date.now(),
      shouldRetry: false
    });

    chrome.action.setBadgeText({ text: '!' });
    chrome.action.setBadgeBackgroundColor({ color: '#ff4444' });
    chrome.action.setTitle({ title: `Error: ${errorMessage}` });

    if (notify) {
      await this.notifyHostPermissionRecovery(permissionState.validation.normalizedUrl);
    }
  }

  async ensureConfiguredHostAccess(context) {
    const permissionState = this.getConfiguredHostPermissionState(context);
    if (!permissionState.configured) {
      return;
    }

    if (!permissionState.valid) {
      throw new Error(permissionState.errorMessage);
    }

    if (!chrome.permissions?.contains || !permissionState.permissionRequest) {
      return;
    }

    const hasPermission = await chrome.permissions.contains(permissionState.permissionRequest);

    if (!hasPermission) {
      throw new Error('hostPermissionRequired');
    }
  }

  async createApiClient(context) {
    const connection = context || await this.captureConfigContext();
    this.assertConfigContext(connection);
    await this.ensureConfiguredHostAccess(connection);
    this.assertConfigContext(connection);
    return new RedmineAPI(connection.redmineUrl, connection.apiKey);
  }

  async getNotificationProjects({ forceRefresh = false } = {}) {
    const connection = await this.captureConfigContext();
    const api = await this.createApiClient(connection);
    const profile = this.activeProfile
      || await this.restoreActiveProfile(connection)
      || await this.resolveActiveProfile(api, connection);
    const profileId = profile?.profileId;
    api.beforeRequest = () => this.assertProfileContext(connection, profileId);

    if (!forceRefresh) {
      const cachedProjects = await this.loadCachedNotificationProjects(connection.redmineUrl, profileId);
      await api.beforeRequest();
      if (cachedProjects) {
        return cachedProjects;
      }
    }

    const response = await api.getProjects();
    await api.beforeRequest();
    const projects = await this.saveNotificationProjectsCache(connection.redmineUrl, response.projects, profileId);
    await api.beforeRequest();

    return {
      cached: false,
      projects
    };
  }

  buildNotificationFromIssue(issue, existingNotification = {}, {
    profileId = this.activeProfile?.profileId, settings = this.settings
  } = {}) {
    const lastSeenState = existingNotification.lastSeenState || this.buildIssueSnapshot(issue);
    const updatedOn = new Date(issue.updated_on);

    return {
      id: typeof existingNotification.id === 'string' && existingNotification.id
        ? existingNotification.id
        : this.createNotificationRecordId(issue, updatedOn, settings),
      issueId: issue.id,
      profileId: profileId || existingNotification.profileId || '',
      title: `#${issue.id}: ${issue.subject}`,
      project: issue.project?.name || this.translate('unknownProject'),
      author: issue.author?.name || this.translate('unknownAuthor'),
      status: issue.status?.name || this.translate('unknownStatus'),
      priority: issue.priority?.name || this.translate('normalPriority'),
      assigneeId: issue.assigned_to?.id,
      assigneeName: issue.assigned_to?.name || '',
      projectId: issue.project?.id,
      updatedOn,
      url: `${settings.redmineUrl}/issues/${issue.id}`,
      read: existingNotification.read === true,
      isUpdated: existingNotification.isUpdated === true,
      bundleCount: Number.isSafeInteger(existingNotification.bundleCount) && existingNotification.bundleCount > 0
        ? existingNotification.bundleCount
        : 1,
      sourceType: issue.sourceType || existingNotification.sourceType || 'unknown',
      changeSummary: this.normalizeChangeSummary(existingNotification.changeSummary),
      lastSeenState
    };
  }

  buildIssueSnapshot(issue) {
    return {
      subject: typeof issue?.subject === 'string' ? issue.subject : '',
      status: typeof issue?.status?.name === 'string' ? issue.status.name : '',
      priority: typeof issue?.priority?.name === 'string' ? issue.priority.name : '',
      assigneeId: Number.isInteger(issue?.assigned_to?.id) ? issue.assigned_to.id : undefined,
      assigneeName: typeof issue?.assigned_to?.name === 'string' ? issue.assigned_to.name : '',
      updatedOn: new Date(issue?.updated_on).getTime()
    };
  }

  buildIssueChangeSummary(previousState, currentState) {
    const previousSnapshot = this.normalizeIssueSnapshot(previousState);
    const currentSnapshot = this.normalizeIssueSnapshot(currentState);

    if (!previousSnapshot || !currentSnapshot) {
      return [];
    }

    const changes = [];
    const compareTextField = (field, fromValue, toValue) => {
      const normalizedFrom = fromValue || '';
      const normalizedTo = toValue || '';
      if (normalizedFrom !== normalizedTo) {
        changes.push({
          field,
          from: normalizedFrom,
          to: normalizedTo
        });
      }
    };

    compareTextField('subject', previousSnapshot.subject, currentSnapshot.subject);
    compareTextField('status', previousSnapshot.status, currentSnapshot.status);
    compareTextField('priority', previousSnapshot.priority, currentSnapshot.priority);

    if (
      previousSnapshot.assigneeId !== currentSnapshot.assigneeId ||
      previousSnapshot.assigneeName !== currentSnapshot.assigneeName
    ) {
      changes.push({
        field: 'assignee',
        from: previousSnapshot.assigneeName,
        to: currentSnapshot.assigneeName
      });
    }

    return changes;
  }

  getNotificationProjectRules(settings = this.settings) {
    const configManagerClass = globalThis.ConfigManager;
    if (configManagerClass?.normalizeNotificationProjectRules) {
      return configManagerClass.normalizeNotificationProjectRules(settings?.notificationProjectRules);
    }

    return {
      mode: 'all',
      includeProjectIds: [],
      excludeProjectIds: []
    };
  }

  getNotificationChangeFilters(settings = this.settings) {
    const configManagerClass = globalThis.ConfigManager;
    if (configManagerClass?.normalizeNotificationChangeFilters) {
      return configManagerClass.normalizeNotificationChangeFilters(settings?.notificationChangeFilters);
    }

    return {
      status: true,
      assignee: true,
      priority: true,
      comment: true,
      generic: true
    };
  }

  getNotificationQuietHours(settings = this.settings) {
    const configManagerClass = globalThis.ConfigManager;
    if (configManagerClass?.normalizeNotificationQuietHours) {
      return configManagerClass.normalizeNotificationQuietHours(settings?.notificationQuietHours);
    }

    return {
      enabled: false,
      start: '22:00',
      end: '08:00'
    };
  }

  getNotificationBundling(settings = this.settings) {
    const configManagerClass = globalThis.ConfigManager;
    if (configManagerClass?.normalizeNotificationBundling) {
      return configManagerClass.normalizeNotificationBundling(settings?.notificationBundling);
    }

    return {
      enabled: false,
      windowMinutes: 5
    };
  }

  createNotificationRecordId(issue, updatedOn = issue?.updated_on, settings = this.settings) {
    const normalizedIssueId = Number.isInteger(issue?.id)
      ? issue.id
      : Number.parseInt(issue?.issueId, 10);
    const bundling = this.getNotificationBundling(settings);

    if (!bundling.enabled || !Number.isSafeInteger(normalizedIssueId) || normalizedIssueId <= 0) {
      return `issue_${normalizedIssueId}`;
    }

    const updatedTimestamp = updatedOn instanceof Date
      ? updatedOn.getTime()
      : Number.isFinite(updatedOn)
        ? updatedOn
        : new Date(updatedOn).getTime();

    return `issue_${normalizedIssueId}_${Number.isFinite(updatedTimestamp) ? updatedTimestamp : Date.now()}`;
  }

  getNotificationsForIssue(issueId) {
    const normalizedIssueId = Number.parseInt(issueId, 10);
    if (!Number.isSafeInteger(normalizedIssueId) || normalizedIssueId <= 0) {
      return [];
    }

    return Array.from(this.notifications.values())
      .filter(notification => notification.issueId === normalizedIssueId)
      .sort((left, right) => right.updatedOn - left.updatedOn);
  }

  findLatestNotificationForIssue(issueId) {
    return this.getNotificationsForIssue(issueId)[0];
  }

  findBundlingTarget(issueId, updatedOn, issueHistory, settings = this.settings) {
    const bundling = this.getNotificationBundling(settings);
    if (!bundling.enabled) {
      return undefined;
    }

    const updatedTimestamp = updatedOn instanceof Date
      ? updatedOn.getTime()
      : Number.isFinite(updatedOn)
        ? updatedOn
        : new Date(updatedOn).getTime();
    if (!Number.isFinite(updatedTimestamp)) {
      return undefined;
    }

    const bundlingWindowMs = bundling.windowMinutes * 60 * 1000;

    const candidates = issueHistory
      ? Array.from(issueHistory.values()).sort((left, right) => right.updatedOn - left.updatedOn)
      : this.getNotificationsForIssue(issueId);
    return candidates.find(notification => {
      const notificationTimestamp = notification.updatedOn instanceof Date
        ? notification.updatedOn.getTime()
        : new Date(notification.updatedOn).getTime();

      return Number.isFinite(notificationTimestamp)
        && updatedTimestamp >= notificationTimestamp
        && updatedTimestamp - notificationTimestamp <= bundlingWindowMs;
    });
  }

  mergeChangeSummary(existingSummary, nextSummary) {
    const mergedByField = new Map();

    this.normalizeChangeSummary(existingSummary).forEach(change => {
      mergedByField.set(change.field, { ...change });
    });

    this.normalizeChangeSummary(nextSummary).forEach(change => {
      const existingChange = mergedByField.get(change.field);
      if (!existingChange) {
        mergedByField.set(change.field, { ...change });
        return;
      }

      mergedByField.set(change.field, {
        field: change.field,
        from: existingChange.from || change.from,
        to: change.to
      });
    });

    return Array.from(mergedByField.values());
  }

  isProjectNotificationEligible(projectId, settings = this.settings) {
    const projectRules = this.getNotificationProjectRules(settings);
    const normalizedProjectId = Number.parseInt(projectId, 10);
    const hasProjectId = Number.isSafeInteger(normalizedProjectId) && normalizedProjectId > 0;

    if (projectRules.mode === 'include') {
      return hasProjectId && projectRules.includeProjectIds.includes(normalizedProjectId);
    }

    if (projectRules.mode === 'exclude') {
      return !hasProjectId || !projectRules.excludeProjectIds.includes(normalizedProjectId);
    }

    return true;
  }

  hasExplicitCommentActivity(issue) {
    if (!issue || typeof issue !== 'object') {
      return false;
    }

    const directNoteFields = ['notes', 'last_notes', 'lastNotes', 'journalNotes', 'lastJournalNotes'];
    if (directNoteFields.some(field => typeof issue[field] === 'string' && issue[field].trim())) {
      return true;
    }

    if (!Array.isArray(issue.journals)) {
      return false;
    }

    return issue.journals.some(journal => (
      journal
      && typeof journal === 'object'
      && typeof journal.notes === 'string'
      && journal.notes.trim()
    ));
  }

  classifyIssueUpdate(previousState, currentState, issue) {
    const changeSummary = this.buildIssueChangeSummary(previousState, currentState);
    const categories = new Set();

    changeSummary.forEach(change => {
      if (change.field === 'status' || change.field === 'assignee' || change.field === 'priority') {
        categories.add(change.field);
      }
    });

    if (this.hasExplicitCommentActivity(issue)) {
      categories.add('comment');
    }

    if (categories.size === 0) {
      categories.add('generic');
    }

    return Array.from(categories);
  }

  areNotificationChangeCategoriesEnabled(changeCategories, settings = this.settings) {
    const changeFilters = this.getNotificationChangeFilters(settings);
    const normalizedCategories = Array.isArray(changeCategories) && changeCategories.length > 0
      ? changeCategories
      : ['generic'];

    return normalizedCategories.some(category => {
      if (Object.prototype.hasOwnProperty.call(changeFilters, category)) {
        return changeFilters[category] !== false;
      }

      return changeFilters.generic !== false;
    });
  }

  isWithinQuietHours(referenceTime = new Date(), settings = this.settings) {
    const quietHours = this.getNotificationQuietHours(settings);
    if (!quietHours.enabled) {
      return false;
    }

    const [startHour, startMinute] = quietHours.start.split(':').map(value => Number.parseInt(value, 10));
    const [endHour, endMinute] = quietHours.end.split(':').map(value => Number.parseInt(value, 10));
    const startTotalMinutes = (startHour * 60) + startMinute;
    const endTotalMinutes = (endHour * 60) + endMinute;

    if (startTotalMinutes === endTotalMinutes) {
      return false;
    }

    const currentTotalMinutes = (referenceTime.getHours() * 60) + referenceTime.getMinutes();

    if (startTotalMinutes < endTotalMinutes) {
      return currentTotalMinutes >= startTotalMinutes && currentTotalMinutes < endTotalMinutes;
    }

    return currentTotalMinutes >= startTotalMinutes || currentTotalMinutes < endTotalMinutes;
  }

  evaluateNotificationCandidate(issue, previousState, currentState, settings = this.settings) {
    if (!this.isProjectNotificationEligible(issue?.project?.id, settings)) {
      return {
        retain: false,
        deliver: false,
        reason: 'project'
      };
    }

    if (!previousState) {
      const quietHoursSuppressed = this.isWithinQuietHours(undefined, settings);

      return {
        retain: true,
        deliver: !quietHoursSuppressed,
        quietHoursSuppressed,
        changeCategories: []
      };
    }

    const changeCategories = this.classifyIssueUpdate(previousState, currentState, issue);
    if (!this.areNotificationChangeCategoriesEnabled(changeCategories, settings)) {
      return {
        retain: false,
        deliver: false,
        reason: 'change-filter',
        changeCategories
      };
    }

    const quietHoursSuppressed = this.isWithinQuietHours(undefined, settings);

    return {
      retain: true,
      deliver: !quietHoursSuppressed,
      quietHoursSuppressed,
      changeCategories
    };
  }

  isConfirmedIssueAction(issue, current, previous, userId, changes) {
    if (!previous || !userId || current.updatedOn <= previous.updatedOn || !Array.isArray(issue.journals)) return false;
    const recentJournals = issue.journals.filter(journal => Date.parse(journal.created_on) > previous.updatedOn);
    if (recentJournals.length !== 1) return false;
    const [journal] = recentJournals;
    if (Number(journal.user?.id) !== userId || Date.parse(journal.created_on) !== current.updatedOn) return false;
    if ((journal.notes || '').trim() !== (typeof changes.reply === 'string' ? changes.reply.trim() : '')) return false;

    const expected = new Map();
    if (changes.statusId) expected.set('status_id', Number(changes.statusId));
    if (changes.assigneeId) expected.set('assigned_to_id', Number(changes.assigneeId));
    if ((changes.statusId && issue.status?.id !== Number(changes.statusId)) ||
      (changes.assigneeId && issue.assigned_to?.id !== Number(changes.assigneeId))) return false;
    if (!Array.isArray(journal.details) || !journal.details.every(detail =>
      detail.property === 'attr' && expected.get(detail.name) === Number(detail.new_value))) return false;

    const actual = new Set(journal.details.map(detail => detail.name));
    const allowedChanges = new Set();
    if (actual.has('status_id')) allowedChanges.add('status');
    if (actual.has('assigned_to_id')) allowedChanges.add('assignee');
    return this.buildIssueChangeSummary(previous, current).every(change => allowedChanges.has(change.field));
  }

  async syncUpdatedIssue(issue, { config, profile, changes, notificationId }) {
    const profileId = profile?.profileId;
    return this.withProfileMutation(profileId, async () => {
      if (profileId) await this.assertProfileContext(config, profileId);
      const history = await this.loadNotificationHistory(profileId);
      const existing = history.find(record => record.id === notificationId)
        || history.find(record => record.issueId === issue.id)
        || this.notifications.get(notificationId)
        || this.notifications.get(this.createNotificationRecordId(issue))
        || this.findLatestNotificationForIssue(issue.id)
        || {};
      const current = this.buildIssueSnapshot(issue);
      const notification = this.buildNotificationFromIssue(issue, {
        ...existing,
        id: existing.id || notificationId,
        isUpdated: false,
        changeSummary: this.buildIssueChangeSummary(existing.lastSeenState, current),
        lastSeenState: current
      }, profileId ? { profileId, settings: config.settings } : undefined);
      if (!profileId) return notification;

      const issueStates = await this.profileState.read(profileId, 'issueStates', {});
      await this.assertProfileContext(config, profileId);
      const previous = issueStates[issue.id];
      if (previous?.updatedOn > current.updatedOn && existing.id) return existing;
      // Only advance the saved snapshot when Redmine's journal identifies this action alone.
      if (!this.isConfirmedIssueAction(issue, current, previous, profile.userId, changes)) return notification;

      const retained = this.applyNotificationHistoryRetention([
        notification,
        ...history.filter(record => record.id !== notification.id)
      ]);
      await this.profileState.writeBatch(profileId, {
        issueStates: { ...issueStates, [issue.id]: current },
        history: retained.map(record => this.serializeNotificationHistoryRecord(record))
      });
      await this.assertProfileContext(config, profileId);
      this.notifications = new Map(retained.map(record => [record.id, record]));
      this.updateBadgeFromHistory(retained);
      return notification;
    });
  }

  formatIssueActionContext(context) {
    return {
      permissions: context.permissions,
      current: context.current,
      statusOptions: context.statusOptions,
      assigneeOptions: context.assigneeOptions
    };
  }

  resolveIssueActionError(error) {
    if (typeof error?.message === 'string') {
      if (error.status === 403 || (error.status === undefined && /403|forbidden/i.test(error.message))) {
        return this.translate('permissionDenied');
      }

      if (/Reply content is required/i.test(error.message)) {
        return this.translate('replyRequired');
      }

      if (/Reply content is too long/i.test(error.message)) {
        return this.translate('replyTooLong');
      }

      if (/Invalid (issue|status|assignee) id/i.test(error.message)) {
        return this.translate('issueActionValidationError');
      }

      if (/No issue changes provided/i.test(error.message)) {
        return this.translate('noChangesToSubmit');
      }
    }

    return this.resolveErrorMessage(error.message || String(error));
  }

  async getIssueActionContext(issueId, profileId, notificationId) {
    try {
      const config = this.profileState ? await this.captureConfigContext() : undefined;
      const profile = await this.assertNotificationOwnership(notificationId, profileId, config, issueId);
      const api = await this.createApiClient(config);
      if (profile) api.beforeRequest = () => this.assertProfileContext(config, profile.profileId);
      const context = await api.getIssueActionContext(issueId);
      const pending = profile
        ? await this.profileState.read(profile.profileId, 'issueWriteIntents', {})
        : {};
      await api.beforeRequest?.();

      return {
        success: true,
        context: this.formatIssueActionContext(context),
        requiresVerification: Boolean(pending[Number(issueId)])
      };
    } catch (error) {
      return {
        success: false,
        error: this.resolveIssueActionError(error),
        status: 'failure',
        requiresRefetch: false
      };
    }
  }

  async reserveIssueWrite(config, profileId, issueId, allowRetryAfterVerification) {
    const key = `${profileId}:${issueId}`;
    await this.withProfileMutation(profileId, async () => {
      await this.assertProfileContext(config, profileId);
      const intents = await this.profileState.read(profileId, 'issueWriteIntents', {});
      if (this.activeIssueWrites.has(key) || (intents[issueId] && !allowRetryAfterVerification)) {
        throw Object.assign(new Error('outcomeUnknown'), { code: 'outcomeUnknown' });
      }
      await this.assertProfileContext(config, profileId);
      await this.profileState.write(profileId, 'issueWriteIntents', { ...intents, [issueId]: true });
      this.activeIssueWrites.add(key);
    });
    return key;
  }

  async clearIssueWrite(config, profileId, issueId) {
    await this.withProfileMutation(profileId, async () => {
      await this.assertProfileContext(config, profileId);
      const intents = await this.profileState.read(profileId, 'issueWriteIntents', {});
      const remaining = { ...intents };
      delete remaining[issueId];
      await this.assertProfileContext(config, profileId);
      await this.profileState.write(profileId, 'issueWriteIntents', remaining);
    });
  }

  async applyIssueChanges(issueId, changes, profileId, notificationId, { allowRetryAfterVerification = false } = {}) {
    let intentKey;
    let config;
    let profile;
    let api;
    let committed = false;
    try {
      config = this.profileState ? await this.captureConfigContext() : undefined;
      profile = await this.assertNotificationOwnership(notificationId, profileId, config, issueId);
      api = await this.createApiClient(config);
      if (profile) {
        api.beforeRequest = () => this.assertProfileContext(config, profile.profileId);
        intentKey = await this.reserveIssueWrite(config, profile.profileId, Number(issueId), allowRetryAfterVerification);
      }
      let uncertain = false;
      try {
        await api.applyIssueChanges(issueId, changes);
        committed = true;
      } catch (error) {
        uncertain = error.code === 'outcomeUnknown';
        throw error;
      } finally {
        if (intentKey && !uncertain) {
          try {
            await this.clearIssueWrite(config, profile.profileId, Number(issueId));
          } catch (error) {
            console.warn('Failed to clear Redmine write intent:', error);
          }
        }
      }

      const context = await api.getIssueActionContext(issueId, { includeJournals: true });
      const notification = await this.syncUpdatedIssue(context.issue, { config, profile, changes, notificationId });

      return { success: true, status: 'committed', notification, context: this.formatIssueActionContext(context) };
    } catch (error) {
      if (committed) {
        return { success: true, status: 'committedNeedsRefresh', requiresRefetch: true };
      }
      return {
        success: false,
        error: this.resolveIssueActionError(error),
        status: error.code === 'outcomeUnknown' ? 'outcomeUnknown' : 'failure',
        requiresRefetch: error.code === 'outcomeUnknown'
      };
    } finally {
      if (intentKey) this.activeIssueWrites.delete(intentKey);
    }
  }

  createSyncResult(status, details = {}) {
    return {
      status,
      success: status === 'success',
      stale: details.stale === true,
      startedAt: details.startedAt || new Date().toISOString(),
      completedAt: new Date().toISOString(),
      lastSuccessAt: details.lastSuccessAt || null,
      errorCode: details.errorCode || null,
      retry: details.retry || null,
      trigger: details.trigger || 'unknown'
    };
  }

  requestSync(trigger = 'unknown', { force = false } = {}) {
    if (this.checkPromise) return this.checkPromise;
    this.checkPromise = this.checkNotifications({ trigger, force })
      .then(async result => {
        try {
          await this.recordSyncResult?.(result);
        } catch {
          console.warn('Could not retain a local diagnostic event');
        }
        return result;
      })
      .finally(() => {
        this.checkPromise = null;
      });
    return this.checkPromise;
  }

  matchesRetryContext(metadata, context, profileId) {
    if (!metadata) return false;
    if (metadata.serverScope) {
      return metadata.serverScope === context.serverScope && metadata.bindingId === (context.bindingId ?? null);
    }
    // Honor a pending retry written by the previous version for the same profile.
    return Boolean(profileId) && metadata.profileId === profileId;
  }

  async scheduleRetry(error, context, profileId) {
    this.assertConfigContext(context);
    const retryCount = Math.min(Number(error.retryCount) || 1, MAX_REQUEST_RETRIES);
    const retryAfterSeconds = Math.min(Math.max(Number(error.retryAfterSeconds) || 60, 0), 300);
    const metadata = {
      retryCount,
      nextAttemptAt: Date.now() + retryAfterSeconds * 1000,
      profileId,
      serverScope: context.serverScope,
      bindingId: context.bindingId ?? null
    };
    await chrome.storage.local.set({ [RETRY_METADATA_KEY]: metadata });
    this.assertConfigContext(context);
    await chrome.alarms.create(RETRY_ALARM_NAME, { when: metadata.nextAttemptAt });
    return metadata;
  }

  async clearRetryMetadata() {
    await chrome.storage.local.remove([RETRY_METADATA_KEY]);
    await new Promise(resolve => chrome.alarms.clear(RETRY_ALARM_NAME, () => resolve()));
  }

  async hasCachedSyncHistory(context, profileId) {
    if (this.profileState && !profileId) return false;
    if (context) await this.assertProfileContext(context, profileId);
    const history = await this.loadNotificationHistory(profileId);
    if (context) await this.assertProfileContext(context, profileId);
    return history.length > 0;
  }

  async checkNotifications({ trigger = 'direct', force = false, startedAt = new Date().toISOString() } = {}) {
    let context;
    let profileId = null;
    try {
      context = await this.captureConfigContext();
      const settings = context.settings;
      const restoredProfile = this.activeProfile || await this.restoreActiveProfile(context);
      profileId = restoredProfile?.profileId || null;
      this.assertConfigContext(context);
      const storedRetry = this.normalizeStorageResult(await chrome.storage.local.get([RETRY_METADATA_KEY]))[RETRY_METADATA_KEY];
      const retry = this.matchesRetryContext(storedRetry, context, profileId) ? storedRetry : null;
      if (retry?.nextAttemptAt > Date.now()) {
        if (trigger === 'retryAlarm') {
          await chrome.alarms.create(RETRY_ALARM_NAME, { when: retry.nextAttemptAt });
        }
        return this.createSyncResult('retryScheduled', {
          trigger, startedAt, stale: await this.hasCachedSyncHistory(context, profileId),
          errorCode: 'rateLimited', retry
        });
      }

      const api = await this.createApiClient(context);
      api.beforeRequest = () => this.assertConfigContext(context);
      if (retry) {
        api.defaultRetryCount = Math.min(Number(retry.retryCount) || 0, MAX_REQUEST_RETRIES);
      }
      const profile = await this.resolveActiveProfile(api, context);
      profileId = profile?.profileId || null;
      await this.assertProfileContext(context, profileId);

      const cursor = this.profileState
        ? await this.profileState.read(profileId, 'cursor', null)
        : (await chrome.storage.local.get(['lastSyncTime'])).lastSyncTime;
      const cursorState = cursor && typeof cursor === 'object'
        ? cursor
        : { watermark: cursor || null, reconciliationQueue: [], lastFullReconciliationAt: null };
      const scope = `${Boolean(settings.onlyMyProjects)}:${Boolean(settings.includeWatchedIssues)}`;
      const priorFullScanAt = Date.parse(cursorState.lastFullReconciliationAt);
      const needsFullScan = !Number.isFinite(priorFullScanAt) || cursorState.scope !== scope
        || Date.now() - priorFullScanAt >= FULL_RECONCILIATION_INTERVAL_MS;
      const response = await api.getIssuesLossless({
        onlyMyProjects: settings.onlyMyProjects,
        includeWatchedIssues: settings.includeWatchedIssues,
        cursor: needsFullScan ? null : cursorState.watermark
      });
      await this.assertProfileContext(context, profileId);
      const scannedIssues = response.issues || [];
      const fullScan = response.fullScan ?? needsFullScan;
      const currentIds = new Set(scannedIssues.map(issue => String(issue.id)));
      const previouslyPending = Array.isArray(cursorState.reconciliationQueue) ? cursorState.reconciliationQueue : [];
      let trackedIds = [];
      if (fullScan) {
        const tracked = this.profileState
          ? await this.profileState.read(profileId, 'issueStates', {})
          : this.normalizeStorageResult(await chrome.storage.local.get(['issueStates'])).issueStates || {};
        trackedIds = Object.keys(tracked);
      }
      // An issue absent from a recent-updates page is expected. Only a complete
      // membership scan can enqueue previously tracked issues as missing.
      const missingIds = Array.from(new Set([
        ...previouslyPending, ...trackedIds
      ].map(String))).filter(id => !currentIds.has(id));
      const reconciliation = missingIds.length ? await api.reconcileIssueIds(missingIds) : [];
      const byEvent = new Map(scannedIssues.map(issue => [`${issue.id}:${Date.parse(issue.updated_on)}`, issue]));
      const unavailable = [];
      const processedReconciliationIds = new Set();
      for (const issue of reconciliation) {
        processedReconciliationIds.add(String(issue.id));
        if (issue.unavailable) {
          unavailable.push(issue);
        } else {
          const key = `${issue.id}:${Date.parse(issue.updated_on)}`;
          if (!byEvent.has(key)) byEvent.set(key, issue);
        }
      }
      const issues = Array.from(byEvent.values())
        .sort((a, b) => Date.parse(a.updated_on) - Date.parse(b.updated_on) || a.id - b.id);

      const successfulAt = Date.now();
      const nextCursor = {
        version: 1,
        scope,
        watermark: response.scanStartedAt ?? cursorState.watermark ?? null,
        reconciliationQueue: missingIds.filter(id => !processedReconciliationIds.has(id)),
        lastFullReconciliationAt: fullScan ? new Date(successfulAt).toISOString() : cursorState.lastFullReconciliationAt
      };
      const { newNotifications, updatedNotifications } = await this.withProfileMutation(profileId, async () => {
        await this.assertProfileContext(context, profileId);
        const issueStates = this.profileState
          ? await this.profileState.read(profileId, 'issueStates', {})
          : this.normalizeStorageResult(await chrome.storage.local.get(['issueStates'])).issueStates || {};
        const storedSeen = this.profileState
          ? await this.profileState.read(profileId, 'seenIds', [])
          : this.normalizeStorageResult(await chrome.storage.local.get(['seenNotifications'])).seenNotifications || [];
        const readIds = new Set(this.profileState ? await this.loadProfileReadIds(profileId) : this.settings.readNotifications);
        const seenIds = new Set(force ? [] : storedSeen);
        const history = new Map();
        const historyByIssue = new Map();
        for (const record of await this.loadNotificationHistory(profileId)) {
          history.set(record.id, record);
          const issueHistory = historyByIssue.get(record.issueId) || new Map();
          issueHistory.set(record.id, record);
          historyByIssue.set(record.issueId, issueHistory);
        }
        const newNotifications = new Map();
        const updatedNotifications = new Map();

        for (const issue of unavailable) {
          const previous = issueStates[issue.id];
          if (previous) {
            issueStates[issue.id] = {
              ...previous, unavailable: true, unavailableCode: issue.errorCode,
              unavailableAt: previous.unavailableAt || successfulAt
            };
          }
        }

        for (const issue of issues) {
          const currentState = this.buildIssueSnapshot(issue);
          const previous = issueStates[issue.id];
          if (previous && currentState.updatedOn <= previous.updatedOn) {
            if (previous.unavailable && currentState.updatedOn === previous.updatedOn) issueStates[issue.id] = currentState;
            continue;
          }
          issueStates[issue.id] = currentState;

          const candidate = this.evaluateNotificationCandidate(issue, previous, currentState, settings);
          if (!candidate.retain) continue;

          const issueHistory = historyByIssue.get(issue.id) || new Map();
          const bundlingTarget = this.findBundlingTarget(issue.id, currentState.updatedOn, issueHistory, settings);
          const id = bundlingTarget?.id || this.createNotificationRecordId(issue, currentState.updatedOn, settings);
          const existingRecord = history.get(id);
          const read = previous ? false : readIds.has(id) || existingRecord?.read === true;
          if (previous) readIds.delete(id);
          const changeSummary = this.buildIssueChangeSummary(previous, currentState);
          const notification = this.buildNotificationFromIssue(issue, {
            ...existingRecord,
            id,
            read,
            isUpdated: Boolean(previous),
            bundleCount: bundlingTarget && previous ? (bundlingTarget.bundleCount || 1) + 1 : (existingRecord?.bundleCount || 1),
            changeSummary: bundlingTarget ? this.mergeChangeSummary(bundlingTarget.changeSummary, changeSummary) : changeSummary,
            lastSeenState: currentState
          }, { profileId, settings });
          history.set(id, notification);
          issueHistory.set(id, notification);
          historyByIssue.set(issue.id, issueHistory);
          if (candidate.deliver && (previous || (!read && !seenIds.has(id)))) {
            if (previous && !newNotifications.has(id)) updatedNotifications.set(id, notification);
            else newNotifications.set(id, notification);
          }
        }

        const retainedHistory = this.applyNotificationHistoryRetention(Array.from(history.values()));
        const retainedIssueStates = Object.fromEntries(Object.entries(issueStates)
          .sort(([, left], [, right]) => Number(right.updatedOn || 0) - Number(left.updatedOn || 0))
          .slice(0, MAX_ISSUE_STATES));
        const serializedHistory = retainedHistory.map(record => this.serializeNotificationHistoryRecord(record));
        const nextReadIds = Array.from(readIds);
        const retainedSeenIds = retainedHistory.map(record => record.id);
        await this.assertProfileContext(context, profileId);
        if (this.profileState) {
          await this.profileState.writeBatch(profileId, {
            history: serializedHistory,
            issueStates: retainedIssueStates,
            readIds: nextReadIds,
            seenIds: retainedSeenIds,
            syncHealth: {
              version: 1, lastSuccessAt: successfulAt, lastErrorCode: null, lastErrorAt: null,
              stale: false, retry: null
            },
            cursor: nextCursor
          });
        } else {
          await chrome.storage.local.set({
            [this.notificationHistoryStorageKey]: serializedHistory,
            issueStates: retainedIssueStates,
            seenNotifications: retainedSeenIds,
            lastSyncTime: nextCursor.watermark,
            lastError: null, lastErrorCode: null, lastErrorTime: null, lastSuccessAt: successfulAt
          });
          if (nextReadIds.length !== this.settings.readNotifications.length) {
            await chrome.storage.sync.set({ readNotifications: nextReadIds });
          }
          this.settings.readNotifications = nextReadIds;
        }
        await this.assertProfileContext(context, profileId);
        this.notifications = new Map(retainedHistory.map(record => [record.id, record]));
        this.updateBadgeFromHistory(retainedHistory);
        chrome.action.setTitle({ title: this.translate('extName') });
        return { newNotifications: Array.from(newNotifications.values()), updatedNotifications: Array.from(updatedNotifications.values()) };
      });

      // History and cursor are already committed. An OS delivery error cannot
      // turn a successful data synchronization into a failed one.
      try {
        this.assertConfigContext(context);
        await this.clearRetryMetadata();
        if (settings.enableNotifications) {
          const deliveryContext = this.profileState ? { context, profileId } : undefined;
          if (newNotifications.length > 0) {
            if (deliveryContext) await this.showDesktopNotification(newNotifications, 'new', deliveryContext);
            else await this.showDesktopNotification(newNotifications, 'new');
          }
          if (updatedNotifications.length > 0) {
            if (deliveryContext) await this.showDesktopNotification(updatedNotifications, 'updated', deliveryContext);
            else await this.showDesktopNotification(updatedNotifications, 'updated');
          }
        }
      } catch (error) {
        console.error('Post-sync notification delivery or cleanup failed:', error);
      }
      return this.createSyncResult('success', {
        trigger, startedAt, lastSuccessAt: new Date(successfulAt).toISOString()
      });
    } catch (error) {
      if (context) {
        try {
          this.assertConfigContext(context);
        } catch (obsolete) {
          return this.createSyncResult('failure', { trigger, startedAt, errorCode: obsolete.code || 'profileMismatch' });
        }
      }
      if (error.message === 'missingRequiredSettings' || error.message === 'profileMismatch') {
        return this.createSyncResult('failure', { trigger, startedAt, errorCode: error.code || error.message });
      }

      console.error('Failed to check notifications:', error);
      let errorMessage = this.resolveErrorMessage(error.message);
      let errorCode = null;
      let shouldRetry = true;

      if (error.message === 'rateLimitRetryScheduled') {
        try {
          const retry = await this.scheduleRetry(error, context, profileId);
          let stale = false;
          try {
            stale = await this.hasCachedSyncHistory(context, profileId);
          } catch (readError) {
            if (readError.code === 'profileMismatch') throw readError;
            console.error('Failed to read cached notifications:', readError);
          }
          return this.createSyncResult('retryScheduled', {
            trigger, startedAt, stale, errorCode: 'rateLimited', retry
          });
        } catch (retryError) {
          return this.createSyncResult('failure', {
            trigger, startedAt, errorCode: retryError.code || 'syncFailed'
          });
        }
      }
      if (error.status === 422 || error.message.includes('422')) {
        errorMessage = 'Invalid API parameters - check your Redmine configuration';
        shouldRetry = false;
      } else if (error.status === 401 || error.message.includes('401')) {
        errorMessage = 'Authentication failed - please check your API key';
        shouldRetry = false;
      } else if (error.status === 403 || error.message.includes('403')) {
        errorMessage = 'Access forbidden - insufficient permissions';
        shouldRetry = false;
      } else if (error.status === 404 || error.message.includes('404')) {
        errorMessage = 'Resource not found - please check your Redmine URL';
        shouldRetry = false;
      } else if (error.message.includes('connectionTimeout')) {
        errorMessage = 'Connection timeout - Redmine server may be slow';
      } else if (error.message === 'rateLimitRetryExceeded') {
        errorMessage = 'Rate limit retry limit reached';
        errorCode = 'rateLimitRetryExceeded';
        shouldRetry = false;
      } else if (error.name === 'TypeError' && error.message.includes('fetch')) {
        errorMessage = 'Network error - check your internet connection';
      } else if (error.message === 'hostPermissionRequired') {
        errorMessage = this.translate('hostPermissionRequired');
        shouldRetry = false;
        errorCode = 'hostPermissionRequired';
      }

      let stale = false;
      try {
        if (this.profileState && profileId) {
          await this.withProfileMutation(profileId, async () => {
            await this.assertProfileContext(context, profileId);
            const previousHealth = await this.profileState.read(profileId, 'syncHealth', {});
            await this.profileState.write(profileId, 'syncHealth', {
              version: 1, lastSuccessAt: previousHealth.lastSuccessAt || null,
              lastErrorCode: errorCode || 'syncFailed', lastErrorAt: Date.now(),
              shouldRetry, stale: true, retry: null
            });
          });
        } else if (!this.profileState) {
          await chrome.storage.local.set({
            lastError: errorMessage, lastErrorCode: errorCode, lastErrorTime: Date.now(), shouldRetry
          });
        }
        stale = await this.hasCachedSyncHistory(context, profileId);
        if (!shouldRetry) await this.clearRetryMetadata();
        if (context) this.assertConfigContext(context);
        if (errorCode === 'hostPermissionRequired') await this.syncHostPermissionRecoveryState({ notify: true });
        chrome.action.setBadgeText({ text: '!' });
        chrome.action.setBadgeBackgroundColor({ color: '#ff4444' });
        chrome.action.setTitle({ title: `Error: ${errorMessage}` });
      } catch (recordError) {
        if (recordError.code === 'profileMismatch') {
          return this.createSyncResult('failure', { trigger, startedAt, errorCode: recordError.code });
        }
        console.error('Failed to record synchronization error:', recordError);
      }

      return this.createSyncResult(stale ? 'stale' : 'failure', {
        trigger, startedAt, stale, errorCode: error.code || errorCode || 'syncFailed'
      });
    }
  }

  async loadDesktopMappings(profileId, { includeExpired = false } = {}) {
    if (!profileId || !this.profileState) return [];
    const mappings = await this.profileState.read(profileId, 'desktopMappings', []);
    const now = Date.now();
    return (Array.isArray(mappings) ? mappings : [])
      .filter(mapping => mapping?.profileId === profileId && (includeExpired || mapping.expiresAt > now))
      .slice(-MAX_DESKTOP_MAPPINGS);
  }

  async createDesktopMapping(notification, mappingType, profileId = this.activeProfile?.profileId) {
    if (!profileId || !this.profileState) return null;
    const mappings = await this.loadDesktopMappings(profileId);
    const token = this.profileState.createBindingId().replace(/-/g, '');
    const desktopId = `${mappingType === 'single' ? 'issue' : 'batch'}:${token}`;
    const mapping = {
      desktopId,
      profileId,
      recordId: mappingType === 'single' ? notification.id : null,
      issueUrl: mappingType === 'single' ? notification.url : null,
      type: mappingType,
      createdAt: Date.now(),
      expiresAt: Date.now() + DESKTOP_MAPPING_TTL_MS
    };
    await this.profileState.write(profileId, 'desktopMappings', [...mappings, mapping].slice(-MAX_DESKTOP_MAPPINGS));
    return mapping;
  }

  async removeDesktopMapping(desktopId) {
    if (!this.profileState || !/^(issue|batch):/.test(desktopId)) return false;
    const context = await this.captureConfigContext();
    const profile = await this.restoreActiveProfile(context);
    if (!profile) return false;
    const { profileId } = profile;
    return this.withProfileMutation(profileId, async () => {
      const mappings = await this.loadDesktopMappings(profileId, { includeExpired: true });
      const nextMappings = mappings.filter(mapping => mapping.desktopId !== desktopId && mapping.expiresAt > Date.now());
      if (nextMappings.length === mappings.length) return false;
      await this.assertProfileContext(context, profileId);
      await this.profileState.write(profileId, 'desktopMappings', nextMappings);
      return true;
    });
  }

  async createDesktopSystemNotification(mapping, notificationOptions) {
    const desktopId = mapping?.desktopId || `legacy:${Date.now()}:${Math.random().toString(16).slice(2)}`;
    try {
      await new Promise((resolve, reject) => {
        chrome.notifications.create(desktopId, notificationOptions, notificationId => {
          if (chrome.runtime.lastError) {
            reject(new Error(chrome.runtime.lastError.message || 'desktopNotificationCreateFailed'));
          } else {
            resolve(notificationId);
          }
        });
      });
      console.log('Notification created successfully:', desktopId);
      return true;
    } catch (error) {
      console.error('Failed to create notification:', error);
      return false;
    }
  }

  async resolveDesktopMapping(desktopId, context, profileId) {
    if (!profileId || !this.profileState) return null;
    const mapping = (await this.loadDesktopMappings(profileId)).find(item => item.desktopId === desktopId);
    if (!mapping || (mapping.type !== 'single' && mapping.type !== 'batch')) return null;
    if (mapping.type === 'single') {
      const record = (await this.loadNotificationHistory(profileId)).find(item => item.id === mapping.recordId);
      if (!record || record.profileId !== mapping.profileId || record.url !== mapping.issueUrl) return null;
      if (!Number.isSafeInteger(record.issueId)
        || !this.profileState.matchesIssueUrl(context.redmineUrl, record.url, record.issueId)) return null;
    }
    await this.assertProfileContext(context, profileId);
    return mapping;
  }

  async handleDesktopClick(desktopId) {
    const context = await this.captureConfigContext();
    const profile = await this.restoreActiveProfile(context);
    const mapping = await this.resolveDesktopMapping(desktopId, context, profile?.profileId);
    if (!mapping) {
      if (!/^(issue|batch):/.test(desktopId)) await chrome.action.openPopup();
      return false;
    }
    if (mapping.type === 'batch') await chrome.action.openPopup();
    else await chrome.tabs.create({ url: mapping.issueUrl });
    return true;
  }

  async handleDesktopButton(desktopId, buttonIndex) {
    const context = await this.captureConfigContext();
    const profile = await this.restoreActiveProfile(context);
    const mapping = await this.resolveDesktopMapping(desktopId, context, profile?.profileId);
    if (!mapping || mapping.type !== 'single') return false;
    if (buttonIndex === 0) {
      await chrome.tabs.create({ url: mapping.issueUrl });
      return true;
    }
    if (buttonIndex === 1) {
      try {
        await this.markAsRead(mapping.recordId, mapping.profileId, { context, desktopId });
      } catch (error) {
        if (error.message === 'notificationNotFound') return false;
        return this.withProfileMutation(mapping.profileId, async () => {
          await this.assertProfileContext(context, mapping.profileId);
          const health = await this.profileState.read(mapping.profileId, 'syncHealth', {});
          await this.profileState.write(mapping.profileId, 'syncHealth', {
            ...health, lastErrorCode: 'desktopMarkReadFailed', lastErrorAt: Date.now()
          });
          return false;
        });
      }
      await new Promise(resolve => chrome.notifications.clear(desktopId, () => resolve()));
      return true;
    }
    return false;
  }

  async showDesktopNotification(notifications, type = 'new', { context, profileId = this.activeProfile?.profileId } = {}) {
    if (!notifications.length) return;
    const isUpdate = type === 'updated';
    const deliver = async records => {
      if (!records.length || this.settings.enableNotifications === false) return;
      const [notification] = records;
      const single = records.length === 1;
      const notificationOptions = single ? {
        type: 'basic',
        iconUrl: 'icons/icon48.png',
        title: isUpdate ? this.translate('issueUpdatedTitle') : this.translate('newIssueTitle'),
        message: notification.title,
        contextMessage: `${notification.project}${isUpdate ? ' (' + this.translate('updated') + ')' : ''}`,
        silent: !this.settings.enableSound,
        buttons: [
          { title: this.translate('openIssue') },
          { title: this.translate('markAsRead') }
        ]
      } : {
        type: 'basic',
        iconUrl: 'icons/icon48.png',
        title: isUpdate ? this.translate('issuesUpdatedTitle') : this.translate('newIssuesTitle'),
        message: this.translate(isUpdate ? 'multipleIssuesUpdatedMessage' : 'multipleNewIssuesMessage', [records.length]),
        contextMessage: this.translate('clickToViewAll'),
        silent: !this.settings.enableSound
      };
      const mapping = await this.createDesktopMapping(notification, single ? 'single' : 'batch', profileId);
      if (mapping) await this.assertProfileContext(context, profileId);
      if (!await this.createDesktopSystemNotification(mapping, notificationOptions) && mapping) {
        const mappings = await this.loadDesktopMappings(profileId);
        await this.assertProfileContext(context, profileId);
        await this.profileState.write(profileId, 'desktopMappings', mappings.filter(item => item.desktopId !== mapping.desktopId));
      }
    };
    if (!this.profileState) {
      await deliver(notifications);
      return;
    }
    if (!context) context = await this.captureConfigContext();
    await this.withProfileMutation(profileId, async () => {
      await this.assertProfileContext(context, profileId);
      const history = await this.loadNotificationHistory(profileId);
      const pending = new Map(notifications.map(notification => [notification.id, new Date(notification.updatedOn).getTime()]));
      const retained = history.filter(record => !record.read && pending.get(record.id) === record.updatedOn.getTime());
      await deliver(retained);
    });
  }

  updateBadge(count) {
    const text = count > 0 ? count.toString() : '';
    chrome.action.setBadgeText({ text });
    chrome.action.setBadgeBackgroundColor({ color: '#667eea' });
  }

  updateBadgeFromHistory(history) {
    const unread = history.filter(record => !record.read).length;
    this.updateBadge(Math.min(unread, this.settings.maxNotifications ?? this.notificationHistoryLimit));
  }

  async loadProfileReadIds(profileId) {
    if (this.profileState) return this.profileState.read(profileId, 'readIds', []);
    const result = this.normalizeStorageResult(await chrome.storage.sync.get(['readNotifications']));
    return result.readNotifications || [];
  }

  async markAsRead(notificationId, profileId, { context, desktopId } = {}) {
    if (typeof notificationId !== 'string' || !notificationId) throw new Error('notificationNotFound');
    await this.markNotificationsRead(profileId, notificationId, { context, desktopId });
  }

  async markAllAsRead(profileId) {
    await this.markNotificationsRead(profileId);
  }

  async markNotificationsRead(requestedProfileId, notificationId, { context, desktopId } = {}) {
    if (this.profileState && !context) context = await this.captureConfigContext();
    const profile = this.profileState ? await this.requireProfile(requestedProfileId, context) : null;
    const profileId = profile?.profileId;
    return this.withProfileMutation(profileId, async () => {
      if (profile) await this.assertProfileContext(context, profileId);
      const [history, storedReadIds] = await Promise.all([
        this.loadNotificationHistory(profileId), this.loadProfileReadIds(profileId)
      ]);
      if (profile && notificationId && !history.some(record => record.id === notificationId && record.profileId === profileId)) {
        throw new Error('notificationNotFound');
      }
      const readIds = new Set(storedReadIds);
      if (notificationId) readIds.add(notificationId);
      const updatedHistory = history.map(record => {
        if (notificationId && record.id !== notificationId) return record;
        readIds.add(record.id);
        return { ...record, read: true };
      });
      const nextReadIds = Array.from(readIds).slice(-MAX_READ_NOTIFICATIONS);
      const domains = {
        history: updatedHistory.map(record => this.serializeNotificationHistoryRecord(record)),
        readIds: nextReadIds
      };
      if (desktopId) {
        const mappings = await this.loadDesktopMappings(profileId);
        if (!mappings.some(mapping => mapping.desktopId === desktopId && mapping.recordId === notificationId)) {
          throw new Error('notificationNotFound');
        }
        domains.desktopMappings = mappings.filter(mapping => mapping.desktopId !== desktopId);
      }
      if (profile) {
        await this.assertProfileContext(context, profileId);
        await this.profileState.writeBatch(profileId, domains);
        await this.assertProfileContext(context, profileId);
      } else {
        await chrome.storage.sync.set({ readNotifications: nextReadIds });
        await chrome.storage.local.set({ [this.notificationHistoryStorageKey]: domains.history });
      }
      this.notifications = new Map(updatedHistory.map(record => [record.id, record]));
      this.updateBadgeFromHistory(updatedHistory);
    });
  }

  async clearNotificationHistory(requestedProfileId) {
    const context = this.profileState ? await this.captureConfigContext() : null;
    const profile = this.profileState ? await this.requireProfile(requestedProfileId, context) : null;
    const profileId = profile?.profileId;
    return this.withProfileMutation(profileId, async () => {
      if (profile) {
        const mappings = await this.loadDesktopMappings(profileId, { includeExpired: true });
        await this.assertProfileContext(context, profileId);
        await this.profileState.writeBatch(profileId, { readIds: [], history: [], desktopMappings: [] });
        await Promise.allSettled(mappings.map(mapping => chrome.notifications.clear(mapping.desktopId)));
        await this.assertProfileContext(context, profileId);
      } else {
        await chrome.storage.sync.set({ readNotifications: [] });
        await chrome.storage.local.set({ [this.notificationHistoryStorageKey]: [] });
      }
      this.notifications.clear();
      this.updateBadge(0);
    });
  }

  async forceRefreshNotifications() {
    return this.requestSync('forceRefresh', { force: true });
  }

  async getCachedNotifications() {
    await this.ensureSettingsLoaded();
    const { maxNotifications } = this.settings;
    if (!this.profileState) {
      return { notifications: await this.loadNotificationHistory(), syncHealth: null, profileId: null, maxNotifications };
    }
    const emptyInbox = { notifications: [], syncHealth: null, profileId: null, maxNotifications };
    if (!this.settings.redmineUrl || !this.settings.apiKey) return emptyInbox;
    const context = await this.captureConfigContext();
    const profile = await this.restoreActiveProfile(context);
    if (!profile) return emptyInbox;
    const { profileId } = profile;
    const [history, syncHealth] = await Promise.all([
      this.loadNotificationHistory(profileId),
      this.profileState.read(profileId, 'syncHealth', null)
    ]);
    await this.assertProfileContext(context, profileId);
    return { notifications: history, syncHealth, profileId, maxNotifications };
  }
}
