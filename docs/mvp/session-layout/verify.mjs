import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage({ offline: true });
const errors = [];
page.on('pageerror', (err) => {
  errors.push(err);
  console.log(err.message);
});
page.setDefaultTimeout(2800);
const url = new URL('../../../apps/web/dist/index.html', import.meta.url).href;
const output = (name) => fileURLToPath(new URL('../../../apps/web/dist/output/' + name, import.meta.url));
const shot = (name) => page.screenshot({ path: output(name + '.png') });
const $ = (sel) => page.locator(sel);
const left = $('section').nth(0),
  right = $('section').nth(1);
const act = (owner, name) => owner.locator('[data-act="' + name + '"]').first();
const draft = (owner) => owner.locator('textarea');
const click = (owner, key) => act(owner, key).click();
const confirm = () => click(page, 'confirm');
const value = async (owner, expected) => assert.equal(await draft(owner).inputValue(), expected);
const fits = async () =>
  assert.deepEqual(
    await page.evaluate(() =>
      [
        ...document.querySelectorAll(
          'body,main,section,header,.tools,.chat,.inside,form,footer,.scroll,.content',
        ),
      ]
        .filter((x) => x.scrollWidth > x.clientWidth + 1)
        .map((x) => [x.className, x.scrollWidth, x.clientWidth]),
    ),
    [],
  );
try {
  await mkdir(output(''), { recursive: true });
  console.log('Chrome', browser.version());
  for (const width of [1612, 1440, 730]) {
    await page.setViewportSize({ width, height: width === 1612 ? 1020 : 900 });
    await page.emulateMedia({ reducedMotion: width === 730 ? 'reduce' : 'no-preference' });
    await page.goto(url);
    await fits();
    assert.equal(await right.locator('.cost strong:visible').innerText(), '¥ 1,150');
    await shot('A-' + width);
    await draft(left).fill('核对场地');
    await click(left, 'open:0');
    await click(left, 'pin');
    await click(right, 'graph');
    assert(await right.locator('.board').isVisible());
    await click(right, 'split');
    await draft(right).fill('按原报价计算');
    await page.keyboard.press('ArrowLeft');
    const caret = await draft(right).evaluate((el) => el.selectionStart);
    await act(left, 'preview').getByText('2 新增').waitFor({ timeout: 5000 });
    assert(await draft(right).evaluate((el) => el === document.activeElement));
    assert.equal(await draft(right).evaluate((el) => el.selectionStart), caret);
    assert.equal(await left.locator('.pages .active').innerText(), '已固定 · 图书馆场地页');
    assert.equal(
      await left.locator('.count').evaluate((el) => getComputedStyle(el).animationName),
      width === 730 ? 'none' : 'bump',
    );
    await fits();
    await shot('parallel-' + width);
    await act(left, 'preview').focus();
    await page.keyboard.press('Enter');
    assert.match(await $('#list button').first().innerText(), /入馆指引/);
    await page.keyboard.press('Escape');
    assert(await act(left, 'preview').evaluate((el) => el === document.activeElement));
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    const video = left.locator('video');
    assert(await video.evaluate((v) => v.paused));
    assert(
      await video.evaluate(async (v) => {
        await v.play();
        v.pause();
        return v.duration === 4;
      }),
    );
    assert.equal(await left.locator('.count').innerText(), '1 新增');
    await $('#simulate').click();
    await $('#simulate:not([disabled])').waitFor({ timeout: 4500 });
    assert.equal(await left.locator('.count').innerText(), '1 新增');
    await click(left, 'preview');
    await click(page, 'pick:1');
    assert.equal(await left.locator('.count').count(), 0);
    assert.equal(await left.locator('.pages .tab').count(), 3);
    await click(left, 'close:1');
    await click(left, 'open:0');
    await left.locator('.grip').focus();
    await page.keyboard.press('ArrowRight');
    await $('#desk > .grip').focus();
    await page.keyboard.press('ArrowLeft');
    await draft(right).focus();
    const pos = await left.locator('.scroll').evaluate((el) => {
      el.scrollTop = 65;
      return el.scrollTop;
    });
    const before = await left.locator('.chat').boundingBox();
    await click(left, 'focus');
    assert(!(await right.isVisible()));
    await page.keyboard.press('Escape');
    assert(await draft(right).evaluate((el) => el === document.activeElement));
    assert.equal(await left.locator('.scroll').evaluate((el) => el.scrollTop), pos);
    assert.deepEqual(await left.locator('.chat').boundingBox(), before);
    await value(left, '核对场地');
    await value(right, '按原报价计算');
    assert.equal(await $('#switch').count(), 0);
    await click(left, 'jump:0');
    assert(await left.locator('article[data-turn="0"].located').isVisible());
    await click(right, 'detach');
    assert.equal(await $('#tabs .tab').count(), 2);
    if (width === 730) await click(page, 'side');
    await click(page, 'beside:1');
    assert.equal(await $('#tabs .tab').count(), 1);
    assert(await right.locator('.node').first().isVisible());
    await value(right, '按原报价计算');
    const linkCount = await right.locator('.edge').count();
    const answer = left.locator('.answer').first();
    await answer.focus();
    await page.keyboard.down('Shift');
    for (let j = 0; j < 3; j++) await page.keyboard.press('ArrowRight');
    await page.keyboard.up('Shift');
    await $('#quoteBar [data-to="1"]').waitFor();
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Enter');
    const refs = right.locator('.refs');
    assert.match(await refs.innerText(), /场地协作.*场地报价/);
    assert.match(await refs.innerText(), /图书馆/);
    assert(await draft(right).evaluate((el) => el === document.activeElement));
    assert.equal(await $('dialog[open]').count(), 0);
    assert.doesNotMatch(await refs.innerText(), /800|交通/);
    assert.equal(await right.locator('.edge').count(), linkCount);
    await click(right, 'drop:0');
    assert.equal(await right.locator('.edge').count(), linkCount);
    await value(right, '按原报价计算');
    await click(left, 'options:0');
    await $('#quoteBar [data-to="1"]').click();
    await click(right, 'inspectRef:0');
    assert.match(await refs.innerText(), /场地协作.*活动筹备/);
    await draft(right).focus();
    await page.keyboard.press('Control+Enter');
    assert.match(await $('dialog').innerText(), /场地协作/);
    await shot('quote-' + width);
    await click(page, 'cancel');
    await value(right, '按原报价计算');
    await page.keyboard.press('Control+Enter');
    await confirm();
    assert.equal(await right.locator('.edge').count(), linkCount + 1);
    await right.locator('article').last().locator('.citation summary').click();
    assert.match(await right.locator('article').last().innerText(), /整场 800 元/);
    assert.doesNotMatch(await right.locator('article').last().innerText(), /950/);
    await draft(right).fill('保留草稿');
    await click(left, 'branch:0');
    await confirm();
    const branch = $('section:visible');
    assert.match(await branch.innerText(), /800/);
    assert.doesNotMatch(await branch.innerText(), /950|第 2 轮/);
    assert.equal(await branch.locator('article').count(), 1);
    await click(branch, 'preview');
    assert.equal(await $('#list button').count(), 1);
    await page.keyboard.press('Escape');
    await click(page, 'tab:0');
    await value(left, '核对场地');
    await value(right, '保留草稿');
    await click(page, 'remove:0');
    await click(page, 'remove:0');
    assert(await $('.empty').isVisible());
    if (!(await $('#side').isVisible())) await click(page, 'side');
    await click(page, 'visit:1');
    await value(right, '保留草稿');
    console.log(width, 'OK');
  }
  await page.goto('about:blank');
  {
    await page.setViewportSize({ width: 754, height: 1020 });
    await page.goto(url);
    await right.locator('textarea').fill('把场地费改一下，交通费不变。');
    await page.keyboard.press('ArrowLeft');
    const message = left.locator('.answer').nth(1);
    await message.scrollIntoViewIfNeeded();
    const box = await message.evaluate((el) => {
      const r = document.createRange();
      r.setStart(el.firstChild, 0);
      r.setEnd(el.firstChild, '最新报价是 950 元'.length);
      const b = r.getBoundingClientRect();
      return { x: b.x, y: b.y + b.height / 2, right: b.right };
    });
    await page.mouse.move(box.x + 1, box.y);
    await page.mouse.down();
    await page.mouse.move(box.right - 1, box.y, { steps: 10 });
    await page.mouse.up();
    await $('#quoteBar [data-to="1"]').waitFor();
    assert.equal(await page.evaluate(() => getSelection().toString()), '最新报价是 950 元');
    await page.evaluate(() => document.dispatchEvent(new Event('selectionchange')));
    assert(await $('#quoteBar').isVisible());
    const rect = await $('#quoteBar').boundingBox();
    assert(rect.x >= 0 && rect.x + rect.width <= 754 && rect.y + rect.height < box.y);
    await shot('selection-754');
    await $('#quoteBar [data-to="1"]').click();
    await shot('draft-754');
    assert.equal(await right.locator('.quoteSummary .grow span').innerText(), '最新报价是 950 元');
    assert(await right.locator('textarea').evaluate((el) => el.selectionStart === el.value.length - 1));

    await act(right, 'inspectRef:0').click();
    await act(right, 'refOrigin:0').click();
    assert.equal(await left.locator('.located mark').innerText(), '最新报价是 950 元');
    await act(right, 'drop:0').click();
    await act(left, 'cite:1').click();
    assert.equal(await $('dialog[open]').count(), 0);
    assert.match(await left.locator('.refs').innerText(), /整条回复/);
    await act(left, 'cite:1').click();
    assert.equal(await left.locator('.draftQuote').count(), 1);
    await act(left, 'drop:0').click();
    await act(left, 'options:1').click();
    await shot('options-754');
    await $('#quoteBar [data-scope="一轮对话"]').click();
    assert.match(await $('.excerpt').innerText(), /场地方刚调了价/);
    await $('.quoteSearch input').fill('预算');
    await page.keyboard.press('Enter');
    assert.match(await right.locator('.refs').innerText(), /一轮对话/);
    await act(right, 'drop:0').click();
    await act(left, 'options:0').click();
    await $('.quoteSearch input').fill('不存在的会话');
    await page.keyboard.press('Escape');
    assert.equal(await $('#quoteBar').isVisible(), false);
    assert.equal(await right.locator('.draftQuote').count(), 0);
    await act(left, 'options:0').click();
    await $('.quoteSearch input').fill('别名核验');
    await page.keyboard.press('Enter');
    assert.match(await $('section:visible .draftQuote').innerText(), /场地报价/);
    assert.equal(await $('section:visible article').count(), 1);
    console.log('Quote selection, scope, search and navigation OK');
  }
  await page.setViewportSize({ width: 1612, height: 1020 });
  await page.goto('about:blank');
  await page.goto(url + '#graph');
  const board = $('.board:visible');
  const item = (id) => board.locator('[data-item="' + id + '"]');
  const tool = (id) => board.locator('[data-g="' + id + '"]:visible').first();
  const use = (id) => tool(id).click();
  const camera = () => board.locator('.world').evaluate((el) => el.style.transform);
  const graphView = board.locator('.gview');
  const dragBy = async (el, dx, dy, x = 0.5, y = 0.5) => {
    const rect = await el.boundingBox();
    const start = { x: rect.x + x * rect.width, y: rect.y + y * rect.height };
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(start.x + dx, start.y + dy, { steps: 6 });
    await page.mouse.up();
  };
  await draft(left).fill('不要打断我');
  assert(
    await board
      .locator('path[marker-end]')
      .evaluateAll(
        (paths) =>
          paths.length > 0 &&
          paths.every((p) => document.getElementById(p.getAttribute('marker-end').slice(5, -1))),
      ),
  );
  assert.equal(await board.locator('[data-g="new"],[data-g=connect],.port').count(), 0);
  await item('r1_2').click();
  await shot('budget-selected');
  assert.equal(await board.locator('.edge:not(.dim)').count(), 2);
  await use('up');
  assert(await item('r1_1').evaluate((el) => el.parentElement.classList.contains('dim')));
  await page.keyboard.press('Escape');
  await item('refr1_2_0').click();
  assert.match(await board.locator('.ginfo').innerText(), /最新报价是 950 元/);
  await use('note');
  await $('#graphNote').fill('核对修订价');
  await confirm();
  assert.match(await board.locator('.ginfo').innerText(), /核对修订价/);
  await use('go:r0_1');
  assert.equal(await left.locator('mark').innerText(), '最新报价是 950 元');
  await value(left, '不要打断我');
  await use('go:r1_2');
  assert(await right.locator('article.located .citation[open]').isVisible());
  await click(right, 'split');
  await use('dismiss');
  await item('r1_0').click();
  await page.keyboard.press('e');
  await $('#graphNote').fill('保留原稿');
  await confirm();
  assert.match(await board.locator('.ginfo').innerText(), /保留原稿/);
  await use('go:r1_0');
  assert(await right.locator('details[open] article.located').isVisible());
  await click(right, 'split');
  await use('dismiss');
  const startCam = await camera();
  await dragBy(graphView, 35, 32, 0.045, 0.4);
  assert.notEqual(await camera(), startCam);
  const oldZoom = await board.locator('.gdock span').innerText();
  await graphView.hover();
  await page.mouse.wheel(0, -100);
  await page.waitForFunction(
    (prev) => document.querySelector('.gdock span').textContent !== prev,
    oldZoom,
  );
  await use('fit');
  const pos = await item('r1_0').boundingBox();
  await dragBy(item('r1_0'), -22, 22);
  assert(Math.abs((await item('r1_0').boundingBox()).x - pos.x + 22) < 2);
  await use('orient');
  await use('orient');
  await value(left, '不要打断我');
  await click(page, 'sample:1');
  await use('scope:0');
  await use('rounds');
  assert.equal(await board.locator('.node').count(), 9);
  assert.equal(await board.locator('.edge').count(), 12);
  await use('sessions');
  await use('scope:0');
  assert.equal(await board.locator('.node').count(), 4);
  await shot('software-sessions');
  const mainId = await $('section:visible').first().getAttribute('data-id');
  const otherId = await $('section:visible').last().getAttribute('data-id');
  await item('s' + otherId + '_s' + mainId).click();
  await use('detail:refr' + mainId + '_2_2');
  assert.match(await board.locator('.ginfo').innerText(), /旧订单缺少请求标识，回放仍然失败。/);
  await use('go:r' + otherId + '_1');
  assert.equal(await $('section:visible mark').innerText(), '旧订单缺少请求标识，回放仍然失败。');
  await shot('software-source');
  await use('fit');
  await use('plus');
  const beforeExpand = await camera();
  await use('expand');
  await shot('software-expanded');
  await item('r' + otherId + '_1').click();
  await use('down');
  assert(
    !(await item('r' + mainId + '_2').evaluate((el) => el.parentElement.classList.contains('dim'))),
  );
  await shot('software-trace');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  assert.equal(await camera(), beforeExpand);
  await use('fit');
  await item('r' + mainId + '_1').click();
  await use('branch');
  await confirm();
  assert.doesNotMatch(await $('section:visible .scroll').innerText(), /旧订单回放|暂缓发布/);
  await click(page, 'tab:1');
  assert(await board.locator('[data-item^=branch]').isVisible());
  await click(page, 'sample:2');
  await use('scope:0');
  await use('rounds');
  await use('expand');
  await shot('game-expanded');
  assert.equal(await board.locator('.node').count(), 10);
  await page.keyboard.press('Escape');
  await click(page, 'sample:3');
  await use('scope:0');
  await use('rounds');
  assert.equal(await board.locator('.node').count(), 10);
  await page.setViewportSize({ width: 730, height: 900 });
  await fits();
  await shot('trip-730');
  await board.locator('.node').filter({ hasText: '第 3 天 · 雨天' }).click();
  await board.locator('[data-g^="go:"]').click();
  assert.match(await $('section:visible article.located').innerText(), /海洋馆/);
  await click(page, 'sample:0');
  await value(left, '不要打断我');
  await item('r1_0').click();
  assert.match(await board.locator('.ginfo').innerText(), /保留原稿/);
  await use('dismiss');
  await click($('#more'), 'new');
  await confirm();
  const fresh = $('section:visible');
  await draft(fresh).fill('一条独立记录');
  await page.keyboard.press('Control+Enter');
  await draft(fresh).fill('时间相邻也不应连线');
  await page.keyboard.press('Control+Enter');
  await click(fresh, 'graph');
  assert.equal(await board.locator('.node').count(), 2);
  assert.equal(await board.locator('.edge').count(), 0);
  console.log('Graph and scenarios OK');
  await page.setViewportSize({ width: 1612, height: 1020 });
  for (const [hash, expected] of [
    ['graph', 61],
    ['software', 65],
    ['game', 66],
    ['trip', 66],
  ]) {
    await page.goto('about:blank');
    await page.goto(url + '#' + hash);
    const tree = $('#tree'),
      main = tree.locator('li[data-depth="0"]').filter({ has: page.locator('li[data-depth="1"]') });
    assert.equal(await main.count(), 1);
    assert.equal(await main.locator(':scope > ul > li').count(), 20);
    assert.equal(await main.locator('li[data-depth="2"]').count(), 8);
    const header = tree.locator('[data-act="fold:' + (await main.getAttribute('data-owner')) + '"]');
    await header.click();
    assert.equal(await main.locator('li[data-depth="1"]').count(), 0);
    await header.click();
    assert.equal(await main.locator('li[data-depth="1"]').count(), 20);
    const nested = main.locator('li[data-depth="2"] .treeName').first();
    const name = await nested.innerText();
    await $('.treeFilter input').fill(name);
    assert(await nested.isVisible());
    await $('.treeFilter input').fill('');
    await use('sessions');
    assert.equal(await board.locator('.node').count(), hash === 'graph' ? 30 : 29);
    const node = board.locator('.node').filter({ hasText: name }).first();
    await node.click();
    await board.locator('.neighbors button').first().click();
    await board.locator('[data-g^="detail:"]').first().click();
    assert(await board.locator('.ginfo blockquote').isVisible());
    await use('fit');
    await use('sessions');
    await use('scope:-1');
    await shot(hash + '-tree');
    await use('rounds');
    await use('scope:-1');
    await shot(hash + '-all');
    const n = await board.locator('.node').count(),
      e = await board.locator('.edge').count();
    assert.equal(n, expected + (hash === 'graph' ? 1 : 0));
    assert(e > 65);
    const ids = await main.evaluate((el) =>
      [el, ...el.querySelectorAll('li')].map((li) => li.dataset.owner),
    );
    const records = await page.evaluate(
      ({ hash, ids }) => {
        const all = [...document.querySelectorAll('section')].filter(
          (section) => hash === 'graph' || ids.includes(section.dataset.id),
        );
        const map = new Map(
          all.map((section) => [section.querySelector('strong').textContent, section]),
        );
        const errors = [];
        const cited = all.flatMap((el) => [...el.querySelectorAll('.citation')]);
        for (const ref of cited) {
          const parts = ref.querySelector('summary').textContent.match(/ \/ (.+) · 第 (\d+) 轮 · (.*)/);
          const el =
            parts &&
            map.get(parts[1])?.querySelector('[data-turn="' + (Number(parts[2]) - 1) + '"] .answer');
          const excerpt = ref.querySelector('blockquote').textContent;
          if (
            !el ||
            !excerpt ||
            (parts[3] === '选中文字' ? !el.textContent.includes(excerpt) : el.textContent !== excerpt)
          )
            errors.push(ref.textContent);
        }
        return {
          errors,
          refs: cited.length,
          turns: all.reduce((total, el) => total + el.querySelectorAll('article').length, 0),
        };
      },
      { hash, ids },
    );
    assert.deepEqual(records.errors, []);
    assert.equal(records.turns, expected);
    assert.equal(e, records.refs + (hash === 'graph' ? 1 : 0));
    console.log(hash, expected, 'rounds', records.refs, 'references');
    for (const key of [1, 2, 3, 4]) {
      await use('scope:' + key);
      assert((await board.locator('.node').count()) >= 14);
      await use('decision');
      assert.match(await board.locator('.ginfo').innerText(), /结论/);
      await use('up');
      assert((await board.locator('.wires .activeWire').count()) >= 5);
      await page.keyboard.press('Escape');
    }
    await use('scope:1');
    await use('expand');
    await shot(hash + '-investigate');
    await page.keyboard.press('Escape');
    await page.setViewportSize({ width: 730, height: 900 });
    await board.locator('select').selectOption('2');
    await fits();
    await use('decision');
    assert(await board.locator('.ginfo').isVisible());
    await page.setViewportSize({ width: 1612, height: 1020 });
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
