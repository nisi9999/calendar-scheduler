// アプリの入り口です。タブの切り替えと、データの読み込みのタイミングを受け持ちます。
import { captureSessionFromHash, hasSession, startLogin } from './auth.js';
import { data, loadEvents, loadTodos } from './data.js';
import { h } from './ui/dom.js';
import { showNotice, showError } from './ui/notice.js';
import { mountEventsView } from './ui/eventsView.js';
import { mountFreeView } from './ui/freeView.js';
import { mountTodoView } from './ui/todoView.js';
import { mountSettingsView } from './ui/settingsView.js';
import { onEventSaved, restoreDraft } from './ui/eventForm.js';

const TABS = [
  { id: 'events', label: '予定', icon: '▤', mount: mountEventsView },
  { id: 'free', label: '空き時間', icon: '◷', mount: mountFreeView },
  { id: 'todo', label: 'To Do', icon: '☑', mount: mountTodoView },
  { id: 'settings', label: '設定', icon: '⚙︎', mount: mountSettingsView },
];
// しばらく離れてから戻ったときに、最新の内容を読み込み直すまでの間隔です。
const STALE_MS = 30 * 1000;

const view = document.getElementById('view');
const reloadButton = document.getElementById('reload');
let current = null;
let lastRefresh = 0;
let refreshing = null;

function showTab(tab) {
  document.getElementById('title').textContent = tab.label;
  for (const button of document.getElementById('tabs').children) {
    button.setAttribute('aria-current', button.dataset.tab === tab.id ? 'page' : 'false');
  }
  view.replaceChildren();
  window.scrollTo(0, 0);
  current = tab.mount(view);
  current.update();
}

/** 予定とTo Doを読み込み直します。片方が失敗しても、もう片方は表示します。 */
function refresh() {
  refreshing ??= doRefresh().finally(() => { refreshing = null; });
  return refreshing;
}

async function doRefresh() {
  reloadButton.classList.add('spinning');
  lastRefresh = Date.now();
  const results = await Promise.allSettled([loadEvents(), loadTodos()]);
  const failed = results.find((result) => result.status === 'rejected');
  if (failed) showError(failed.reason);
  else showNotice();
  current.update();
  reloadButton.classList.remove('spinning');
}

function showLogin() {
  document.body.classList.add('logged-out');
  view.replaceChildren(h('div', { class: 'welcome' },
    h('p', {}, 'Googleアカウントでログインすると、予定とTo Doを使えます。'),
    h('button', { type: 'button', class: 'primary', onclick: startLogin }, 'Googleでログイン'),
    h('a', { class: 'sub', href: './privacy.html' }, 'プライバシーポリシー')));
}

function start() {
  captureSessionFromHash();
  // 前に読んだ内容が残っていれば、ログインが切れていてもまずそれを見せます。
  if (!hasSession() && !data.events) {
    showLogin();
    return;
  }
  document.getElementById('tabs').append(...TABS.map((tab) =>
    h('button', { type: 'button', 'data-tab': tab.id, onclick: () => showTab(tab) },
      h('span', { class: 'tab-icon', 'aria-hidden': 'true' }, tab.icon), tab.label)));
  showTab(TABS[0]);
  onEventSaved(refresh);
  reloadButton.addEventListener('click', refresh);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && Date.now() - lastRefresh > STALE_MS) refresh();
  });
  refresh();
  restoreDraft();
}

// 登録に失敗しても通常どおり使えるため、失敗は無視します。
navigator.serviceWorker?.register('./sw.js').catch(() => {});

start();
