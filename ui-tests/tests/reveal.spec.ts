import { expect, test } from '@jupyterlab/galata';
import * as fs from 'fs';
import * as path from 'path';

import {
  fixture,
  inFrame,
  labFixtures,
  openViewer,
  painted,
  rows,
  settings,
  trust,
  waitForText,
  writeFile
} from './helpers';

/**
 * A note whose mark sits in a part of the page the page hides, as a slide
 * deck hides its other slides. Reveal asks the page through jp-ahv-reveal;
 * a deck answers by switching to the slide, and a page that does not answer
 * keeps the behaviour it had (DEF-PANEL-74-REVEAL-SLIDE).
 */

test.use({ ...labFixtures, mockSettings: settings() });

const ID = '1b4e28ba-2fa1-41d2-883f-0016d3cca427';

/** The index of the active slide, -1 for none. */
const activeSlide = (page: any): Promise<number> =>
  inFrame<number>(
    page,
    `return Array.from(doc.querySelectorAll('.slide')).findIndex(slide =>
       slide.classList.contains('active'));`
  );

/** Whether the marked passage is on the screen. */
const passageInView = (page: any): Promise<boolean> =>
  inFrame<boolean>(
    page,
    `const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
     for (let node = walker.nextNode(); node; node = walker.nextNode()) {
       if (node.data.includes('the marked words')) {
         const box = node.parentElement.getBoundingClientRect();
         return box.top >= 0 && box.bottom <= win.innerHeight;
       }
     }
     return false;`
  );

/**
 * Two slides, the first active and a marked passage on the second, with a
 * script that can switch the slide and, when `listen` is set, answers
 * jp-ahv-reveal by showing the slide holding the named element.
 */
const deck = (listen: boolean): string => `<!DOCTYPE html>
<html><head><title>Deck</title>
<style>.slide { display: none; } .slide.active { display: block; }</style>
</head><body>
<h1>The deck.</h1>
<section class="slide active"><p>Slide one.</p></section>
<section class="slide"><p>Slide two: <!-- mark:${ID} note colour=yellow -->the marked words<!-- /mark:${ID} -->.</p></section>
<script>
  const slides = Array.from(document.querySelectorAll('.slide'));
  function show(n) {
    slides.forEach((slide, index) => slide.classList.toggle('active', index === n));
  }
  ${
    listen
      ? `window.addEventListener('jp-ahv-reveal', event =>
          show(slides.indexOf(event.detail.element.closest('.slide'))));`
      : ''
  }
</script>
</body></html>
`;

test('ACC-PANEL-127-REVEAL-EVENT switches the deck to the marked slide', async ({
  page,
  tmpPath
}) => {
  const file = fixture(tmpPath, 'deck');
  writeFile(file, deck(true));
  await openViewer(page, file, 'Slide one.');
  await trust(page);
  await waitForText(page, 'Slide one.');

  await rows(page).first().locator('.jp-AdvancedHtml-notesHead').click();

  // The deck answered the event and switched to the slide holding the mark.
  await expect.poll(() => activeSlide(page)).toBe(1);
  await expect.poll(() => passageInView(page)).toBe(true);
  await expect(rows(page).first()).toHaveClass(
    /jp-AdvancedHtml-notesRow-selected/
  );
  await expect
    .poll(() => painted(page, 'jp-ahv-yellow'))
    .toEqual(['the marked words']);

  const shot = path.join(__dirname, '..', 'test-results', 'reveal-slide.png');
  fs.mkdirSync(path.dirname(shot), { recursive: true });
  await page.screenshot({ path: shot });
});

test('ACC-PANEL-127-REVEAL-EVENT leaves a page without a listener as it was', async ({
  page,
  tmpPath
}) => {
  const file = fixture(tmpPath, 'deck-quiet');
  writeFile(file, deck(false));
  await openViewer(page, file, 'Slide one.');
  await trust(page);
  await waitForText(page, 'Slide one.');

  await rows(page).first().locator('.jp-AdvancedHtml-notesHead').click();

  // Nothing answered the ask: the deck keeps its slide, and the scroll and
  // the flash are still run for the passage.
  expect(await activeSlide(page)).toBe(0);
  await expect(rows(page).first()).toHaveClass(
    /jp-AdvancedHtml-notesRow-selected/
  );
  await expect
    .poll(() =>
      inFrame<boolean>(page, `return win.CSS.highlights.has('jp-ahv-flash');`)
    )
    .toBe(true);
  await expect
    .poll(() => painted(page, 'jp-ahv-yellow'))
    .toEqual(['the marked words']);
});
