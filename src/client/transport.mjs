/** @param {string} hostname The normalized hostname of an HTTP(S) URL. */
export function loopbackHostname(hostname) {
  return hostname === 'localhost' || hostname === '[::1]' || /^127(?:\.\d+){3}$/.test(hostname)
    || /^\[::ffff:7f[\da-f]{2}:[\da-f]{1,4}\]$/.test(hostname);
}

/** R-BTN-158 (S-BTN-125): check the resolved destination, including for a signed request
 *  that also carries a reusable runner secret or registration token.
 *  @param {URL} target
 *  @param {Headers} headers
 *  @returns {boolean} Whether the caller must also prohibit redirects. */
export function checkBearerTransport(target, headers) {
  const bearer = headers.has('Authorization') || headers.has('Baton-Registration-Token') || headers.has('X-Runner-Secret');
  if (bearer && target.protocol !== 'https:' && !(target.protocol === 'http:' && loopbackHostname(target.hostname))) {
    throw new Error('Baton bearer credentials require HTTPS or loopback HTTP');
  }
  return bearer;
}
