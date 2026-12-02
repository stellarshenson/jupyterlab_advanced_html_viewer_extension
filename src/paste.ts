/**
 * A paste into the comment field.
 *
 * A file or a screenshot pasted into the field is written as a clipping
 * through the advanced paste extension's write route, and the field receives
 * the absolute path the clip was written under, as a terminal receives it
 * (ACC-PANEL-126-PASTE). Text and rich HTML are left to the browser's own
 * paste, which already gives the specified result for a plain-text field.
 */

import { ServerConnection } from '@jupyterlab/services';

import { classify } from '@stellarshenson/jupyterlab-advanced-paste-content-extension/lib/content';
import { decide } from '@stellarshenson/jupyterlab-advanced-paste-content-extension/lib/decide';
import { reportFailure } from '@stellarshenson/jupyterlab-advanced-paste-content-extension/lib/failure';
import {
  MAX_PAYLOAD_BYTES,
  isWritableSize
} from '@stellarshenson/jupyterlab-advanced-paste-content-extension/lib/guards';
import { timestampName } from '@stellarshenson/jupyterlab-advanced-paste-content-extension/lib/naming';
import { writeFile } from '@stellarshenson/jupyterlab-advanced-paste-content-extension/lib/request';
import type { IWriteResult } from '@stellarshenson/jupyterlab-advanced-paste-content-extension/lib/request';

/** Writes one payload; tests pass a fake in place of the server route. */
export type PasteWriter = (
  serverSettings: ServerConnection.ISettings,
  folder: string,
  filename: string,
  contentBase64: string,
  clippings?: boolean
) => Promise<IWriteResult>;

/**
 * What a paste handler needs: the server the write is asked on, the folder a
 * clipping falls back to, and the writer, injectable for tests.
 */
export interface IPasteOptions {
  /** The folder named when the clippings folder is unavailable. */
  folder: string;
  serverSettings: ServerConnection.ISettings;
  /** Defaults to the paste extension's write route. */
  write?: PasteWriter;
}

/** One file of the paste and the name it is written under. */
interface IPayload {
  file: File;
  filename: string;
}

/** Base64 of a payload, in chunks so a large paste does not overflow. */
function toBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunk = 0x8000;
  let binary = '';
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk));
  }
  return btoa(binary);
}

/**
 * Put text at the caret and let the field's own input listener see it, so the
 * panel updates the draft and the height.
 */
function insert(textarea: HTMLTextAreaElement, text: string): void {
  // A focused field inserts through the browser, which moves the caret and
  // fires the input event itself.
  if (document.activeElement === textarea) {
    document.execCommand('insertText', false, text);
    return;
  }
  const start = textarea.selectionStart ?? textarea.value.length;
  const end = textarea.selectionEnd ?? start;
  textarea.value =
    textarea.value.slice(0, start) + text + textarea.value.slice(end);
  textarea.selectionStart = textarea.selectionEnd = start + text.length;
  textarea.dispatchEvent(new InputEvent('input', { bubbles: true }));
}

/** Write every payload and answer their absolute paths, one per line. */
async function writeAll(
  payloads: IPayload[],
  options: IPasteOptions,
  write: PasteWriter
): Promise<string> {
  const paths: string[] = [];
  for (const { file, filename } of payloads) {
    const result = await write(
      options.serverSettings,
      options.folder,
      filename,
      toBase64(await file.arrayBuffer()),
      true
    );
    paths.push(result.terminal_path ?? result.filename);
  }
  return paths.join('\n');
}

async function writeThenInsert(
  payloads: IPayload[],
  textarea: HTMLTextAreaElement,
  options: IPasteOptions,
  write: PasteWriter
): Promise<void> {
  try {
    insert(textarea, await writeAll(payloads, options, write));
  } catch (error) {
    // The browser's own paste was already cancelled, so a failure must reach
    // the reader; nothing is inserted.
    reportFailure(error);
  }
}

/**
 * Handle a paste into the comment field. Binary content is written as a
 * clipping, which is why the paste is decided on the terminal surface.
 */
export function onPaste(
  event: ClipboardEvent,
  textarea: HTMLTextAreaElement,
  options: IPasteOptions
): void {
  const data = event.clipboardData;
  if (!data) {
    return;
  }
  const content = classify(data);
  if (!content) {
    return;
  }
  const action = decide(content, 'terminal');
  const payloads: IPayload[] =
    action.kind === 'write-bitmap'
      ? [
          {
            file: action.file,
            filename: timestampName(new Date(), action.extension)
          }
        ]
      : action.kind === 'write-files'
        ? action.files.map(file => ({ file, filename: file.name }))
        : [];
  if (payloads.length === 0) {
    // Text, and HTML on a surface that renders no markdown: the browser's own
    // paste is already the specified result.
    return;
  }
  const oversized = payloads.find(({ file }) => !isWritableSize(file.size));
  if (oversized) {
    // Refused before the browser's paste is cancelled, so the fallback is the
    // behaviour the reader already knows.
    reportFailure(
      new Error(
        `${oversized.filename} is larger than the ` +
          `${Math.round(MAX_PAYLOAD_BYTES / (1024 * 1024))} MB paste limit.`
      )
    );
    return;
  }
  event.preventDefault();
  event.stopPropagation();
  void writeThenInsert(payloads, textarea, options, options.write ?? writeFile);
}
