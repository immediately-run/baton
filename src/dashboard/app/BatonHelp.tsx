import { Definition } from '../lib/Definition';

/** Use the active CLI vocabulary (R-BTN-127), not the proposed workflow grammar. */
export function BatonHelp() {
  return <details className="nav-disclosure">
    <summary>How Baton works</summary>
    <p>A sync reads a ticket source and reports its state. A course describes the path a ticket can take. A runner takes a claim and runs a leg; Inbox shows open issues and decisions.</p>
    <p>For example, a review leg can take <code>example:B-1</code> from the <code>pr-open</code> station to <code>reviewed</code>. Use Jump to ticket to open one ID; use the Tickets filter to narrow the current list.</p>
    <p>In the CLI, <code>baton ticket history example:B-1</code> reads its history, and <code>baton course show COURSE</code> explains the process.</p>
    {['Course', 'Station', 'Leg', 'Claim', 'Sync', 'Hold', 'Backoff'].map((term) => <Definition key={term} term={term} />)}
  </details>;
}
