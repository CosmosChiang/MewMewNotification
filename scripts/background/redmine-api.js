/* exported RedmineAPI, MAX_REQUEST_RETRIES */

const MAX_CACHE_SIZE = 100;
const MAX_REQUEST_RETRIES = 3;
const REQUEST_TIMEOUT_MS = 30000;
const WORKER_SAFE_RETRY_SECONDS = 5;
const API_PAGE_SIZE = 100;
const CURSOR_OVERLAP_MS = 2 * 60 * 1000;
const RECONCILIATION_BUDGET = 20;

class RedmineAPI {
  constructor(baseUrl, apiKey) {
    // Validate inputs
    this.baseUrl = this.validateBaseUrl(baseUrl);
    this.apiKey = this.sanitizeApiKey(apiKey);
    this.currentUser = null;
    this.requestQueue = [];
    this.isProcessing = false;
    this.lastRequestTime = 0;
    this.minRequestInterval = 1000; // 1 second between requests to prevent rate limiting

    // Performance optimization: cache management
    this.cache = new Map();
    this.cacheExpiry = new Map();
    this.defaultCacheTime = 5 * 60 * 1000; // 5 minutes default cache
    this.maxCacheSize = MAX_CACHE_SIZE;
    this.lastSyncTime = null;
    this.defaultRetryCount = 0;
    this.incrementalSyncEnabled = true;
  }

  async request(endpoint, options = {}) {
    // Check cache first for GET requests
    if (!options.method || options.method === 'GET') {
      const cacheKey = `${endpoint}_${JSON.stringify(options)}`;
      const cached = this.getFromCache(cacheKey);
      if (cached) {
        console.log(`Cache hit for: ${endpoint}`);
        return cached;
      }
    }

    return new Promise((resolve, reject) => {
      this.requestQueue.push({ endpoint, options, resolve, reject });
      this.processQueue();
    });
  }

  getFromCache(key) {
    const expiry = this.cacheExpiry.get(key);
    if (expiry && Date.now() < expiry) {
      return this.cache.get(key);
    }
    // Clean expired cache
    this.cache.delete(key);
    this.cacheExpiry.delete(key);
    return null;
  }

  setCache(key, value, ttl = this.defaultCacheTime) {
    if (!this.cache.has(key) && this.cache.size >= this.maxCacheSize) {
      this._evictOldestCacheEntry();
    }

    this.cache.set(key, value);
    this.cacheExpiry.set(key, Date.now() + ttl);
  }

  _evictOldestCacheEntry() {
    let oldestKey;
    let oldestExpiry = Infinity;

    for (const [key, expiry] of this.cacheExpiry) {
      if (expiry < oldestExpiry) {
        oldestKey = key;
        oldestExpiry = expiry;
      }
    }

    if (oldestKey !== undefined) {
      this.cache.delete(oldestKey);
      this.cacheExpiry.delete(oldestKey);
    }
  }

  clearCache() {
    this.cache.clear();
    this.cacheExpiry.clear();
  }

  async processQueue() {
    if (this.isProcessing || this.requestQueue.length === 0) {
      return;
    }

    this.isProcessing = true;

    while (this.requestQueue.length > 0) {
      const { endpoint, options, resolve, reject } = this.requestQueue.shift();

      // Rate limiting: ensure minimum interval between requests
      const now = Date.now();
      const timeSinceLastRequest = now - this.lastRequestTime;
      if (timeSinceLastRequest < this.minRequestInterval) {
        await new Promise(resolve => setTimeout(resolve, this.minRequestInterval - timeSinceLastRequest));
      }

      try {
        const result = await this.makeRequest(endpoint, options);

        // Cache successful GET requests
        if (!options.method || options.method === 'GET') {
          const cacheKey = `${endpoint}_${JSON.stringify(options)}`;
          this.setCache(cacheKey, result);
        }

        resolve(result);
      } catch (error) {
        reject(error);
      } finally {
        this.lastRequestTime = Date.now();
      }
    }

    this.isProcessing = false;
  }

  async makeRequest(endpoint, options = {}, retryCount = this.defaultRetryCount) {
    // Security validation
    this.validateApiEndpoint(endpoint);
    await this.beforeRequest?.();

    const url = `${this.baseUrl}${endpoint}`;
    const headers = {
      'X-Redmine-API-Key': this.apiKey,
      'Content-Type': 'application/json',
      ...options.headers
    };

    const isWrite = Boolean(options.method && options.method !== 'GET');
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort('connectionTimeout'), REQUEST_TIMEOUT_MS);
    let response;
    try {
      response = await fetch(url, {
        ...options,
        ...(isWrite ? { redirect: 'error' } : {}),
        headers,
        signal: controller.signal
      });

      if (response.status === 429) {
        if (retryCount >= MAX_REQUEST_RETRIES) {
          throw Object.assign(new Error('rateLimitRetryExceeded'), { status: 429 });
        }

        // Rate limited - wait and retry
        const retryAfter = this.getRetryAfterSeconds(response.headers.get('Retry-After'));
        if (retryAfter > WORKER_SAFE_RETRY_SECONDS) {
          const error = new Error('rateLimitRetryScheduled');
          error.status = 429;
          error.retryAfterSeconds = retryAfter;
          error.retryCount = retryCount + 1;
          throw error;
        }
        console.warn(`Rate limited. Waiting ${retryAfter} seconds before retry.`);
        await new Promise(resolve => setTimeout(resolve, retryAfter * 1000));
        return this.makeRequest(endpoint, options, retryCount + 1);
      }

      if (!response.ok) {
        if (isWrite && (response.status === 408 || response.status >= 500)) {
          throw new Error('outcomeUnknown');
        }
        // Get response body for better error diagnosis
        let errorDetails = '';
        let errorBody = '';
        try {
          errorBody = await response.text();
          if (errorBody) {
            errorDetails = ` - ${errorBody}`;
          }
        } catch (_e) {
          // Ignore error reading response body
        }

        // Handle specific HTTP status codes
        if (response.status === 422) {
          console.error('Redmine API returned 422 - Unprocessable Content. This usually means invalid parameters.');
          console.error('Request URL:', response.url);
          console.error('Response body:', errorBody);

          // Try to extract specific error information from response
          let specificError = 'Invalid API parameters';
          if (errorBody) {
            try {
              const errorJson = JSON.parse(errorBody);
              if (errorJson.errors) {
                specificError = Array.isArray(errorJson.errors)
                  ? errorJson.errors.join(', ')
                  : JSON.stringify(errorJson.errors);
              }
            } catch (_e) {
              // If not JSON, use the raw error body
              specificError = errorBody.substring(0, 200); // Limit length
            }
          }

          throw Object.assign(new Error(`Invalid API parameters (HTTP 422): ${specificError}`), { status: 422 });
        } else if (response.status === 401) {
          throw Object.assign(new Error('Authentication failed - please check your API key'), { status: 401 });
        } else if (response.status === 403) {
          throw Object.assign(new Error('Access forbidden - insufficient permissions'), { status: 403 });
        } else if (response.status === 404) {
          throw Object.assign(new Error('Resource not found - please check your Redmine URL'), { status: 404 });
        }

        throw Object.assign(new Error(`HTTP ${response.status}: ${response.statusText}${errorDetails}`), {
          status: response.status
        });
      }

      this.lastResponseDate = response.headers?.get?.('Date') || null;
      if (isWrite) {
        const contentType = response.headers?.get?.('Content-Type') || '';
        if (response.status === 202 || contentType.toLowerCase().startsWith('text/html')) {
          throw Object.assign(new Error('outcomeUnknown'), { code: 'outcomeUnknown' });
        }
        return {};
      }
      if (response.status === 204) {
        return {};
      }

      const responseText = await response.text();
      if (!responseText) {
        return {};
      }

      let result;
      try {
        result = JSON.parse(responseText);
      } catch (_parseError) {
        throw new Error('Invalid response format');
      }

      // Basic response validation
      if (typeof result !== 'object' || result === null) {
        throw new Error('Invalid response format');
      }

      return result;
    } catch (error) {
      console.error('Redmine API request failed:', error);

      // Handle specific error types
      const timedOut = error.name === 'AbortError' || controller.signal.aborted;
      if (isWrite && (!response || response.status === 408 || response.status >= 500)) {
        throw Object.assign(new Error(timedOut ? 'connectionTimeout' : 'outcomeUnknown', { cause: error }), {
          code: 'outcomeUnknown'
        });
      }
      if (timedOut && !error.status) {
        throw Object.assign(new Error('connectionTimeout'), { code: 'connectionTimeout' });
      }

      // Handle network errors with retry logic
      if (error.name === 'TypeError' && error.message.includes('fetch')) {
        console.warn('Network error, will retry on next check cycle');
      }

      throw error;
    } finally {
      clearTimeout(timeoutId);
    }
  }

  getRetryAfterSeconds(header) {
    const value = header?.trim() || '';
    if (/^\d+$/.test(value)) return Math.min(Number(value), 300);
    const retryAt = /^[A-Za-z]/.test(value) ? Date.parse(value) : NaN;
    if (!Number.isFinite(retryAt)) return 60;
    return Math.min(Math.max(Math.ceil((retryAt - Date.now()) / 1000), 0), 300);
  }

  async getCurrentUser() {
    if (!this.currentUser) {
      try {
        const response = await this.request('/users/current.json');
        const id = this.parsePositiveInteger(response.user?.id, 'current user id');
        this.currentUser = { ...response.user, id };
        console.log('Current user loaded:', { id: this.currentUser.id });

        // Try to detect Redmine version from response headers or other means
        // This helps us adapt API parameters for different Redmine versions
        if (response.redmine_version) {
          this.redmineVersion = response.redmine_version;
          console.log('Detected Redmine version:', this.redmineVersion);
        }
      } catch (error) {
        console.error('Failed to get current user:', error);
        throw error;
      }
    }
    return this.currentUser;
  }

  async getIssues(limit = 50, onlyMyProjects = true, includeWatchedIssues = false, useIncrementalSync = true) {
    const currentUser = await this.getCurrentUser();
    const allIssues = [];
    const seenIssueIds = new Set();

    // Base parameters for all requests - use only safe, well-supported parameters
    const baseParams = {
      status_id: 'open',
      sort: 'updated_on:desc',
      limit: Math.min(Math.max(1, parseInt(limit) || 50), 100) // Ensure reasonable limit
    };

    // Smart incremental sync: only enable if we have successful previous sync data
    if (useIncrementalSync && this.lastSyncTime) {
      console.log('Incremental sync enabled with last sync time:', this.lastSyncTime);
    } else {
      console.log('Full sync mode: no previous sync data or incremental sync disabled');
      useIncrementalSync = false;
    }

    console.log('API request parameters (base):', baseParams);

    try {
      // Get assigned issues if onlyMyProjects is true
      if (onlyMyProjects) {
        // Use only the most basic, well-supported parameters
        const assignedParams = {
          status_id: 'open',
          assigned_to_id: parseInt(currentUser.id), // Ensure it's a number
          sort: 'updated_on:desc',
          limit: baseParams.limit
        };

        console.log('Assigned issues request params:', assignedParams);

        // Convert to URLSearchParams with validation
        const urlParams = new URLSearchParams();
        Object.entries(assignedParams).forEach(([key, value]) => {
          if (value !== undefined && value !== null && value !== '') {
            urlParams.append(key, String(value));
          }
        });

        console.log(`Fetching issues assigned to user: [USER_ID: ${currentUser.id}]`);
        console.log('Final URL params:', urlParams.toString());

        const assignedResponse = await this.request(`/issues.json?${urlParams.toString()}`);

        if (assignedResponse.issues) {
          assignedResponse.issues.forEach(issue => {
            if (!seenIssueIds.has(issue.id)) {
              issue.sourceType = 'assigned'; // Mark the source
              allIssues.push(issue);
              seenIssueIds.add(issue.id);
            }
          });
        }
      }
    } catch (error) {
      console.error('Error fetching assigned issues:', error);

      // If this is a 422 error, try with even simpler parameters
      if (error.message.includes('422') && onlyMyProjects) {
        console.warn('Trying simplified assigned issues request...');
        try {
          // Most basic request possible
          const simpleParams = new URLSearchParams({
            assigned_to_id: String(currentUser.id),
            status_id: 'open'
          });

          console.log('Simplified request params:', simpleParams.toString());
          const fallbackResponse = await this.request(`/issues.json?${simpleParams.toString()}`);

          if (fallbackResponse.issues) {
            fallbackResponse.issues.forEach(issue => {
              if (!seenIssueIds.has(issue.id)) {
                issue.sourceType = 'assigned';
                allIssues.push(issue);
                seenIssueIds.add(issue.id);
              }
            });
          }
          console.log('Simplified request succeeded');
        } catch (fallbackError) {
          console.error('Even simplified request failed:', fallbackError);
          throw fallbackError;
        }
      } else {
        throw error;
      }
    }

    // Get watched issues if includeWatchedIssues is true
    if (includeWatchedIssues) {
      try {
        // Use basic parameters for watched issues
        const watchedParams = {
          status_id: 'open',
          watcher_id: parseInt(currentUser.id),
          sort: 'updated_on:desc',
          limit: baseParams.limit
        };

        console.log('Watched issues request params:', watchedParams);

        const urlParams = new URLSearchParams();
        Object.entries(watchedParams).forEach(([key, value]) => {
          if (value !== undefined && value !== null && value !== '') {
            urlParams.append(key, String(value));
          }
        });

        console.log(`Fetching issues watched by user: [USER_ID: ${currentUser.id}]`);
        console.log('Watched URL params:', urlParams.toString());

        const watchedResponse = await this.request(`/issues.json?${urlParams.toString()}`);

        if (watchedResponse.issues) {
          watchedResponse.issues.forEach(issue => {
            if (!seenIssueIds.has(issue.id)) {
              issue.sourceType = 'watched'; // Mark the source
              allIssues.push(issue);
              seenIssueIds.add(issue.id);
            }
          });
        }
      } catch (error) {
        // Log warning but don't fail the entire operation for watched issues
        console.warn('Failed to fetch watched issues (this is often expected if not supported):', error.message);

        // Some Redmine instances don't support watcher_id parameter
        if (error.message.includes('422')) {
          console.log('Watched issues may not be supported by this Redmine instance');
        }
      }
    }

    // If neither filter is applied, get all open issues
    if (!onlyMyProjects && !includeWatchedIssues) {
      try {
        // Use very basic parameters for all issues
        const allParams = new URLSearchParams({
          status_id: 'open',
          sort: 'updated_on:desc',
          limit: String(baseParams.limit)
        });

        console.log('All issues request params:', allParams.toString());
        console.log('Fetching all open issues');

        const allResponse = await this.request(`/issues.json?${allParams.toString()}`);

        if (allResponse.issues) {
          allResponse.issues.forEach(issue => {
            issue.sourceType = 'all';
            allIssues.push(issue);
          });
        }
      } catch (error) {
        console.error('Error fetching all issues:', error);
        throw error;
      }
    }

    // Sort by updated_on date (most recent first)
    allIssues.sort((a, b) => new Date(b.updated_on) - new Date(a.updated_on));

    // Limit the results
    const limitedIssues = allIssues.slice(0, limit);

    return {
      issues: limitedIssues,
      total_count: limitedIssues.length,
      offset: 0,
      limit: limit
    };
  }

  async getIssuesLossless({ onlyMyProjects = true, includeWatchedIssues = false, cursor = null } = {}) {
    const currentUser = await this.getCurrentUser();
    let scanStartedAt = Date.parse(this.lastResponseDate);
    const previousWatermark = Date.parse(cursor);
    // A server clock reset can leave a saved watermark ahead of the data.
    const fullScan = !Number.isFinite(previousWatermark)
      || (Number.isFinite(scanStartedAt) && scanStartedAt < previousWatermark - CURSOR_OVERLAP_MS);
    const overlapStart = fullScan
      ? null
      // Redmine's query filters accept ISO timestamps with whole seconds.
      : new Date(previousWatermark - CURSOR_OVERLAP_MS).toISOString().replace(/\.\d{3}Z$/, 'Z');
    const sources = [];
    if (onlyMyProjects) sources.push({ assigned_to_id: currentUser.id, sourceType: 'assigned' });
    if (includeWatchedIssues) sources.push({ watcher_id: currentUser.id, sourceType: 'watched' });
    if (sources.length === 0) sources.push({ sourceType: 'all' });
    const byEvent = new Map();
    for (const source of sources) {
      let lastId = 0;
      while (true) {
        const params = new URLSearchParams({ status_id: '*', sort: 'id:asc', limit: String(API_PAGE_SIZE) });
        if (source.assigned_to_id) params.set('assigned_to_id', String(source.assigned_to_id));
        if (source.watcher_id) params.set('watcher_id', String(source.watcher_id));
        if (overlapStart) params.set('updated_on', `>=${overlapStart}`);
        // Redmine's integer query filter supports >=, so resume at the next ID.
        if (lastId) params.set('issue_id', `>=${lastId + 1}`);
        const response = await this.request(`/issues.json?${params.toString()}`);
        if (!Number.isFinite(scanStartedAt)) scanStartedAt = Date.parse(this.lastResponseDate);
        if (!Array.isArray(response.issues)) throw new Error('Invalid issues response');
        const page = response.issues;
        for (const issue of page) {
          const id = Number(issue.id);
          const timestamp = Date.parse(issue.updated_on);
          if (!Number.isSafeInteger(id) || id <= lastId || !Number.isFinite(timestamp)) {
            throw new Error('Invalid issue or non-advancing issue page');
          }
          lastId = id;
          const key = `${id}:${timestamp}`;
          if (!byEvent.has(key)) byEvent.set(key, { ...issue, id, sourceType: source.sourceType });
        }
        const reportedLimit = Number(response.limit);
        const totalCount = Number(response.total_count);
        if (!page.length || (reportedLimit > 0 && page.length < reportedLimit)
          || (Number.isFinite(totalCount) && totalCount <= page.length)) break;
      }
    }
    const issues = Array.from(byEvent.values()).sort((a, b) => new Date(a.updated_on) - new Date(b.updated_on) || a.id - b.id);
    return {
      issues, total_count: issues.length, offset: 0, limit: API_PAGE_SIZE, fullScan,
      scanStartedAt: Number.isFinite(scanStartedAt) ? new Date(scanStartedAt).toISOString() : null
    };
  }

  async reconcileIssueIds(issueIds) {
    const results = [];
    for (const issueId of issueIds.slice(0, RECONCILIATION_BUDGET)) {
      try {
        const response = await this.request(`/issues/${issueId}.json`);
        if (response.issue) results.push({ ...response.issue, sourceType: 'reconciled' });
      } catch (error) {
        if (error.status === 404 || error.status === 403 || /not found|forbidden/i.test(error.message)) results.push({ id: Number(issueId), unavailable: true, sourceType: 'reconciled', errorCode: 'unavailable' });
        else throw error;
      }
    }
    return results;
  }

  parsePositiveInteger(value, fieldName = 'identifier') {
    if (typeof value === 'number') {
      if (!Number.isSafeInteger(value) || value <= 0) {
        throw new Error(`Invalid ${fieldName}`);
      }
      return value;
    }

    if (typeof value === 'string') {
      const trimmedValue = value.trim();
      if (!/^[0-9]+$/.test(trimmedValue)) {
        throw new Error(`Invalid ${fieldName}`);
      }

      const parsedValue = Number(trimmedValue);
      if (!Number.isSafeInteger(parsedValue) || parsedValue <= 0) {
        throw new Error(`Invalid ${fieldName}`);
      }

      return parsedValue;
    }

    throw new Error(`Invalid ${fieldName}`);
  }

  sanitizeIssueNotes(notes) {
    if (typeof notes !== 'string') {
      throw new Error('Reply content is required');
    }

    const trimmedNotes = notes.trim();
    if (!trimmedNotes) {
      throw new Error('Reply content is required');
    }

    if (trimmedNotes.length > 5000) {
      throw new Error('Reply content is too long');
    }

    return trimmedNotes;
  }

  buildIssueEndpoint(issueId, queryParams) {
    const safeIssueId = this.parsePositiveInteger(issueId, 'issue id');
    const queryString = queryParams instanceof URLSearchParams
      ? queryParams.toString()
      : new URLSearchParams(queryParams || {}).toString();

    return `/issues/${safeIssueId}.json${queryString ? `?${queryString}` : ''}`;
  }

  isPermissionError(error) {
    return error?.status === 403 || (error?.status === undefined && /403|forbidden/i.test(error?.message));
  }

  isNotFoundError(error) {
    return error?.status === 404 || (error?.status === undefined && /404|not found/i.test(error?.message));
  }

  normalizeStatusOptions(statuses) {
    if (!Array.isArray(statuses)) {
      return [];
    }

    return statuses
      .filter(status => Number.isInteger(status?.id) && typeof status?.name === 'string' && status.name.trim())
      .map(status => ({
        id: status.id,
        name: status.name.trim()
      }));
  }

  normalizeAssigneeOptions(memberships, issue) {
    const assigneeMap = new Map();

    if (Array.isArray(memberships)) {
      memberships.forEach(membership => {
        const user = membership?.user;
        if (Number.isInteger(user?.id) && typeof user?.name === 'string' && user.name.trim()) {
          assigneeMap.set(user.id, {
            id: user.id,
            name: user.name.trim()
          });
        }
      });
    }

    const currentAssignee = issue?.assigned_to;
    if (
      Number.isInteger(currentAssignee?.id)
      && typeof currentAssignee?.name === 'string'
      && currentAssignee.name.trim()
      && !assigneeMap.has(currentAssignee.id)
    ) {
      assigneeMap.set(currentAssignee.id, {
        id: currentAssignee.id,
        name: currentAssignee.name.trim()
      });
    }

    return Array.from(assigneeMap.values()).sort((left, right) => left.name.localeCompare(right.name));
  }

  async getIssueDetails(issueId, { includeJournals = false } = {}) {
    const queryParams = new URLSearchParams({
      include: includeJournals ? 'allowed_statuses,journals' : 'allowed_statuses'
    });

    return this.request(this.buildIssueEndpoint(issueId, queryParams));
  }

  async getProjectMemberships(projectId) {
    const safeProjectId = this.parsePositiveInteger(projectId, 'project id');
    return this.getCollection(`/projects/${safeProjectId}/memberships.json`, 'memberships');
  }

  async getIssueStatuses() {
    return this.request('/issue_statuses.json');
  }

  async getProjects() {
    return this.getCollection('/projects.json', 'projects');
  }

  async getCollection(endpoint, resource) {
    const items = [];
    const seenIds = new Set();
    let offset = 0;

    while (true) {
      const queryParams = new URLSearchParams({
        limit: String(API_PAGE_SIZE),
        offset: String(offset)
      });
      const response = await this.request(`${endpoint}?${queryParams}`);
      const page = response[resource];
      const totalCount = Number.isSafeInteger(response.total_count) && response.total_count >= 0
        ? response.total_count : null;
      if (!Array.isArray(page) || (response.offset !== undefined && response.offset !== offset)) {
        throw new Error('Invalid response format');
      }
      if (page.length === 0) {
        if (totalCount !== null && offset < totalCount) throw new Error('Invalid response format');
        break;
      }
      if (offset > 0 && page.every(item => seenIds.has(item?.id))) throw new Error('Invalid response format');
      page.forEach(item => {
        if (!seenIds.has(item?.id)) items.push(item);
        if (item?.id !== undefined) seenIds.add(item.id);
      });
      offset += page.length;
      const pageLimit = Number.isSafeInteger(response.limit) && response.limit > 0 ? response.limit : API_PAGE_SIZE;
      if (totalCount !== null ? offset >= totalCount : page.length < pageLimit) break;
    }

    return { [resource]: items };
  }

  async getIssueActionContext(issueId, options) {
    const issueResponse = await this.getIssueDetails(issueId, options);
    const issue = issueResponse.issue;

    if (!issue || !Number.isInteger(issue.id)) {
      throw new Error('Resource not found - please check your Redmine URL');
    }

    let statusOptions = this.normalizeStatusOptions(issue.allowed_statuses);
    if (!Object.hasOwn(issue, 'allowed_statuses')) {
      const statusResponse = await this.getIssueStatuses();
      statusOptions = this.normalizeStatusOptions(statusResponse.issue_statuses);
    }

    let assigneeOptions = [];
    if (Number.isInteger(issue.project?.id)) {
      try {
        const membershipsResponse = await this.getProjectMemberships(issue.project.id);
        assigneeOptions = this.normalizeAssigneeOptions(membershipsResponse.memberships, issue);
      } catch (error) {
        if (!this.isPermissionError(error) && !this.isNotFoundError(error)) {
          throw error;
        }
      }
    }

    return {
      issue,
      permissions: {
        canReply: true,
        canChangeStatus: statusOptions.length > 0,
        canChangeAssignee: assigneeOptions.length > 0
      },
      current: {
        statusId: Number.isInteger(issue.status?.id) ? issue.status.id : undefined,
        assigneeId: Number.isInteger(issue.assigned_to?.id) ? issue.assigned_to.id : undefined
      },
      statusOptions,
      assigneeOptions
    };
  }

  async updateIssue(issueId, issueData) {
    const sanitizedIssueData = Object.fromEntries(
      Object.entries(issueData).filter(([, value]) => value !== undefined)
    );

    if (Object.keys(sanitizedIssueData).length === 0) {
      throw new Error('No issue changes provided');
    }

    const result = await this.request(this.buildIssueEndpoint(issueId), {
      method: 'PUT',
      body: JSON.stringify({
        issue: sanitizedIssueData
      })
    });
    this.clearCache();
    return result;
  }

  buildIssueUpdateData(changes = {}) {
    if (!changes || typeof changes !== 'object') {
      throw new Error('No issue changes provided');
    }

    const issueData = {};

    if (typeof changes.reply === 'string' && changes.reply.trim()) {
      issueData.notes = this.sanitizeIssueNotes(changes.reply);
    }

    if (changes.statusId !== undefined && changes.statusId !== null && changes.statusId !== '') {
      issueData.status_id = this.parsePositiveInteger(changes.statusId, 'status id');
    }

    if (changes.assigneeId !== undefined && changes.assigneeId !== null && changes.assigneeId !== '') {
      issueData.assigned_to_id = this.parsePositiveInteger(changes.assigneeId, 'assignee id');
    }

    if (Object.keys(issueData).length === 0) {
      throw new Error('No issue changes provided');
    }

    return issueData;
  }

  async applyIssueChanges(issueId, changes) {
    return this.updateIssue(issueId, this.buildIssueUpdateData(changes));
  }

  async testConnection() {
    try {
      await this.getCurrentUser(); // This will also test the connection and load user info
      return { success: true };
    } catch (error) {
      let errorMessage = error.message;

      // Handle specific error types
      if (error.message === 'connectionTimeout') {
        errorMessage = 'connectionTimeout';
      }

      return { success: false, error: errorMessage };
    }
  }

  // Security validation for API requests
  validateApiEndpoint(endpoint) {
    const normalizedEndpoint = typeof endpoint === 'string'
      ? endpoint.split('?')[0]
      : '';
    const allowedEndpointPatterns = [
      /^\/issues\.json$/,
      /^\/issues\/\d+\.json$/,
      /^\/users\/current\.json$/,
      /^\/projects\.json$/,
      /^\/projects\/\d+\/memberships\.json$/,
      /^\/time_entries\.json$/,
      /^\/news\.json$/,
      /^\/versions\.json$/,
      /^\/issue_statuses\.json$/
    ];

    // Check if the endpoint starts with an allowed pattern
    const isAllowed = allowedEndpointPatterns.some(allowedPattern =>
      allowedPattern.test(normalizedEndpoint)
    );

    if (!isAllowed) {
      throw new Error('Unauthorized API endpoint');
    }

    return true;
  }

  sanitizeApiKey(apiKey) {
    if (typeof apiKey !== 'string') {
      throw new Error('Invalid API key format');
    }

    // Remove any potentially dangerous characters
    return apiKey.replace(/[^\w\-]/g, '');
  }

  validateBaseUrl(url) {
    const configManagerClass = globalThis.ConfigManager;
    const validation = configManagerClass?.validateRedmineUrl
      ? configManagerClass.validateRedmineUrl(url)
      : { valid: false, messageKey: 'invalidUrlFormat' };

    if (!validation.valid) {
      throw new Error(validation.messageKey || 'invalidUrlFormat');
    }

    return validation.normalizedUrl;
  }

  // Helper method to validate API parameters
  validateApiParams(params) {
    const validatedParams = {};

    for (const [key, value] of Object.entries(params)) {
      // Skip undefined or null values
      if (value === undefined || value === null) {
        continue;
      }

      // Validate specific parameter formats
      switch (key) {
        case 'updated_on':
          // Ensure date format is valid
          if (typeof value === 'string' && value.match(/^>=\d{4}-\d{2}-\d{2}/)) {
            validatedParams[key] = value;
          } else {
            console.warn(`Invalid updated_on format: ${value}, skipping`);
          }
          break;

        case 'assigned_to_id':
        case 'watcher_id':
          // Ensure IDs are numeric
          const numericId = parseInt(value);
          if (!isNaN(numericId) && numericId > 0) {
            validatedParams[key] = numericId;
          } else {
            console.warn(`Invalid ${key}: ${value}, skipping`);
          }
          break;

        case 'status_id':
          // Allow 'open' or numeric values
          if (value === 'open' || (!isNaN(parseInt(value)) && parseInt(value) > 0)) {
            validatedParams[key] = value;
          } else {
            console.warn(`Invalid status_id: ${value}, using 'open'`);
            validatedParams[key] = 'open';
          }
          break;

        case 'limit':
          // Ensure limit is reasonable
          const limit = parseInt(value);
          if (!isNaN(limit) && limit > 0 && limit <= 1000) {
            validatedParams[key] = limit;
          } else {
            console.warn(`Invalid limit: ${value}, using 50`);
            validatedParams[key] = 50;
          }
          break;

        default:
          // For other parameters, just ensure they're not empty
          if (value !== '') {
            validatedParams[key] = value;
          }
      }
    }

    return validatedParams;
  }
}
