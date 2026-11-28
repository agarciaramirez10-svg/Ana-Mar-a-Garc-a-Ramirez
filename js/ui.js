// Piccoli componenti condivisi: escape HTML, avvisi in basso, pannelli a comparsa.

export function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

let toastTimer = null;

/** Mostra un avviso; opzionalmente con un pulsante (es. "Annulla"). */
export function toast(message, { action, onAction, duration = 3500 } = {}) {
  const root = document.getElementById('toast-root');
  clearTimeout(toastTimer);
  root.innerHTML = `<div class="toast"><span>${esc(message)}</span>${action ? `<button type="button">${esc(action)}</button>` : ''}</div>`;
  const el = root.firstElementChild;
  requestAnimationFrame(() => el.classList.add('show'));
  const hide = () => {
    el.classList.remove('show');
    setTimeout(() => el.remove(), 250);
  };
  el.querySelector('button')?.addEventListener('click', () => {
    clearTimeout(toastTimer);
    hide();
    onAction?.();
  });
  toastTimer = setTimeout(hide, duration);
}

/**
 * Apre un pannello dal basso. `render(body, close)` riempie il contenuto.
 * Ritorna la funzione per chiuderlo.
 */
export function openSheet({ title, render, onClose }) {
  const root = document.getElementById('sheet-root');
  root.innerHTML = `
    <div class="sheet-backdrop"></div>
    <section class="sheet" role="dialog" aria-modal="true" aria-label="${esc(title)}">
      <div class="sheet-handle"></div>
      <header class="sheet-head">
        <h2>${esc(title)}</h2>
        <button type="button" class="sheet-close" aria-label="Chiudi">✕</button>
      </header>
      <div class="sheet-body"></div>
    </section>`;
  const backdrop = root.querySelector('.sheet-backdrop');
  const sheet = root.querySelector('.sheet');
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    sheet.classList.remove('open');
    backdrop.classList.remove('open');
    setTimeout(() => {
      if (root.contains(sheet)) root.innerHTML = '';
    }, 250);
    onClose?.();
  };
  backdrop.addEventListener('click', close);
  root.querySelector('.sheet-close').addEventListener('click', close);
  render(root.querySelector('.sheet-body'), close);
  requestAnimationFrame(() => {
    sheet.classList.add('open');
    backdrop.classList.add('open');
  });
  return close;
}
