import { closeSync, openSync, readSync } from 'node:fs';
import { readProtocolStamp, unsupportedProtocol } from '../shared/protocol.mjs';

export const readScriptStamp = (script) => {
  // Read only the first line, keeping a bound independent of the size of the bundle.
  const fd = openSync(script, 'r');
  try {
    const bytes = Buffer.alloc(8192);
    const length = readSync(fd, bytes);
    const first = bytes.subarray(0, length).toString('utf8');
    const newline = first.indexOf('\n');
    const ids = readProtocolStamp(newline < 0 ? first : first.slice(0, newline));
    return ids && newline < 0 && length === bytes.length ? ['oversized-stamp@1'] : ids;
  } finally {
    closeSync(fd);
  }
};

export const unsupportedScript = (script, path) =>
  script == null ? undefined : unsupportedProtocol(readScriptStamp(script), path);
