import { describe, expect, it, vi } from 'vitest';
import { pushFailure, retryPush } from '../../src/defaults/push-failure';

const { wait } = vi.hoisted(() => ({ wait: vi.fn(async (_ms: number) => {}) }));
vi.mock('node:timers/promises', () => ({ setTimeout: wait }));

const rejected = (reason: string) => ` ! [remote rejected] HEAD -> claude/B-461-work (${reason})`;
const failure = (stderr: string) => Object.assign(new Error('push failed'), { stderr });

describe('S-BTN-376: classify only known forge server failures', () => {
  it.each([
    [rejected('fatal error in commit_refs_rules'), 'error.transient'],
    [rejected('Internal Server Error'), 'error.transient'],
    [rejected('HTTP 503 Service Unavailable'), 'error.transient'],
    ['fatal: unable to access repository: The requested URL returned error: 502', 'error.transient'],
    [rejected('protected branch hook declined'), 'error.blocked'],
    ['fatal: unable to access repository: The requested URL returned error: 403', 'error.blocked'],
    ['Permission denied (publickey).', 'error.blocked'],
    [rejected('fatal error in custom_hook'), 'error.blocked'],
    [rejected('unknown reason') + '\nremote: Internal Server Error', 'error.blocked'],
  ])('%s is %s', (stderr, type) => {
    expect(pushFailure(failure(stderr))).toMatchObject({ type });
  });

  it('does not retry a refusal or retype an unknown transport failure', async () => {
    const reset = failure('connection reset by peer');
    expect(pushFailure(reset)).toBe(reset);
    const push = vi.fn(() => { throw failure(rejected('protected branch hook declined')); });
    await expect(retryPush(push)).rejects.toMatchObject({ type: 'error.blocked' });
    expect(push).toHaveBeenCalledTimes(1);
  });

  it('jitter applies to both sub-second/second waits, with no third retry', async () => {
    const sample = vi.spyOn(Math, 'random').mockReturnValue(0);
    try {
      const push = vi.fn(() => { throw failure(rejected('Internal Server Error')); });
      await expect(retryPush(push)).rejects.toMatchObject({ type: 'error.transient' });
      expect(push).toHaveBeenCalledTimes(3);
      expect(wait.mock.calls.map(([ms]) => ms)).toEqual([225, 900]);
    } finally {
      sample.mockRestore();
    }
  });
});
