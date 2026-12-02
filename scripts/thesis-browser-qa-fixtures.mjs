import assert from 'node:assert/strict';

export async function installThesisTestAccount(context) {
  const user = { id:'thesis-qa', username:'thesis-qa', displayName:'本科毕设验收', academicRole:'student' };
  await context.route('**/api/account/session', route => route.fulfill({
    json:{ user, teams:[], filesReady:false }
  }));
  await context.route('**/api/model-vault', route => route.fulfill({ json:{ models:[], endpoints:[] } }));
  await context.route('**/api/model-vault/device', route => route.fulfill({ json:{ binding:'ab'.repeat(32) } }));
}

export async function assertManuscriptDrawers(page, { fullscreen, captureChapters }) {
  const bar = page.locator('.thesis-manuscript-bar');
  async function checkEdge(name) {
    const dialog = page.getByRole('dialog', { name, exact:true });
    await dialog.waitFor();
    const box = await dialog.evaluate(async node => {
      await Promise.allSettled(node.getAnimations().map(animation => animation.finished));
      const rect = node.getBoundingClientRect();
      const titlebarBottom = document.querySelector('#desktop-titlebar:not([hidden])')?.getBoundingClientRect().bottom || 0;
      return { left:rect.left, right:innerWidth - rect.right, top:rect.top, titlebarBottom, bottom:innerHeight - rect.bottom, width:rect.width,
        overflow:Math.max(document.documentElement.scrollWidth - innerWidth, node.scrollWidth - node.clientWidth) };
    });
    const edge = fullscreen ? 'left' : 'right';
    assert.ok(Math.abs(box[edge]) <= 1 && Math.abs(box.top - box.titlebarBottom) <= 1 && Math.abs(box.bottom) <= 1,
      `${name} 应贴合视口${fullscreen ? '左' : '右'}缘，并占满高度。实际尺寸 ${JSON.stringify(box)}`);
    assert.ok(box.width > 0);
    assert.ok(box.overflow <= 1, `${name} 产生了 ${box.overflow}px 横向溢出`);
    return dialog;
  }

  if (!fullscreen) {
    await bar.locator('[data-thesis-action="chapters"]').click();
    const dialog = await checkEdge('章节管理');
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state:'hidden' });
    return;
  }

  for (const [action, title] of [['outline','章节目录'], ['chapters','章节管理'], ['objects','图表与待补'], ['versions','版本记录']]) {
    await bar.locator(`[data-thesis-action="${action}"]`).click();
    const dialog = await checkEdge(title);
    if (action === 'chapters') {
      await captureChapters?.();
      await dialog.locator('[data-thesis-action="rename-chapter"]').first().click();
      const rename = await checkEdge('重命名章节');
      await rename.getByRole('button', { name:'返回章节管理' }).click();
      await checkEdge(title);
    }
    await dialog.getByRole('button', { name:'关闭', exact:true }).click();
    await dialog.waitFor({ state:'hidden' });
  }
}

export function fixtureThesisAbstract(section) {
  const english = section.title === 'Abstract';
  return { blocks:[
    { id:'summary',type:'paragraph',text:english ? 'This study describes the research method and its scope.' : '本文说明研究方法及其适用范围。' },
    { id:'keywords',type:'paragraph',text:english ? 'Keywords: method; scope' : '关键词：研究方法；适用范围' }
  ] };
}
