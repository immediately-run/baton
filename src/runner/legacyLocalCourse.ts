import { createHash } from 'node:crypto';

// B-583 / S-BTN-430: bridge the local create-pr bundle restored by #910 until
// B-598's separate bundle refresh lands. Match the exact input at each path;
// older or locally edited launchers must not be rewritten by guessing their layout.
const restored = new Map([
  ['adjudicate.mjs', '0aa08df83343d57f94711d5ea6ca9c28ec70333e9eedaad88b60e26a347de76c'],
  ['fix.mjs', 'ad9b4d15adf446db18609a14005e5a03af56c3a4c386f731b570278330bceba5'],
  ['implement.mjs', '6332c0bf16e48db270b2c37a06d78c062b6e782e1e9c2714e1c887eafe1d40da'],
  ['merge.mjs', '273f7da304b7e6cd4386c0c5d0976bb77ccffbca4e23e1d0363b10c25a5b9fdb'],
  ['reconcile.mjs', 'e77dc63264e3dac6971c4c85bbf1f5e99d57be218eda87d6d1a401b034dff2b7'],
  ['review-resolution.mjs', '80ad1e29885c6140531711b5d7b2152e923bc67116a5eea961bb34f43ff790ea'],
  ['review.mjs', 'a57ac0122119da243f2cd3ab11a176083529d6c5cbd64b7e3c9ee7430b20bf14'],
  ['run-tests.mjs', 'c74a19c4099af46897828be96744affed45c5d8991556793b9ca0e51e8c7375e'],
]);

export function bridgeRestoredCreatePr(name: string, text: string): string | null {
  if (restored.get(name) !== createHash('sha256').update(text).digest('hex')) return null;

  // Mirror the pin-aware runtime's course reads without changing the historical
  // launcher logic, ticket snapshot, or signed agent-command settings.
  const reads = [
    ['function courseSettings(ctx, settings, course, sha3) {', `function courseSettings(ctx, settings, course, sha3) {
  if (ctx.course_sha) {
    sha3 = ctx.course_sha;
    const path = '.baton/baton.json';
    settings = hasPath(ctx.checkout, sha3, path) ? JSON.parse(show(ctx.checkout, sha3, path)) : {};
  }`],
    ['const graphSha = ctx.signed_control?.course || sha3;', 'const graphSha = ctx.course_sha ?? (ctx.signed_control?.course || sha3);'],
    ['const readSha = !spec.tests && typeof overrideSha === "string" && overrideSha !== "" ? overrideSha : sha3;',
      'const readSha = ctx.course_sha ?? (!spec.tests && typeof overrideSha === "string" && overrideSha !== "" ? overrideSha : sha3);'],
    ['const courseSha = typeof signedCourse === "string" && signedCourse !== "" ? signedCourse : sha3;',
      'const courseSha = ctx.course_sha ?? (typeof signedCourse === "string" && signedCourse !== "" ? signedCourse : sha3);'],
    ['const graphSha = ctx.replay?.against ?? sha3;', 'const graphSha = ctx.replay?.against ?? ctx.course_sha ?? sha3;'],
    ['show(ctx.checkout, sha3, `.baton/courses/${course}/course.json`, 1024 * 1024)',
      'show(ctx.checkout, ctx.course_sha ?? sha3, `.baton/courses/${course}/course.json`, 1024 * 1024)'],
  ];
  for (const [before, after] of reads) {
    if (text.split(before).length !== 2) return null;
    text = text.replace(before, () => after);
  }
  return text;
}
