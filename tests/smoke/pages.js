// CI smoke test (TQ_SELFTEST_EVAL): open every page once and report the UI errors seen.
// Runs in the app's main window with a throwaway data folder; touches no real Tarkov folder.
(async () => {
  const w = (ms) => new Promise((r) => setTimeout(r, ms));
  for (let i = 0; i < 60 && !state.tasks.length; i++) await w(500);
  document.querySelector('#modalButtons [data-choice]')?.click();
  const pages = [...document.querySelectorAll('#pageNav button[data-page]')].map((b) => b.dataset.page);
  for (const p of pages) {
    showPage(p);
    await w(1500);
  }
  return { pages, tasks: state.tasks.length, items: !!idb.data, errors: window.__tqErrors.slice(0, 20) };
})();
