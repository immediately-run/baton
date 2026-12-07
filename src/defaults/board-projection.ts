import type { BoardProjection } from '../core/ports';
import { validate } from '../shared/schema.mjs';
import { stdSchema } from '../shared/std.mjs';
import { HOST_FLAKY_SCHEMA, type HostFlaky } from './host-flaky';

/** S-BTN-382: show recorded recoveries, not a verdict inferred from the worktree or forge. */
export const standardBoardProjection: BoardProjection = (now, outputs) => {
  const since = now - 7 * 86_400_000;
  const { rows, truncated } = outputs({ leg: 'run-tests', name: 'host-flaky', schema: HOST_FLAKY_SCHEMA, since });
  const recoveries = rows.flatMap(({ value, ...row }) => validate(value, HOST_FLAKY_SCHEMA, stdSchema).length
    ? [] : [{ ...row, value: value as HostFlaky }]);
  if (!recoveries.length) return {};
  const byFile = new Map<string, number>();
  for (const { value } of recoveries) {
    for (const file of new Set(value.files.map((entry) => entry.file))) {
      byFile.set(file, (byFile.get(file) ?? 0) + 1);
    }
  }
  const counts = Array.from(byFile, ([file, runs]) => ({ file, runs }))
    .sort((a, b) => b.runs - a.runs || a.file.localeCompare(b.file));
  return { host_flaky: { since, counts, recent: recoveries.slice(0, 20), ...(truncated ? { truncated } : {}) } };
};
