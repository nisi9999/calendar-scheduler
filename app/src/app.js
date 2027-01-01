// アプリの入り口です。タブの切り替えと、データの読み込みのタイミングを受け持ちます。
import { captureSessionFromHash, hasSession, startLogin } from './auth.js';
import { data, loadEvents, loadTodos, loadLinked } from './data.js';
import { h } from './ui/dom.js';
import { showNotice, showError } from './ui/notice.js';
import { mountFreeView } from './ui/freeView.js';
import { mountTodoView } from './ui/todoView.js';
import { mountMemoView } from './ui/memoView.js';
import { saveUnsaved } from './memos.js';
import { mountSettingsView } from './ui/settingsView.js';
import { mountCalendarView, focusCalendar, reloadShownRange } from './ui/calendarView.js';
import { openAskClaude } from './ui/askClaude.js';
import { isSideDay, mountSideEvents } from './ui/sideEvents.js';
import { askTime } from './ui/timeDialog.js';
import { confirmConflicts, onEventSaved, restoreDraft } from './ui/eventForm.js';
import { formatDayHeader } from './ui/format.js';
import { whenDragEnds } from './ui/dragTodo.js';
import { reconcile, scheduleTodo } from './scheduling.js';
import { PANES, choosePane, validPanes } from './logic/panes.js';
import { toRange, jstDate } from './logic/time.js';

const TABS = [
  { id: 'events', label: '予定', icon: '▤' }, // 画面の幅で形が変わるので、showTab と mountPane で作ります。
  { id: 'free', label: '空き時間', icon: '◷', mount: mountFreeView },
  { id: 'todo', label: 'To Do', icon: '☑', mount: mountTodoView },
  { id: 'memo', label: 'メモ', icon: '✎', mount: mountMemoView },
  { id: 'settings', label: '設定', icon: '⚙︎', mount: mountSettingsView },
];
// しばらく離れてから戻ったときに、最新の内容を読み込み直すまでの間隔です。
const STALE_MS = 30 * 1000;

// iPadの横向きは左右2画面、縦向きは予定だけをカレンダーの形にします。
// 高さも条件に入れて、iPhoneを横にしたときは今までの画面のままにします。
const twoPanes = matchMedia('(min-width: 1000px) and (min-height: 600px)');
const wide = matchMedia('(min-width: 740px) and (min-height: 600px)');
const PANES_KEY = 'cs.panes';

const view = document.getElementById('view');
const side = document.getElementById('side');
const reloadButton = document.getElementById('reload');
let mounted = []; // 今出ている画面
let currentTab = TABS[0];
let panes = readPanes();
let lastRefresh = 0;
let refreshing = null;

const tabOf = (id) => TABS.find((tab) => tab.id === id);
const updateAll = () => mounted.forEach((screen) => screen.update());

function readPanes() {
  try {
    return validPanes(JSON.parse(localStorage.getItem(PANES_KEY)));
  } catch {
    return validPanes(null);
  }
}

/** 画面の幅に合わせて、1画面か左右2画面かを切り替えます。 */
function applyLayout() {
  document.body.classList.toggle('two', twoPanes.matches);
  side.hidden = !twoPanes.matches;
  side.replaceChildren();
  if (twoPanes.matches) showPanes();
  else showTab(currentTab);
}

function showTab(tab) {
  currentTab = tab;
  document.getElementById('title').textContent = tab.label;
  for (const button of document.getElementById('tabs').children) {
    button.setAttribute('aria-current', button.dataset.tab === tab.id ? 'page' : 'false');
  }
  const week = wide.matches && tab.id === 'events';
  document.body.classList.toggle('week-on', week);
  view.replaceChildren();
  window.scrollTo(0, 0);
  if (week) mounted = [mountCalendarView(view)];
  else if (tab.id === 'events') mounted = [mountSideEvents(view, { onModeChange: () => { window.scrollTo(0, 0); updateAll(); } })];
  else mounted = [mountScreen(tab, view)];
  updateAll();
}

const mountScreen = (tab, container, options) => tab.mount(container, { onEventsChanged: refreshAfterSave, ...options });

function showPanes() {
  document.body.classList.remove('week-on');
  document.getElementById('title').textContent = formatDayHeader(new Date());
  mounted = [mountPane('left', view), mountPane('right', side)];
  updateAll();
}

/** 片側に、切り替えボタンと中身を並べます。 */
function mountPane(name, container) {
  const body = h('div', { class: 'pane-body' });
  container.replaceChildren(
    h('div', { class: 'switcher', role: 'group', 'aria-label': name === 'left' ? '左の画面' : '右の画面' },
      PANES[name].map((id) => h('button', {
        type: 'button',
        'aria-pressed': String(panes[name] === id),
        onclick: () => setPane(name, id),
      }, tabOf(id).label))),
    body);
  if (panes[name] === 'events') return name === 'left' ? mountCalendarView(body) : mountSideEvents(body, { onModeChange: updateAll });
  return mountScreen(tabOf(panes[name]), body, { getPlanner });
}

function setPane(name, id) {
  if (panes[name] === id) return;
  const before = panes;
  panes = choosePane(panes, name, id);
  localStorage.setItem(PANES_KEY, JSON.stringify(panes));
  // 変わらない側に入力の途中の文字があっても消えないよう、できるだけ片側だけを作り直します。
  if (before.left !== panes.left) mounted[0] = mountPane('left', view);
  if (before.right !== panes.right) mounted[1] = mountPane('right', side);
  updateAll();
}

/** 月の表示に落としたときに、時刻を聞きます。やめた場合は null です。 */
async function askStart(todo, ymd) {
  const time = await askTime(`「${todo.title}」を ${formatDayHeader(jstDate(ymd))} の何時に入れますか？`);
  return time && jstDate(ymd, time);
}

/** To Doを落とせるカレンダーが隣に出ているときだけ planner を返します。 */
const getPlanner = () => (panes.left === 'events' || (panes.right === 'events' && isSideDay()) ? planner : null);

const planner = {
  async onDrop(todo, { ymd, start: dropped }) {
    try {
      const start = dropped ?? (await askStart(todo, ymd));
      if (!start) return;
      const confirm = (values, event, scope) => confirmConflicts(values, event, scope, 'やめる');
      showNotice(h('span', {}, `「${todo.title}」を予定に入れています…`));
      if (await scheduleTodo(todo, start, confirm)) await refreshAfterSave();
      else showNotice();
    } catch (error) {
      showError(error);
    }
  },
  onJump(event) {
    focusCalendar(toRange(event).start);
    updateAll();
  },
};

/** 予定とTo Doを読み込み直します。片方が失敗しても、もう片方は表示します。 */
function refresh() {
  refreshing ??= doRefresh().finally(() => { refreshing = null; });
  return refreshing;
}

async function doRefresh() {
  reloadButton.classList.add('spinning');
  lastRefresh = Date.now();
  const results = await Promise.allSettled([
    // 結び付いた予定を探すにはカレンダーの一覧が要るので、予定を読んだ後にします。
    loadEvents().then(() => (twoPanes.matches ? loadLinked() : undefined)),
    loadTodos(),
    reloadShownRange(),
  ]);
  const failed = results.find((result) => result.status === 'rejected');
  if (failed) showError(failed.reason);
  else showNotice();
  // メモはNotionとの通信なので、予定やTo Doの表示を待たせないよう別に進めます。
  syncMemos();
  await whenDragEnds();
  updateAll();
  reloadButton.classList.remove('spinning');
  if (!failed) syncOutsideChanges();
}

let syncing = false;

/** Claudeなどが変えた分を予定に反映します。表示を待たせず、失敗しても次の読み込みでやり直します。 */
async function syncOutsideChanges() {
  if (syncing) return;
  syncing = true;
  try {
    if (await reconcile()) {
      await Promise.all([loadEvents(), loadLinked(), reloadShownRange()]);
      await whenDragEnds();
      updateAll();
    }
  } catch {
    // 予定とTo Doは表示できているので、知らせずに次の機会を待ちます。
  } finally {
    syncing = false;
  }
}

/** 送れていないメモを送ってから、メモの画面が出ていれば読み直します。控えは端末に残るので、失敗はメモの画面だけで知らせます。 */
async function syncMemos() {
  await saveUnsaved().catch(() => {});
  for (const screen of mounted) screen.reload?.();
}

/** 保存したあとの読み込み直しです。先に始まっていた読み込みには保存した内容が入らないため、終わるのを待ってから読みます。 */
async function refreshAfterSave() {
  await refreshing;
  await refresh();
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
  applyLayout();
  twoPanes.addEventListener('change', applyLayout);
  wide.addEventListener('change', applyLayout);
  onEventSaved(refreshAfterSave);
  reloadButton.addEventListener('click', refresh);
  const ask = document.getElementById('ask');
  ask.addEventListener('click', (e) => {
    e.preventDefault();
    // Claudeが変えた内容をすぐ出せるよう、戻ってきたら必ず読み込み直します。
    openAskClaude(ask.href, () => { lastRefresh = 0; });
  });
  document.addEventListener('visibilitychange', () => {
    // 画面を離れるときは、入力が止まるのを待たずにメモを送ります。
    if (document.visibilityState === 'hidden') saveUnsaved().catch(() => {});
    if (document.visibilityState === 'visible' && Date.now() - lastRefresh > STALE_MS) refresh();
  });
  window.addEventListener('online', syncMemos);
  refresh();
  restoreDraft();
}

// 登録に失敗しても通常どおり使えるため、失敗は無視します。
navigator.serviceWorker?.register('./sw.js').catch(() => {});

start();
