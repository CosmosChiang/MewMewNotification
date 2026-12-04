class PopupManager {
  constructor() {
    this.currentLanguage = 'en';
    this.notifications = [];
    this.visibleNotifications = [];
    this.activeInboxView = 'unread';
    this.searchQuery = '';
    this.expandedNotificationId = undefined;
    this.issueActionStates = new Map();
    this.displayedProfileId = null;
    this.syncRequestId = 0;
    this.inboxRevision = 0;
    this.localeRequestId = 0;
    this.init();
  }

  async init() {
    await this.loadLanguage();
    this.setupEventListeners();
    await this.loadCachedNotifications();
    this.loadNotifications();
  }

  async loadLanguage() {
    const requestId = ++this.localeRequestId;
    const i18n = new globalThis.I18nManager();
    await i18n.loadLanguage();
    if (requestId !== this.localeRequestId) return;

    this.i18n = i18n;
    this.currentLanguage = i18n.getCurrentLanguage();
    document.documentElement.lang = this.currentLanguage.replace('_', '-');
    this.updateUI();
  }

  translate(key, substitutions = []) {
    return this.i18n?.translate(key, substitutions) || key;
  }

  updateUI() {
    const elements = {
      headerTitle: 'popupTitle',
      loadingText: 'loadingText',
      emptyText: this.getEmptyStateMessageKey(),
      errorText: 'loadError'
    };

    Object.entries(elements).forEach(([elementId, translationKey]) => {
      const element = document.getElementById(elementId);
      if (element) {
        element.textContent = this.translate(translationKey);
      }
    });

    const markAllBtn = document.getElementById('markAllReadBtn');
    if (markAllBtn) {
      markAllBtn.title = this.translate('markAllRead');
      markAllBtn.setAttribute('aria-label', this.translate('markAllRead'));
    }

    const settingsBtn = document.getElementById('settingsBtn');
    if (settingsBtn) {
      settingsBtn.title = this.translate('settings');
      settingsBtn.setAttribute('aria-label', this.translate('settings'));
    }

    const refreshBtn = document.getElementById('refreshBtn');
    if (refreshBtn) {
      refreshBtn.title = this.translate('refreshNotifications');
      refreshBtn.setAttribute('aria-label', this.translate('refreshNotifications'));
    }

    const retryBtn = document.getElementById('retryBtn');
    if (retryBtn) {
      retryBtn.textContent = this.translate('retry');
    }

    const inboxLabels = {
      inboxUnreadTab: 'inboxUnread',
      inboxReadTab: 'inboxRead',
      inboxAllTab: 'inboxAll'
    };

    Object.entries(inboxLabels).forEach(([elementId, translationKey]) => {
      const element = document.getElementById(elementId);
      if (element) {
        element.textContent = this.translate(translationKey);
      }
    });

    const notificationSearch = document.getElementById('notificationSearch');
    if (notificationSearch) {
      const searchLabel = this.translate('searchNotifications');
      notificationSearch.placeholder = searchLabel;
      notificationSearch.setAttribute('aria-label', searchLabel);
    }

    document.getElementById('inboxTabs')?.setAttribute('aria-label', this.translate('notificationInboxViews'));

    const clearHistoryBtn = document.getElementById('clearHistoryBtn');
    if (clearHistoryBtn) {
      clearHistoryBtn.textContent = this.translate('clearNotificationHistory');
      clearHistoryBtn.title = this.translate('clearNotificationHistory');
    }
  }

  async sendRuntimeMessage(message) {
    return new Promise((resolve, reject) => {
      let settled = false;

      const resolveOnce = (response) => {
        if (settled) {
          return;
        }
        settled = true;

        if (response === undefined) {
          reject(new Error('backgroundNoResponse'));
          return;
        }

        resolve(response);
      };

      const rejectOnce = (error) => {
        if (settled) {
          return;
        }
        settled = true;
        reject(error);
      };

      try {
        const maybePromise = chrome.runtime.sendMessage(message, response => {
          if (chrome.runtime?.lastError) {
            rejectOnce(new Error(chrome.runtime.lastError.message));
            return;
          }

          resolveOnce(response);
        });

        if (maybePromise && typeof maybePromise.then === 'function') {
          maybePromise.then(resolveOnce).catch(rejectOnce);
        }
      } catch (error) {
        rejectOnce(error);
      }
    });
  }

  resolveRuntimeError(error, fallbackKey = 'actionsUnavailable') {
    const errorMessage = error?.message || String(error);

    if (errorMessage === 'backgroundNoResponse') {
      return this.translate('backgroundNoResponse');
    }

    return errorMessage || this.translate(fallbackKey);
  }

  getNotificationTemplate() {
    if (!this._notificationTemplate) {
      this._notificationTemplate = document.createElement('div');
      this._notificationTemplate.innerHTML = `
        <div class="notification-content">
          <div class="notification-title"></div>
          <div class="notification-meta"></div>
          <div class="change-summary"></div>
        </div>
        <div class="notification-actions"></div>
        <div class="advanced-actions-panel" hidden></div>
      `;
    }
    return this._notificationTemplate;
  }

  setupEventListeners() {
    document.getElementById('settingsBtn').addEventListener('click', () => {
      chrome.runtime.openOptionsPage();
    });

    document.getElementById('markAllReadBtn').addEventListener('click', () => {
      this.markAllAsRead();
    });

    document.getElementById('refreshBtn').addEventListener('click', () => {
      this.refreshNotifications();
    });

    document.getElementById('retryBtn').addEventListener('click', () => {
      this.refreshNotifications();
    });

    document.querySelectorAll('.inbox-tab').forEach(button => {
      button.addEventListener('click', () => {
        this.setInboxView(button.dataset.view || 'unread');
      });
      button.addEventListener('keydown', event => this.handleTabKeydown(event));
    });

    const notificationSearch = document.getElementById('notificationSearch');
    if (notificationSearch) {
      notificationSearch.addEventListener('input', event => {
        this.searchQuery = event.target.value || '';
        this.renderNotifications();
      });
    }

    const clearHistoryBtn = document.getElementById('clearHistoryBtn');
    if (clearHistoryBtn) {
      clearHistoryBtn.addEventListener('click', () => {
        this.clearNotificationHistory();
      });
    }

    const notificationsList = document.getElementById('notificationsList');
    if (notificationsList) {
      notificationsList.addEventListener('click', event => {
        this.handleNotificationClick(event);
      });
    }

    chrome.storage.onChanged.addListener((changes, namespace) => {
      if (namespace === 'sync' && changes.language) {
        this.loadLanguage().then(() => {
          if (this.notifications.length > 0) this.renderNotifications();
          this.renderHealthStatus();
        });
      }
    });
  }

  handleTabKeydown(event) {
    const tabs = Array.from(document.querySelectorAll('.inbox-tab'));
    const currentIndex = tabs.indexOf(event.currentTarget);
    if (currentIndex < 0) return;
    let nextIndex;
    if (event.key === 'ArrowRight') nextIndex = (currentIndex + 1) % tabs.length;
    else if (event.key === 'ArrowLeft') nextIndex = (currentIndex - 1 + tabs.length) % tabs.length;
    else if (event.key === 'Home') nextIndex = 0;
    else if (event.key === 'End') nextIndex = tabs.length - 1;
    else return;
    event.preventDefault();
    tabs[nextIndex].focus();
    this.setInboxView(tabs[nextIndex].dataset.view || 'unread');
  }

  setHealthStatus(key, details = {}) {
    this.healthStatus = { key, ...details };
    this.renderHealthStatus();
  }

  renderHealthStatus() {
    if (!this.healthStatus) return;
    const { key, assertive = false, lastSuccessAt, errorCode, retry = false } = this.healthStatus;
    const status = document.getElementById('syncHealthStatus');
    if (!status) return;
    status.setAttribute?.('aria-live', assertive ? 'assertive' : 'polite');
    status.textContent = lastSuccessAt
      ? this.translate(key, [new Date(lastSuccessAt).toLocaleString(this.currentLanguage.replace('_', '-'))])
      : this.translate(key);
    if (errorCode && /^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(errorCode)) {
      status.textContent = `${status.textContent} (${errorCode})`;
    }
    const retryButton = document.getElementById('retryBtn');
    if (!retry && document.activeElement === retryButton) document.getElementById('refreshBtn').focus();
    retryButton.hidden = !retry;
  }

  applySyncResult(result) {
    const success = result.status === 'success' || result.success === true;
    if (success) {
      this.setHealthStatus(result.lastSuccessAt ? 'syncStatusLastSuccess' : 'syncStatusSuccess', {
        lastSuccessAt: result.lastSuccessAt
      });
      return;
    }

    const scheduled = result.status === 'retryScheduled';
    const hasCache = this.notifications.length > 0;
    const key = scheduled ? 'syncStatusRetry' : hasCache ? 'syncStatusStale' : 'syncStatusError';
    this.setHealthStatus(key, { assertive: !scheduled, retry: true, errorCode: result.errorCode });
  }

  announceActionFailure() {
    this.setHealthStatus('actionFailedRetry', { assertive: true });
  }

  async loadCachedNotifications() {
    const requestId = this.syncRequestId;
    const revision = this.inboxRevision;
    try {
      const response = await this.sendRuntimeMessage({ action: 'getCachedNotifications' });
      if (requestId !== this.syncRequestId || revision !== this.inboxRevision) return;
      this.updateInboxSnapshot(response);
      this.renderNotifications();
      const errorCode = response.syncHealth?.lastErrorCode;
      if (this.notifications.length > 0) {
        this.setHealthStatus(errorCode ? 'syncStatusStale' : 'syncStatusCached', {
          assertive: Boolean(errorCode), retry: Boolean(errorCode), errorCode
        });
      }
    } catch {
      if (requestId === this.syncRequestId && revision === this.inboxRevision) this.renderNotifications();
    }
  }

  handleNotificationClick(event) {
    const eventTarget = event.target;
    const closestSource = eventTarget && typeof eventTarget.closest === 'function'
      ? eventTarget
      : eventTarget?.parentElement;
    if (!closestSource || typeof closestSource.closest !== 'function') {
      return;
    }

    const actionElement = closestSource.closest('[data-action]');
    if (!actionElement) {
      return;
    }

    const notificationElement = actionElement.closest('[data-notification-id]');
    const notificationId = notificationElement?.dataset.notificationId;
    if (!notificationId) {
      return;
    }

    const notification = this.findNotification(notificationId);
    if (!notification) {
      return;
    }

    event.stopPropagation();
    const action = actionElement.dataset.action;

    if (action === 'open-notification') {
      this.openNotification(notification);
    } else if (action === 'more-actions') {
      this.toggleAdvancedActions(notificationId);
    } else if (action === 'mark-read') {
      this.markAsRead(notificationId);
    } else if (action === 'submit-issue-changes') {
      this.submitIssueChanges(notificationId);
    } else if (action === 'reload-issue-context') {
      this.loadIssueActionContext(notificationId, { verifyPreviousWrite: true });
    } else if (action === 'allow-issue-retry') {
      this.acknowledgeIssueRetry(notificationId);
    }
  }

  async loadNotifications() {
    return this.syncNotifications('refreshNotifications');
  }

  updateInboxSnapshot(response) {
    if (!Array.isArray(response.notifications)) return;

    const profileId = Object.hasOwn(response, 'profileId')
      ? response.profileId
      : response.notifications[0]?.profileId ?? this.displayedProfileId;
    if (profileId !== this.displayedProfileId) {
      this.issueActionStates.clear();
      this.expandedNotificationId = undefined;
      this.displayedProfileId = profileId;
      this.maxNotifications = undefined;
    }
    this.notifications = response.notifications.map(notification => this.normalizeNotification(notification));
    if (Number.isSafeInteger(response.maxNotifications) && response.maxNotifications > 0) {
      this.maxNotifications = response.maxNotifications;
    }
    this.pruneIssueActionState();
  }

  normalizeNotification(notification) {
    return {
      ...notification,
      bundleCount: Number.isSafeInteger(notification.bundleCount) && notification.bundleCount > 0
        ? notification.bundleCount
        : 1,
      updatedOn: notification.updatedOn ? new Date(notification.updatedOn) : new Date()
    };
  }

  setInboxView(view) {
    if (!['unread', 'read', 'all'].includes(view)) {
      return;
    }

    this.activeInboxView = view;
    this.expandedNotificationId = undefined;
    this.updateInboxControls();
    this.renderNotifications();
  }

  updateInboxControls() {
    document.querySelectorAll('.inbox-tab').forEach(button => {
      const isActive = button.dataset.view === this.activeInboxView;
      button.classList.toggle('active', isActive);
      button.setAttribute('aria-selected', isActive ? 'true' : 'false');
      button.setAttribute('tabindex', isActive ? '0' : '-1');
      if (isActive) document.getElementById('notificationsPanel')?.setAttribute('aria-labelledby', button.id);
    });
  }

  notificationMatchesInboxView(notification) {
    if (this.activeInboxView === 'read') {
      return notification.read === true;
    }

    if (this.activeInboxView === 'all') {
      return true;
    }

    return notification.read !== true;
  }

  notificationMatchesSearch(notification) {
    const query = this.searchQuery.trim().toLowerCase();
    if (!query) {
      return true;
    }

    const searchableValues = [
      notification.issueId,
      notification.id,
      notification.title,
      notification.project,
      notification.assigneeName
    ];

    return searchableValues
      .filter(value => value !== undefined && value !== null)
      .some(value => String(value).toLowerCase().includes(query));
  }

  getVisibleNotifications() {
    return this.notifications
      .filter(notification => this.notificationMatchesInboxView(notification))
      .filter(notification => this.notificationMatchesSearch(notification))
      .sort((left, right) => right.updatedOn - left.updatedOn)
      .slice(0, this.maxNotifications);
  }

  getEmptyStateMessage() {
    return this.translate(this.getEmptyStateMessageKey());
  }

  getEmptyStateMessageKey() {
    if (this.searchQuery.trim()) {
      return 'noMatchingNotifications';
    }

    if (this.activeInboxView === 'read') {
      return 'noReadNotifications';
    }

    if (this.activeInboxView === 'all') {
      return 'noNotificationHistory';
    }

    return 'noNotifications';
  }

  pruneIssueActionState() {
    const activeNotificationIds = new Set(this.notifications.map(notification => notification.id));

    Array.from(this.issueActionStates.keys()).forEach(notificationId => {
      if (!activeNotificationIds.has(notificationId)) {
        this.issueActionStates.delete(notificationId);
      }
    });

    if (this.expandedNotificationId && !activeNotificationIds.has(this.expandedNotificationId)) {
      this.expandedNotificationId = undefined;
    }
  }

  showLoading() {
    document.getElementById('loadingIndicator').style.display = 'flex';
    document.getElementById('notificationsList').style.display = 'none';
    document.getElementById('emptyState').style.display = 'none';
    document.getElementById('errorState').style.display = 'none';
  }

  showError(message) {
    document.getElementById('loadingIndicator').style.display = 'none';
    document.getElementById('notificationsList').style.display = 'none';
    document.getElementById('emptyState').style.display = 'none';
    document.getElementById('errorState').style.display = 'block';
    
    const errorText = document.getElementById('errorText');
    errorText.textContent = message || this.translate('loadError');
  }

  renderNotifications() {
    const loadingIndicator = document.getElementById('loadingIndicator');
    const notificationsList = document.getElementById('notificationsList');
    const emptyState = document.getElementById('emptyState');
    const errorState = document.getElementById('errorState');
    const emptyText = document.getElementById('emptyText');

    const hasUnread = this.notifications.some(notification => !notification.read);
    const markAllBtn = document.getElementById('markAllReadBtn');
    markAllBtn.style.display = hasUnread ? 'flex' : 'none';
    document.getElementById('clearHistoryBtn').disabled = !this.displayedProfileId;
    if (!hasUnread && document.activeElement === markAllBtn) this.focusActiveInboxTab();

    if (this.notifications.length === 0 && this.healthStatus?.retry) {
      this.showError();
      return;
    }

    loadingIndicator.style.display = 'none';
    errorState.style.display = 'none';
    this.updateInboxControls();
    this.visibleNotifications = this.getVisibleNotifications();

    if (this.visibleNotifications.length === 0) {
      if (notificationsList.contains?.(document.activeElement)) this.focusActiveInboxTab();
      notificationsList.style.display = 'none';
      emptyState.style.display = 'block';
      if (emptyText) {
        emptyText.textContent = this.getEmptyStateMessage();
      }
      return;
    }

    emptyState.style.display = 'none';
    notificationsList.style.display = 'block';
    
    this.renderAllNotifications(notificationsList);
  }

  renderAllNotifications(container) {
    const focusedElement = document.activeElement;
    const focusedCard = focusedElement?.closest?.('.notification-item');
    const savedSelection = typeof focusedElement?.selectionStart === 'number'
      ? [focusedElement.selectionStart, focusedElement.selectionEnd, focusedElement.selectionDirection]
      : null;
    const fragment = document.createDocumentFragment();
    
    this.visibleNotifications.forEach(notification => {
      const notificationElement = this.createNotificationElement(notification);
      fragment.appendChild(notificationElement);
    });
    
    container.replaceChildren(fragment);

    if (!focusedCard) return;
    const card = Array.from(container.children).find(element => (
      element.dataset.notificationId === focusedCard.dataset.notificationId
    ));
    if (!card) {
      this.focusActiveInboxTab();
      return;
    }

    const action = focusedElement.dataset.action;
    let replacement = focusedElement.id ? document.getElementById(focusedElement.id) : null;
    if (!replacement && action) {
      replacement = Array.from(card.querySelectorAll('[data-action]')).find(element => element.dataset.action === action);
    }
    if (!replacement || replacement.disabled) replacement = card.querySelector('.more-actions-btn');
    replacement?.focus({ preventScroll: true });
    if (savedSelection) replacement?.setSelectionRange?.(...savedSelection);
  }

  focusActiveInboxTab() {
    document.querySelector?.('.inbox-tab[aria-selected="true"]')?.focus({ preventScroll: true });
  }

  createNotificationElement(notification) {
    const template = this.getNotificationTemplate();
    const element = template.cloneNode(true);
    
    element.className = `notification-item ${notification.read ? 'read' : ''} ${notification.isUpdated ? 'updated' : ''}`;
    if (this.expandedNotificationId === notification.id) {
      element.classList.add('expanded');
    }
    element.dataset.notificationId = this.sanitizeAttribute(notification.id);

    const formattedDate = this.formatDate(notification.updatedOn);
    
    const contentDiv = element.querySelector('.notification-content');
    const titleDiv = element.querySelector('.notification-title');
    const metaDiv = element.querySelector('.notification-meta');
    const changeSummaryDiv = element.querySelector('.change-summary');
    const actionsDiv = element.querySelector('.notification-actions');
    const advancedPanel = element.querySelector('.advanced-actions-panel');
    contentDiv.dataset.action = 'open-notification';
    contentDiv.tabIndex = 0;
    contentDiv.setAttribute('role', 'link');
    contentDiv.setAttribute('aria-label', notification.title || this.translate('openIssue'));
    contentDiv.addEventListener('keydown', event => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        this.openNotification(notification);
      }
    });
    
    titleDiv.replaceChildren();
    
    if (notification.isUpdated) {
      const updateIndicator = document.createElement('span');
      updateIndicator.className = 'update-indicator';
      updateIndicator.textContent = '🔄';
      titleDiv.appendChild(updateIndicator);
      titleDiv.appendChild(document.createTextNode(' '));
    }
    
    if (notification.sourceType === 'assigned') {
      const badge = document.createElement('span');
      badge.className = 'source-badge assigned';
      badge.title = this.translate('assignedToMe');
      badge.textContent = '📋';
      titleDiv.appendChild(badge);
    } else if (notification.sourceType === 'watched') {
      const badge = document.createElement('span');
      badge.className = 'source-badge watched';
      badge.title = this.translate('watchedByMe');
      badge.textContent = '👁️';
      titleDiv.appendChild(badge);
    }
    
    titleDiv.appendChild(document.createTextNode(notification.title || ''));
    
    metaDiv.replaceChildren();
    const metaValues = [
      notification.project || '',
      notification.status || '',
      notification.assigneeName
        ? this.translate('assigneeMeta', [notification.assigneeName])
        : '',
      formattedDate
    ].filter(Boolean);

    metaValues.forEach(value => {
      const metaSpan = document.createElement('span');
      metaSpan.textContent = value;
      metaDiv.appendChild(metaSpan);
    });
    
    if (notification.isUpdated) {
      const updateText = document.createElement('span');
      updateText.className = 'update-text';
      updateText.textContent = this.translate('updated');
      metaDiv.appendChild(updateText);
    }

    this.renderChangeSummary(notification, changeSummaryDiv);
    
    actionsDiv.replaceChildren();

    const moreActionsButton = document.createElement('button');
    moreActionsButton.className = 'more-actions-btn';
    moreActionsButton.title = this.expandedNotificationId === notification.id
      ? this.translate('hideActions')
      : this.translate('moreActions');
    moreActionsButton.textContent = '⋯';
    moreActionsButton.dataset.action = 'more-actions';
    moreActionsButton.setAttribute('aria-label', moreActionsButton.title);
    moreActionsButton.setAttribute('aria-expanded', this.expandedNotificationId === notification.id ? 'true' : 'false');
    actionsDiv.appendChild(moreActionsButton);
    
    if (!notification.read) {
      const markReadBtn = document.createElement('button');
      markReadBtn.className = 'mark-read-btn';
      markReadBtn.title = this.translate('markAsRead');
      markReadBtn.dataset.notificationId = this.sanitizeAttribute(notification.id);
      markReadBtn.dataset.action = 'mark-read';
      markReadBtn.setAttribute('aria-label', this.translate('markAsRead'));
      
      const buttonIcon = document.createElement('span');
      buttonIcon.textContent = '✓';
      markReadBtn.appendChild(buttonIcon);
      
      actionsDiv.appendChild(markReadBtn);
    }

    advancedPanel.id = this.createAdvancedActionControlId(notification.id, 'panel');
    moreActionsButton.setAttribute('aria-controls', advancedPanel.id);
    if (this.expandedNotificationId === notification.id) {
      this.renderAdvancedActionsPanel(notification, advancedPanel);
    }
 
    return element;
  }

  renderChangeSummary(notification, container) {
    if (!container) {
      return;
    }

    container.replaceChildren();
    const changeSummary = Array.isArray(notification.changeSummary)
      ? notification.changeSummary
      : [];
    const bundleCount = Number.isSafeInteger(notification.bundleCount) && notification.bundleCount > 1
      ? notification.bundleCount
      : 0;

    if (bundleCount > 1) {
      const bundledRow = document.createElement('div');
      bundledRow.className = 'change-summary-row generic bundled';
      bundledRow.textContent = this.translate('bundledUpdatesCount', [bundleCount]);
      container.appendChild(bundledRow);
    }

    if (changeSummary.length === 0) {
      if (notification.isUpdated) {
        const genericUpdate = document.createElement('div');
        genericUpdate.className = 'change-summary-row generic';
        genericUpdate.textContent = this.translate('issueUpdatedWithoutDetails');
        container.appendChild(genericUpdate);
      }
      return;
    }

    changeSummary.forEach(change => {
      const row = document.createElement('div');
      row.className = 'change-summary-row';

      const label = document.createElement('span');
      label.className = 'change-field';
      label.textContent = this.translate(`changeField_${change.field}`);

      const value = document.createElement('span');
      value.className = 'change-values';
      value.textContent = this.translate('changedFromTo', [change.from || '-', change.to || '-']);

      row.appendChild(label);
      row.appendChild(value);
      container.appendChild(row);
    });
  }

  getIssueActionState(notificationId) {
    if (!this.issueActionStates.has(notificationId)) {
      this.issueActionStates.set(notificationId, {
        isLoading: false,
        isSubmitting: false,
        error: '',
        success: '',
        submissionStatus: 'ready',
        context: undefined,
        replyText: '',
        statusId: '',
        assigneeId: ''
      });
    }

    return this.issueActionStates.get(notificationId);
  }

  findNotification(notificationId) {
    return this.notifications.find(notification => notification.id === notificationId);
  }

  syncIssueActionSelections(state) {
    const context = state.context;
    if (!context) {
      state.statusId = '';
      state.assigneeId = '';
      return;
    }

    const currentStatusId = context.current?.statusId;
    if (currentStatusId !== undefined) {
      state.statusId = String(currentStatusId);
    }

    const currentAssigneeId = context.current?.assigneeId;
    state.assigneeId = currentAssigneeId !== undefined ? String(currentAssigneeId) : '';
  }

  async toggleAdvancedActions(notificationId) {
    if (this.expandedNotificationId === notificationId) {
      this.expandedNotificationId = undefined;
      this.renderNotifications();
      return;
    }

    this.expandedNotificationId = notificationId;
    const state = this.getIssueActionState(notificationId);
    state.error = '';
    state.success = '';

    if (!state.context && !state.isLoading) {
      await this.loadIssueActionContext(notificationId);
    } else {
      this.renderNotifications();
    }
  }

  async loadIssueActionContext(notificationId, { verifyPreviousWrite = false } = {}) {
    const notification = this.findNotification(notificationId);
    if (!notification) {
      return;
    }

    const state = this.getIssueActionState(notificationId);
    if (state.isLoading || state.isSubmitting) return;
    state.isLoading = true;
    state.error = '';
    this.renderNotifications();

    try {
      const response = await this.sendRuntimeMessage({
        action: 'getIssueActionContext',
        issueId: notification.issueId,
        notificationId: notification.id,
        profileId: notification.profileId
      });

      if (!response?.success || !response.context) {
        throw new Error(response?.error || this.translate('actionsUnavailable'));
      }

      state.context = response.context;
      this.syncIssueActionSelections(state);
      if (response.requiresVerification || this.isIssueVerificationRequired(state)) {
        state.submissionStatus = verifyPreviousWrite ? 'verificationReady' : 'verificationRequired';
      } else {
        state.submissionStatus = 'ready';
      }
    } catch (error) {
      console.error('Failed to load issue action context:', error);
      state.error = this.resolveRuntimeError(error);
    } finally {
      state.isLoading = false;
      this.renderNotifications();
    }
  }

  renderAdvancedActionsPanel(notification, panel) {
    const state = this.getIssueActionState(notification.id);
    panel.hidden = false;
    panel.replaceChildren();

    if (state.error) {
      panel.appendChild(this.createMessageElement('action-message error', state.error));
    }

    if (state.success) {
      panel.appendChild(this.createMessageElement('action-message success', state.success));
    }

    if (state.isLoading) {
      panel.appendChild(this.createMessageElement('action-message info', this.translate('loadingActions')));
    }

    this.renderIssueActionRecovery(notification, state, panel);

    if (!state.context) {
      if (!state.isLoading && !state.error && state.submissionStatus === 'ready') {
        panel.appendChild(this.createMessageElement('action-message info', this.translate('actionsUnavailable')));
      }
      return;
    }

    let updateSubmitState = () => {};

    panel.appendChild(this.createReplySection(notification, state, () => updateSubmitState()));
    panel.appendChild(this.createStatusSection(notification, state, () => updateSubmitState()));
    panel.appendChild(this.createAssigneeSection(notification, state, () => updateSubmitState()));

    const submitSection = this.createCombinedSubmitSection(notification, state);
    updateSubmitState = submitSection.updateSubmitState;
    panel.appendChild(submitSection.element);
  }

  isIssueVerificationRequired(state) {
    return state.submissionStatus === 'verificationRequired' || state.submissionStatus === 'verificationReady';
  }

  isIssueFormLocked(state) {
    return state.isLoading || state.isSubmitting || state.submissionStatus === 'refreshRequired' || this.isIssueVerificationRequired(state);
  }

  renderIssueActionRecovery(notification, state, panel) {
    const requiresVerification = this.isIssueVerificationRequired(state);
    if (!requiresVerification && state.submissionStatus !== 'refreshRequired') return;

    const hint = requiresVerification ? 'issueWriteVerificationRequired' : 'issueWriteRefreshRequired';
    panel.appendChild(this.createMessageElement('action-message info', this.translate(hint)));

    if (requiresVerification) {
      const url = this.sanitizeUrl(notification.url);
      if (url !== '#') {
        const link = document.createElement('a');
        link.id = this.createAdvancedActionControlId(notification.id, 'verify');
        link.href = url;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.textContent = this.translate('openIssue');
        panel.appendChild(link);
      }
    }

    const reloadButton = this.createIssueRecoveryButton('reload-issue-context', 'reloadIssueDetails');
    reloadButton.disabled = state.isLoading;
    panel.appendChild(reloadButton);
    if (state.submissionStatus === 'verificationReady') {
      const confirmButton = this.createIssueRecoveryButton('allow-issue-retry', 'allowIssueRetry');
      confirmButton.disabled = state.isLoading;
      panel.appendChild(confirmButton);
    }
  }

  createIssueRecoveryButton(action, labelKey) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'advanced-action-button';
    button.dataset.action = action;
    button.textContent = this.translate(labelKey);
    return button;
  }

  acknowledgeIssueRetry(notificationId) {
    const state = this.getIssueActionState(notificationId);
    if (state.submissionStatus !== 'verificationReady' || state.isLoading) return;
    if (!confirm(this.translate('confirmIssueRetryAfterVerification'))) return;
    state.submissionStatus = 'verified';
    state.error = '';
    this.renderNotifications();
  }

  createMessageElement(className, message) {
    const element = document.createElement('div');
    element.className = className;
    element.textContent = message;
    return element;
  }

  createSectionHeader(titleText) {
    const header = document.createElement('h3');
    header.className = 'advanced-actions-title';
    header.textContent = titleText;
    return header;
  }

  createAdvancedActionControlId(notificationId, fieldName) {
    return `advanced-actions-${this.sanitizeAttribute(notificationId)}-${fieldName}`;
  }

  createFieldLabel(labelText, controlId) {
    const label = document.createElement('label');
    label.className = 'advanced-actions-label';
    label.textContent = labelText;
    if (controlId) {
      label.htmlFor = controlId;
    }
    return label;
  }

  createReplySection(notification, state, onStateChange = () => {}) {
    const section = document.createElement('section');
    section.className = 'advanced-actions-section';
    section.appendChild(this.createSectionHeader(this.translate('quickReply')));

    const textareaId = this.createAdvancedActionControlId(notification.id, 'reply');
    const textarea = document.createElement('textarea');
    textarea.id = textareaId;
    textarea.className = 'advanced-actions-textarea';
    textarea.placeholder = this.translate('replyPlaceholder');
    textarea.value = state.replyText;
    textarea.disabled = this.isIssueFormLocked(state) || !state.context.permissions.canReply;

    const previewLabel = this.createFieldLabel(this.translate('markdownPreview'));
    const preview = document.createElement('div');
    preview.className = 'markdown-preview';
    preview.innerHTML = this.renderMarkdown(state.replyText);

    textarea.addEventListener('click', event => event.stopPropagation());
    textarea.addEventListener('input', () => {
      state.replyText = textarea.value;
      preview.innerHTML = this.renderMarkdown(state.replyText);
      onStateChange();
    });

    const label = this.createFieldLabel(this.translate('replyLabel'), textareaId);
    section.appendChild(label);
    section.appendChild(textarea);
    section.appendChild(previewLabel);
    section.appendChild(preview);

    if (!state.context.permissions.canReply) {
      section.appendChild(this.createMessageElement('action-hint', this.translate('permissionDenied')));
    }

    return section;
  }

  createStatusSection(notification, state, onStateChange = () => {}) {
    const section = document.createElement('section');
    section.className = 'advanced-actions-section';
    section.appendChild(this.createSectionHeader(this.translate('changeStatus')));

    const selectId = this.createAdvancedActionControlId(notification.id, 'status');
    const label = this.createFieldLabel(this.translate('statusLabel'), selectId);
    const select = document.createElement('select');
    select.id = selectId;
    select.className = 'advanced-actions-select';
    select.disabled = this.isIssueFormLocked(state) || !state.context.permissions.canChangeStatus;

    state.context.statusOptions.forEach(option => {
      const optionElement = document.createElement('option');
      optionElement.value = String(option.id);
      optionElement.textContent = option.name;
      if (String(option.id) === state.statusId) {
        optionElement.selected = true;
      }
      select.appendChild(optionElement);
    });

    select.addEventListener('click', event => event.stopPropagation());
    select.addEventListener('change', () => {
      state.statusId = select.value;
      onStateChange();
    });

    section.appendChild(label);
    section.appendChild(select);

    if (!state.context.permissions.canChangeStatus) {
      section.appendChild(this.createMessageElement('action-hint', this.translate('permissionDenied')));
    }

    return section;
  }

  createAssigneeSection(notification, state, onStateChange = () => {}) {
    const section = document.createElement('section');
    section.className = 'advanced-actions-section';
    section.appendChild(this.createSectionHeader(this.translate('changeAssignee')));

    const selectId = this.createAdvancedActionControlId(notification.id, 'assignee');
    const label = this.createFieldLabel(this.translate('assigneeLabel'), selectId);
    const select = document.createElement('select');
    select.id = selectId;
    select.className = 'advanced-actions-select';
    select.disabled = this.isIssueFormLocked(state) || !state.context.permissions.canChangeAssignee;

    const placeholderOption = document.createElement('option');
    placeholderOption.value = '';
    placeholderOption.textContent = this.translate('selectAssignee');
    placeholderOption.selected = !state.assigneeId;
    select.appendChild(placeholderOption);

    state.context.assigneeOptions.forEach(option => {
      const optionElement = document.createElement('option');
      optionElement.value = String(option.id);
      optionElement.textContent = option.name;
      if (String(option.id) === state.assigneeId) {
        optionElement.selected = true;
      }
      select.appendChild(optionElement);
    });

    select.addEventListener('click', event => event.stopPropagation());
    select.addEventListener('change', () => {
      state.assigneeId = select.value;
      onStateChange();
    });

    section.appendChild(label);
    section.appendChild(select);

    if (!state.context.permissions.canChangeAssignee) {
      section.appendChild(this.createMessageElement('action-hint', this.translate('permissionDenied')));
    }

    return section;
  }

  createCombinedSubmitSection(notification, state) {
    const section = document.createElement('section');
    section.className = 'advanced-actions-footer';

    const hint = document.createElement('p');
    hint.className = 'advanced-actions-submit-hint';
    hint.textContent = this.translate('submitChangesHint');

    const submitButton = document.createElement('button');
    submitButton.className = 'advanced-action-button primary combined-submit-button';
    submitButton.textContent = this.translate('submitChanges');
    submitButton.dataset.action = 'submit-issue-changes';

    const updateSubmitState = () => {
      submitButton.disabled = this.isIssueFormLocked(state) || !this.hasPendingIssueChanges(state);
    };

    updateSubmitState();
    section.appendChild(hint);
    section.appendChild(submitButton);

    return {
      element: section,
      updateSubmitState
    };
  }

  renderMarkdown(markdownText) {
    if (typeof markdownText !== 'string' || !markdownText.trim()) {
      return `<p class="markdown-preview-placeholder">${this.escapeHtml(this.translate('noPreview'))}</p>`;
    }

    const blocks = [];
    const lines = markdownText.split(/\r?\n/);
    let listType;
    let listItems = [];

    const flushList = () => {
      if (!listType || listItems.length === 0) {
        listType = undefined;
        listItems = [];
        return;
      }

      blocks.push(`<${listType}>${listItems.map(item => `<li>${item}</li>`).join('')}</${listType}>`);
      listType = undefined;
      listItems = [];
    };

    lines.forEach(line => {
      const trimmedLine = line.trim();
      if (!trimmedLine) {
        flushList();
        return;
      }

      const unorderedListMatch = /^[-*]\s+(.+)$/.exec(trimmedLine);
      if (unorderedListMatch) {
        if (listType && listType !== 'ul') {
          flushList();
        }
        listType = 'ul';
        listItems.push(this.renderInlineMarkdown(unorderedListMatch[1]));
        return;
      }

      const orderedListMatch = /^\d+\.\s+(.+)$/.exec(trimmedLine);
      if (orderedListMatch) {
        if (listType && listType !== 'ol') {
          flushList();
        }
        listType = 'ol';
        listItems.push(this.renderInlineMarkdown(orderedListMatch[1]));
        return;
      }

      flushList();
      blocks.push(`<p>${this.renderInlineMarkdown(trimmedLine)}</p>`);
    });

    flushList();
    return blocks.join('');
  }

  renderInlineMarkdown(text) {
    let renderedText = this.escapeHtml(text);

    renderedText = renderedText.replace(
      /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g,
      (_match, label, url) => {
        const safeUrl = this.sanitizeUrl(url);
        if (safeUrl === '#') {
          return label;
        }

        return `<a href="${this.escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer">${label}</a>`;
      }
    );
    renderedText = renderedText.replace(/`([^`]+)`/g, '<code>$1</code>');
    renderedText = renderedText.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    renderedText = renderedText.replace(/\*([^*\n]+)\*/g, '<em>$1</em>');

    return renderedText;
  }

  getPendingIssueChanges(state) {
    const pendingChanges = {};
    const trimmedReply = typeof state.replyText === 'string' ? state.replyText.trim() : '';

    if (trimmedReply && state.context?.permissions?.canReply) {
      pendingChanges.reply = trimmedReply;
    }

    if (
      state.context?.permissions?.canChangeStatus
      && state.statusId
      && String(state.context.current?.statusId) !== state.statusId
    ) {
      pendingChanges.statusId = Number.parseInt(state.statusId, 10);
    }

    if (
      state.context?.permissions?.canChangeAssignee
      && state.assigneeId
      && String(state.context.current?.assigneeId || '') !== state.assigneeId
    ) {
      pendingChanges.assigneeId = Number.parseInt(state.assigneeId, 10);
    }

    return pendingChanges;
  }

  hasPendingIssueChanges(state) {
    return Object.keys(this.getPendingIssueChanges(state)).length > 0;
  }

  async executeIssueAction(notificationId, message, successMessageKey) {
    const notification = this.findNotification(notificationId);
    if (!notification) {
      return;
    }

    const state = this.getIssueActionState(notificationId);
    state.isSubmitting = true;
    state.error = '';
    state.success = '';
    this.renderNotifications();

    try {
      const response = await this.sendRuntimeMessage(message);
      if (this.issueActionStates.get(notificationId) !== state) return;

      if (!response?.success) {
        state.error = response?.error || this.translate('actionsUnavailable');
        if (response?.status === 'outcomeUnknown' || response?.requiresRefetch) {
          state.submissionStatus = 'verificationRequired';
        }
        return;
      }

      if (response.notification) {
        this.inboxRevision += 1;
        this.updateNotificationFromAction(response.notification);
      }

      if (response.context) {
        state.context = response.context;
        this.syncIssueActionSelections(state);
      }

      if (message.action === 'applyIssueChanges' && message.changes?.reply !== undefined) {
        state.replyText = '';
      }

      state.submissionStatus = response.requiresRefetch || response.status === 'committedNeedsRefresh'
        ? 'refreshRequired' : 'ready';
      state.success = this.translate(successMessageKey);
    } catch (error) {
      console.error('Issue action failed:', error);
      state.error = this.resolveRuntimeError(error);
      state.submissionStatus = 'verificationRequired';
    } finally {
      state.isSubmitting = false;
      if (this.issueActionStates.get(notificationId) === state) this.renderNotifications();
    }
  }

  updateNotificationFromAction(notification) {
    const normalizedNotification = this.normalizeNotification(notification);
    const existingNotification = this.findNotification(normalizedNotification.id);
    const mergedNotification = existingNotification
      ? { ...existingNotification, ...normalizedNotification }
      : normalizedNotification;

    const existingIndex = this.notifications.findIndex(item => item.id === mergedNotification.id);
    if (existingIndex >= 0) {
      this.notifications.splice(existingIndex, 1, mergedNotification);
    } else {
      this.notifications.push(mergedNotification);
    }

    this.notifications.sort((left, right) => right.updatedOn - left.updatedOn);
  }

  async submitIssueChanges(notificationId) {
    const state = this.getIssueActionState(notificationId);
    const notification = this.findNotification(notificationId);
    if (!notification || this.isIssueFormLocked(state)) {
      return;
    }

    const changes = this.getPendingIssueChanges(state);
    if (Object.keys(changes).length === 0) {
      state.error = this.translate('noChangesToSubmit');
      this.renderNotifications();
      return;
    }

    const message = {
      action: 'applyIssueChanges',
      issueId: notification.issueId,
      notificationId: notification.id,
      profileId: notification.profileId,
      changes
    };
    if (state.submissionStatus === 'verified') message.allowRetryAfterVerification = true;
    await this.executeIssueAction(notificationId, message, 'issueChangesSuccess');
  }

  formatDate(date) {
    const now = new Date();
    const notificationDate = new Date(date);
    const diffInMinutes = Math.floor((now - notificationDate) / (1000 * 60));
    
    if (diffInMinutes < 1) {
      return this.translate('justNow');
    } else if (diffInMinutes < 60) {
      return this.translate('minutesAgo', [diffInMinutes]);
    } else if (diffInMinutes < 1440) {
      const hours = Math.floor(diffInMinutes / 60);
      return this.translate('hoursAgo', [hours]);
    } else {
      const days = Math.floor(diffInMinutes / 1440);
      return this.translate('daysAgo', [days]);
    }
  }

  escapeHtml(text) {
    if (typeof text !== 'string') {
      return '';
    }
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
  }

  sanitizeAttribute(value) {
    if (typeof value !== 'string') {
      return String(value || '');
    }
    return value.replace(/[<>"'&]/g, '');
  }

  sanitizeUrl(url) {
    if (typeof url !== 'string') {
      return '#';
    }
    try {
      const urlObj = new URL(url);
      if (urlObj.protocol === 'http:' || urlObj.protocol === 'https:') {
        return url;
      }
    } catch (_error) {
      console.warn('Invalid URL provided:', url);
    }
    return '#';
  }

  async openNotification(notification) {
    const safeUrl = this.sanitizeUrl(notification.url);
    if (safeUrl === '#') {
      console.error('Invalid or unsafe URL detected:', notification.url);
      return;
    }
    
    try {
      await chrome.tabs.create({ url: safeUrl });
      window.close();
    } catch (error) {
      console.error('Failed to open notification URL:', error);
      this.announceActionFailure();
    }
  }

  async markAsRead(notificationId) {
    const displayedProfileId = this.displayedProfileId;
    try {
      const response = await this.sendRuntimeMessage({
        action: 'markAsRead',
        notificationId,
        profileId: this.findNotification(notificationId)?.profileId
      });
      
      if (response.success && displayedProfileId === this.displayedProfileId) {
        this.inboxRevision += 1;
        this.notifications = this.notifications.map(notification => (
          notification.id === notificationId ? { ...notification, read: true } : notification
        ));
        this.issueActionStates.delete(notificationId);
        if (this.expandedNotificationId === notificationId) {
          this.expandedNotificationId = undefined;
        }
        this.renderNotifications();
      } else {
        this.announceActionFailure();
      }
    } catch (error) {
      console.error('Failed to mark notification as read:', error);
      this.announceActionFailure();
    }
  }

  async markAllAsRead() {
    const profileId = this.displayedProfileId;
    if (!profileId) return;
    try {
      const response = await this.sendRuntimeMessage({ action: 'markAllAsRead', profileId });
      
      if (response.success && profileId === this.displayedProfileId) {
        this.inboxRevision += 1;
        this.notifications = this.notifications.map(notification => ({
          ...notification,
          read: true
        }));
        this.issueActionStates.clear();
        this.expandedNotificationId = undefined;
        this.renderNotifications();
      } else {
        this.announceActionFailure();
      }
    } catch (error) {
      console.error('Failed to mark all notifications as read:', error);
      this.announceActionFailure();
    }
  }

  async refreshNotifications() {
    return this.syncNotifications('forceRefreshNotifications');
  }

  async syncNotifications(action) {
    const requestId = ++this.syncRequestId;
    const revision = this.inboxRevision;
    const refreshBtn = document.getElementById('refreshBtn');
    if (this.notifications.length === 0) this.showLoading();
    this.setHealthStatus('syncStatusSyncing');
    refreshBtn.disabled = true;
    refreshBtn.classList?.add('syncing');

    try {
      const response = await this.sendRuntimeMessage({ action });
      if (requestId !== this.syncRequestId) return;
      const sameProfile = !Object.hasOwn(response, 'profileId') || response.profileId === this.displayedProfileId;
      const keepCached = response.success === false && sameProfile && this.notifications.length > 0
        && response.notifications?.length === 0;
      if (revision === this.inboxRevision && !keepCached) {
        this.updateInboxSnapshot(response);
      }
      this.applySyncResult(response);
    } catch (error) {
      if (requestId !== this.syncRequestId) return;
      console.error('Failed to refresh notifications:', error);
      this.applySyncResult({ status: 'failure' });
    } finally {
      if (requestId === this.syncRequestId) {
        refreshBtn.disabled = false;
        refreshBtn.classList?.remove('syncing');
        this.renderNotifications();
      }
    }
  }

  async clearNotificationHistory() {
    const profileId = this.displayedProfileId;
    if (!profileId) return;
    const confirmed = confirm(this.translate('clearHistoryConfirmation'));
    if (!confirmed) return;

    try {
      const response = await this.sendRuntimeMessage({
        action: 'clearNotificationHistory', profileId
      });

      if (response.success && profileId === this.displayedProfileId) {
        this.inboxRevision += 1;
        this.notifications = [];
        this.issueActionStates.clear();
        this.expandedNotificationId = undefined;
        this.renderNotifications();
      } else {
        alert(this.translate('clearHistoryError'));
      }
    } catch (error) {
      console.error('Failed to clear notification history:', error);
      alert(this.translate('clearHistoryError'));
    }
  }
}

document.addEventListener('DOMContentLoaded', () => {
  new PopupManager();
});
