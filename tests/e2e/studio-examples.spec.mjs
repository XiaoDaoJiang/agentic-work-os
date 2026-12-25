import {test, expect} from '@playwright/test';
import {mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {createApplication} from '../../apps/server/dist/app.js';

async function studio(intervalMs = 35) {
  const dir=mkdtempSync(join(tmpdir(),'workos-examples-'));
  const app=await createApplication({port:0,databasePath:join(dir,'examples.sqlite'),intervalMs,staticDir:resolve('apps/web/dist')});
  return {origin:app.origin, async close() {
    await app.close();
    rmSync(dir,{recursive:true,force:true,maxRetries:3});
  }};
}

test('each of the eight examples can be opened, reviewed and saved from the actual home', async ({page},info)=>{
  test.setTimeout(90000);
  const server=await studio();
  const errors=[];
  page.on('pageerror', e=>errors.push(e.message));
  const button=name=>page.getByRole('button',{name,exact:true});
  const shot=name=>page.screenshot({path:info.outputPath(name+'.png'),fullPage:true});
  const fit=async()=>expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  try {
    const {examples}=await (await page.request.get(server.origin+'/api/works')).json();
    expect(examples.map(e=>e.category)).toEqual(['写作','旅行','艺术','编程','研究','日常','创意','综合']);
    await page.setViewportSize({width:1440,height:900});
    await page.goto(server.origin);
    await expect(page.getByRole('button',{name:new RegExp(examples[0].title)})).toBeVisible();
    await shot('home');
    const summaries=new Set();
    for(const example of examples) {
      await page.getByRole('button',{name:new RegExp(example.title)}).click();
      await expect(page.getByRole('textbox',{name:'你想完成什么？'})).toHaveValue(example.instruction);
      await button('开始演示').click();
      await expect(page.getByRole('heading',{name:example.title})).toBeVisible();
      await expect(button('确认演示')).toBeEnabled({timeout:10000});
      await expect(page.getByRole('heading',{name:'工作进展'})).toBeVisible();
      if(example.category==='艺术'){
        const art=button('seaside-book-swap.svg');
        await expect(art).toHaveAttribute('aria-pressed','true');
        const poster=page.getByRole('img',{name:'seaside-book-swap.svg'});
        await expect.poll(()=>poster.evaluate(img=>img.naturalWidth)).toBeGreaterThan(0);
        await shot('poster');
        await page.setViewportSize({width:375,height:812});
        await fit();
        await shot('poster-mobile');
        await page.setViewportSize({width:1440,height:900});
      }
      if(example.category==='编程') {
        await button('fruit-totals.mjs').click();
        await expect(page.locator('pre code')).toContainText('const orders');
      }
      await button('确认演示').click();
      await expect(page.getByText('演示已确认',{exact:true}).last()).toBeVisible();
      await button('下载').click();
      const downloaded=page.waitForEvent('download');
      await button('完整结果（JSON）').click();
      const item=JSON.parse(readFileSync(await (await downloaded).path(),'utf8'));
      expect(item.summary).toContain('演示');
      expect(Array.isArray(item.outputs)).toBe(true);
      summaries.add(item.summary);
      await fit();
      await page.getByRole('navigation',{name:'工作分类'}).getByRole('link',{name:'新工作'}).click();
    }
    expect(summaries.size).toBe(8);
    await page.setViewportSize({width:375,height:812});
    await fit();
    await shot('home-mobile');
    expect(errors).toEqual([]);
  } finally {
    await page.close();
    await server.close();
  }
});

test('stopping returns the user to a retryable work and keeps the code workspace separate', async ({page})=>{
  const server=await studio(2500);
  try {
    await page.goto(server.origin);
    await page.getByRole('textbox',{name:'你想完成什么？'}).fill('做一张活动卡');
    await page.getByRole('button',{name:'开始演示'}).click();
    await page.getByRole('button',{name:'停止工作'}).click();
    await expect(page.getByText('已停止',{exact:true}).last()).toBeVisible();
    await expect(page.getByRole('button',{name:'继续修改'})).toBeEnabled();
    await page.getByRole('link',{name:'代码工作台'}).click();
    await expect(page.getByRole('button',{name:'创建 Task',exact:true})).toBeVisible();
    await expect(page.getByText('做一张活动卡')).toHaveCount(0);
    await page.getByRole('link',{name:'工作首页'}).click();
    await expect(page.getByRole('link',{name:'做一张活动卡'})).toBeVisible();
  } finally {
    await page.close();
    await server.close();
  }
});
