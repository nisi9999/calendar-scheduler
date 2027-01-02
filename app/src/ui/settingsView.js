// 設定タブです。
import { h, field } from './dom.js';
import { confirmDialog } from './confirm.js';
import { themeCard } from './themeCard.js';
import { errorContent } from './notice.js';
import { formatDayHeader, formatTime } from './format.js';
import { data, clearData } from '../data.js';
import { getSettings, saveSettings } from '../settings.js';
import { ensureTodoSheet } from '../google/sheets.js';
import { clearMemos, unsavedCount } from '../memos.js';
import { logout } from '../auth.js';

export function mountSettingsView(container) {
  const { dayStart, dayEnd } = getSettings();
  const message = h('p', { class: 'hint', role: 'status' });
  const start = h('input', { type: 'time', value: dayStart, onchange: save });
  const end = h('input', { type: 'time', value: dayEnd, onchange: save });
  function save() {
    const saved = saveSettings({ dayStart: start.value, dayEnd: end.value });
    message.textContent = saved ? '保存しました。' : '保存できません。終わりは始まりより後の時刻にしてください。';
  }

  const sheet = h('div', {}, h('p', { class: 'hint' }, '確認しています…'));
  ensureTodoSheet().then(
    (id) => sheet.replaceChildren(h('a', {
      class: 'button', href: `https://docs.google.com/spreadsheets/d/${encodeURIComponent(id)}/edit`, target: '_blank', rel: 'noopener',
    }, 'To Doのスプレッドシートを開く')),
    (error) => sheet.replaceChildren(h('div', { class: 'form-error' }, ...errorContent(error))),
  );

  const loadedAt = h('p', { class: 'hint' });
  const askLogout = async () => {
    const count = unsavedCount();
    const note = count
      ? `まだNotionに保存できていないメモが${count}件あり、ログアウトすると写真も含めて消えます。`
      : '予定・To Do・メモそのものは消えません。';
    if (!(await confirmDialog(`ログアウトしますか？\n${note}`, { ok: 'ログアウト', danger: count > 0 }))) return;
    await logout();
    clearData();
    clearMemos();
    location.reload();
  };

  container.append(
    h('section', { class: 'card' },
      h('h2', {}, '空き時間を探す時間帯'),
      h('div', { class: 'pair even' }, field('始まり', start), field('終わり', end)), message),
    themeCard(),
    h('section', { class: 'card' },
      h('h2', {}, 'To Doの保存先'), sheet,
      h('p', { class: 'hint' }, 'Claudeも同じファイルを読み書きします。ファイル名とタブ名は変えないでください。')),
    h('section', { class: 'card' },
      h('h2', {}, 'ログイン'), loadedAt,
      h('button', { type: 'button', onclick: askLogout }, 'ログアウト')));
  return {
    update() {
      const at = data.loadedAt && new Date(data.loadedAt);
      loadedAt.textContent = at ? `最後に読み込んだ時刻：${formatDayHeader(at)} ${formatTime(at)}` : 'まだ読み込んでいません。';
    },
  };
}
