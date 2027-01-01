// 選んだ配色を、画面が出る前に反映します。
// あとから色が変わってちらつくのを防ぐため、ほかの処理より先に読み込みます。
(() => {
  const root = document.documentElement;
  const dark = matchMedia('(prefers-color-scheme: dark)');
  function apply() {
    const mode = localStorage.getItem('cs.mode');
    root.dataset.color = localStorage.getItem('cs.color') ?? 'green';
    root.toggleAttribute('data-dark', mode === 'dark' || (mode !== 'light' && dark.matches));
    // 画面の上の帯（時計のあたり）も同じ色にします。
    const bar = document.querySelector('meta[name="theme-color"]');
    if (bar) bar.content = getComputedStyle(root).getPropertyValue('--bg').trim();
  }
  apply();
  dark.addEventListener('change', apply);
  document.addEventListener('themechange', apply);
})();
