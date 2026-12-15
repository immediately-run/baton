import { nonScheduling } from './stateVersion';
import type { Store } from './ports';

const LATE_MS = 30 * 60_000;
export class SyncWants {
  constructor(private readonly c: { store: Store; now: () => number }) {}

  /** R-BTN-94: keep the first time but advance the fence for every request, including one
   * arriving after a run took its number. Called in the transaction that causes the want. */
  request(repository: string) {
    nonScheduling(this.c.store, () => this.c.store.exec(`UPDATE repositories SET sync_wanted_at = COALESCE(sync_wanted_at, ?),
      sync_wanted_after = COALESCE((SELECT last_handed_out FROM board_head WHERE repository_id = repositories.id), 0)
      WHERE id = ? AND retired_at IS NULL
        AND (sync_wanted_at IS NULL OR sync_wanted_after IS NOT COALESCE((SELECT last_handed_out FROM board_head WHERE repository_id = repositories.id), 0))`, this.c.now(), repository));
  }

  /** A posted reading (including a legacy held post), in the transaction accepting its number. */
  posted(repository: string, observation: number, sha: string) {
    nonScheduling(this.c.store, () => {
      this.c.store.exec(`UPDATE board_head SET posted_sha = ?, last_posted_at = ? WHERE repository_id = ?`, sha, this.c.now(), repository);
      this.c.store.exec(`UPDATE repositories SET sync_wanted_at = NULL, sync_wanted_after = NULL
      WHERE id = ? AND sync_wanted_after < ?`, repository, observation);
    });
  }

  wanted(repository: string) {
    const r = this.c.store.exec<{ wanted_at: number | null; head_sha: string | null }>(
      `SELECT r.sync_wanted_at AS wanted_at, COALESCE(b.posted_sha, b.sha) AS head_sha
       FROM repositories r LEFT JOIN board_head b ON b.repository_id = r.id WHERE r.id = ?`, repository).one();
    const since = r.wanted_at;
    return { wanted: since != null, ...(since == null ? {} : { since }), head_sha: r.head_sha };
  }

  lateWants(now: number, repository?: string) {
    const late = this.c.store.exec<{ repository_id: string; wanted_at: number }>(`SELECT id AS repository_id, sync_wanted_at AS wanted_at
      FROM repositories WHERE retired_at IS NULL AND sync_wanted_at < ? ${repository === undefined ? '' : 'AND id = ?'} ORDER BY id`,
      now - LATE_MS, ...(repository === undefined ? [] : [repository])).toArray();
    return {
      sync_late: late.map((r) => ({ ...r, kind: 'baton.sync-late' })),
    };
  }
}
