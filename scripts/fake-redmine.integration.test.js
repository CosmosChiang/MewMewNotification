const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const http = require('node:http');
const { webcrypto } = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');

const REDMINE_UPDATED_ON_FILTER_PATTERN =
  /^>=\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(Z|\d{2}:?\d{2})$/;

const root = path.join(__dirname, '..');

function createStorageArea(initial = {}, notify) {
  const values = structuredClone(initial);
  return {
    get: async keys => structuredClone(Object.fromEntries((keys || Object.keys(values))
      .filter(key => Object.hasOwn(values, key)).map(key => [key, values[key]]))),
    set: async updates => {
      const changes = {};
      for (const [key, value] of Object.entries(structuredClone(updates))) {
        if (!isDeepStrictEqual(values[key], value)) changes[key] = { oldValue: values[key], newValue: value };
        values[key] = value;
      }
      if (Object.keys(changes).length) notify(changes);
    },
    remove: async keys => {
      const changes = {};
      for (const key of [].concat(keys)) {
        if (Object.hasOwn(values, key)) changes[key] = { oldValue: values[key] };
        delete values[key];
      }
      if (Object.keys(changes).length) notify(changes);
    }
  };
}

async function loadBackground(baseFetch, { local, sync } = {}) {
  const noopEvent = { addListener: jest.fn() };
  let onStorageChanged;
  const chrome = {
    storage: {
      sync: createStorageArea(sync, changes => onStorageChanged?.(changes, 'sync')),
      local: createStorageArea(local, changes => onStorageChanged?.(changes, 'local')),
      onChanged: { addListener: listener => { onStorageChanged = listener; } }
    },
    permissions: { contains: async () => true },
    action: { setBadgeText() {}, setBadgeBackgroundColor() {}, setTitle() {}, openPopup() {} },
    notifications: { create() {}, clear(_id, callback) { callback?.(true); }, getAll() {}, onClicked: noopEvent, onButtonClicked: noopEvent, onClosed: noopEvent },
    alarms: { create() {}, clear(_name, callback) { callback?.(true); }, get(_name, callback) { callback?.(undefined); }, onAlarm: noopEvent },
    runtime: {
      id: 'test', onInstalled: noopEvent, onStartup: noopEvent,
      onMessage: { addListener: jest.fn() }, openOptionsPage() {},
      getManifest: () => ({ version: '1.5.5', manifest_version: 3, permissions: ['alarms', 'background', 'notifications', 'storage'] }),
      getURL: relative => new URL(relative, 'chrome-extension://test/').href
    },
    tabs: { create: async () => {} }
  };
  const context = vm.createContext({
    console, URL, URLSearchParams, Date, performance, setTimeout, clearTimeout, AbortController,
    TextEncoder, crypto: webcrypto, chrome,
    async fetch(input, options) {
      const url = new URL(input, chrome.runtime.getURL(''));
      if (url.protocol === 'chrome-extension:') {
        return new Response(fs.readFileSync(path.join(root, url.pathname)));
      }
      return baseFetch(input, options);
    },
    importScripts(...files) {
      for (const file of files) {
        vm.runInContext(fs.readFileSync(path.join(root, file), 'utf8'), context, { filename: file });
      }
    }
  });
  vm.runInContext(fs.readFileSync(path.join(root, 'background.js'), 'utf8'), context, { filename: 'background.js' });
  const { RedmineAPI, notificationManager, ConfigManager } = vm.runInContext('({ RedmineAPI, notificationManager, ConfigManager })', context);
  await notificationManager.ensureSettingsLoaded();
  return { RedmineAPI, notificationManager, ConfigManager, chrome };
}

describe('fake Redmine HTTP integration', () => {
  let server;
  let baseUrl;
  let changeAssignmentDuringScan;
  const requests = [];

  beforeAll(async () => {
    server = http.createServer(async (request, response) => {
      requests.push({ method: request.method, url: request.url, token: request.headers['x-redmine-api-key'] });
      response.setHeader('Content-Type', 'application/json');
      if (request.headers['x-redmine-api-key'] !== 'integration-token') {
        response.writeHead(401); response.end('{}'); return;
      }
      const url = new URL(request.url, 'http://localhost');
      const team = url.pathname.startsWith('/team-b/') ? 'B' : 'A';
      const endpoint = url.pathname.replace(/^\/team-b(?=\/)/, '');
      if (endpoint === '/users/current.json') {
        response.end(JSON.stringify({ user: { id: 7, login: 'tester' } })); return;
      }
      if (endpoint === '/issues.json') {
        const updatedOnFilter = url.searchParams.get('updated_on');
        if (updatedOnFilter && !REDMINE_UPDATED_ON_FILTER_PATTERN.test(updatedOnFilter)) {
          response.writeHead(422);
          response.end(JSON.stringify({ errors: ['更新日期 是無效的'] }));
          return;
        }
        const idFilter = url.searchParams.get('issue_id');
        if (idFilter && !/^>=\d+$/.test(idFilter)) {
          response.writeHead(422);
          response.end('{}');
          return;
        }
        const offset = Number(url.searchParams.get('offset'));
        const minimumId = idFilter ? Number(idFilter.slice(2)) : 1;
        const minimumTime = updatedOnFilter ? Date.parse(updatedOnFilter.slice(2)) : 0;
        const subsequentPage = requests.filter(item => item.url.startsWith('/issues.json')).length > 1;
        const all = Array.from({ length: 25 }, (_, index) => ({
          id: index + 1,
          subject: `Team ${team} issue ${index + 1}`,
          updated_on: `2026-07-11T00:${String(index).padStart(2, '0')}:00.000Z`
        }));
        const matching = all.filter(issue => issue.id >= minimumId && Date.parse(issue.updated_on) >= minimumTime
          && !(changeAssignmentDuringScan && subsequentPage && issue.id === 1));
        response.end(JSON.stringify({ issues: matching.slice(offset, offset + 10), total_count: matching.length, offset, limit: 10 })); return;
      }
      if (url.pathname === '/issues/1.json' && request.method === 'PUT') {
        response.writeHead(204); response.end(); return;
      }
      response.writeHead(404); response.end('{}');
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  afterAll(() => new Promise(resolve => server.close(resolve)));
  beforeEach(() => {
    requests.splice(0);
    changeAssignmentDuringScan = false;
  });

  test('authenticates, applies overlap pagination, and consumes every page', async () => {
    const { RedmineAPI } = await loadBackground(fetch);
    const api = new RedmineAPI(baseUrl, 'integration-token');
    api.minRequestInterval = 0;
    const result = await api.getIssuesLossless({ onlyMyProjects: true, cursor: '2026-07-11T00:10:00.000Z' });
    expect(result.issues.map(issue => issue.id)).toEqual(Array.from({ length: 17 }, (_, index) => index + 9));
    expect(requests.filter(item => item.url.startsWith('/issues.json'))).toHaveLength(2);
    expect(requests[1].url).toContain('status_id=*');
    expect(requests[1].url).toContain('updated_on=%3E%3D');
    expect(new URL(requests[1].url, baseUrl).searchParams.get('updated_on'))
      .toBe('>=2026-07-11T00:08:00Z');
    expect(new URL(requests[2].url, baseUrl).searchParams.get('issue_id')).toBe('>=19');
  });

  test('continues scanning when a row from the first page leaves the assigned scope', async () => {
    changeAssignmentDuringScan = true;
    const { RedmineAPI } = await loadBackground(fetch);
    const api = new RedmineAPI(baseUrl, 'integration-token');
    api.minRequestInterval = 0;
    const result = await api.getIssuesLossless({ onlyMyProjects: true });
    expect(result.issues.map(issue => issue.id)).toEqual(Array.from({ length: 25 }, (_, index) => index + 1));
    expect(requests.filter(item => item.url.startsWith('/issues.json'))).toHaveLength(3);
  });

  test('sends validated mutation payload and handles 204 response', async () => {
    const { RedmineAPI } = await loadBackground(fetch);
    const api = new RedmineAPI(baseUrl, 'integration-token');
    api.minRequestInterval = 0;
    await expect(api.applyIssueChanges(1, { statusId: 2, reply: 'Done' })).resolves.toEqual({});
    expect(requests).toContainEqual(expect.objectContaining({ method: 'PUT', url: '/issues/1.json', token: 'integration-token' }));
  });

  test('maps fake server authentication errors without exposing the token', async () => {
    const { RedmineAPI } = await loadBackground(fetch);
    const api = new RedmineAPI(baseUrl, 'wrong-token');
    api.minRequestInterval = 0;
    await expect(api.getCurrentUser()).rejects.toThrow('Authentication failed');
  });

  test('discards a sync whose authenticated connection changes while awaiting Redmine', async () => {
    const oldReply = Promise.withResolvers();
    const resume = Promise.withResolvers();
    const { notificationManager, ConfigManager } = await loadBackground(async (input, options) => {
      const response = await fetch(input, options);
      if (input === `${baseUrl}/users/current.json`) {
        oldReply.resolve();
        await resume.promise;
      }
      return response;
    }, { sync: { redmineUrl: baseUrl, enableNotifications: false }, local: { apiKey: 'integration-token' } });

    const staleSync = notificationManager.requestSync('integration-old');
    try {
      await oldReply.promise;
      await ConfigManager.saveRedmineConnection(`${baseUrl}/team-b`, 'integration-token');
      await notificationManager.ensureSettingsLoaded();
    } finally {
      resume.resolve();
    }
    await expect(staleSync).resolves.toMatchObject({ success: false });
    expect(requests.filter(request => request.url.startsWith('/issues.json'))).toHaveLength(0);
    await expect(notificationManager.requestSync('integration-new')).resolves.toMatchObject({ success: true });
    const cache = await notificationManager.getCachedNotifications();
    expect(cache.notifications).toHaveLength(25);
    for (const notification of cache.notifications) {
      expect(notification.url).toBe(`${baseUrl}/team-b/issues/${notification.issueId}`);
      expect(notification.title).toBe(`#${notification.issueId}: Team B issue ${notification.issueId}`);
      expect(notification.profileId).toBe(cache.profileId);
    }
  });

  test('exports only safe local diagnostic data, with bounded opt-in events', async () => {
    const now = Date.now();
    const event = timestamp => ({ schemaVersion: 1, timestamp: new Date(timestamp).toISOString(), code: 'success' });
    const { notificationManager, chrome } = await loadBackground(fetch, {
      sync: { redmineUrl: baseUrl, enableNotifications: false },
      local: { apiKey: 'integration-token', diagnosticEventsV1: [event(now)] }
    });
    const [handler] = chrome.runtime.onMessage.addListener.mock.calls[0];
    const send = (action, payload = {}, sender = { id: 'test' }) => new Promise(resolve => {
      handler({ action, ...payload }, sender, resolve);
    });

    const read = jest.spyOn(chrome.storage.local, 'get');
    await expect(send('getDiagnostics', {}, { id: 'other-extension' })).resolves.toEqual({
      success: false, error: 'unauthorizedDiagnostics'
    });
    await expect(send('getDiagnostics', { key: 'apiKey' })).resolves.toEqual({
      success: false, error: 'diagnosticsUnsafe'
    });
    expect(read).not.toHaveBeenCalled();

    const initial = await send('getDiagnostics');
    expect(initial).toMatchObject({ success: true, diagnostics: { diagnostics: { enabled: false }, events: [] } });
    expect((await chrome.storage.local.get(['diagnosticEventsV1'])).diagnosticEventsV1).toBeUndefined();

    await expect(send('setDiagnosticsEnabled', { enabled: true })).resolves.toEqual({ success: true, enabled: true });
    const expired = event(now - 8 * 24 * 60 * 60 * 1000);
    await chrome.storage.local.set({
      diagnosticEventsV1: [expired, { ...event(now), apiKey: 'integration-token' },
        ...Array.from({ length: 100 }, (_, index) => event(now - 1000 + index))]
    });
    await expect(notificationManager.requestSync('diagnostic-check')).resolves.toMatchObject({ success: true });

    const exported = await send('getDiagnostics');
    const snapshot = exported.diagnostics;
    expect(exported.success).toBe(true);
    expect(snapshot.profile).toEqual({ active: true, serverFingerprint: expect.stringMatching(/^[a-f0-9]{16}$/) });
    expect(snapshot.configuration).toMatchObject({ redmineConfigured: true, apiKeyConfigured: true, transportScheme: 'http' });
    expect(snapshot.counts.notifications).toBe(25);
    expect(snapshot.events).toHaveLength(100);
    expect(snapshot.events).not.toContainEqual(expired);
    expect(Date.parse(snapshot.events.at(-1).timestamp)).toBeGreaterThanOrEqual(now);
    for (const value of [baseUrl, 'integration-token', 'Team A issue 1', 'tester']) {
      expect(JSON.stringify(snapshot)).not.toContain(value);
    }

    await expect(send('clearDiagnosticEvents')).resolves.toEqual({ success: true });
    await expect(send('getDiagnostics')).resolves.toMatchObject({
      success: true, diagnostics: { diagnostics: { enabled: true }, events: [] }
    });
    await Promise.all([notificationManager.requestSync('while-disabling'), send('setDiagnosticsEnabled', { enabled: false })]);
    await expect(send('getDiagnostics')).resolves.toMatchObject({
      success: true, diagnostics: { diagnostics: { enabled: false }, events: [] }
    });
    expect((await chrome.storage.local.get(['diagnosticEventsV1'])).diagnosticEventsV1).toBeUndefined();
  });

  test('replays an interrupted commit with the same Redmine response', async () => {
    const { notificationManager, chrome } = await loadBackground(fetch, {
      sync: { redmineUrl: baseUrl, enableNotifications: false }, local: { apiKey: 'integration-token' }
    });
    await notificationManager.resolveActiveProfile();
    const save = chrome.storage.local.set;
    jest.spyOn(chrome.storage.local, 'set').mockImplementationOnce(async updates => {
      expect(Object.keys(updates).some(key => key.endsWith(':history'))).toBe(true);
      throw new Error('Simulated failed commit');
    }).mockImplementation(save);

    await expect(notificationManager.requestSync('integration-first')).resolves.toMatchObject({ success: false });
    await expect(notificationManager.getCachedNotifications()).resolves.toMatchObject({ notifications: [] });
    await expect(notificationManager.requestSync('integration-replay')).resolves.toMatchObject({ success: true });
    const cache = await notificationManager.getCachedNotifications();
    expect(cache.notifications).toHaveLength(25);
  });
});
