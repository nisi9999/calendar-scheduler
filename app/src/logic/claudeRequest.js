// Claudeアプリに貼り付ける、頼みごとの文章を作ります。
// 予定・To Do・メモの中身は入れません。Claudeが本人の許可した範囲で、直接読みに行きます。
import { HEADER } from './todoRows.js';
import { TODO_KEY } from './todoEvents.js';

export const PRESETS = [
  { label: '今日を整理する', text: '今日の予定と、期限が近いTo Doを見て、今日やる順番を提案して。' },
  { label: 'To Doを空き時間に入れる', text: 'まだ予定に入れていないTo Doを、これから1週間の空き時間に割り当てる案を出して。' },
  { label: '来週の予定を確認する', text: '来週の予定を見て、重なりや、移動・準備の時間が足りないところを教えて。' },
  { label: 'メモからTo Doを作る', text: 'いちばん新しいメモを読んで、やることをTo Doにする案を出して。' },
  { label: '1週間をふり返る', text: 'この1週間の予定と終わったTo Doをまとめて、残っているものをどうするか提案して。' },
];

const RULES = `【Calendar schedulerの決まり】
・予定はGoogleカレンダー。時刻は日本時間。空き時間は、ふだんは8:00〜22:00で探す。
・To DoはGoogleスプレッドシート「Calendar scheduler ToDo」の「ToDo」タブ。列は ${HEADER.join(', ')}。
　- 足すときは一番下の行に、文字のまま入れる。idはほかと重ならない文字列、doneはFALSE、dueは2027-01-05の形（なければ空）。
　- 完了はdoneをTRUEにして、done_atに日時を入れる。見出し・列・ほかの行は変えない。
　- groupは分類の名前。「分類」タブにある名前から選び、合うものがなければ空（未分類）にする。タブがなければ空でいい。
・To Doを予定にするときは、予定の説明欄の最後の行に「${TODO_KEY}:そのTo Doのid」と書く。同じidの予定がもうあれば、増やさずに動かす。
・メモはNotionのデータベース「Calendar scheduler メモ」。足すときは1行を1段落にして、太字や箇条書きは使わない。
・何かを足す・変える・消す前に、内容を見せて私のOKを待つ。人の招待やメールの送信はしない。
・見つからないものや、つながっていないサービスがあれば、推測せずに教えて。`;

export function buildRequest(text) {
  return [text.trim(), RULES].filter(Boolean).join('\n\n');
}
