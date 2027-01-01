// お知らせやエラーの表示です。
import { h } from './dom.js';
import { ReloginRequired, startLogin } from '../auth.js';

/** エラーを、画面に出す文に直します。 */
export function describeError(error) {
  // 通信できないとき、ブラウザの fetch は TypeError を投げます。
  if (error instanceof TypeError) return '通信できませんでした。電波の状態を確かめてください';
  return error.message;
}

/** エラーの説明と、必要なら「ログインし直す」ボタンを並べて返します。 */
export function errorContent(error, beforeLogin = () => {}) {
  const content = [h('span', {}, describeError(error))];
  if (error instanceof ReloginRequired) {
    content.push(h('button', { type: 'button', class: 'small', onclick: () => { beforeLogin(); startLogin(); } }, 'ログインし直す'));
  }
  return content;
}

export function showNotice(...content) {
  const box = document.getElementById('notice');
  box.replaceChildren(...content);
  box.hidden = content.length === 0;
}

export const showError = (error) => showNotice(...errorContent(error));
