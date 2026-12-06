// R-BTN-82: shape checks shared by the wire schema and runtime. Repository reach is checked separately.
export const POINTER_MAX_LENGTH = 1024;
export const HTTPS_POINTER_MAX_LENGTH = 1000;
export const POINTER_DIGEST = /^sha256:[0-9a-f]{64}$/;
export const HTTPS_POINTER = /^https:\/\/[^\s\u0000-\u001f\u007f]*$/;
export const S3_POINTER = /^s3:\/\/([a-z0-9][a-z0-9.-]{1,61}[a-z0-9])\/[^\s?#]+\?versionId=[^\s&#]+$/;

// Nonempty segments other than . and .., with the original 512-character bound on the whole path.
const gitPathSegment = String.raw`(?:\.*[A-Za-z0-9_-][A-Za-z0-9._-]*|\.\.\.\.*)`;
const gitPathPattern = String.raw`(?=[A-Za-z0-9._/-]{1,512}$)((?:${gitPathSegment}\/)*${gitPathSegment})`;
export const GIT_POINTER = new RegExp(String.raw`^git:([A-Za-z0-9._-]+\/[A-Za-z0-9._-]+)(?:@([0-9a-f]{40}):${gitPathPattern}|#blob=([0-9a-f]{40}))$`);
