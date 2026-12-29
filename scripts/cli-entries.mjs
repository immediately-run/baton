// The checkout and published CLI expose the same command namespaces (B-280).
export const CLI_ENTRIES = {
  'baton-cli.mjs': [
    { entry: 'src/defaults/landing-preview.ts', exports: ['landingTarget', 'readLandingCoverage', 'landingForgeReads', 'landingPreview'] },
    { entry: 'src/defaults/cli.ts', exports: ['initMain', 'showCourseMain', 'parseSyncArgs', 'syncMain', 'migrateMarkersMain', 'prebuildDefaults', 'writeStandardSources', 'remoteSlug', 'verifyConfigMain'] },
    { entry: 'src/defaults/course-diff.ts', exports: ['changesBaton', 'courseDiffBlock', 'courseDiffCommit'] },
    { entry: 'src/defaults/tickets.ts', exports: ['ticketsMain'] },
    { entry: 'src/defaults/request.ts', exports: ['requestMain'] },
    { entry: 'src/defaults/homes.ts', exports: ['homeMain', 'resolveHomes'] },
  ],
  'baton-leg.mjs': [{ entry: 'src/runner/leg.ts', exports: ['legMain', 'raiseMain'] }],
  'baton-session.mjs': [{ entry: 'src/session/main.ts', exports: ['sessionMain'] }],
  'baton-run.mjs': [
    { entry: 'src/runner/supervise.ts', exports: ['superviseMain'] },
    { entry: 'src/runner/controller.ts', exports: ['controllerMain'] },
    { entry: 'src/runner/main.ts', exports: ['runMain', 'queueCommand'] },
    { entry: 'src/runner/doctor.ts', exports: ['doctorMain'] },
    { entry: 'src/runner/replay.ts', exports: ['replayMain'] },
    { entry: 'src/runner/installation.ts', exports: ['readRunnerSecret'] },
  ],
};

/** Both builds use explicit ES exports so a name absent in its source fails the build. */
export function entryExports(entries) {
  return entries.map(({ entry, exports }) => `export { ${exports.join(', ')} } from ${JSON.stringify(`./${entry}`)};`).join('\n');
}
