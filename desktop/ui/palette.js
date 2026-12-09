// Command Palette (Cmd/Ctrl+K) and Keyboard Shortcuts (?) for Ky.

export function initCommandPalette({ getActions, isLocked }) {
  const dialog = document.createElement('dialog');
  dialog.id = 'command-palette';
  dialog.className = 'ky-palette';
  dialog.setAttribute('aria-label', 'Command Palette');

  const head = document.createElement('div');
  head.className = 'ky-palette-head';
  const input = document.createElement('input');
  input.type = 'search';
  input.autocomplete = 'off';
  input.spellcheck = false;
  input.placeholder = '输入命令、页面或主题… (⌘K)';
  const escHint = document.createElement('kbd');
  escHint.textContent = 'ESC';
  head.append(input, escHint);

  const list = document.createElement('ul');
  list.className = 'ky-palette-list';
  list.setAttribute('role', 'listbox');
  dialog.append(head, list);
  document.body.append(dialog);

  let filtered = [];
  let active = 0;

  function render() {
    list.textContent = '';
    if (!filtered.length) {
      const empty = document.createElement('li');
      empty.className = 'ky-palette-empty';
      empty.textContent = '没有匹配的命令';
      list.append(empty);
      return;
    }
    if (active >= filtered.length) active = 0;
    if (active < 0) active = filtered.length - 1;

    filtered.forEach((item, idx) => {
      const li = document.createElement('li');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ky-palette-item';
      btn.setAttribute('role', 'option');
      btn.setAttribute('aria-selected', String(idx === active));

      const left = document.createElement('span');
      left.textContent = item.label;

      const right = document.createElement('span');
      right.className = 'ky-palette-meta';
      if (item.group) {
        const g = document.createElement('span');
        g.className = 'ky-palette-group';
        g.textContent = item.group;
        right.append(g);
      }
      if (item.shortcut) {
        const k = document.createElement('kbd');
        k.textContent = item.shortcut;
        right.append(k);
      }
      btn.append(left, right);
      btn.addEventListener('click', () => runItem(item));
      li.append(btn);
      list.append(li);
    });
  }

  function filter(query) {
    const q = String(query || '').trim().toLowerCase();
    const all = getActions();
    filtered = q
      ? all.filter((item) => {
          const hay = `${item.label} ${item.group || ''} ${item.keywords || ''}`.toLowerCase();
          return hay.includes(q);
        })
      : all;
    active = 0;
    render();
  }

  function runItem(item) {
    dialog.close();
    item.run();
  }

  function open(initial = '') {
    if (isLocked()) return;
    if (dialog.open) {
      dialog.close();
      return;
    }
    input.value = initial;
    filter(initial);
    dialog.showModal();
    input.focus();
  }

  input.addEventListener('input', () => filter(input.value));
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      active = (active + 1) % Math.max(1, filtered.length);
      render();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      active = (active - 1 + Math.max(1, filtered.length)) % Math.max(1, filtered.length);
      render();
    } else if (e.key === 'Enter' && filtered[active]) {
      e.preventDefault();
      runItem(filtered[active]);
    }
  });

  dialog.addEventListener('click', (e) => {
    if (e.target === dialog) dialog.close();
  });

  document.addEventListener('keydown', (e) => {
    if (e.isComposing || e.keyCode === 229) return;
    const cmdOrCtrl = e.metaKey !== e.ctrlKey && !e.shiftKey && !e.altKey;
    if (cmdOrCtrl && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      open();
      return;
    }
    if (!e.metaKey && !e.ctrlKey && !e.altKey && e.key === '?' && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '')) {
      e.preventDefault();
      open('');
    }
  });

  return { open };
}
