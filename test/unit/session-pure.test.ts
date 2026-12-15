// B-328 (R-BTN-372, R-BTN-26): the session client's pure decisions — the forge path a remote
// names, the branch a claim continues or starts, the fence's verdict, the renewal's pace and the
// pre-push input's branches.
import { describe, it, expect } from 'vitest';
import { chooseBranch, fenceVerdict, forgePath, pushedBranch, renewEveryMs } from '../../src/session/pure';

describe('the session client\'s pure decisions', () => {
  it('reads the forge path of each remote spelling, and none of a local path', () => {
    expect(forgePath('https://github.com/acme/app.git')).toBe('acme/app');
    expect(forgePath('https://github.com/acme/app')).toBe('acme/app');
    expect(forgePath('git@github.com:acme/app.git')).toBe('acme/app');
    expect(forgePath('ssh://git@github.com/acme/app.git')).toBe('acme/app');
    expect(forgePath('/tmp/origin')).toBeNull();
  });

  it('continues the ticket\'s newest matching branch, else starts one', () => {
    expect(chooseBranch('claude/T-1-*', ['main', 'claude/T-1-a', 'claude/T-1-b', 'claude/T-10-x'])).toEqual({ branch: 'claude/T-1-b', existing: true });
    expect(chooseBranch('claude/T-1-*', ['main', 'claude/T-10-x'])).toEqual({ branch: 'claude/T-1-session', existing: false });
  });

  it('lets a push through only to a branch the person holds live', () => {
    expect(fenceVerdict('feature', { tickets: [], held_by_other: false, fence_pending: false })).toEqual({ ok: true });
    expect(fenceVerdict('claude/T-1-a', { tickets: ['docs:T-1'], held_by_other: false, fence_pending: false, held_by_you: true })).toEqual({ ok: true });
    expect(fenceVerdict('claude/T-1-a', { tickets: ['docs:T-1'], held_by_other: false, fence_pending: false, held_by_you: false }).ok).toBe(false);
    expect(fenceVerdict('claude/T-1-a', { tickets: ['docs:T-1'], held_by_other: true, fence_pending: false, held_by_you: true }).ok).toBe(false);
    expect(fenceVerdict('claude/T-1-a', { tickets: ['docs:T-1'], held_by_other: false, fence_pending: true, held_by_you: true }).ok).toBe(false);
    // An answer with no `held_by_you` (an older Baton) is no proof the branch is the person's.
    expect(fenceVerdict('claude/T-1-a', { tickets: ['docs:T-1'], held_by_other: false, fence_pending: false }).ok).toBe(false);
  });

  it('renews three times a lease, between thirty seconds and five minutes', () => {
    expect(renewEveryMs(900)).toBe(300_000);
    expect(renewEveryMs(86400)).toBe(300_000);
    expect(renewEveryMs(60)).toBe(30_000);
  });

  it('reads the branches a push updates, not its deletions or tags', () => {
    expect(pushedBranch(`refs/heads/x ${'a'.repeat(40)} refs/heads/claude/T-1-a ${'0'.repeat(40)}`)).toBe('claude/T-1-a');
    expect(pushedBranch(`(delete) ${'0'.repeat(40)} refs/heads/claude/T-1-a ${'b'.repeat(40)}`)).toBeNull();
    expect(pushedBranch(`refs/tags/v1 ${'a'.repeat(40)} refs/tags/v1 ${'0'.repeat(40)}`)).toBeNull();
    expect(pushedBranch('')).toBeNull();
  });
});
