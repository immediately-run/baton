import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { LocalRecords, listRecordIds, readRecord } from '../../src/runner/records';

const at = 1_800_000_000_000;
const secret = 'testing-secret-not-for-disk';
const entry = { source: 'stub' as const, key: 'leg:crashed', course: 'create-pr', leg: 'implement', error: new Error(`forge ${secret} refused ticket B-123`) };

test('S-BTN-448: flushes a masked, bounded local record and keeps its text out of the report shape', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'baton-records-'));
  const root = join(tmp, 'records');
  const records = new LocalRecords(root, join(tmp, 'ring'), true, () => at);
  try {
    const pointer = records.write({ ...entry, log_tail: 'x'.repeat(256 * 1024) + secret }, [secret], new Uint8Array(32));
    expect(pointer.record_path).not.toBeNull();
    expect(statSync(pointer.record_path!).mode & 0o777).toBe(0o600);
    expect(JSON.stringify(pointer)).not.toContain('forge');
    expect(listRecordIds(root)).toEqual([pointer.id]);
    const text = readRecord(root, pointer.id)!;
    expect(text).not.toContain(secret);
    expect(JSON.parse(text)).toMatchObject({ normalised: 'forge *** refused ticket <id>', fields: { normaliser: 'n1' } });
    expect(Buffer.byteLength(JSON.parse(text).log_tail)).toBeLessThanOrEqual(64 * 1024);
    expect(readRecord(root, '../../ring')).toBeNull();
  } finally { records.close(); rmSync(tmp, { recursive: true, force: true }); }
});

test('S-BTN-448: a records write failure leaves a flushed ring slot and unhealthy status (row 1)', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'baton-records-'));
  const root = join(tmp, 'unwritable');
  const ring = join(tmp, 'ring');
  writeFileSync(root, 'not a directory');
  const records = new LocalRecords(root, ring, false, () => at);
  try {
    expect(statSync(ring).size).toBe(1024 * 1024);
    const pointer = records.write(entry, [secret]);
    expect(pointer.record_path).toBeNull();
    expect(records.health()).toMatchObject({ ok: false, last_failure_at: at, ring_lines: 1, durable: false });
    expect(readFileSync(ring).subarray(0, 512).toString()).toContain(pointer.id);
  } finally { records.close(); rmSync(tmp, { recursive: true, force: true }); }
});
