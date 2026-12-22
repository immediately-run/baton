// Entry point for the host-staged controller bundle. Run only on a private
// launcher channel. No session credentials in argv, stdout or the leg env.
import { runMain } from './main';
import type { CallConnection } from './callBridge';
import type { Runner } from './runner';
type Delegated = NonNullable<NonNullable<Parameters<typeof runMain>[1]>['custody']>;
type Recovery = Omit<Delegated, 'connection' | 'generation' | 'ready'> &
  { argv: string[]; credentials: NodeJS.ProcessEnv; ids: number[] };
type Message = { kind: string; generation: number; recovery: Recovery; id: number; result: unknown; refused?: boolean };

export async function controllerMain() {
  if (!process.send || !process.connected) throw new Error('missing supervisor');
  const send = process.send.bind(process);
  const requests = new Map<number, (message: Message) => void>();
  let admit!: () => void;
  const admitted = new Promise<void>((ok) => { admit = ok; });
  let boot!: (message: Message) => void;
  const started = new Promise<Message>((ok) => { boot = ok; });
  let runner: Runner | undefined;
  let sequence = 0;
  let generation = 0;
  process.once('disconnect', () => process.exit(1));
  process.on('message', (message: Message) => {
    if (message.kind === 'recover') boot(message);
    if (message.kind === 'admit' && message.generation === generation) admit();
    if (message.kind === 'pause') send({ kind: 'paused', accepted: runner?.pauseForUpgrade() === true });
    if (message.kind === 'resume') runner?.admitAfterUpgrade();
    if (requests.has(message.id)) {
      requests.get(message.id)!(message);
      requests.delete(message.id);
    }
  });
  const request = (method: string) => (...args: unknown[]) => new Promise((ok, fail) => {
    const id = ++sequence;
    requests.set(id, (reply) => reply.refused ? fail(new Error('executor request refused')) : ok(reply.result));
    send({ kind: 'request', id, body: { method, args } });
  });
  const connection = Object.fromEntries(['allocate', 'lookup', 'dispatch', 'call', 'input', 'next', 'acknowledge', 'stop']
    .map((method) => [method, request(method)])) as unknown as CallConnection;
  connection.offer = { capability: 'live-replacement', formats: [1] };
  const message = await started;
  generation = message.generation;
  const { recovery } = message;
  const code = await runMain(recovery.argv, {
    credentials: recovery.credentials, cliFile: recovery.state.controller!.target,
    custody: { ...recovery, generation, connection, ready: async (live: Runner) => {
      runner = live;
      send({ kind: 'ready', generation, slots: recovery.ids, authenticated: true, declared: true });
      await admitted;
      send({ kind: 'admitted', generation });
    } },
  });
  process.exit(code);
}
