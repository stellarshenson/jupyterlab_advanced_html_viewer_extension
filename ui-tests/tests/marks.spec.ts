import { expect, test } from '@jupyterlab/galata';

import {
  FRAME,
  SHOWN,
  choose,
  closeMenus,
  entry,
  fileText,
  fixture,
  frameText,
  inFrame,
  labFixtures,
  mark,
  markIds,
  menu,
  openMenu,
  openViewer,
  painted,
  pointAt,
  rows,
  select,
  settings,
  unmarked,
  writeFile
} from './helpers';

/**
 * Marks in a real browser, read back from the file on disk, which is the file
 * an agent reads, and from the page, which is what the reader sees.
 */

test.use({ ...labFixtures, mockSettings: settings() });

const PAGE = `<!DOCTYPE html>
<html>
<head><title>Report</title></head>
<body>
<h1>Report</h1>
<p>The first paragraph mentions apples and pears.</p>
<p>The second paragraph mentions oranges and plums.</p>
<p>The third paragraph mentions cherries and figs &amp; dates.</p>
</body>
</html>
`;

const UUID =
  '[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}';

test('ACC-STORE-23 writes the two markers around the passage', async ({
  page,
  tmpPath
}) => {
  const file = fixture(tmpPath, 'markers');
  writeFile(file, PAGE);
  await openViewer(page, file, 'apples and pears');
  await mark(page, file, 'apples and pears');
  expect(fileText(file)).toMatch(
    new RegExp(
      `mentions <!-- mark:(${UUID}) note colour=yellow -->apples and pears<!-- /mark:\\1 -->\\.</p>`
    )
  );
});

test('ACC-STORE-24 gives each mark an identifier found exactly twice', async ({
  page,
  tmpPath
}) => {
  const file = fixture(tmpPath, 'ids');
  writeFile(file, PAGE);
  await openViewer(page, file, 'apples and pears');
  await mark(page, file, 'apples');
  await mark(page, file, 'oranges');
  await mark(page, file, 'cherries');
  const text = fileText(file);
  const ids = markIds(text);
  expect(ids).toHaveLength(3);
  for (const id of ids) {
    expect(id).toMatch(new RegExp(`^${UUID}$`));
    expect(text.split(id).length - 1).toBe(2);
  }
});

test('ACC-STORE-25 changes the file by the markers alone', async ({
  page,
  tmpPath
}) => {
  const file = fixture(tmpPath, 'bytes');
  writeFile(file, PAGE);
  await openViewer(page, file, 'apples and pears');
  await mark(page, file, 'pears');
  await mark(page, file, 'figs & dates');
  expect(fileText(file)).toContain('figs &amp; dates<!-- /mark:');
  expect(unmarked(fileText(file))).toBe(PAGE);
});

test('ACC-STORE-28 keeps the CRLF line endings of the file', async ({
  page,
  tmpPath
}) => {
  const file = fixture(tmpPath, 'crlf');
  writeFile(file, PAGE.replace(/\n/g, '\r\n'));
  await openViewer(page, file, 'apples and pears');
  await mark(page, file, 'oranges and plums');
  const text = fileText(file);
  expect(text).toContain('<!-- mark:');
  expect(/[^\r]\n/.test(text)).toBe(false);
  expect(unmarked(text)).toBe(PAGE.replace(/\n/g, '\r\n'));
});

test('ACC-STORE-29 marks a selection across two paragraphs', async ({
  page,
  tmpPath
}) => {
  const file = fixture(tmpPath, 'span');
  writeFile(file, PAGE);
  await openViewer(page, file, 'apples and pears');
  await mark(page, file, 'pears', 'oranges');
  const text = fileText(file);
  expect(text).toMatch(
    new RegExp(
      `and <!-- mark:(${UUID}) note colour=yellow -->pears\\.</p>\\n<p>The second paragraph mentions oranges<!-- /mark:\\1 --> and`
    )
  );
  // The paint follows the write by a frame, so it is waited for.
  const pieces = async () => (await painted(page, 'jp-ahv-yellow')).join('');
  await expect.poll(pieces).toContain('pears.');
  expect(await pieces()).toContain('The second paragraph mentions oranges');
});

test('ACC-STORE-30 renders a marked file as the plain one in the built-in viewer', async ({
  page,
  tmpPath
}) => {
  const file = fixture(tmpPath, 'plain');
  const copy = fixture(tmpPath, 'plain-copy');
  writeFile(file, PAGE);
  writeFile(copy, PAGE);
  await openViewer(page, file, 'apples and pears');
  await mark(page, file, 'apples and pears');
  await mark(page, file, 'second paragraph', 'figs');
  const builtIn = async (path: string): Promise<string> => {
    await page.evaluate(async (target: string) => {
      await (window as any).jupyterapp.commands.execute('docmanager:open', {
        path: target,
        factory: 'HTML Viewer'
      });
    }, path);
    let text = '';
    await expect
      .poll(async () => {
        text = await page.evaluate(() => {
          const frames = Array.from(
            document.querySelectorAll<HTMLIFrameElement>(
              '.jp-MainAreaWidget:not(.jp-AdvancedHTMLViewer) .jp-HTMLViewer iframe'
            )
          );
          const frame = frames.find(each => each.offsetParent !== null);
          return frame?.contentDocument?.body?.innerText ?? '';
        });
        return text;
      })
      .toContain('apples and pears');
    return text;
  };
  const marked = await builtIn(file);
  const plain = await builtIn(copy);
  expect(marked).toBe(plain);
});

test('ACC-STORE-34 writes a mark over a change on disk with no File Changed dialog', async ({
  page,
  tmpPath
}) => {
  const file = fixture(tmpPath, 'race');
  writeFile(file, PAGE);
  await openViewer(page, file, 'apples and pears');
  const point = await select(page, 'oranges and plums');
  await openMenu(page, point);
  // Another process writes the file while the menu is open.
  writeFile(
    file,
    PAGE.replace('</body>', '<p>An agent added this.</p>\n</body>')
  );
  await entry(page, 'Mark').click();
  await expect(menu(page)).toHaveCount(2);
  await choose(page, 'Yellow');
  await expect
    .poll(() => fileText(file))
    .toMatch(/mentions <!-- mark:[^>]*-->oranges and plums<!-- \/mark:/);
  expect(fileText(file)).toContain('An agent added this.');
  await page.waitForTimeout(1500);
  await expect(page.locator('.jp-Dialog')).toHaveCount(0);
  await expect.poll(() => frameText(page)).toContain('An agent added this.');
});

test('ACC-STORE-73 sends its edits alone for a comment on a 9 MB page', async ({
  page,
  tmpPath
}) => {
  // The size of a report holding its images: the page is one image of 9 MB
  // and three paragraphs after it, so every marker goes in past the image.
  const big = PAGE.replace(
    '<h1>',
    `<img alt="" src="data:image/gif;base64,${'A'.repeat(9_000_000)}">\n<h1>`
  );
  const file = fixture(tmpPath, 'large');
  writeFile(file, big);
  const bodies: number[] = [];
  page.on('request', request => {
    if (request.method() === 'POST' && /\/write\b/.test(request.url())) {
      bodies.push((request.postData() ?? '').length);
    }
  });
  await openViewer(page, file, 'apples and pears');
  await openMenu(page, await select(page, 'oranges and plums'));
  await choose(page, 'Add Comment');
  const field = page.locator('.jp-AdvancedHtml-notesForm textarea');
  await expect(field).toBeFocused();
  await field.fill('Which kind?');
  await page.keyboard.press('Shift+Enter');
  await expect.poll(() => fileText(file).includes('Which kind?')).toBe(true);

  const text = fileText(file);
  expect(text).toMatch(
    new RegExp(
      `mentions <!-- mark:(${UUID}) note colour=yellow\\n@kj [0-9TZ:-]+: Which kind\\?\\n-->oranges and plums<!-- /mark:\\1 -->\\.</p>`
    )
  );
  expect(unmarked(text) === big).toBe(true);
  expect(await painted(page, 'jp-ahv-yellow')).toEqual(['oranges and plums']);
  expect(bodies.length).toBeGreaterThanOrEqual(2);
  expect(Math.max(...bodies)).toBeLessThan(4096);
});

test('ACC-STORE-36 paints a new mark without loading the page again', async ({
  page,
  tmpPath
}) => {
  const file = fixture(tmpPath, 'noreload');
  writeFile(file, PAGE);
  await openViewer(page, file, 'apples and pears');
  await inFrame(page, 'win.__probe = 7;');
  await mark(page, file, 'cherries');
  await page.waitForTimeout(2000);
  expect(await inFrame<number>(page, 'return win.__probe;')).toBe(7);
  expect(await painted(page, 'jp-ahv-yellow')).toEqual(['cherries']);
});

test('ACC-HILITE-117 keeps a mark painted while a paragraph above it types in', async ({
  page,
  tmpPath
}) => {
  const file = fixture(tmpPath, 'kept-painted');
  writeFile(file, PAGE);
  await openViewer(page, file, 'apples and pears');
  await mark(page, file, 'cherries');
  // What the mark paints and the text after the heading, in every animation
  // frame of the lab from now on.
  await page.evaluate((selector: string) => {
    const frame = document.querySelector<HTMLIFrameElement>(selector)!;
    const seen: [string, string][] = ((window as any).__paint = []);
    const take = (): void => {
      const found = (frame.contentWindow as any).CSS.highlights.get(
        'jp-ahv-yellow'
      );
      seen.push([
        found ? Array.from(found, (range: Range) => String(range)).join() : '',
        frame.contentDocument!.querySelector('h1')!.nextElementSibling!
          .textContent ?? ''
      ]);
      if (!(window as any).__stop) {
        requestAnimationFrame(take);
      }
    };
    requestAnimationFrame(take);
  }, FRAME);
  const added = 'A paragraph added above the mark.';
  writeFile(
    file,
    fileText(file).replace(
      '<h1>Report</h1>',
      `<h1>Report</h1>\n<p>${added}</p>`
    )
  );
  await expect.poll(() => frameText(page), { timeout: 10000 }).toContain(added);
  await page.waitForTimeout(500);
  const seen: [string, string][] = await page.evaluate(() => {
    (window as any).__stop = true;
    return (window as any).__paint;
  });
  const typed = seen
    .map(([, text]) => text)
    .filter((text, i, all) => text !== all[i - 1] && added.startsWith(text));
  expect(typed.length).toBeGreaterThan(5);
  expect(seen.every(([marked]) => marked === 'cherries')).toBe(true);
});

test('ACC-MARK-37 marks a passage in each of the six colours', async ({
  page,
  tmpPath
}) => {
  const file = fixture(tmpPath, 'colours');
  const words = ['first', 'apples', 'pears', 'second', 'oranges', 'plums'];
  const colours = ['yellow', 'blue', 'pink', 'orange', 'red', 'green'];
  writeFile(file, PAGE);
  await openViewer(page, file, 'apples and pears');
  for (const [index, colour] of colours.entries()) {
    await mark(page, file, words[index], undefined, colour);
  }
  const text = fileText(file);
  for (const [index, colour] of colours.entries()) {
    expect(text).toMatch(
      new RegExp(`colour=${colour} -->${words[index]}<!-- /mark:`)
    );
    await expect
      .poll(() => painted(page, `jp-ahv-${colour}`))
      .toEqual([words[index]]);
  }
});

test('ACC-MARK-38 Add Comment marks the passage and opens its note field', async ({
  page,
  tmpPath
}) => {
  const file = fixture(tmpPath, 'comment');
  writeFile(file, PAGE);
  await openViewer(page, file, 'apples and pears');
  await openMenu(page, await select(page, 'oranges and plums'));
  await choose(page, 'Add Comment');
  await expect
    .poll(() => fileText(file))
    .toContain('colour=yellow -->oranges and plums');
  await expect(
    page.locator('.jp-AdvancedHtml-notesForm textarea')
  ).toBeFocused();
});

test('ACC-MARK-39 offers no marking entry without a selection', async ({
  page,
  tmpPath
}) => {
  const file = fixture(tmpPath, 'noselection');
  writeFile(file, PAGE);
  await openViewer(page, file, 'apples and pears');
  await inFrame(page, 'win.getSelection().removeAllRanges();');
  await openMenu(page, await pointAt(page, 'apples'));
  await expect(entry(page, 'Mark')).toBeHidden();
  await expect(entry(page, 'Add Comment')).toBeHidden();
  await expect(entry(page, 'Show notes')).toBeVisible();
  await closeMenus(page);
});

test('ACC-MARK-40 marks the selection from the keyboard', async ({
  page,
  tmpPath
}) => {
  const file = fixture(tmpPath, 'keyboard');
  writeFile(file, PAGE);
  await openViewer(page, file, 'apples and pears');
  const at = await pointAt(page, 'plums');
  await page.mouse.click(at.x, at.y);
  await select(page, 'plums');
  expect(
    await page.evaluate(() =>
      (window as any).jupyterapp.commands.isEnabled(
        'advanced-html-viewer:mark-selection'
      )
    )
  ).toBe(true);
  await page.keyboard.press('Control+Shift+M');
  await expect
    .poll(() => fileText(file))
    .toContain('colour=yellow -->plums<!-- /mark:');
});

test('DEF-MARK-3 marks from the keyboard in the viewer in front, not the one last right-clicked', async ({
  page,
  tmpPath
}) => {
  const first = fixture(tmpPath, 'right-clicked');
  const second = fixture(tmpPath, 'in-front');
  writeFile(first, PAGE);
  writeFile(second, PAGE);
  await openViewer(page, first, 'apples and pears');
  await openMenu(page, await pointAt(page, 'apples'));
  await closeMenus(page);
  await openViewer(page, second, 'apples and pears');
  const at = await pointAt(page, 'plums');
  await page.mouse.click(at.x, at.y);
  await select(page, 'plums');
  await page.keyboard.press('Control+Shift+M');
  await expect
    .poll(() => fileText(second))
    .toContain('colour=yellow -->plums<!-- /mark:');
  expect(fileText(first)).toBe(PAGE);
});

test('ACC-MARK-41 clears the selection once the mark is written', async ({
  page,
  tmpPath
}) => {
  const file = fixture(tmpPath, 'clears');
  writeFile(file, PAGE);
  await openViewer(page, file, 'apples and pears');
  await mark(page, file, 'figs');
  expect(
    await inFrame<number>(page, 'return win.getSelection().rangeCount;')
  ).toBe(0);
});

test('ACC-MARK-42 paints a mark without adding to the page', async ({
  page,
  tmpPath
}) => {
  const file = fixture(tmpPath, 'untouched');
  writeFile(file, PAGE);
  await openViewer(page, file, 'apples and pears');
  const before = await inFrame<string>(page, 'return doc.body.innerHTML;');
  const styles = await inFrame<number>(page, 'return doc.styleSheets.length;');
  await mark(page, file, 'apples and pears');
  await expect
    .poll(() => painted(page, 'jp-ahv-yellow'))
    .toEqual(['apples and pears']);
  expect(await inFrame<string>(page, 'return doc.body.innerHTML;')).toBe(
    before
  );
  expect(await inFrame<number>(page, 'return doc.styleSheets.length;')).toBe(
    styles
  );
});

test('ACC-MARK-43 shows the notes of a marked passage on hover', async ({
  page,
  tmpPath
}) => {
  const file = fixture(tmpPath, 'hover');
  const id = '1b4e28ba-2fa1-41d2-883f-0016d3cca427';
  const bare = '6f1c2a3b-4d5e-4f60-8a71-b2c3d4e5f607';
  writeFile(
    file,
    PAGE.replace(
      'apples and pears',
      `<!-- mark:${id} note colour=yellow\n@kj 2026-09-28T10:00:00Z: Say which orchard.\n-->apples and pears<!-- /mark:${id} -->`
    ).replace(
      'oranges',
      `<!-- mark:${bare} note colour=blue -->oranges<!-- /mark:${bare} -->`
    )
  );
  await openViewer(page, file, 'apples and pears');
  const tooltip = page.locator('.jp-AdvancedHtml-tooltip');
  const over = await pointAt(page, 'apples', 2);
  await page.mouse.move(over.x, over.y);
  await expect(tooltip).toBeVisible();
  await expect(tooltip).toHaveText('kj: Say which orchard.');
  const other = await pointAt(page, 'oranges', 2);
  await page.mouse.move(other.x, other.y);
  await expect(tooltip).toBeHidden();
});

test('ACC-MARK-44 opens the note field or the row from a click on the passage', async ({
  page,
  tmpPath
}) => {
  const file = fixture(tmpPath, 'click');
  const id = '1b4e28ba-2fa1-41d2-883f-0016d3cca427';
  const bare = '6f1c2a3b-4d5e-4f60-8a71-b2c3d4e5f607';
  writeFile(
    file,
    PAGE.replace(
      'apples and pears',
      `<!-- mark:${id} note colour=yellow\n@kj 2026-09-28T10:00:00Z: Say which orchard.\n-->apples and pears<!-- /mark:${id} -->`
    ).replace(
      'oranges',
      `<!-- mark:${bare} note colour=blue -->oranges<!-- /mark:${bare} -->`
    )
  );
  await openViewer(page, file, 'apples and pears');
  const field = page.locator('.jp-AdvancedHtml-notesForm textarea');
  const bareAt = await pointAt(page, 'oranges', 2);
  await page.mouse.click(bareAt.x, bareAt.y);
  await expect(field).toBeVisible();
  await page
    .locator('.jp-AdvancedHtml-notesForm')
    .getByText('Cancel', { exact: true })
    .click();
  const notedAt = await pointAt(page, 'apples', 2);
  await page.mouse.click(notedAt.x, notedAt.y);
  await expect(page.locator('.jp-AdvancedHtml-notesEntry')).toContainText(
    'Say which orchard.'
  );
  await expect(field).toHaveCount(0);
});

test('ACC-MARK-45 keeps two overlapping marks', async ({ page, tmpPath }) => {
  const file = fixture(tmpPath, 'overlap');
  writeFile(file, PAGE);
  await openViewer(page, file, 'apples and pears');
  await mark(page, file, 'mentions apples');
  await mark(page, file, 'apples and pears');
  const text = fileText(file);
  expect(markIds(text)).toHaveLength(2);
  expect(text.match(/<!-- \/?mark:/g)).toHaveLength(4);
  await expect(rows(page)).toHaveCount(2);
  expect(unmarked(text)).toBe(PAGE);
});

test('ACC-MARK-46 leaves the browser its menu on a Shift right click', async ({
  page,
  tmpPath
}) => {
  const file = fixture(tmpPath, 'shift');
  writeFile(file, PAGE);
  await openViewer(page, file, 'apples and pears');
  const at = await pointAt(page, 'apples');
  await page.keyboard.down('Shift');
  await page.mouse.click(at.x, at.y, { button: 'right' });
  await page.keyboard.up('Shift');
  await page.waitForTimeout(300);
  await expect(menu(page)).toHaveCount(0);
  await page.keyboard.press('Escape');
});

test('DEF-MARK-47 a left click in the page closes the lab menu', async ({
  page,
  tmpPath
}) => {
  const file = fixture(tmpPath, 'menu-close');
  writeFile(file, PAGE);
  await openViewer(page, file, 'apples and pears');
  const text = await pointAt(page, 'cherries');
  // Above the menu, which opens below and right of the right click.
  const elsewhere = await pointAt(page, 'apples');
  await openMenu(page, text);
  await page.mouse.click(elsewhere.x, elsewhere.y);
  await expect(menu(page)).toHaveCount(0);

  await openMenu(page, text);
  await page.keyboard.press('Escape');
  await expect(menu(page)).toHaveCount(0);

  await openMenu(page, text);
  await closeMenus(page);
});

test('DEF-MARK-55 a right-click on text selected while a change types in lands the change and offers Mark and Add Comment', async ({
  page,
  tmpPath
}) => {
  const file = fixture(tmpPath, 'mark-typing');
  writeFile(file, PAGE);
  await openViewer(page, file, 'apples and pears');
  // Below the selected text, so the selection keeps its place on screen.
  const added = 'A long paragraph added below the others. '.repeat(12).trim();
  writeFile(
    file,
    PAGE.replace('</body>', `<p id="added">${added}</p>\n</body>`)
  );
  const typed = (): Promise<string> =>
    inFrame<string>(
      page,
      "return doc.getElementById('added')?.textContent ?? '';"
    );
  await expect
    .poll(async () => (await typed()).length, { timeout: 10000 })
    .toBeGreaterThan(20);
  // Typed on, the rest takes seconds more.
  expect((await typed()).length).toBeLessThan(added.length / 2);
  await openMenu(page, await select(page, 'apples'));
  await expect(entry(page, 'Mark')).toBeVisible();
  await expect(entry(page, 'Add Comment')).toBeVisible();
  expect(await typed()).toBe(added);
  await closeMenus(page);
});

test('DEF-MARK-55 a press while a change above types in keeps the drag and the click', async ({
  page,
  tmpPath
}) => {
  const file = fixture(tmpPath, 'press-typing');
  const linked = PAGE.replace(
    'mentions oranges and plums.',
    'links <a href="#plums">plums</a> and mentions oranges.'
  );
  writeFile(file, linked);
  await openViewer(page, file, 'oranges');
  // Lines four pixels high: a line the typing starts moves the text below
  // less than half its line, and the rest of the change lands many lines.
  const added = 'abcdefghijklmnopqrstuvwxyz '.repeat(110).trim();
  const typed = (id: string): Promise<string> =>
    inFrame<string>(
      page,
      "return doc.getElementById(arg)?.textContent ?? '';",
      id
    );
  const typeAbove = async (ids: string[]): Promise<void> => {
    const above = ids.map(
      id =>
        `<p id="${id}" style="font: 4px/4px monospace; width: 200ch">${added}</p>\n`
    );
    writeFile(
      file,
      linked.replace('<p>The first', `${above.join('')}<p>The first`)
    );
    const last = ids[ids.length - 1];
    await expect
      .poll(async () => (await typed(last)).length, { timeout: 10000 })
      .toBeGreaterThan(20);
    expect((await typed(last)).length).toBeLessThan(added.length / 2);
  };

  // page.mouse.move with the button held does not return over the page's
  // frame, so the drag goes to the browser's input directly.
  const client = await page.context().newCDPSession(page.context().pages()[0]);
  const input = (
    type: 'mousePressed' | 'mouseMoved' | 'mouseReleased',
    x: number,
    y: number
  ): Promise<unknown> =>
    client.send('Input.dispatchMouseEvent', {
      type,
      x,
      y,
      button: 'left',
      buttons: type === 'mouseReleased' ? 0 : 1,
      clickCount: 1
    });

  await typeAbove(['first']);
  // Inside the halves of the first and last letters that put the caret
  // before and after the word.
  const from = await pointAt(page, 'oranges', 0);
  const to = await pointAt(page, 'oranges', 'oranges'.length - 1);
  const [x0, x1, y] = [from.x - 2, to.x + 2, from.y];
  await page.mouse.move(x0, y);
  await input('mousePressed', x0, y);
  for (let step = 1; step <= 5; step++) {
    await input('mouseMoved', x0 + ((x1 - x0) * step) / 5, y);
  }
  await input('mouseReleased', x1, y);
  const selected = await inFrame<string>(
    page,
    'return win.getSelection().toString();'
  );
  expect(await typed('first')).toBe(added);

  await inFrame(
    page,
    `win.clicks = 0;
    doc.querySelector('a').addEventListener('click', event => {
      event.preventDefault();
      win.clicks++;
    });`
  );
  await typeAbove(['first', 'second']);
  const link = await pointAt(page, 'plums');
  await page.mouse.click(link.x, link.y);
  const clicks = await inFrame<number>(page, 'return win.clicks;');
  expect({ selected, clicks }).toEqual({ selected: 'oranges', clicks: 1 });
});

/**
 * A page holding one mark with one note around "apples and pears", which is
 * what the visibility tests hide and show.
 */
const MARKED = PAGE.replace(
  'apples and pears',
  `<!-- mark:1b4e28ba-2fa1-41d2-883f-0016d3cca427 note colour=yellow
@kj 2026-09-28T10:00:00Z: Say which orchard.
-->apples and pears<!-- /mark:1b4e28ba-2fa1-41d2-883f-0016d3cca427 -->`
);

/** The toolbar button that hides and shows every mark and comment. */
const eye = (page: any) => page.locator(`${SHOWN} .jp-AdvancedHtml-visibility`);

test('ACC-MARK-120-TOGGLE hides every mark and shows it again', async ({
  page,
  tmpPath
}) => {
  const file = fixture(tmpPath, 'visibility');
  writeFile(file, MARKED);
  await openViewer(page, file, 'apples and pears');
  await expect
    .poll(() => painted(page, 'jp-ahv-yellow'))
    .toEqual(['apples and pears']);
  const before = fileText(file);
  await expect(eye(page)).toHaveAttribute('title', 'Hide marks and comments');
  // The bubble is two body paths in both states; the hidden state adds the
  // slash and cuts the gap into those paths. No mask and no id may appear
  // anywhere in the icon, so the markup every viewer tab shares cannot
  // resolve to another tab's copy.
  await expect(eye(page).locator('svg path')).toHaveCount(2);
  await expect(eye(page).locator('svg path[d="M2.5 13.5l11-11"]')).toHaveCount(
    0
  );
  await expect(eye(page).locator('svg mask')).toHaveCount(0);
  await expect(eye(page).locator('svg [id]')).toHaveCount(0);

  await eye(page).click();
  await expect(eye(page)).toHaveAttribute('title', 'Show marks and comments');
  await expect(eye(page).locator('svg path')).toHaveCount(3);
  await expect(eye(page).locator('svg path[d="M2.5 13.5l11-11"]')).toHaveCount(
    1
  );
  await expect(eye(page).locator('svg mask')).toHaveCount(0);
  await expect(eye(page).locator('svg [id]')).toHaveCount(0);
  await expect.poll(() => painted(page, 'jp-ahv-yellow')).toEqual([]);
  expect(fileText(file)).toBe(before);

  await eye(page).click();
  await expect(eye(page)).toHaveAttribute('title', 'Hide marks and comments');
  await expect(eye(page).locator('svg path')).toHaveCount(2);
  await expect(eye(page).locator('svg path[d="M2.5 13.5l11-11"]')).toHaveCount(
    0
  );
  await expect(eye(page).locator('svg mask')).toHaveCount(0);
  await expect(eye(page).locator('svg [id]')).toHaveCount(0);
  await expect
    .poll(() => painted(page, 'jp-ahv-yellow'))
    .toEqual(['apples and pears']);
  expect(fileText(file)).toBe(before);
});

test('ACC-MARK-121-HIDDEN-PAGE leaves the page bare while hidden', async ({
  page,
  tmpPath
}) => {
  const file = fixture(tmpPath, 'bare-page');
  writeFile(file, MARKED);
  await openViewer(page, file, 'apples and pears');
  const tooltip = page.locator('.jp-AdvancedHtml-tooltip');
  const over = await pointAt(page, 'apples', 2);

  await eye(page).click();
  await page.mouse.move(over.x, over.y);
  await expect(tooltip).toBeHidden();
  await page.mouse.click(over.x, over.y);
  await expect(page.locator('.jp-AdvancedHtml-notesRow-selected')).toHaveCount(
    0
  );
  await expect(page.locator('.jp-AdvancedHtml-notesEntry')).toHaveCount(0);

  await eye(page).click();
  await expect
    .poll(() => painted(page, 'jp-ahv-yellow'))
    .toEqual(['apples and pears']);
  await page.mouse.move(over.x, over.y);
  await expect(tooltip).toBeVisible();
  await expect(tooltip).toHaveText('kj: Say which orchard.');
});

test('ACC-MARK-122-HIDDEN-PANEL hides the panel and the marking entries', async ({
  page,
  tmpPath
}) => {
  const file = fixture(tmpPath, 'hidden-panel');
  writeFile(file, MARKED);
  await openViewer(page, file, 'apples and pears');
  const panel = page.locator(`${SHOWN} .jp-AdvancedHtml-notes`);
  const badge = page.locator(`${SHOWN} .jp-AdvancedHtml-notesBadge`);
  // A file holding a mark opens with its panel expanded, listing the mark.
  await expect(panel).toBeVisible();
  await expect(rows(page)).toHaveCount(1);

  await eye(page).click();
  await expect(panel).toBeHidden();
  await expect(badge).toBeHidden();

  // Neither menu entry nor the keyboard may write a mark while hidden.
  const before = fileText(file);
  const at = await select(page, 'plums');
  await openMenu(page, at);
  await expect(entry(page, 'Mark')).toBeHidden();
  await expect(entry(page, 'Add Comment')).toBeHidden();
  await closeMenus(page);
  await page.keyboard.press('Control+Shift+M');
  await page.waitForTimeout(500);
  expect(fileText(file)).toBe(before);

  // Shown again, the panel returns to the state it had, expanded.
  await eye(page).click();
  await expect(panel).toBeVisible();
  await expect(rows(page)).toHaveCount(1);

  // With the panel closed and its badge showing, hiding the marks takes the
  // badge too, and showing them brings it back while the panel stays closed.
  await page.locator(`${SHOWN} .jp-AdvancedHtml-notesClose`).click();
  await expect(panel).toBeHidden();
  await expect(badge).toBeVisible();
  await eye(page).click();
  await expect(badge).toBeHidden();
  await eye(page).click();
  await expect(badge).toBeVisible();
  await expect(panel).toBeHidden();
});

// The toolbar exposes its items as jp-Toolbar-item children in insertion
// order, so the test compares their indexes rather than their boxes.
test('ACC-MARK-123-POSITION sits before the full-screen button', async ({
  page,
  tmpPath
}) => {
  const file = fixture(tmpPath, 'visibility-position');
  writeFile(file, MARKED);
  await openViewer(page, file, 'apples and pears');
  await expect(eye(page)).toBeVisible();
  const items = await page
    .locator(`${SHOWN} .jp-Toolbar`)
    .evaluate((toolbar: Element) =>
      Array.from(toolbar.children).map(child =>
        child.querySelector('.jp-AdvancedHtml-visibility')
          ? 'eye'
          : child.querySelector('[title^="Show the page on the whole screen"]')
            ? 'full'
            : ''
      )
    );
  const eyeIndex = items.indexOf('eye');
  expect(eyeIndex).toBeGreaterThanOrEqual(0);
  expect(items.indexOf('full')).toBe(eyeIndex + 1);
});
