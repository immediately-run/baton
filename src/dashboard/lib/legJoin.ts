// legJoin.ts — the dashboard's half of a leg join (B-459; BATON_SPEC §8.3 R-BTN-113): "Open leg
// page" on a running leg whose run reported a Spotter target mints a join (`leg.join`) and opens
// the leg page with it in the fragment, `#spotter-join=<jws>`. A fragment goes to no server and
// into no referrer, and the page the link names hands it to Spotter. A leg with no target, or a
// mint that is refused, opens the link as it always did: the join adds who is joining, never
// whether the page opens.
import { apiSend } from './api';
import { safeHref, type LinkContext } from './links';

/** The link with the join in its fragment — `spotter-join=<jws>` as the fragment, or after an
 *  `&` when the link already has one, so nothing the link carried is lost. */
export function withJoin(href: string, join: string): string {
  const u = new URL(href);
  const had = u.hash.replace(/^#/, '');
  u.hash = had === '' ? `spotter-join=${join}` : `${had}&spotter-join=${join}`;
  return u.toString();
}

/** The tab to open: the answered link with its join when the answer is a mint for the same link
 *  `href` names (the drawn link, already through the link rule); the drawn link alone otherwise. */
export function joinedHref(href: string, answer: unknown, ctx: LinkContext): string {
  if (typeof answer !== 'object' || answer === null) return href;
  const { url, join } = answer as { url?: unknown; join?: unknown };
  if (url !== href || safeHref(url, ctx, 'session') === null) return href;
  if (typeof join !== 'string' || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(join)) return href;
  return withJoin(href, join);
}

/** Open the leg page for `claim`, the drawn link `href`, with a join. The tab is opened at once,
 *  inside the click (a tab opened after an await is a pop-up a browser blocks), with no opener;
 *  it is sent to the leg page when the mint answers, and to the plain link if it is refused. */
export function openLegPage(claim: number, href: string, ctx: LinkContext): void {
  const tab = window.open('about:blank', '_blank');
  if (tab === null) {
    window.open(href, '_blank', 'noopener,noreferrer');
    return;
  }
  tab.opener = null;
  apiSend('POST', `/v1/ui/claims/${claim}/join`, {}).then(
    (r) => tab.location.replace(joinedHref(href, r.data, ctx)),
    () => tab.location.replace(href),
  );
}
