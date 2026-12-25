import { el } from './dom.js';

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'area[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])'
].join(', ');

/**
 * Return visible, enabled, keyboard-tabbable elements within a container.
 * Avoids relying on `offsetParent` so behavior is consistent in jsdom and browsers.
 * @param {HTMLElement} container
 * @returns {HTMLElement[]}
 */
export function getFocusableElements(container) {
  const candidates = container.querySelectorAll(FOCUSABLE_SELECTOR);
  /** @type {HTMLElement[]} */
  const result = [];
  for (let i = 0; i < candidates.length; i++) {
    const node = /** @type {HTMLElement} */ (candidates[i]);
    if (node.hidden || node.closest('[hidden]')) continue;
    if (node.getAttribute('aria-hidden') === 'true') continue;
    const tabIndexAttr = node.getAttribute('tabindex');
    if (tabIndexAttr !== null && Number(tabIndexAttr) < 0) continue;
    if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
      const style = window.getComputedStyle(node);
      if (style.display === 'none' || style.visibility === 'hidden') continue;
    }
    result.push(node);
  }
  return result;
}

/**
 * Build a WAI-ARIA 1.2 listbox `role="group"` container labeled via `aria-labelledby`.
 * @param {string} headingId
 * @param {string} label
 * @param {HTMLElement[]} options
 * @param {string} [headingClassName]
 * @returns {HTMLDivElement}
 */
export function createListboxGroup(headingId, label, options, headingClassName = 'search-group-heading') {
  const headingEl = el(
    'div',
    {
      id: headingId,
      className: headingClassName,
      role: 'presentation'
    },
    label
  );

  return el(
    'div',
    {
      role: 'group',
      'aria-labelledby': headingId
    },
    headingEl,
    options
  );
}

/**
 * @typedef {Object} ComboboxControllerOptions
 * @property {HTMLInputElement} inputEl
 * @property {HTMLElement} listboxEl
 * @property {HTMLElement | null} [statusEl]
 * @property {string} [highlightClass]
 * @property {boolean} [scrollIntoView]
 *
 * @typedef {Object} ComboboxController
 * @property {() => HTMLElement[]} getOptions
 * @property {() => number} getActiveIndex
 * @property {(index: number) => number} setActiveIndex
 * @property {() => void} clearActive
 * @property {(delta: 1 | -1) => number} moveActive
 * @property {(expanded: boolean) => void} setExpanded
 * @property {(message: string) => void} setStatus
 * @property {(optionEl: HTMLElement) => HTMLElement} prepareOption
 */

/**
 * Shared WAI-ARIA 1.2 combobox/listbox state controller.
 * Keeps `aria-activedescendant` absent whenever no option is highlighted or the listbox is closed,
 * sets `aria-selected="true"` strictly on the keyboard-highlighted option, and updates an external
 * sibling `role="status"` element for loading/error/empty announcements.
 * @param {ComboboxControllerOptions} opts
 * @returns {ComboboxController}
 */
export function createComboboxController(opts) {
  const {
    inputEl,
    listboxEl,
    statusEl = null,
    highlightClass = 'is-highlighted',
    scrollIntoView = true
  } = opts;

  let activeIndex = -1;

  inputEl.setAttribute('role', 'combobox');
  inputEl.setAttribute('aria-autocomplete', 'list');
  inputEl.setAttribute('aria-expanded', 'false');
  if (listboxEl.id) {
    inputEl.setAttribute('aria-controls', listboxEl.id);
  }
  inputEl.removeAttribute('aria-activedescendant');

  listboxEl.setAttribute('role', 'listbox');
  if (!listboxEl.hasAttribute('tabindex')) {
    listboxEl.setAttribute('tabindex', '-1');
  }
  if (statusEl) {
    statusEl.setAttribute('role', 'status');
    if (!statusEl.hasAttribute('aria-live')) {
      statusEl.setAttribute('aria-live', 'polite');
    }
  }

  /**
   * @returns {HTMLElement[]}
   */
  function getOptions() {
    return Array.from(listboxEl.querySelectorAll('[role="option"]'));
  }

  /**
   * Ensure an option element conforms to non-tabbable ARIA option semantics.
   * @param {HTMLElement} optionEl
   * @returns {HTMLElement}
   */
  function prepareOption(optionEl) {
    optionEl.setAttribute('role', 'option');
    optionEl.setAttribute('tabindex', '-1');
    optionEl.setAttribute('aria-selected', 'false');
    return optionEl;
  }

  /**
   * Sync visual highlight, `aria-selected`, and `aria-activedescendant`.
   * @param {number} index
   * @returns {number}
   */
  function setActiveIndex(index) {
    const options = getOptions();
    if (options.length === 0 || index < 0 || index >= options.length) {
      activeIndex = -1;
    } else {
      activeIndex = index;
    }

    for (let i = 0; i < options.length; i++) {
      const opt = options[i];
      const isActive = i === activeIndex;
      opt.setAttribute('aria-selected', isActive ? 'true' : 'false');
      opt.classList.toggle(highlightClass, isActive);
    }

    if (activeIndex >= 0) {
      const activeEl = options[activeIndex];
      if (activeEl.id) {
        inputEl.setAttribute('aria-activedescendant', activeEl.id);
      } else {
        inputEl.removeAttribute('aria-activedescendant');
      }
      if (scrollIntoView && typeof activeEl.scrollIntoView === 'function') {
        activeEl.scrollIntoView({ block: 'nearest' });
      }
    } else {
      inputEl.removeAttribute('aria-activedescendant');
    }

    return activeIndex;
  }

  function clearActive() {
    setActiveIndex(-1);
  }

  /**
   * Move keyboard highlight forward (+1) or backward (-1) with wraparound.
   * @param {1 | -1} delta
   * @returns {number}
   */
  function moveActive(delta) {
    const options = getOptions();
    if (options.length === 0) {
      clearActive();
      return -1;
    }
    const nextIndex =
      delta > 0
        ? (activeIndex < 0 ? 0 : (activeIndex + 1) % options.length)
        : (activeIndex <= 0 ? options.length - 1 : activeIndex - 1);
    return setActiveIndex(nextIndex);
  }

  /**
   * Update combobox expanded state and clear `aria-activedescendant` when collapsed.
   * @param {boolean} expanded
   */
  function setExpanded(expanded) {
    inputEl.setAttribute('aria-expanded', expanded ? 'true' : 'false');
    if (!expanded) {
      clearActive();
    }
  }

  /**
   * Update the external sibling `role="status"` element.
   * @param {string} message
   */
  function setStatus(message) {
    if (!statusEl) return;
    if (message) {
      statusEl.textContent = message;
      statusEl.hidden = false;
    } else {
      statusEl.textContent = '';
      statusEl.hidden = true;
    }
  }

  return {
    getOptions,
    getActiveIndex: () => activeIndex,
    setActiveIndex,
    clearActive,
    moveActive,
    setExpanded,
    setStatus,
    prepareOption
  };
}

/**
 * @typedef {Object} PopoverFocusControllerOptions
 * @property {HTMLElement} containerEl
 * @property {HTMLElement} triggerEl
 * @property {boolean} [trapFocus]
 * @property {boolean} [modal]
 * @property {HTMLElement | (() => HTMLElement | null) | null} [initialFocusEl]
 * @property {((ev: KeyboardEvent) => void) | null} [onEscape]
 * @property {boolean} [stopEscapePropagation]
 *
 * @typedef {Object} PopoverFocusController
 * @property {() => void} open
 * @property {(cfg?: { restoreFocus?: boolean }) => void} close
 * @property {() => void} focusInitial
 * @property {() => boolean} isOpen
 * @property {() => void} destroy
 */

/**
 * Shared popover and modal dialog focus controller.
 * Handles initial focus entry, optional Tab/Shift+Tab focus trapping, Escape dismissal,
 * and focus restoration to the triggering control.
 * @param {PopoverFocusControllerOptions} opts
 * @returns {PopoverFocusController}
 */
export function createPopoverFocusController(opts) {
  const {
    containerEl,
    triggerEl,
    trapFocus = false,
    modal = false,
    initialFocusEl = null,
    onEscape = null,
    stopEscapePropagation = false
  } = opts;

  let openState = false;
  let destroyed = false;

  if (modal) {
    containerEl.setAttribute('aria-modal', 'true');
  }

  function focusInitial() {
    if (destroyed) return;
    const resolved =
      typeof initialFocusEl === 'function' ? initialFocusEl() : initialFocusEl;
    if (
      resolved &&
      !resolved.hidden &&
      !resolved.closest('[hidden]') &&
      !('disabled' in resolved && /** @type {HTMLButtonElement} */ (resolved).disabled)
    ) {
      resolved.focus();
      return;
    }

    const focusables = getFocusableElements(containerEl);
    if (focusables.length > 0) {
      focusables[0].focus();
      return;
    }

    if (!containerEl.hasAttribute('tabindex')) {
      containerEl.setAttribute('tabindex', '-1');
    }
    containerEl.focus();
  }

  function open() {
    if (destroyed) return;
    openState = true;
    containerEl.hidden = false;
    triggerEl.setAttribute('aria-expanded', 'true');
    focusInitial();
  }

  /**
   * @param {{ restoreFocus?: boolean }} [cfg]
   */
  function close(cfg = {}) {
    if (destroyed) return;
    openState = false;
    containerEl.hidden = true;
    triggerEl.setAttribute('aria-expanded', 'false');
    if (cfg.restoreFocus) {
      triggerEl.focus();
    }
  }

  /**
   * @param {KeyboardEvent} ev
   */
  function handleContainerKeyDown(ev) {
    if (!openState || destroyed) return;

    if (ev.key === 'Escape') {
      ev.preventDefault();
      if (stopEscapePropagation) {
        ev.stopPropagation();
      }
      if (onEscape) {
        onEscape(ev);
      } else {
        close({ restoreFocus: true });
      }
      return;
    }

    if (ev.key === 'Tab' && trapFocus) {
      const focusables = getFocusableElements(containerEl);
      if (focusables.length === 0) {
        ev.preventDefault();
        if (!containerEl.hasAttribute('tabindex')) {
          containerEl.setAttribute('tabindex', '-1');
        }
        containerEl.focus();
        return;
      }

      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = document.activeElement;

      if (ev.shiftKey) {
        if (active === first || !(active instanceof Node) || !containerEl.contains(active)) {
          ev.preventDefault();
          last.focus();
        }
      } else if (active === last || !(active instanceof Node) || !containerEl.contains(active)) {
        ev.preventDefault();
        first.focus();
      }
    }
  }

  /**
   * Fallback document-level Escape handler when focus moved outside the open container.
   * @param {KeyboardEvent} ev
   */
  function handleDocumentKeyDown(ev) {
    if (!openState || destroyed) return;
    if (ev.key !== 'Escape') return;
    if (ev.target instanceof Node && containerEl.contains(ev.target)) return;
    ev.preventDefault();
    if (stopEscapePropagation) {
      ev.stopPropagation();
    }
    if (onEscape) {
      onEscape(ev);
    } else {
      close({ restoreFocus: true });
    }
  }

  containerEl.addEventListener('keydown', handleContainerKeyDown);
  document.addEventListener('keydown', handleDocumentKeyDown);

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    openState = false;
    containerEl.removeEventListener('keydown', handleContainerKeyDown);
    document.removeEventListener('keydown', handleDocumentKeyDown);
  }

  return {
    open,
    close,
    focusInitial,
    isOpen: () => openState,
    destroy
  };
}
