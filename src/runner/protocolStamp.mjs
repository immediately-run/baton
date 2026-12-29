import { closeSync, openSync, readSync } from 'node:fs';
import { readProtocolStamp, unsupportedProtocol } from '../shared/protocol.mjs';

export const HOST_HARNESS_MARKER = '// baton: host-harness@1';

const scriptHeader = (script) => {
  // Read only the first line, keeping a bound independent of the size of the bundle.
  const fd = openSync(script, 'r');
  try {
    const bytes = Buffer.alloc(8192);
    const length = readSync(fd, bytes);
    return { text: bytes.subarray(0, length).toString('utf8'), full: length === bytes.length };
  } finally {
    closeSync(fd);
  }
};

export const readScriptStamp = (script) => {
  const { text, full } = scriptHeader(script);
  const newline = text.indexOf('\n');
  const ids = readProtocolStamp(newline < 0 ? text : text.slice(0, newline));
  return ids && newline < 0 && full ? ['oversized-stamp@1'] : ids;
};

export const supportsHostHarness = (script) => {
  if (!script) return false;
  const lines = scriptHeader(script).text.split('\n', 3);
  return lines.length === 3 && lines[1] === HOST_HARNESS_MARKER;
};

export const unsupportedScript = (script, path) =>
  script == null ? undefined : unsupportedProtocol(readScriptStamp(script), path);
