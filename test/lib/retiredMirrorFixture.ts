import { rows } from '../helpers';
import { canonicalJson, sha256HexSync } from '../../src/core/policy';

// Seed historical rows that the current APIs no longer accept.
export async function seedRetiredMirrorKey(key: { fingerprint: string; publicKey: string }, at: number) {
  await rows(`INSERT INTO sync_keys (fingerprint, repository_id, role, public_key, added_by, added_at)
    VALUES (?, 'docs', 'mirror', ?, 'test', ?)`, key.fingerprint, key.publicKey, at);
  return { fingerprint: key.fingerprint, repository_id: 'docs', role: 'mirror', public_key: key.publicKey, added_by: 'test', added_at: at, revoked_at: null };
}

export async function seedRetiredMirrorBacklog() {
  await rows("UPDATE repositories SET mirror_workflow = '.github/workflows/old.yml', mirror_acked_seq = 0 WHERE id = 'docs'");
}

export async function seedRetiredMirrorPolicy() {
  const [version] = await rows<{ policy_json: string }>("SELECT policy_json FROM repository_policies WHERE repository_id = 'docs'");
  const doc = JSON.parse(version.policy_json);
  doc.refs.baton = ['mirror'];
  doc.refs.tags = Array(5).fill('human'); // The former five-entry limit allowed duplicates.
  const policyJson = canonicalJson(doc);
  const hash = sha256HexSync(policyJson);
  await rows('DROP TRIGGER repository_policies_no_update');
  await rows("UPDATE repository_policies SET policy_json = ?, hash = ? WHERE repository_id = 'docs'", policyJson, hash);
  return { policyJson, hash };
}
