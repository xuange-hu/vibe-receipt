import fs from 'node:fs';
import { StringDecoder } from 'node:string_decoder';

export const DEFAULT_CHUNK_SIZE = 1024 * 1024;
export const MAX_LINE_BYTES = 32 * 1024 * 1024;

/**
 * Read a UTF-8 text file line by line synchronously with a fixed-size buffer.
 * Memory stays bounded by the chunk size (plus the current line) instead of loading the whole
 * transcript, so multi-hundred-megabyte JSONL files can be parsed without a giant string + array.
 *
 * Lines longer than `maxLineBytes` are skipped and reported through `onOversized(lineNo)`.
 * Handles LF, CRLF, a leading BOM, a missing trailing newline and multi-byte characters split
 * across chunk boundaries.
 */
export function forEachLineSync(filePath, onLine, options = {}) {
  const chunkSize = options.chunkSize || DEFAULT_CHUNK_SIZE;
  const maxLineBytes = options.maxLineBytes || MAX_LINE_BYTES;
  const onOversized = options.onOversized || (() => {});
  const fd = fs.openSync(filePath, 'r');
  const buffer = Buffer.allocUnsafe(chunkSize);
  const decoder = new StringDecoder('utf8');
  let carry = '';
  let lineNo = 0;
  let bytes = 0;
  let skippingOversized = false;
  let firstChunk = true;
  try {
    for (;;) {
      const read = fs.readSync(fd, buffer, 0, chunkSize, null);
      if (read <= 0) break;
      bytes += read;
      let text = decoder.write(buffer.subarray(0, read));
      if (firstChunk) {
        text = text.replace(/^\uFEFF/, '');
        firstChunk = false;
      }
      carry += text;
      let start = 0;
      let nl = carry.indexOf('\n', start);
      while (nl !== -1) {
        let line = carry.slice(start, nl);
        if (line.endsWith('\r')) line = line.slice(0, -1);
        lineNo += 1;
        if (skippingOversized) {
          skippingOversized = false;
        } else {
          onLine(line, lineNo);
        }
        start = nl + 1;
        nl = carry.indexOf('\n', start);
      }
      carry = carry.slice(start);
      if (!skippingOversized && Buffer.byteLength(carry, 'utf8') > maxLineBytes) {
        // The current line is too large to keep in memory: drop it and skip until its newline.
        onOversized(lineNo + 1);
        carry = '';
        skippingOversized = true;
      }
    }
    carry += decoder.end();
    if (skippingOversized) {
      lineNo += 1;
    } else if (carry.length) {
      const line = carry.endsWith('\r') ? carry.slice(0, -1) : carry;
      lineNo += 1;
      onLine(line, lineNo);
    }
  } finally {
    try {
      fs.closeSync(fd);
    } catch {
      // ignore close errors
    }
  }
  return { lines: lineNo, bytes };
}
