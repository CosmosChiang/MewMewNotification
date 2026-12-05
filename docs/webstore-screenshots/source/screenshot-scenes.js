const examples = {
  en: {
    issue: 'API timeout handling',
    originalIssue: 'Timeout handling',
    login: 'Login page review',
    release: 'Release checklist',
    states: ['New', 'In progress', 'Feedback'],
    priority: 'High',
    you: 'You',
    reply: 'Confirmed the timeout case. I’ll make retry behavior clearer.',
    preview: 'Confirmed the <i>timeout case</i>…',
    fallback: 'Batch notifications open the inbox.'
  },
  zh_TW: {
    issue: '處理 API 逾時',
    originalIssue: '處理逾時',
    login: '檢查登入頁面',
    release: '發佈檢查清單',
    states: ['新增', '進行中', '待回覆'],
    priority: '高',
    you: '你',
    reply: '已確認逾時情況。我會進一步說明重試方式。',
    preview: '已確認<i>逾時情況</i>…',
    fallback: '批次通知會開啟收件匣。'
  },
  zh_CN: {
    issue: '处理 API 超时',
    originalIssue: '处理超时',
    login: '检查登录页面',
    release: '发布检查清单',
    states: ['新建', '进行中', '待回复'],
    priority: '高',
    you: '你',
    reply: '已确认超时情况。我会进一步说明重试方式。',
    preview: '已确认<i>超时情况</i>…',
    fallback: '批量通知会打开收件箱。'
  },
  ja: {
    issue: 'API のタイムアウト対応',
    originalIssue: 'タイムアウト対応',
    login: 'ログイン画面のレビュー',
    release: 'リリース前の確認項目',
    states: ['新規', '進行中', 'フィードバック'],
    priority: '高',
    you: '自分',
    reply: 'タイムアウトを確認しました。再試行時の挙動を分かりやすくします。',
    preview: '<i>タイムアウト</i>を確認しました…',
    fallback: '複数件の通知をクリックすると受信トレイが開きます。'
  }
};

async function renderScreenshot() {
  const listing = globalThis.MEWMEW_STORE_LISTING;
  const params = new URLSearchParams(location.search);
  const requestedLocale = params.get('locale');
  const locale = Object.hasOwn(listing.locales, requestedLocale) ? requestedLocale : 'en';
  const scene = Math.min(5, Math.max(1, Math.trunc(Number(params.get('scene'))) || 1));
  const copy = listing.locales[locale].scenes[scene - 1];
  const sample = examples[locale];
  const messages = globalThis.__STORE_MESSAGES__?.[locale]
    ?? await fetch(`../../../_locales/${locale}/messages.json`).then(response => response.json());
  const label = (key, ...values) => messages[key].message.replace(/\$(\d+)/g, (_, index) => values[Number(index) - 1]);

  document.documentElement.lang = locale.replace('_', '-');
  document.body.dataset.locale = locale;
  document.getElementById('release').textContent = `${label('notificationSettings')} · ${listing.version}`;
  document.getElementById('address').textContent = `chrome-extension://mewmewnotification/${scene === 4 ? 'options' : 'popup'}.html`;
  document.getElementById('app-title').textContent = label(scene === 4 ? 'optionsTitle' : 'popupTitle');
  document.getElementById('app-actions').hidden = scene === 4;
  document.getElementById('title').textContent = copy.title;
  document.getElementById('body').textContent = copy.body;
  document.getElementById('chips').innerHTML = copy.chips.map(chip => `<span class="chip">${chip}</span>`).join('');

  const views = {
    1: `
      <div class="tabs"><span class="tab active">${label('inboxUnread')}　3</span><span class="tab">${label('inboxRead')}</span><span class="tab">${label('inboxAll')}　12</span></div>
      <div class="search">⌕　#4821 · Portal</div>
      <div class="sync-status">${label('syncStatusSuccess')}</div>
      <div class="card warn"><h3>#4821 ${sample.issue}</h3><div class="meta"><span>Portal</span><span>${label('changeField_priority')}: ${sample.priority}</span><span>${label('minutesAgo', 2)}</span></div></div>
      <div class="card"><h3>#4817 ${sample.login}</h3><div class="meta"><span>${label('assignedToMe')}</span><span>${sample.states[2]}</span></div></div>
      <div class="card"><h3>#4809 ${sample.release}</h3><div class="meta"><span>${label('watchedByMe')}</span><span>${sample.states[1]}</span></div></div>`,
    2: `
      <div class="tabs"><span class="tab active">${copy.chips[0]}</span><span class="tab">${label('bundledUpdatesCount', 2)}</span></div>
      <div class="card warn"><h3>#4821 ${sample.issue}</h3>
        <div class="meta"><span>Portal</span><span>${label('minutesAgo', 2)}</span></div>
        <div class="digest">
          <b>${label('changeField_status')}</b>　${label('changedFromTo', sample.states[0], sample.states[1])}<br>
          <b>${label('changeField_priority')}</b>　${label('changedFromTo', label('normalPriority'), sample.priority)}<br>
          <b>${label('changeField_assignee')}</b>　${label('changedFromTo', 'Alex', sample.you)}<br>
          <b>${label('changeField_subject')}</b>　${label('changedFromTo', sample.originalIssue, sample.issue)}
        </div>
      </div>
      <div class="card"><h3>#4817 ${sample.login}</h3><div class="meta"><span>${label('issueUpdatedWithoutDetails')}</span></div></div>`,
    3: `
      <div class="tabs"><span class="tab active">${label('moreActions')}</span><span class="tab">#4821</span></div>
      <div class="card"><h3>#4821 ${sample.issue}</h3>
        <div class="action-grid">
          <div class="field wide"><b>${label('quickReply')}</b><br>${sample.reply}</div>
          <div class="field">${label('statusLabel')}　${sample.states[1]}⌄</div><div class="field">${label('assigneeLabel')}　${sample.you}⌄</div>
          <div class="field wide"><b>${label('markdownPreview')}</b><br>${sample.preview}</div>
          <div class="button">${label('submitChanges')}</div>
        </div>
      </div>`,
    4: `
      <div class="settings">
        <div class="setting"><i class="toggle"></i><strong>${label('notificationQuietHoursTitle')}</strong><span>22:00 – 08:00</span></div>
        <div class="setting"><i class="toggle"></i><strong>${label('notificationBundlingTitle')}</strong><span>${label('notificationBundlingEnabled')}</span></div>
        <div class="setting"><strong>${label('checkInterval')}</strong><span>${label('minutes5')}</span></div>
        <div class="setting"><strong>${label('notificationProjectRulesLabel')}</strong><span>${label('notificationProjectRuleInclude')}</span></div>
        <div class="setting"><strong>${label('maxNotifications')}</strong><span>50</span></div>
        <div class="setting"><i class="toggle"></i><strong>${label('enableDesktopNotifications')}</strong><span>${label('soundPlatformLimitation')}</span></div>
      </div>`,
    5: `
      <div class="desktop">
        <div class="toast">
          <img src="../../../icons/icon48.png" alt="">
          <div><h3>${label('issueUpdatedTitle')}</h3><p>#4821 ${sample.issue}</p><p>Portal · ${label('updated')}</p></div>
          <div class="toast-actions"><span>${label('openIssue')}</span><span>${label('markAsRead')}</span></div>
        </div>
        <div class="security">${copy.chips.map(chip => `<div><b>✓</b>${chip}</div>`).join('')}</div>
        <div class="card"><h3>${label('issuesUpdatedTitle')}</h3><div class="meta"><span>${sample.fallback}</span></div></div>
      </div>`
  };

  document.getElementById('mock').innerHTML = views[scene];
  globalThis.__STORE_READY__ = true;
}

renderScreenshot();
