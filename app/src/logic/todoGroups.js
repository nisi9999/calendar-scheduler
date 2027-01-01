// To Doの分類の計算です。「未分類」は、分類の名前が空のTo Doとして扱います。

export const UNGROUPED = '未分類';

/** 名前の前後の空白を除き、「未分類」は空にそろえます。 */
export function cleanGroup(name) {
  const text = String(name ?? '').trim();
  return text === UNGROUPED ? '' : text;
}

/** 分類の名前を表示する順に返します。Claudeなどが新しい分類をTo Doにだけ書いていても、後ろに足して見えるようにします。 */
export function groupNames(saved, todos) {
  const used = (todos ?? []).filter((todo) => !todo.done).map((todo) => todo.group);
  return [...new Set([...(saved ?? []), ...used].map(cleanGroup))].filter(Boolean);
}

/** 分類ごとにTo Doを分けます。最後は必ず「未分類」（name が空）です。 */
export const groupSections = (todos, names) =>
  [...names, ''].map((name) => ({ name, todos: todos.filter((todo) => cleanGroup(todo.group) === name) }));

/**
 * 編集画面の並び drafts（[{ from: 元の名前 または null, name }]）から、保存する内容を作ります。
 * renames は「元の名前 → 新しい名前」で、消した分類は空（未分類）になります。
 */
export function planGroupEdit(original, drafts) {
  const names = drafts.map(({ name }) => name.trim());
  if (names.some((name) => !name)) throw new Error('分類の名前を入れてください');
  if (names.includes(UNGROUPED)) throw new Error(`「${UNGROUPED}」は、分類の名前に使えません`);
  const twice = names.find((name, i) => names.indexOf(name) !== i);
  if (twice) throw new Error(`分類「${twice}」が2つあります。別の名前にしてください`);
  const renames = {};
  for (const from of original) {
    const index = drafts.findIndex((draft) => draft.from === from);
    const next = index < 0 ? '' : names[index];
    if (next !== from) renames[from] = next;
  }
  return { names, renames };
}

/** 編集している間に別の端末やClaudeが足した分類があれば、後ろに残します。 */
export const mergeGroups = (current, original, names) =>
  [...names, ...current.filter((name) => !original.includes(name) && !names.includes(name))];
