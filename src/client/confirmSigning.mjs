import { createHash } from 'node:crypto';
import { createInterface } from 'node:readline/promises';

/** The view is escaped JSON: untrusted body strings cannot redraw the terminal. */
/** @param {string} base @param {string | undefined} body */
export function signingView(base, body) {
  const view = JSON.stringify(body === undefined ? null : JSON.parse(body), null, 2).replace(/[\u007f-\uffff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
  const code = createHash('sha256').update(JSON.stringify([base, view])).digest('hex').slice(0, 8);
  return { view, code };
}

/** @param {string} base @param {string | undefined} body @param {boolean} hardware */
export async function confirmSigning(base, body, hardware, input = process.stdin, output = process.stderr) {
  const { view, code } = signingView(base, body);
  if (hardware && (!input.isTTY || !output.isTTY)) throw new Error('hardware signing confirmation requires a local terminal');
  output.write(`${base}\nRequest body:\n${view}\n`);
  if (!hardware) return;
  const rl = createInterface({ input, output });
  try {
    const answer = await rl.question(`Type ${code} to sign: `, { signal: AbortSignal.timeout(120_000) });
    if (answer.trim() !== code) throw new Error('hardware signing was not confirmed');
  } finally {
    rl.close();
  }
}
