import { expect, test } from '@jupyterlab/galata';
import * as fs from 'fs';
import * as path from 'path';

import {
  choose,
  fileText,
  fixture,
  labFixtures,
  openMenu,
  openViewer,
  select,
  settings,
  writeFile
} from './helpers';

test.use({ ...labFixtures, mockSettings: settings() });

const PLAIN = `<!DOCTYPE html>
<html><body>
<p>The first paragraph mentions apples and pears.</p>
<p>The second paragraph mentions oranges and plums.</p>
</body></html>
`;

/** Where the proof of the paste is kept for the workflow. */
const SHOT = path.join(
  __dirname,
  '..',
  '..',
  '..',
  'jupyterlab_advanced_html_viewer_extension',
  'tmp',
  'workflows',
  'paste-comment-path',
  'logs',
  'paste-field.png'
);

const field = (page: any) =>
  page.locator('.jp-AdvancedHtml-notesForm textarea');

/** Dispatch a synthetic paste carrying a bitmap at whatever holds focus. */
async function pasteBitmap(page: any): Promise<void> {
  await page.evaluate(() => {
    const bytes = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01, 0x02, 0x03
    ]);
    const data = new DataTransfer();
    data.items.add(new File([bytes], 'image.png', { type: 'image/png' }));
    document.activeElement?.dispatchEvent(
      new ClipboardEvent('paste', {
        clipboardData: data,
        bubbles: true,
        cancelable: true
      })
    );
  });
}

/** Dispatch a text-only paste and answer whether the event was prevented. */
async function pasteText(page: any, text: string): Promise<boolean> {
  return page.evaluate((value: string) => {
    const data = new DataTransfer();
    data.setData('text/plain', value);
    const event = new ClipboardEvent('paste', {
      clipboardData: data,
      bubbles: true,
      cancelable: true
    });
    document.activeElement?.dispatchEvent(event);
    return event.defaultPrevented;
  }, text);
}

test('ACC-PANEL-126-PASTE pastes a screenshot into a comment as its absolute path', async ({
  page,
  tmpPath
}) => {
  const file = fixture(tmpPath, 'paste');
  writeFile(file, PLAIN);
  await openViewer(page, file, 'apples and pears');
  await openMenu(page, await select(page, 'oranges'));
  await choose(page, 'Add Comment');
  // Add Comment writes the mark and the panel choice asynchronously; the
  // paste must not race that write, and the file must not move afterwards.
  await expect.poll(() => fileText(file)).toContain('panel=expanded');
  await field(page).focus();

  // A text-only paste is the browser's own paste: not prevented, not written.
  expect(await pasteText(page, 'plain words')).toBe(false);
  await expect(field(page)).toHaveValue('');

  await pasteBitmap(page);
  await expect
    .poll(async () => field(page).inputValue())
    .toMatch(/^\/.*\.png$/);
  const pasted = await field(page).inputValue();
  const bytes = fs.readFileSync(pasted);
  expect(Array.from(bytes.subarray(0, 8))).toEqual([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a
  ]);

  fs.mkdirSync(path.dirname(SHOT), { recursive: true });
  await field(page).screenshot({ path: SHOT });

  // The pasted path reaches the file only when the comment is saved.
  const before = fileText(file);
  expect(before).not.toContain(pasted);
  expect(fileText(file)).toBe(before);
  await page.keyboard.press('Shift+Enter');
  await expect.poll(() => fileText(file)).toContain(pasted);
});
