import { useEffect, useState } from 'react';

/**
 * Keyboard-first navigation, like Gmail and GitHub:
 *   /        focus the search box (from any page)
 *   j / k    move to the next / previous result
 *   o, Enter open the highlighted result
 *   Esc      leave the search box, clear the highlight, close this help
 *   ?        show or hide the list of shortcuts
 * Keys are ignored while the user is typing in a field or holding Ctrl/Cmd/Alt.
 */

/** Every kind of result on the results page, in the order they appear. */
const RESULT_SELECTOR = [
  '[data-testid="instant-answer"]',
  '[data-testid="web-list-item"]',
  '[data-testid="web-result"]',
  '[data-testid="pdf-page-hit"]',
  '[data-testid="search-result"]',
].join(', ');
/** What "open" clicks inside a result: a document title, a PDF page link or a web link. */
const OPEN_SELECTOR = 'h3 button, [data-testid="pdf-open-page"], a[href]';
const ACTIVE_CLASS = 'kbd-active';

function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

function visibleResults(): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>(RESULT_SELECTOR)).filter((el) => el.offsetParent !== null);
}

function focusSearch(): boolean {
  const input = document.querySelector<HTMLInputElement>('[data-testid="search-input"]');
  if (!input) return false;
  input.focus();
  input.select();
  return true;
}

export function useKeyboardShortcuts() {
  const [helpOpen, setHelpOpen] = useState(false);

  useEffect(() => {
    let current: HTMLElement | null = null;

    const clear = () => {
      current?.classList.remove(ACTIVE_CLASS);
      current = null;
    };
    const select = (el: HTMLElement) => {
      current?.classList.remove(ACTIVE_CLASS);
      current = el;
      el.classList.add(ACTIVE_CLASS);
      el.scrollIntoView({ block: 'center', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    };
    const move = (step: 1 | -1) => {
      const list = visibleResults();
      if (list.length === 0) return;
      const at = current ? list.indexOf(current) : -1;
      const next = at < 0 ? (step === 1 ? 0 : list.length - 1) : Math.min(list.length - 1, Math.max(0, at + step));
      select(list[next]);
    };
    const open = (): boolean => {
      if (!current || !document.contains(current)) return false;
      const target = current.querySelector<HTMLElement>(OPEN_SELECTOR);
      if (!target) return false;
      target.click();
      return true;
    };

    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return;
      if (e.key === 'Escape') {
        if (isTyping(e.target) && (e.target as HTMLElement).dataset.testid === 'search-input') {
          // Let the box close its suggestion list first; a second Esc leaves the box.
          if ((e.target as HTMLElement).getAttribute('aria-expanded') !== 'true') (e.target as HTMLElement).blur();
          return;
        }
        if (current) clear();
        setHelpOpen(false);
        return;
      }
      if (isTyping(e.target)) return;

      switch (e.key) {
        case '/':
          e.preventDefault();
          if (!focusSearch()) {
            // No search box on this page: go to the search page and focus it there.
            window.location.hash = '#/';
            let tries = 0;
            const id = window.setInterval(() => {
              if (focusSearch() || ++tries > 20) window.clearInterval(id);
            }, 100);
          }
          break;
        case '?':
          e.preventDefault();
          setHelpOpen((o) => !o);
          break;
        case 'j':
          e.preventDefault();
          move(1);
          break;
        case 'k':
          e.preventDefault();
          move(-1);
          break;
        case 'o':
          if (open()) e.preventDefault();
          break;
        case 'Enter': {
          // A focused button or link already handles Enter itself.
          const t = e.target as HTMLElement | null;
          if (t && t !== document.body && (t.tagName === 'BUTTON' || t.tagName === 'A')) return;
          if (open()) e.preventDefault();
          break;
        }
      }
    };

    // A new page or a new search starts without a highlight.
    const onRoute = () => clear();
    window.addEventListener('keydown', onKey);
    window.addEventListener('hashchange', onRoute);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('hashchange', onRoute);
      clear();
    };
  }, []);

  return { helpOpen, setHelpOpen };
}

export const SHORTCUTS: [string[], string][] = [
  [['/'], 'Focus the search box'],
  [['j'], 'Next result'],
  [['k'], 'Previous result'],
  [['o', 'Enter'], 'Open the highlighted result'],
  [['Esc'], 'Leave the search box · clear highlight'],
  [['!yt', '!w', '!gh'], 'Smart bangs: search YouTube, Wikipedia, GitHub…'],
  [['?'], 'Show or hide these shortcuts'],
];
