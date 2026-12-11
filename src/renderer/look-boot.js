// Runs before the first paint so the chosen look is there from the start, with
// no flash of the other one. look.js switches it afterwards.
(() => {
  try {
    if (localStorage.getItem('look') !== 'glass') return;
    document.documentElement.dataset.look = 'glass';
    document.getElementById('glass').media = 'all';
  } catch {
    // Storage blocked: stay on Classic.
  }
})();
