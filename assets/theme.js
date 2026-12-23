/* Applies the stored colour scheme before first paint. Without a stored choice the system setting is used. */
(() => {
  'use strict';
  const KEY = 'domse_theme_v1';
  const root = document.documentElement;
  const stored = () => { try { return localStorage.getItem(KEY); } catch (_) { return null; } };
  const system = matchMedia('(prefers-color-scheme: dark)');
  const apply = () => {
    const choice = stored();
    root.dataset.theme = choice === 'dark' || choice === 'light' ? choice : (system.matches ? 'dark' : 'light');
  };
  apply();
  root.classList.add('js');
  system.addEventListener('change', apply);
  document.addEventListener('DOMContentLoaded', () => {
    document.querySelectorAll('[data-theme-toggle]').forEach((button) => {
      const label = () => { button.textContent = root.dataset.theme === 'dark' ? 'Helle Darstellung' : 'Dunkle Darstellung'; };
      label();
      button.addEventListener('click', () => {
        const next = root.dataset.theme === 'dark' ? 'light' : 'dark';
        try { localStorage.setItem(KEY, next); } catch (_) { /* private mode: applies to this page only */ }
        root.dataset.theme = next;
        label();
      });
    });
  });
})();
