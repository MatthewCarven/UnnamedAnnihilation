// Pages: whatever lies over the game and has the keyboard while it does (the start page, the
// game menu, Controls, a question, the result). They stack: closing one goes back to the one
// under it, with the focus where it was. While any is open the game behind is inert, so Tab,
// Enter and the rest work as on any web page, and no key reaches the game.

/** Would the player rather things didn't move? Asked each time: it can change while we run. */
export const calm = () => !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

export function el(tag, className, parent, text) {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text;
  parent?.append(e);
  return e;
}

export function button(parent, className, text, onClick, title = '') {
  const b = el('button', className, parent, text);
  b.type = 'button';
  if (title) b.title = title;
  b.addEventListener('click', onClick);
  return b;
}

const SETTLE_MS = 700;   // a page that opens by itself ignores the mouse for this long: the click was meant for the game

export class Pages {
  /** root: where pages go. behind: the elements they lie over. onChange(): one has opened or closed. */
  constructor(root, behind, onChange = () => {}) {
    this.root = root;
    this.behind = behind;
    this.onChange = onChange;
    this.stack = [];        // { el, stops, onEsc, back: what had the focus under it }
  }

  get top() {
    return this.stack[this.stack.length - 1] ?? null;
  }

  /** Does the game stand still under what's open? */
  get stops() {
    return this.stack.some((p) => p.stops);
  }

  has(page) {
    return this.stack.some((p) => p.el === page);
  }

  /**
   * Open a page: an element with an aria-label. stops: the game stands still meanwhile. onEsc: what Esc
   * does, by default close it; null for nothing. focus: what gets the focus, by default the page itself,
   * so that no key presses anything. sudden: it opened without being asked for.
   */
  open(page, { stops = true, onEsc = () => this.close(page), focus = null, sudden = false } = {}) {
    if (this.has(page)) return;
    const under = this.top, back = under ? document.activeElement : null;
    if (under) under.el.hidden = true;
    page.setAttribute('role', 'dialog');
    page.setAttribute('aria-modal', 'true');
    page.tabIndex = -1;
    page.hidden = false;
    page.classList.toggle('sudden', sudden);
    if (sudden) setTimeout(() => page.classList.remove('sudden'), SETTLE_MS);
    this.root.append(page);
    this.stack.push({ el: page, stops, onEsc, back });
    this.settle();
    (focus ?? page).focus({ preventScroll: true });
  }

  /** Close a page and whatever is on top of it. */
  close(page = this.top?.el) {
    const at = this.stack.findIndex((p) => p.el === page);
    if (at < 0) return;
    const { back } = this.stack[at];
    for (const p of this.stack.splice(at)) p.el.remove();
    if (this.top) this.top.el.hidden = false;
    this.settle();
    if (this.top) (back?.isConnected ? back : this.top.el).focus({ preventScroll: true });
  }

  /** Close them all, and give the keyboard back to the game. */
  clear() {
    if (this.stack.length) this.close(this.stack[0].el);
  }

  settle() {
    this.root.hidden = !this.stack.length;
    for (const e of this.behind) e.inert = this.stack.length > 0;
    if (!this.stack.length) document.activeElement?.blur?.();
    this.onChange();
  }

  /** A key while a page is open. The browser sees to Tab, Enter and Space; Esc, and the arrows in a list of buttons, are ours. */
  key(e) {
    const p = this.top;
    if (e.code === 'Escape') {
      if (!p.onEsc) return;
      e.preventDefault();
      p.onEsc();
    } else if (e.code === 'ArrowDown' || e.code === 'ArrowUp') {
      const list = document.activeElement?.closest?.('.list-of-buttons') ?? (document.activeElement === p.el ? p.el.querySelector('.list-of-buttons') : null);
      if (!list) return;
      e.preventDefault();
      const all = [...list.querySelectorAll('button')].filter((b) => !b.hidden && !b.disabled), at = all.indexOf(document.activeElement);
      const step = e.code === 'ArrowDown' ? 1 : -1;
      all[at < 0 ? 0 : (at + step + all.length) % all.length]?.focus();
    }
  }

  /** Ask before doing something that can't be undone. The safe answer has the focus, and Esc means it too. */
  ask({ title, text, yes, no, onYes }) {
    const page = el('section', 'page over');
    page.setAttribute('aria-label', title);
    const card = el('div', 'card ask', page);
    el('h2', '', card, title);
    el('p', '', card, text);
    const row = el('div', 'go', card);
    button(row, 'danger', yes, () => {
      this.close(page);
      onYes();
    });
    const stay = button(row, '', no, () => this.close(page));
    this.open(page, { focus: stay });
  }
}
