// Disposable AWOS Home prototype. Extend the session-layout runtime in the same document.
// Only these three numeric layout values originate in the template's inline CSS.
function applyGeometry(root) {
  for (const el of root.querySelectorAll('[data-geometry]')) {
    el.style.cssText = el.dataset.geometry;
    el.removeAttribute('data-geometry');
  }
}
const awosMark =
  '<svg class="awosMark" viewBox="0 0 36 36" aria-hidden="true"><path fill="#5061ed" d="M1 30 15 5Q18 0 21 5L35 30H24L18 18 11 30Z"/><path fill="#9aa7ff" d="m1 30 14-25q2-3 4-2l4 7-12 20Z"/><path fill="#3444b7" d="m14 30 6-10 6 10Z"/></svg>';
Object.assign(symbols, {
  grid: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  swap: 'M3 8h17l-4-4m5 12H4l4 4',
  moon: 'M20 15A9 9 0 0 1 9 4a9 9 0 1 0 11 11Z',
  archive: 'M3 4h18v5H3zM5 9v11h14V9m-9 4h4',
  dots: 'M4 12h1m6 0h1m6 0h1',
  copy: 'M10 8h9q2 0 2 2v9q0 2-2 2h-9q-2 0-2-2v-9q0-2 2-2ZM16 5q0-2-2-2H5q-2 0-2 2v9q0 2 2 2',
});
const baseLayout = layout,
  baseTree = treeRows,
  baseControls = controls,
  baseShow = show,
  baseAppend = appendTurn;
const bar = document.createElement('div');
bar.className = 'row arrangement';
$('#demo').replaceWith(bar);
const archived = new Set(),
  starred = new Set();
function updateBar() {
  const both = current?.items.length === 2 && !focused;
  const all = both && current.items.every((s) => s.view && !s.solo);
  bar.innerHTML = both
    ? ib('swap', 'swap', '互换左右') + btn('four', all ? '收为两栏' : '四区并看', 'grid')
    : focused
      ? btn('backBoth', '退出聚焦', 'fit')
      : current
        ? btn('pair', '并排', 'split')
        : '';
  bar.innerHTML += ib('theme', 'moon', '切换深浅外观');
}
function tuneTurn(el) {
  const mark = el.querySelector('.by .mark');
  if (mark) {
    mark.innerHTML = awosMark;
    mark.nextElementSibling.textContent = 'AWOS';
  }
  el.querySelector('.acts')?.insertAdjacentHTML('afterbegin', ib('copy', 'copy', '复制回复'));
  applyGeometry(el);
}
appendTurn = function (s, t, i) {
  baseAppend(s, t, i);
  tuneTurn(s.log.lastElementChild);
};
function tunePane(s) {
  if (s.decorated) return;
  s.decorated = true;
  pane(s, 'header .mark').innerHTML = icon('folder');
  pane(s, 'header .grow').insertAdjacentHTML('afterend', ib('manage', 'dots', '管理会话'));
  pane(s, 'form > .row small').textContent = '本地演示';
  pane(s, 'form > .row small').title = '仅记在本页，不读取目录、不调用助手';
  pane(s, 'form > .row').insertAdjacentHTML('afterbegin', ib('materials', 'plus', '引用其他会话'));
  pane(s, '[data-act=materials]').type = 'button';
  s.input.placeholder = '继续聊，或输入 @ 引用会话…';
  s.log.querySelector('.blank')?.insertAdjacentHTML('afterbegin', awosMark);
  s.log.querySelectorAll('article').forEach((el) => {
    if (!el.querySelector('[data-act=copy]')) tuneTurn(el);
  });
  s.input.addEventListener('keydown', (e) => {
    if (e.isComposing || e.ctrlKey || e.shiftKey || e.metaKey || e.altKey) return;
    if (e.key === '@') {
      e.preventDefault();
      materials(s);
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      s.input.form.requestSubmit();
    }
  });
  const grip = pane(s, '.grip');
  grip.ondblclick = () => divider(grip, pane(s, '.chat'), Object.assign(s, { ratio: 50 }), '内部');
}
treeRows = function () {
  baseTree();
  const tree = $('#tree');
  for (const id of archived) {
    const row = tree.querySelector('[data-owner="' + id + '"]>.group');
    if (row) row.hidden = true;
  }
  const pins = [...starred].filter((id) => !archived.has(id) && !treeQuery);
  if (pins.length)
    tree.insertAdjacentHTML(
      'afterbegin',
      '<div class="pinned">' +
        pins.map((id) => btn('visit:' + id, esc(sessions[id].name), 'pin')).join('') +
        '</div>',
    );
};
layout = function () {
  baseLayout();
  for (const s of current?.items || []) tunePane(s);
  side.querySelector('.logo').outerHTML = awosMark;
  side.querySelector('.new').innerHTML = icon('edit') + '新对话<kbd>Ctrl ⇧ O</kbd>';
  side.querySelector('.treeFilter').insertAdjacentHTML('beforeend', '<kbd>Ctrl K</kbd>');
  side.insertAdjacentHTML(
    'beforeend',
    '<div class="footSide">' +
      btn('archives', '已归档' + (archived.size ? ' · ' + archived.size : ''), 'archive') +
      '</div>',
  );
  document.querySelectorAll('#tabs .tab').forEach((tab, i) => {
    tab.draggable = true;
    const group = groups[i];
    tab.firstElementChild.insertAdjacentHTML('afterbegin', icon(group.items.length === 2 ? 'split' : 'chat'));
    tab.ondragstart = (e) => {
      e.dataTransfer.setData('application/x-tab', String(i));
      if (group.items.length === 1) e.dataTransfer.setData('application/x-awos', String(group.items[0].id));
    };
    tab.ondragover = (e) => {
      if (!e.dataTransfer.types.includes('application/x-tab')) return;
      e.preventDefault();
      tab.classList.add('over');
    };
    tab.ondragleave = () => tab.classList.remove('over');
    tab.ondrop = (e) => {
      e.preventDefault();
      tab.classList.remove('over');
      const k = e.dataTransfer.getData('application/x-tab');
      if (k === '') return;
      groups.splice(i, 0, ...groups.splice(+k, 1));
      layout();
    };
  });
  $('#tabs .active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  updateBar();
};
controls = function (s) {
  baseControls(s);
  const split = pane(s, '[data-act=split]');
  const text = !s.view ? '分栏' : s.solo ? '并看对话' : s.view === 'graph' ? '只看图' : '只看预览';
  split.className = 'splitMode';
  split.innerHTML = icon('split') + '<span>' + text + '</span>';
  split.title = split.ariaLabel = text;
  if (s.view) s.lastView = s.view;
  if (current?.items.includes(s)) updateBar();
};
show = function (s, view, solo = false) {
  const area = pane(s, '.content');
  s.reading ??= new Map();
  if (s.view === 'preview') s.reading.set(s.lastFile, area.scrollTop);
  baseShow(s, view, solo);
  if (view === 'preview') {
    s.lastFile = s.selected;
    area.scrollTop = s.reading.get(s.selected) || 0;
  }
};
function pickSession(title, choices, run) {
  if (!choices.length) return dialog(title, '<p>暂无其他会话。</p>', '关闭', () => {});
  dialog(
    title,
    '<label>搜索会话<input type="search" id="filterPick" /></label><select size="7" id="pickSession">' +
      choices.map((s) => '<option value="' + s.id + '">' + esc(pathOf(s)) + '</option>').join('') +
      '</select>',
    '确定',
    () => {
      if ($('#pickSession').value !== '') run(sessions[+$('#pickSession').value]);
    },
  );
  const select = $('#pickSession');
  select.selectedIndex = 0;
  const options = [...select.options];
  $('#filterPick').oninput = (e) => {
    select.replaceChildren(...options.filter((o) => o.textContent.includes(e.target.value)));
    select.selectedIndex = 0;
    modal.querySelector('[data-act=confirm]').disabled = !select.options.length;
  };
  select.ondblclick = () => modal.querySelector('[data-act=confirm]').click();
  $('#filterPick').focus();
}
function materials(s) {
  pickSession(
    '引用最近一条回复',
    sessions.filter((o) => o !== s && !archived.has(o.id) && o.turns.some((t) => t.text)),
    (o) =>
      cite(
        o,
        o.turns.findLastIndex((t) => t.text),
        s,
        null,
      ),
  );
}
function manage(s) {
  dialog(
    esc(s.name),
    '<div class="manage">' +
      btn('child', '新建子会话', 'branch') +
      btn('star', starred.has(s.id) ? '取消置顶' : '置顶', 'pin') +
      btn('archive', '归档会话', 'archive') +
      '</div>',
    '返回',
    () => {},
  );
  modal.querySelector('.manage').onclick = (e) => {
    const op = e.target.closest('button')?.dataset.act;
    if (!op) return;
    modal.close();
    if (op === 'child') {
      dialog(
        '新建子会话',
        '<label>' + esc(s.name) + ' 下的新对话<input id="childName" placeholder="会话名称"></label>',
        '新建',
        () => {
          const child = create(s.project, $('#childName').value.trim() || '新对话');
          child.parent = s;
          openSession(child);
          child.input.focus();
        },
      );
    } else if (op === 'star') {
      if (starred.has(s.id)) starred.delete(s.id);
      else starred.add(s.id);
      layout();
    } else {
      archived.add(s.id);
      removeFrom(current, s);
      activate(groups.includes(current) ? current : groups.at(-1));
    }
  };
}
document.addEventListener('click', (e) => {
  const button = e.target.closest('[data-act]');
  if (!button) return;
  const s = sessions[button.closest('section')?.dataset.id],
    key = button.dataset.act;
  switch (key) {
    case 'four': {
      const all = current.items.every((o) => o.view && !o.solo);
      for (const o of current.items) {
        if (all) show(o, '');
        else if (o.view) show(o, o.view, false);
        else if (o.lastView === 'graph' || !o.files.length) show(o, 'graph', false);
        else openFile(o, o.selected ?? o.files[0]);
      }
      break;
    }
    case 'swap':
      current.items.reverse();
      current.ratio = 100 - current.ratio;
      layout();
      break;
    case 'pair':
      pickSession(
        '在旁边打开',
        sessions.filter((o) => !archived.has(o.id) && !current.items.includes(o)),
        (o) => openSession(o, true),
      );
      break;
    case 'backBoth':
      if (focused) focusPane(focused);
      break;
    case 'theme':
      document.body.classList.toggle('night');
      break;
    case 'manage':
      manage(s);
      break;
    case 'materials':
      materials(s);
      break;
    case 'copy':
      navigator.clipboard.writeText(button.closest('article').querySelector('.answer').innerText);
      break;
    case 'archives':
      pickSession(
        '恢复归档会话',
        [...archived].map((id) => sessions[id]),
        (o) => {
          archived.delete(o.id);
          openSession(o);
        },
      );
      break;
  }
});
document.addEventListener('keydown', (e) => {
  if (modal.open || e.isComposing || !(e.ctrlKey || e.metaKey)) return;
  if (e.key.toLowerCase() === 'k') {
    e.preventDefault();
    if (side.hidden) $('#toggle button').click();
    $('.treeFilter input').focus();
  }
  if (e.shiftKey && e.key.toLowerCase() === 'o') {
    e.preventDefault();
    newChat();
  }
});
const dropSide = (e) =>
  e.clientX < desk.getBoundingClientRect().left + desk.clientWidth / 2 ? 'left' : 'right';
desk.addEventListener('dragover', (e) => {
  if (e.defaultPrevented) desk.dataset.drop = dropSide(e);
});
document.addEventListener('dragend', () => {
  delete desk.dataset.drop;
  document.querySelectorAll('.over').forEach((el) => el.classList.remove('over'));
});
desk.addEventListener('drop', (e) => {
  if (desk.dataset.drop === 'left' && current?.items.length === 2 && e.defaultPrevented) {
    current.items.reverse();
    layout();
  }
  delete desk.dataset.drop;
});

// Keep the original four scenarios intact. The multi-tab link also opens an invitation
// and the travel mockup so the layout can be compared without losing the conversation.
function openDesk() {
  const params = new URLSearchParams(location.search);
  const variant = params.get('variant');
  if (!location.hash && (params.get('layout') === 'four' || variant)) {
    const pair = groups[0];
    const invitation = create(eventName, '周末换书会邀请函', [
      {
        ask: '帮我写一封换书会邀请函，语气轻松一点。',
        text: '这个周六，把书架上那本想分享的书带来吧。我们在图书馆二楼见，聊聊它，也给自己挑一本新的。\n下午两点开始，四点结束。想来的朋友，周五前告诉我一声。',
      },
    ]);
    const writing = makeGroup(invitation);
    sample(3);
    const travel = current,
      journey = demos[2].main;
    const n =
      files.push({
        name: '海边假期 · 七日行程',
        type: '行程单',
        round: 1,
        body:
          coast +
          '<div class="copy"><h2>海边假期 · 七日行程</h2><p>01　抵达湾口</p><p>02　旧城步行</p><p>03　蓝湾岛 / 海洋馆</p><p>04　松林镇</p><p>05　山脊 / 茶园</p><p>06　西岸灯塔</p><p>07　返程</p></div>',
      }) - 1;
    journey.files.push(n);
    pane(journey, 'article .acts').insertAdjacentHTML(
      'beforebegin',
      '<button class="art scenic" data-act="open:' +
        n +
        '">' +
        coast.replaceAll('«R0»', 'thumb') +
        '<span>海边假期 · 七日行程</span></button>',
    );
    show(journey, '');
    journey.lastView = 'preview';
    show(demos[2].other, 'graph', false);
    sample(1);
    const software = current;
    activate(variant === 'A' ? writing : variant === 'C' ? software : variant === 'B' ? travel : pair);
    if (!variant) {
      openFile(venue, 0);
      show(budget, 'graph', false);
    }
  }
  layout();
  current?.items.forEach(controls);
  applyGeometry(document);
}
openDesk();
