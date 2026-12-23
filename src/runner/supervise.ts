import { realpathSync } from 'node:fs';
import { dirname, isAbsolute, join, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseRunArgs } from './main';
import { holdHome } from './home';
import { credentialIdentity, installationRoot, openInstallation, readApprovals } from './installation';
import { bundleDigest, fenceImports, parseSource, LEG_PROCESS } from './executor';
import { launchInstallation } from './hostSupervisor.mjs';
import { runnerCachePath } from './concurrencySocket.mjs';

type Build = { target: string; tree: string; sha256: string; executor: string; argv: string[]; retained: string[] };

/** Host-only entry point. The supervisor must outlive every replaceable CLI. */
export async function superviseMain(args: string[], credentials: NodeJS.ProcessEnv): Promise<number> {
  if (process.env.BATON_PARENT || args.length !== 2 || args[0] !== '--instance')
    throw new Error('usage: baton runner supervise --instance NAME');
  const instance = args[1];
  const load = () => {
    const manifest: { initial: string; builds: Build[] } = JSON.parse(readApprovals(instance));
    const builds = new Map(manifest.builds.map((b) => [b.target, b]));
    const initial = builds.get(manifest.initial);
    if (!initial || builds.size !== manifest.builds.length) throw new Error('invalid runner approvals');
    return { initial, builds };
  };
  const { initial } = load();
  const a = parseRunArgs(initial.argv, {});
  const home = realpathSync(a.home);
  const pin = parseSource(initial.executor);
  const outside = (path: string) => isAbsolute(path) && realpathSync(path) === path &&
    !path.startsWith(home + sep) && !home.startsWith(path + sep) && path !== home;
  if (pin.kind !== 'pinned' || !outside(pin.path) || !a.courseCommit || a.importSession || Object.keys(a.locks).length ||
      !initial.argv.includes('--home') || !initial.argv.includes('--session') || !initial.argv.includes('--url'))
    throw new Error('supervision requires explicit home, session, URL, pinned course and pinned executor');
  const verifyResources = (b: Build) => outside(dirname(b.target)) && b.executor === initial.executor &&
    bundleDigest(dirname(b.target)) === b.tree && bundleDigest(pin.path) === pin.digest;
  if (!verifyResources(initial)) throw new Error('unverified runner resources');
  const binding = { home, hostname: a.hostname, origin: new URL(a.url).origin,
    credential: credentialIdentity(credentials.BATON_KEY_FILE, credentials.BATON_KEY, credentials.BATON_TOKEN) };
  const installation = openInstallation(installationRoot(process.env), instance, binding,
    { session: a.session, cache: runnerCachePath(), legacyPath: null });
  try {
    const state = installation.file.get();
    if (state.claim || state.claims?.length || state.claiming || state.kept_sessions_to_stop?.length ||
        Object.keys(state.kept_claim_ends ?? {}).length) throw new Error('drain before starting a new supervisor');
    fenceImports(pin.path);
    const adapter = await import(pathToFileURL(join(pin.path, 'executor.mjs')).href);
    if (typeof adapter.createCustodian !== 'function') throw new Error('executor requires drain');
    const custodian = await adapter.createCustodian({ log: console.log, wrapper: LEG_PROCESS, node: process.execPath });
    let exited!: (code: number | null) => void;
    const done = new Promise<number>((ok) => { exited = (code) => ok(code ?? 1); });
    const host = await launchInstallation({ installation, instance, binding, credentials, approvals: () => load().builds,
      initial: state.controller?.target ?? initial.target, custodian, verifyResources, exited, holdHome, diagnostics: a.verbose });
    const signal = (name: NodeJS.Signals) => host.signal(name);
    process.on('SIGTERM', signal);
    process.on('SIGINT', signal);
    process.on('SIGHUP', signal);
    try { return await done; }
    finally {
      process.off('SIGTERM', signal);
      process.off('SIGINT', signal);
      process.off('SIGHUP', signal);
      await host.close();
    }
  } finally { installation.close(); }
}
