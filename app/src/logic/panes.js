// iPadの左右2画面に、それぞれ何を出すかを決めます。

export const PANES = {
  left: ['events', 'free', 'todo', 'memo', 'settings'],
  right: ['events', 'todo', 'memo'],
};
const DEFAULTS = { left: 'events', right: 'todo' };

/** side 側に id を出した後の並びを返します。同じものを両側には出さず、反対側にあれば入れ替えます。 */
export function choosePane(panes, side, id) {
  const other = side === 'left' ? 'right' : 'left';
  const next = { ...panes, [side]: id };
  if (panes[other] === id) {
    next[other] = PANES[other].includes(panes[side]) ? panes[side] : PANES[other].find((item) => item !== id);
  }
  return next;
}

/** 保存されていた並びが使えるものならそのまま、おかしければ初期値を返します。 */
export function validPanes(saved) {
  const isValid = PANES.left.includes(saved?.left) && PANES.right.includes(saved?.right) && saved.left !== saved.right;
  return isValid ? { left: saved.left, right: saved.right } : { ...DEFAULTS };
}
