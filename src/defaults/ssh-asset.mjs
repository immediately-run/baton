// The wrapper and portable course bundle are built independently. Share the installed
// fallback path within the Node process, without exporting it to agents or Git's environment.
export const runtimeSshAsset = Symbol.for('baton.runtime.batch-ssh');
