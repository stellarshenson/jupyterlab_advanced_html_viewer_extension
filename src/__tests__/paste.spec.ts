import type { ServerConnection } from '@jupyterlab/services';

import { reportFailure } from '@stellarshenson/jupyterlab-advanced-paste-content-extension/lib/failure';
import type { IWriteResult } from '@stellarshenson/jupyterlab-advanced-paste-content-extension/lib/request';

import { IPasteOptions, PasteWriter, onPaste } from '../paste';

jest.mock(
  '@stellarshenson/jupyterlab-advanced-paste-content-extension/lib/failure',
  () => ({ reportFailure: jest.fn() })
);

const serverSettings = {} as ServerConnection.ISettings;

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01];

/** A file with the `arrayBuffer` jsdom's File lacks. */
function file(bytes: number[], name: string, type: string): File {
  const made = new File([new Uint8Array(bytes)], name, { type });
  Object.defineProperty(made, 'arrayBuffer', {
    value: () => Promise.resolve(new Uint8Array(bytes).buffer)
  });
  return made;
}

/** The clipboard flavours `classify` reads, and nothing else. */
function clipboard(files: File[], text = ''): DataTransfer {
  return {
    files,
    getData: (type: string) => (type === 'text/plain' ? text : '')
  } as unknown as DataTransfer;
}

/** A paste event carrying a clipboard, as jsdom builds none. */
function pasteEvent(data: DataTransfer): ClipboardEvent {
  const event = new Event('paste', {
    bubbles: true,
    cancelable: true
  }) as unknown as ClipboardEvent;
  Object.defineProperty(event, 'clipboardData', { value: data });
  return event;
}

function options(write: PasteWriter): IPasteOptions {
  return { folder: 'notebooks', serverSettings, write };
}

function field(): HTMLTextAreaElement {
  const textarea = document.createElement('textarea');
  document.body.appendChild(textarea);
  return textarea;
}

/** Let the write's promise chain run. */
const flush = (): Promise<void> =>
  new Promise(resolve => setTimeout(resolve, 0));

/** A writer answering each payload with a path under a clippings folder. */
function writerAt(folder = '/tmp/paste-files'): {
  write: PasteWriter;
  calls: string[];
} {
  const calls: string[] = [];
  const write: PasteWriter = async (
    _settings,
    _folder,
    filename,
    _content
  ): Promise<IWriteResult> => {
    calls.push(filename);
    return {
      filename,
      reused: false,
      terminal_path: `${folder}/${filename}`
    };
  };
  return { write, calls };
}

beforeEach(() => {
  (reportFailure as jest.Mock).mockClear();
});

test('a bitmap becomes a timestamped clipping whose absolute path is inserted', async () => {
  const { write, calls } = writerAt();
  const textarea = field();
  const input = jest.fn();
  textarea.addEventListener('input', input);

  const event = pasteEvent(clipboard([file(PNG, 'image.png', 'image/png')]));
  onPaste(event, textarea, options(write));

  expect(event.defaultPrevented).toBe(true);
  await flush();
  expect(textarea.value).toMatch(
    /^\/tmp\/paste-files\/paste-\d{8}-\d{6}\.png$/
  );
  expect(calls).toHaveLength(1);
  expect(input).toHaveBeenCalled();
  expect(reportFailure).not.toHaveBeenCalled();
});

test('a pasted file keeps its name', async () => {
  const write = jest.fn(writerAt().write);
  const textarea = field();

  onPaste(
    pasteEvent(clipboard([file([1, 2, 3], 'report.txt', 'text/plain')])),
    textarea,
    options(write)
  );

  await flush();
  expect(textarea.value).toBe('/tmp/paste-files/report.txt');
  expect(write).toHaveBeenCalledWith(
    serverSettings,
    'notebooks',
    'report.txt',
    expect.any(String),
    true
  );
});

test('several pasted files are joined by a newline', async () => {
  const { write } = writerAt();
  const textarea = field();

  onPaste(
    pasteEvent(
      clipboard([
        file([1], 'one.txt', 'text/plain'),
        file([2], 'two.txt', 'text/plain')
      ])
    ),
    textarea,
    options(write)
  );

  await flush();
  expect(textarea.value).toBe(
    '/tmp/paste-files/one.txt\n/tmp/paste-files/two.txt'
  );
});

test('a text-only paste is left to the browser', () => {
  const write = jest.fn(writerAt().write);
  const textarea = field();

  const event = pasteEvent(clipboard([], 'plain words'));
  onPaste(event, textarea, options(write));

  expect(event.defaultPrevented).toBe(false);
  expect(textarea.value).toBe('');
  expect(write).not.toHaveBeenCalled();
});

test('a failed write inserts nothing and reports the failure', async () => {
  const failure = new Error('the server said no');
  const write: PasteWriter = async () => {
    throw failure;
  };
  const textarea = field();
  textarea.value = 'keep me';

  const event = pasteEvent(clipboard([file(PNG, 'image.png', 'image/png')]));
  onPaste(event, textarea, options(write));

  expect(event.defaultPrevented).toBe(true);
  await flush();
  expect(textarea.value).toBe('keep me');
  expect(reportFailure).toHaveBeenCalledWith(failure);
});
