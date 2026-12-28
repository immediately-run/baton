// Private service protocol. The public-facing host constructs all operator text.
export function manualRefusal(reason, amount) {
  const headers = { 'Baton-Recovery-Reason': reason };
  if (reason === 'cooldown') headers['Retry-After'] = String(amount);
  if (reason === 'daily' || reason === 'rolling') headers['Baton-Recovery-Remaining'] = String(amount);
  const status = ['daily', 'rolling', 'cooldown'].includes(reason) ? 429
    : ['provider', 'disabled'].includes(reason) ? 503 : 422;
  return { status, headers };
}
