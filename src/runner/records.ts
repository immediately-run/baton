import { createHash, createHmac } from 'node:crypto';
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, statfsSync, unlinkSync, writeFileSync, writeSync } from 'node:fs';
import { freemem, loadavg, totalmem } from 'node:os';
import { dirname, join } from 'node:path';
import { mintRunId } from '../core/db';
import { OCCURRENCE_ID } from '../core/validate';
import { maskLegOutput, maskedOutputsJson } from './mask';

const MAX_FILE = 256 * 1024;
const MAX_TAIL = 64 * 1024;
const RING_BYTES = 1024 * 1024;
const RING_SLOT = 512;
const DAY_NAME = /^\d{4}-\d{2}-\d{2}$/;

export type RecordInput = {
  source: 'runner' | 'executor' | 'proxy' | 'stub' | 'sync';
  key: string;
  course: string;
  leg: string;
  end_reason?: string;
  error_type?: string;
  status?: number;
  error: string | Error;
  context?: { repository?: string; ticket?: string; run?: string; claim?: number; session?: string; session_url?: string };
  log_tail?: string;
  log_archive?: string;
};

/** Version n1. Normalise the masked message, not the whole diagnostic envelope. */
export function normaliseDetail(message: string): string {
  return message.replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s"'<>]+|(?:\.{0,2}\/|[A-Za-z]:\\)[^\s"'<>]+/gi, '<path>')
    .replace(/\b\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z?)?|\b\d{2}:\d{2}:\d{2}\b/g, '<time>')
    .replace(/\b(?:[a-z][a-z0-9]*-\d+|(?:r_)?[0-7][0-9A-HJKMNP-TV-Z]{25}|[a-f0-9]{7,})\b/gi, '<id>')
    .replace(/\b[A-Za-z0-9+/_-]{24,}={0,2}/g, '<encoded>')
    .replace(/\b\d+(?:\.\d+)?\b/g, '<n>').replace(/\s+/g, ' ').trim();
}

const recordPath = (root: string, at: number, id: string) => join(root, new Date(at).toISOString().slice(0, 10), `${id}.json`);

function flushFile(path: string, data: string) {
  const tmp = `${path}.tmp`;
  const fd = openSync(tmp, 'wx', 0o600);
  try {
    try { writeFileSync(fd, data); fsyncSync(fd); } finally { closeSync(fd); }
    renameSync(tmp, path);
    const dir = openSync(dirname(path), 'r');
    try { fsyncSync(dir); } finally { closeSync(dir); }
  } catch (error) {
    try { unlinkSync(tmp); } catch { /* The rename may already have succeeded. */ }
    throw error;
  }
}

/** The owner of a recorder must run outside the leg's filesystem boundary. Permission bits
 *  protect against other host users; they do not isolate children running as the same user. */
export class LocalRecords {
  private readonly fd: number;
  private lines = 0;
  private healthy = true;
  private lastFailure: number | null = null;

  constructor(private readonly root: string, ring: string, private readonly durable: boolean, private readonly now: () => number) {
    mkdirSync(dirname(ring), { recursive: true, mode: 0o700 });
    this.fd = openSync(ring, 'wx', 0o600);
    try {
      // Writing all bytes, not just extending the file, reserves the fallback's blocks.
      writeFileSync(this.fd, Buffer.alloc(RING_BYTES));
      fsyncSync(this.fd);
    } catch (error) {
      closeSync(this.fd);
      try { unlinkSync(ring); } catch { /* Preserve the allocation error. */ }
      throw error;
    }
  }

  close() { closeSync(this.fd); }

  private freeBytes(): number | null {
    try {
      const disk = statfsSync(this.root);
      return disk.bavail * disk.bsize;
    } catch { return null; }
  }

  health() {
    return { ok: this.healthy, last_failure_at: this.lastFailure, ring_lines: this.lines, free_bytes: this.freeBytes(), durable: this.durable };
  }

  write(input: RecordInput, secrets: readonly string[], tenantKey?: Uint8Array) {
    const at = this.now();
    const id = mintRunId(at).slice(2);
    const { error, context, log_tail, log_archive, ...base } = input;
    const message = error instanceof Error ? error.message : error;
    const normalised = normaliseDetail(maskLegOutput(message, secrets).slice(0, MAX_TAIL));
    const fields = { ...base, ...(tenantKey ? { normaliser: 'n1', detail_hash: createHmac('sha256', tenantKey).update(normalised).digest('hex') } : {}) };
    const key = createHash('sha256').update(JSON.stringify([base.source, base.course, base.leg, base.end_reason, base.error_type, base.key, base.status, normalised])).digest('hex');
    const path = recordPath(this.root, at, id);
    let written = false;
    try {
      mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
      const record = { id, at, fields, local_key: key, normalised, context,
        error: { class: error instanceof Error ? error.name : undefined, message, stack: error instanceof Error ? error.stack : undefined },
        log_tail: log_tail === undefined ? undefined : Buffer.from(maskLegOutput(log_tail, secrets)).subarray(-MAX_TAIL).toString(), log_archive,
        host_state: { memory_free: freemem(), memory_total: totalmem(), load: loadavg(), disk_free: this.freeBytes() } };
      const encode = () => {
        const records = maskedOutputsJson([record], secrets);
        const text = records.slice(1, -1);
        return text.startsWith('{') ? text : '';
      };
      let text = encode();
      if (Buffer.byteLength(text) > MAX_FILE) {
        record.log_tail = undefined;
        text = encode();
      }
      if (Buffer.byteLength(text) > MAX_FILE) {
        record.error.message = maskLegOutput(message, secrets).slice(0, 8_192);
        record.error.stack = undefined;
        text = encode();
      }
      if (!text || Buffer.byteLength(text) > MAX_FILE) throw new Error('record cannot be safely encoded');
      flushFile(path, text);
      written = this.healthy = true;
    } catch (failure) {
      this.healthy = false;
      this.lastFailure = at;
      // Use a fixed-width slot so a wrapped write cannot leave part of the previous entry.
      const slot = Buffer.alloc(RING_SLOT, ' ');
      const detail = failure instanceof Error ? failure.message : String(failure);
      const diagnostic = maskedOutputsJson([{ id, local_key: key, error: maskLegOutput(detail, secrets).slice(0, 64) }], secrets).slice(1, -1);
      if (Buffer.byteLength(diagnostic) < RING_SLOT) slot.write(diagnostic);
      slot[RING_SLOT - 1] = 10;
      try {
        const offset = (this.lines % (RING_BYTES / RING_SLOT)) * RING_SLOT;
        if (writeSync(this.fd, slot, 0, slot.length, offset) === slot.length) {
          fsyncSync(this.fd);
          this.lines++;
        }
      } catch { /* Even failure of the fallback must not stop the leg. Health remains false. */ }
    }
    return { id, at, fields, local_key: key, record_path: written ? path : null, durable: this.durable };
  }
}

/** No server or credentials are needed to follow an occurrence's pointer. */
export function readRecord(root: string, id: string): string | null {
  if (!OCCURRENCE_ID.test(id)) return null;
  const alphabet = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  const at = [...id.slice(0, 10)].reduce((time, digit) => time * 32 + alphabet.indexOf(digit), 0);
  const path = recordPath(root, at, id);
  return existsSync(path) ? readFileSync(path, 'utf8') : null;
}

export function listRecordIds(root: string): string[] {
  if (!existsSync(root)) return [];
  return readdirSync(root, { withFileTypes: true }).filter((day) => day.isDirectory() && DAY_NAME.test(day.name))
    .flatMap((day) => readdirSync(join(root, day.name), { withFileTypes: true })
      .filter((record) => record.isFile() && record.name.endsWith('.json') && OCCURRENCE_ID.test(record.name.slice(0, -5)))
      .map((record) => record.name.slice(0, -5))).sort().reverse();
}

export function recordsMain(argv: string[], root: string): number {
  if (argv.length === 2 && argv[0] === 'show') {
    const record = readRecord(root, argv[1]);
    if (record === null) { console.error('baton records: no such local occurrence'); return 1; }
    console.log(record);
    return 0;
  }
  if (argv.length === 1 && argv[0] === 'list') {
    for (const id of listRecordIds(root)) console.log(id);
    return 0;
  }
  console.error('usage: baton records list | show <occurrence> (set BATON_RECORDS_DIR to the host records directory)');
  return 2;
}
