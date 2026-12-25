import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createComboboxController,
  createListboxGroup,
  createPopoverFocusController,
  getFocusableElements
} from '../../src/ui/ariaWidgets.js';

describe('src/ui/ariaWidgets.js', () => {
  /** @type {HTMLElement[]} */
  const roots = [];
  /** @type {Array<{ destroy: () => void }>} */
  const disposables = [];

  afterEach(() => {
    while (disposables.length > 0) {
      disposables.pop()?.destroy();
    }
    while (roots.length > 0) {
      roots.pop()?.remove();
    }
  });

  it('manages WAI-ARIA 1.2 combobox/listbox state and removes aria-activedescendant when inactive', () => {
    const root = document.createElement('div');
    const input = document.createElement('input');
    const listbox = document.createElement('div');
    listbox.id = 'test-listbox';
    const status = document.createElement('div');
    status.hidden = true;
    root.append(input, listbox, status);
    document.body.appendChild(root);
    roots.push(root);

    const combobox = createComboboxController({
      inputEl: input,
      listboxEl: listbox,
      statusEl: status
    });

    expect(input.getAttribute('role')).toBe('combobox');
    expect(input.getAttribute('aria-autocomplete')).toBe('list');
    expect(input.getAttribute('aria-expanded')).toBe('false');
    expect(input.getAttribute('aria-controls')).toBe('test-listbox');
    expect(input.hasAttribute('aria-activedescendant')).toBe(false);
    expect(listbox.getAttribute('role')).toBe('listbox');
    expect(status.getAttribute('role')).toBe('status');

    const opt0 = combobox.prepareOption(document.createElement('button'));
    opt0.id = 'opt-0';
    opt0.textContent = 'Alpha';
    const opt1 = combobox.prepareOption(document.createElement('button'));
    opt1.id = 'opt-1';
    opt1.textContent = 'Beta';
    listbox.append(createListboxGroup('grp-1', 'Group One', [opt0, opt1]));

    expect(opt0.getAttribute('tabindex')).toBe('-1');
    expect(opt0.getAttribute('role')).toBe('option');
    expect(opt0.getAttribute('aria-selected')).toBe('false');

    const groupEl = listbox.firstElementChild;
    expect(groupEl?.getAttribute('role')).toBe('group');
    expect(groupEl?.getAttribute('aria-labelledby')).toBe('grp-1');
    expect(document.getElementById('grp-1')?.textContent).toBe('Group One');

    combobox.setExpanded(true);
    expect(input.getAttribute('aria-expanded')).toBe('true');
    expect(input.hasAttribute('aria-activedescendant')).toBe(false);

    expect(combobox.moveActive(1)).toBe(0);
    expect(input.getAttribute('aria-activedescendant')).toBe('opt-0');
    expect(opt0.getAttribute('aria-selected')).toBe('true');
    expect(opt1.getAttribute('aria-selected')).toBe('false');

    expect(combobox.moveActive(1)).toBe(1);
    expect(input.getAttribute('aria-activedescendant')).toBe('opt-1');
    expect(opt0.getAttribute('aria-selected')).toBe('false');
    expect(opt1.getAttribute('aria-selected')).toBe('true');

    // Wrap around
    expect(combobox.moveActive(1)).toBe(0);
    expect(combobox.moveActive(-1)).toBe(1);
    expect(input.getAttribute('aria-activedescendant')).toBe('opt-1');

    // Collapse removes aria-activedescendant
    combobox.setExpanded(false);
    expect(input.getAttribute('aria-expanded')).toBe('false');
    expect(input.hasAttribute('aria-activedescendant')).toBe(false);
    expect(opt1.getAttribute('aria-selected')).toBe('false');

    // Status region updates outside listbox
    combobox.setStatus('No results');
    expect(status.hidden).toBe(false);
    expect(status.textContent).toBe('No results');
    combobox.setStatus('');
    expect(status.hidden).toBe(true);
    expect(status.textContent).toBe('');
  });

  it('traps Tab/Shift+Tab inside modal dialogs, falls back to container focus when empty, and restores focus on Escape', () => {
    const root = document.createElement('div');
    const trigger = document.createElement('button');
    trigger.textContent = 'Open';
    const dialog = document.createElement('div');
    dialog.setAttribute('role', 'dialog');
    dialog.hidden = true;

    const firstBtn = document.createElement('button');
    firstBtn.textContent = 'First';
    const optionBtn = document.createElement('button');
    optionBtn.setAttribute('tabindex', '-1');
    optionBtn.textContent = 'Skipped option';
    const lastBtn = document.createElement('button');
    lastBtn.textContent = 'Last';

    dialog.append(firstBtn, optionBtn, lastBtn);
    root.append(trigger, dialog);
    document.body.appendChild(root);
    roots.push(root);

    const onEscape = vi.fn(() => ctrl.close({ restoreFocus: true }));
    const ctrl = createPopoverFocusController({
      containerEl: dialog,
      triggerEl: trigger,
      trapFocus: true,
      modal: true,
      initialFocusEl: firstBtn,
      stopEscapePropagation: true,
      onEscape
    });
    disposables.push(ctrl);

    expect(dialog.getAttribute('aria-modal')).toBe('true');

    ctrl.open();
    expect(dialog.hidden).toBe(false);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(firstBtn);
    expect(getFocusableElements(dialog)).toEqual([firstBtn, lastBtn]);

    // Shift+Tab on first wraps to last
    const shiftTab = new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true });
    firstBtn.dispatchEvent(shiftTab);
    expect(shiftTab.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(lastBtn);

    // Tab on last wraps to first
    const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    lastBtn.dispatchEvent(tab);
    expect(tab.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(firstBtn);

    // Escape closes and restores focus to trigger
    const esc = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    const stopSpy = vi.spyOn(esc, 'stopPropagation');
    firstBtn.dispatchEvent(esc);
    expect(onEscape).toHaveBeenCalledTimes(1);
    expect(stopSpy).toHaveBeenCalled();
    expect(dialog.hidden).toBe(true);
    expect(document.activeElement).toBe(trigger);

    // Empty container falls back to focusing container with tabindex="-1"
    dialog.replaceChildren();
    const emptyCtrl = createPopoverFocusController({
      containerEl: dialog,
      triggerEl: trigger,
      trapFocus: false,
      modal: false
    });
    disposables.push(emptyCtrl);
    emptyCtrl.open();
    expect(dialog.getAttribute('tabindex')).toBe('-1');
    expect(document.activeElement).toBe(dialog);
  });
});
