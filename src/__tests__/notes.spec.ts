import { Signal } from '@lumino/signaling';

import {
  carrySpan,
  NotesController,
  passageHidden,
  REVEAL_EVENT
} from '../notes';
import { paint } from '../paint';
import { fetchAPI, trustSignature } from '../request';
import { analyse } from '../source';
import { applyEdits } from '../store';

jest.mock('../paint', () => ({
  ...jest.requireActual('../paint'),
  paint: jest.fn()
}));

jest.mock('../request', () => ({
  fetchAPI: jest.fn(),
  trustSignature: jest.fn()
}));

const fetchMock = fetchAPI as jest.MockedFunction<typeof fetchAPI>;
const signatureMock = trustSignature as jest.MockedFunction<
  typeof trustSignature
>;

const PAGE = '<!DOCTYPE html>\n<p>Hello world</p>\n';

/** A viewer over a document holding a text, with no page loaded. */
function fakeViewer(text: string, dirty = false): any {
  const owner = {};
  const state = { text };
  const model: any = {
    dirty,
    toString: () => state.text,
    contentChanged: new Signal<any, void>(owner),
    sharedModel: {
      transact: (fn: () => void) => fn(),
      updateSource: (start: number, end: number, value: string) => {
        state.text = state.text.slice(0, start) + value + state.text.slice(end);
        model.dirty = true;
        model.contentChanged.emit();
      }
    }
  };
  const context: any = {
    ready: Promise.resolve(),
    isReady: true,
    path: 'page.html',
    localPath: 'page.html',
    contentsModel: { hash: 'h1' },
    model,
    save: jest.fn(async () => {
      model.dirty = false;
    }),
    revert: jest.fn(async () => undefined),
    _updateContentsModel: jest.fn()
  };
  return {
    state,
    context,
    pageLoaded: new Signal<any, any>(owner),
    trustChosen: new Signal<any, boolean>(owner),
    disposed: new Signal<any, void>(owner),
    changeSettled: new Signal<any, void>(owner),
    animating: false,
    page: null,
    trusted: false,
    setRemembered: jest.fn(),
    follower: null,
    frame: document.createElement('iframe'),
    showsSameText: () => false,
    toggleClass: jest.fn()
  };
}

/** A controller over a viewer, once it has read the document. */
async function controllerOf(viewer: any): Promise<NotesController> {
  const controller = new NotesController({
    viewer,
    serverSettings: {} as any,
    settings: { author: 'kj' }
  });
  await Promise.resolve();
  return controller;
}

function answer(status: number, data: any): any {
  return { response: { status }, data };
}

describe('writing a marker to disk', () => {
  beforeEach(() => {
    fetchMock.mockReset();
    signatureMock.mockReset();
  });

  it('ACC-STORE-35 writes into a document with unsaved changes and saves nothing', async () => {
    const viewer = fakeViewer(PAGE, true);
    const controller = await controllerOf(viewer);
    await controller.setPanelState('minimap');
    expect(viewer.state.text).toContain(
      '<!-- marks:settings panel=minimap -->'
    );
    expect(fetchMock).not.toHaveBeenCalled();
    expect(viewer.context.save).not.toHaveBeenCalled();
  });

  it('ACC-STORE-34 writes a clean document through the route and records the revision', async () => {
    const viewer = fakeViewer(PAGE);
    const model = { path: 'page.html', hash: 'h2', last_modified: 't2' };
    fetchMock.mockResolvedValueOnce(answer(200, model));
    const controller = await controllerOf(viewer);
    await controller.setPanelState('minimap');

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [endPoint, , init] = fetchMock.mock.calls[0];
    expect(endPoint).toBe('write');
    const body = JSON.parse(init!.body as string);
    expect(body.path).toBe('page.html');
    expect(body.expected).toBe('h1');
    // ACC-STORE-73: the edits and not the text, which the server makes in the file.
    expect(Object.keys(body).sort()).toEqual(['edits', 'expected', 'path']);
    expect(applyEdits(PAGE, body.edits)).toBe(viewer.state.text);
    expect(viewer.context._updateContentsModel).toHaveBeenCalledWith(model);
    expect(viewer.context.model.dirty).toBe(false);
    expect(viewer.context.save).not.toHaveBeenCalled();
  });

  it('ACC-STORE-34 writes again after the route refuses a file that moved', async () => {
    const viewer = fakeViewer(PAGE);
    fetchMock
      .mockResolvedValueOnce(answer(409, { hash: 'h9' }))
      .mockResolvedValueOnce(answer(200, { hash: 'h2' }));
    const controller = await controllerOf(viewer);
    await controller.setPanelState('expanded');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(viewer.state.text.match(/marks:settings/g)).toHaveLength(1);
  });

  it('DEF-STORE-65 writes nothing and rejects nothing where the server does not answer', async () => {
    const viewer = fakeViewer(PAGE);
    fetchMock.mockRejectedValueOnce(new Error('Failed to fetch'));
    const error = jest.spyOn(console, 'error').mockImplementation();
    const controller = await controllerOf(viewer);
    await expect(controller.markDocument()).resolves.toBeNull();
    expect(error).toHaveBeenCalled();
    error.mockRestore();
    expect(viewer.state.text).toBe(PAGE);
    expect(viewer.context.save).not.toHaveBeenCalled();
  });

  it('saves through the context where the server extension is absent', async () => {
    const viewer = fakeViewer(PAGE);
    fetchMock.mockResolvedValueOnce(answer(404, '<html>not found</html>'));
    const controller = await controllerOf(viewer);
    await controller.setPanelState('minimap');
    expect(viewer.context.save).toHaveBeenCalledTimes(1);
    expect(viewer.state.text).toContain('panel=minimap');
  });

  it('ACC-VIEW-85 writes the signature the route gives when the reader trusts, and takes it out when they distrust', async () => {
    const trust = 'b'.repeat(64);
    const viewer = fakeViewer(PAGE);
    fetchMock.mockResolvedValue(answer(404, '<html>not found</html>'));
    signatureMock.mockResolvedValue(trust);
    const controller = await controllerOf(viewer);
    viewer.trusted = true;
    await controller.setTrust(true);
    expect(signatureMock).toHaveBeenCalledWith({}, 'page.html');
    expect(viewer.state.text).toContain(`trust=${trust} -->`);
    viewer.trusted = false;
    await controller.setTrust(false);
    expect(viewer.state.text).toBe(PAGE);
  });

  it('ACC-VIEW-90 marks the page remembered after the signature write and forgotten after its removal', async () => {
    const trust = 'b'.repeat(64);
    const viewer = fakeViewer(PAGE);
    fetchMock.mockResolvedValue(answer(404, '<html>not found</html>'));
    signatureMock.mockResolvedValue(trust);
    const controller = await controllerOf(viewer);
    viewer.trusted = true;
    await controller.setTrust(true);
    expect(viewer.setRemembered).toHaveBeenCalledWith(true, trust);
    viewer.trusted = false;
    await controller.setTrust(false);
    expect(viewer.setRemembered).toHaveBeenLastCalledWith(false, null);
    expect(viewer.state.text).toBe(PAGE);
  });

  it('ACC-VIEW-90 leaves the remembered state alone when only the panel state is written', async () => {
    const viewer = fakeViewer(PAGE);
    fetchMock.mockResolvedValue(answer(404, '<html>not found</html>'));
    const controller = await controllerOf(viewer);
    await controller.setPanelState('minimap');
    expect(viewer.setRemembered).not.toHaveBeenCalled();
  });

  it('DEF-STORE-38 writes the panel state with the signature only where the reader chose one', async () => {
    const trust = 'f'.repeat(64);
    const viewer = fakeViewer(PAGE);
    fetchMock.mockResolvedValue(answer(404, '<html>not found</html>'));
    signatureMock.mockResolvedValue(trust);
    const controller = await controllerOf(viewer);
    viewer.trusted = true;
    await controller.setTrust(true);
    expect(viewer.state.text).toContain(
      `<!-- marks:settings trust=${trust} -->`
    );
    await controller.setPanelState('minimap');
    expect(viewer.state.text).toContain(
      `<!-- marks:settings panel=minimap trust=${trust} -->`
    );
    viewer.trusted = false;
    await controller.setTrust(false);
    expect(viewer.state.text).toContain(
      '<!-- marks:settings panel=minimap -->'
    );
  });

  it('DEF-VIEW-34 drops a signature that arrives after the reader distrusted the page', async () => {
    const viewer = fakeViewer(PAGE);
    fetchMock.mockResolvedValue(answer(404, '<html>not found</html>'));
    let answerSignature: (value: string | null) => void = () => undefined;
    signatureMock.mockReturnValue(
      new Promise(resolve => (answerSignature = resolve))
    );
    const controller = await controllerOf(viewer);
    viewer.trusted = true;
    const trusting = controller.setTrust(true);
    viewer.trusted = false;
    await controller.setTrust(false);
    answerSignature('c'.repeat(64));
    await trusting;
    expect(viewer.state.text).not.toContain('trust=');
    expect(viewer.setRemembered).not.toHaveBeenCalled();
  });

  it('DEF-VIEW-35 writes nothing into a file the lab cannot write', async () => {
    const viewer = fakeViewer(PAGE);
    viewer.context.contentsModel.writable = false;
    signatureMock.mockResolvedValue('d'.repeat(64));
    const controller = await controllerOf(viewer);
    viewer.trusted = true;
    await controller.setTrust(true);
    expect(viewer.state.text).toBe(PAGE);
    expect(signatureMock).not.toHaveBeenCalled();
    expect(viewer.context.save).not.toHaveBeenCalled();
    expect(viewer.setRemembered).not.toHaveBeenCalled();
  });

  it('DEF-STORE-67 writes no mark and no panel state into a file the lab cannot write', async () => {
    const viewer = fakeViewer(PAGE);
    viewer.context.contentsModel.writable = false;
    const controller = await controllerOf(viewer);
    await expect(controller.markDocument()).resolves.toBeNull();
    await controller.setPanelState('minimap');
    // The panel follows for the session; the file and the document do not.
    expect(controller.panelState).toBe('minimap');
    expect(viewer.state.text).toBe(PAGE);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(viewer.context.save).not.toHaveBeenCalled();
  });

  it('ACC-VIEW-85 writes nothing where the route gives no signature', async () => {
    const viewer = fakeViewer(PAGE);
    signatureMock.mockResolvedValue(null);
    const controller = await controllerOf(viewer);
    viewer.trusted = true;
    await controller.setTrust(true);
    expect(viewer.state.text).toBe(PAGE);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('ACC-PANEL-51 signs a note with the handle and a UTC stamp', async () => {
    const id = '1b4e28ba-2fa1-41d2-883f-0016d3cca427';
    const text = PAGE.replace(
      'world',
      `<!-- mark:${id} note colour=yellow -->world<!-- /mark:${id} -->`
    );
    const viewer = fakeViewer(text, true);
    const controller = await controllerOf(viewer);
    expect(await controller.addNote(id, 'Say which world.')).toBe(true);
    expect(viewer.state.text).toMatch(
      new RegExp(
        `<!-- mark:${id} note colour=yellow\\n@kj \\d{4}-\\d\\d-\\d\\dT\\d\\d:\\d\\d:\\d\\dZ: Say which world\\.\\n-->world`
      )
    );
  });
});

describe('hiding every mark', () => {
  it('ACC-MARK-120-TOGGLE paints no mark range while hidden and paints it again when shown', async () => {
    const id = '1b4e28ba-2fa1-41d2-883f-0016d3cca427';
    const source = PAGE.replace(
      'world',
      `<!-- mark:${id} note colour=yellow -->world<!-- /mark:${id} -->`
    );
    const viewer = fakeViewer(source);
    const analysis = analyse(source, {
      scripting: false,
      base: null,
      extra: ''
    });
    const pageDocument = new DOMParser().parseFromString(
      analysis.page,
      'text/html'
    );
    // jsdom has no layout: the list only reads a range's top to place it.
    Object.getPrototypeOf(pageDocument.createRange()).getBoundingClientRect =
      () => ({ top: 0 }) as DOMRect;
    viewer.page = {
      window: { getSelection: () => null },
      document: pageDocument,
      analysis
    };
    viewer.showsSameText = () => true;
    const controller = await controllerOf(viewer);
    const paintedNow = (): Map<string, Range[]> => {
      const calls = (paint as jest.Mock).mock.calls;
      return calls[calls.length - 1][1];
    };
    expect(controller.visible).toBe(true);
    expect(paintedNow().get('jp-ahv-yellow')).toHaveLength(1);

    const changed = jest.fn();
    controller.changed.connect(changed);
    controller.visible = false;
    expect(controller.visible).toBe(false);
    expect(changed).toHaveBeenCalledTimes(1);
    expect(paintedNow().size).toBe(0);

    controller.visible = true;
    expect(changed).toHaveBeenCalledTimes(2);
    expect(paintedNow().get('jp-ahv-yellow')).toHaveLength(1);
  });
});

describe('matching the page while a change is applied in place', () => {
  afterEach(() => jest.useRealTimers());

  it('ACC-HILITE-117 matches the page once when the change settles, and not while it animates', async () => {
    jest.useFakeTimers();
    const viewer = fakeViewer(PAGE);
    const controller = await controllerOf(viewer);
    let matched = 0;
    controller.changed.connect(() => matched++);
    viewer.animating = true;
    viewer.context.model.sharedModel.updateSource(0, 0, '\n');
    jest.advanceTimersByTime(1000);
    expect(matched).toBe(0);
    viewer.animating = false;
    viewer.changeSettled.emit();
    jest.advanceTimersByTime(0);
    expect(matched).toBe(1);
    jest.advanceTimersByTime(1000);
    expect(matched).toBe(1);
  });
});

describe('carrying a selected span across a change loaded from disk', () => {
  const before = '<p>Mark this passage.</p><p>Old tail.</p>';
  const span = { start: 3, end: 20 };

  it('ACC-STORE-34 leaves a span before the change where it is', () => {
    const after = '<p>Mark this passage.</p><p>New and longer tail.</p>';
    expect(carrySpan(before, after, span)).toEqual(span);
  });

  it('ACC-STORE-34 shifts a span after the change', () => {
    const after = '<h1>Added</h1>' + before;
    const carried = carrySpan(before, after, span)!;
    expect(after.slice(carried.start, carried.end)).toBe('Mark this passage');
  });

  it('gives up on a span the change reached', () => {
    const after = before.replace('this passage', 'that passage');
    expect(carrySpan(before, after, span)).toBeNull();
  });
});

describe('revealing a passage its page hides', () => {
  const id = '1b4e28ba-2fa1-41d2-883f-0016d3cca427';

  /** The page of a source, with a stand-in window that records the ask. */
  function pageViewer(source: string): any {
    const viewer = fakeViewer(source);
    const analysis = analyse(source, {
      scripting: false,
      base: null,
      extra: ''
    });
    const pageDocument = new DOMParser().parseFromString(
      analysis.page,
      'text/html'
    );
    // jsdom has no layout: reveal only reads a range's box.
    Object.getPrototypeOf(pageDocument.createRange()).getBoundingClientRect =
      () => ({ top: 300, height: 20, bottom: 320 }) as DOMRect;
    const dispatched: CustomEvent[] = [];
    viewer.page = {
      window: {
        getSelection: () => null,
        getComputedStyle: (element: HTMLElement) => ({
          display: element.style.display || 'block',
          visibility: element.style.visibility || 'visible'
        }),
        CustomEvent: window.CustomEvent,
        dispatchEvent: (event: Event) => {
          dispatched.push(event as CustomEvent);
          return true;
        },
        scrollBy: jest.fn(),
        scrollY: 0,
        innerHeight: 600
      },
      document: pageDocument,
      analysis
    };
    viewer.showsSameText = () => true;
    viewer.dispatched = dispatched;
    return viewer;
  }

  const source = (body: string): string => `<!DOCTYPE html>\n${body}\n`;
  const marked = (): string =>
    `<p><!-- mark:${id} note colour=yellow -->world<!-- /mark:${id} --></p>`;

  it('ACC-PANEL-127-REVEAL-EVENT reports the passage hidden under display:none or visibility:hidden and not otherwise', () => {
    const cases: [string, boolean][] = [
      [`<div style="display: none">${marked()}</div>`, true],
      [`<div style="visibility: hidden">${marked()}</div>`, true],
      [`<div>${marked()}</div>`, false]
    ];
    for (const [body, hidden] of cases) {
      const viewer = pageViewer(source(body));
      const range = (viewer.page.document as Document).createRange();
      range.selectNodeContents(
        (viewer.page.document as Document).querySelector('p')!.firstChild!
      );
      expect(passageHidden(viewer.page.window, range)).toBe(hidden);
    }
  });

  it('ACC-PANEL-127-REVEAL-EVENT dispatches the event for a hidden passage and not for a visible one', async () => {
    const hidden = pageViewer(
      source(`<div style="display: none">${marked()}</div>`)
    );
    const hiddenController = await controllerOf(hidden);
    hiddenController.reveal(id);
    expect(hidden.dispatched).toHaveLength(1);
    const event = hidden.dispatched[0] as CustomEvent;
    expect(event.type).toBe(REVEAL_EVENT);
    expect(event.bubbles).toBe(true);
    expect(event.cancelable).toBe(true);
    const detail = event.detail as { element: Element; range: Range };
    expect(detail.element).toBe(hidden.page.document.querySelector('p'));
    expect(detail.range.toString()).toBe('world');
    expect(hidden.page.window.scrollBy).toHaveBeenCalledTimes(1);
    hiddenController.dispose();

    const shown = pageViewer(source(`<div>${marked()}</div>`));
    const shownController = await controllerOf(shown);
    shownController.reveal(id);
    expect(shown.dispatched).toHaveLength(0);
    expect(shown.page.window.scrollBy).toHaveBeenCalledTimes(1);
    shownController.dispose();
  });
});
