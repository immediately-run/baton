// S-BTN-289. Upload a version without modifying routes, secrets, migrations or
// enrollment. The build runs separately, before the deployment credential exists.
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { pathToFileURL } from 'node:url';
import { observerMetadata, observerName } from './inspect.mjs';

const versionId = id => typeof id === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id);

function configuration(version) {
  const { bindings, script_runtime: runtime } = version.resources ?? {};
  if (!Array.isArray(bindings) || !runtime?.compatibility_date ||
      !bindings.some(b => b.name === 'JOURNAL' && b.type === 'durable_object_namespace' && b.class_name === 'Journal') ||
      !bindings.some(b => b.name === 'RECOVERY_REPOSITORY' && b.type === 'plain_text' && b.text === 'baton') ||
      !bindings.some(b => b.name === 'CREDITS_ONLY_CONFIRMED' && b.type === 'plain_text' && ['yes', 'no'].includes(b.text)) ||
      bindings.some(b => b.name === 'OBSERVER_MODE' && b.text === 'probe') ||
      bindings.some(b => b.name === 'OPENAI_API_KEY' && b.type !== 'secret_text')) {
    throw new Error('Expected the existing private observer outside a probe');
  }
  return { bindings: [...bindings].sort((a, b) => a.name.localeCompare(b.name)),
    compatibility_date: runtime.compatibility_date, compatibility_flags: runtime.compatibility_flags ?? [] };
}

export async function deployCode(env, send, code) {
  const observer = await observerMetadata(env, send);
  if (!observer.exists) throw new Error('Private observer is missing');
  const verify = async () => {
    if (!(await observer.verify({})).baton) throw new Error('Expected the Baton arena');
  };
  await verify();
  const api = async (path, body) => {
    const url = `https://api.cloudflare.com/client/v4/accounts/${env.CLOUDFLARE_ACCOUNT_ID}/workers/scripts/${observerName}/${path}`;
    const response = await send(url, { method: body ? 'POST' : 'GET', body, redirect: 'error',
      signal: AbortSignal.timeout(30_000), headers: { Authorization: `Bearer ${env.CLOUDFLARE_API_TOKEN}`,
        ...(typeof body === 'string' ? { 'Content-Type': 'application/json' } : {}) } });
    const data = await response.json().catch(() => null);
    if (!response.ok || !data?.success || !data.result) {
      const error = data?.errors?.[0]?.code;
      throw new Error(`Observer ${path.split('/')[0]} failed (HTTP ${response.status}, code ${Number(error) || 'unknown'})`);
    }
    return data.result;
  };
  const current = async () => {
    const versions = (await api('deployments')).deployments?.[0]?.versions;
    if (versions?.length !== 1 || versions[0].percentage !== 100 || !versionId(versions[0].version_id)) {
      throw new Error('Expected one fully deployed observer version');
    }
    return versions[0].version_id;
  };
  const before = await current();
  // Script uploads inherit from the latest upload. Do not silently inherit
  // credentials from a staged version or a version superseded by a rollback.
  if ((await api('versions')).items?.[0]?.id !== before) throw new Error('Latest upload is not the active observer');
  const config = configuration(await api(`versions/${before}`));
  const form = new FormData();
  form.set('metadata', JSON.stringify({
    main_module: 'worker.js', compatibility_date: config.compatibility_date,
    compatibility_flags: config.compatibility_flags,
    bindings: config.bindings.map(({ name }) => ({ name, type: 'inherit' })),
  }));
  form.set('worker.js', new Blob([code], { type: 'application/javascript+module' }), 'worker.js');
  const { id } = await api('versions?bindings_inherit=strict', form);
  if (!versionId(id) || id === before) throw new Error('No new version returned');
  const candidate = configuration(await api(`versions/${id}`));
  if (!isDeepStrictEqual(candidate, config)) throw new Error('Staged observer configuration differs; traffic unchanged');
  await verify();
  if (await current() !== before) throw new Error('Active observer changed while staging');
  await api('deployments', JSON.stringify({ strategy: 'percentage', versions: [{ version_id: id, percentage: 100 }] }));
  if (await current() !== id) throw new Error('Deployment did not resolve to the staged version');
  await verify();
  return id;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const id = await deployCode(process.env, fetch, readFileSync(process.argv[2]));
  console.log(`Verified private observer version ${id} with unchanged bindings and enrollment.`);
}
