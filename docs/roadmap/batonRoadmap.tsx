import * as React from 'react';
import { deferred, references, revision, sequence } from './proposals';
import { styles } from './styles';

const repo = `https://github.com/immediately-run/baton`;
const source = `${repo}/blob/${revision}`;
const views = [
  { label: 'Sequence', groups: sequence, hint: 'One proposal at a time. Open a step to see why it comes next and when to move on.' },
  { label: 'On hold', groups: deferred, hint: 'Revisit in this order only when the need arises. Move one into the sequence before starting it.' },
  { label: 'References', groups: references, hint: 'Supporting designs, feasibility findings and superseded work. These take no slot in the sequence.' },
];
const steps = sequence.flatMap(group => group.items);
const count = views.reduce((sum, view) => sum + view.groups.flatMap(g => g.items).length, 0);
const number = (n: number) => String(n).padStart(2, '0');

function MapArt() {
  return (
    <svg className="br-map" viewBox="0 0 310 210" fill="none" aria-hidden="true">
      {Array.from({ length: 28 }, (_, i) => (
        <path key={i} transform={`translate(${i * 3} ${i * 8})`}
          d="M-65 12C-18 -18 15 29 69 0S117 -80 167 -67S212 -10 266 -50S299 -103 360 -97"
          stroke="#78b8b2" strokeOpacity=".24" strokeWidth=".85"/>
      ))}
      <path d="M-12 204C13 168 75 193 75 156S5 133 36 102S132 119 165 88S142 26 205 35"
        transform="translate(24 22)" stroke="#ffac78" strokeWidth="2.6" strokeDasharray="5 6" strokeLinecap="round"/>
      {[[99,178],[60,124],[189,110]].map(([x,y]) =>
        <circle key={x} cx={x} cy={y} r="5" fill="#10363c" stroke="#ffe0bd" strokeWidth="2.5"/>)}
      <circle cx="229" cy="57" r="15" fill="#ff9564" fillOpacity=".18"/>
      <circle cx="229" cy="57" r="6" fill="#ff9564" stroke="#fff1d9" strokeWidth="2"/>
      <path d="M229 52V18" stroke="#fff1d9" strokeWidth="2" strokeLinecap="round"/>
      <path d="M230 18L261 27L230 36Z" fill="#ff9564"/>
    </svg>
  );
}

function Link({ href, children }: { href: string; children: React.ReactNode }) {
  return <a target="_blank" rel="noopener noreferrer" href={href}>{children} <span aria-hidden="true">↗</span></a>;
}

function TicketLinks({ text }: { text: string }) {
  return text.split(/\b(B-\d+)\b/).map((part, i) => i % 2
    ? <a key={i} href={`${source}/tickets/${part}.mdx`} target="_blank" rel="noopener noreferrer">{part}</a>
    : part);
}

export default function BatonRoadmap() {
  const [tab, setTab] = React.useState(0);
  const [query, setQuery] = React.useState('');
  const [open, setOpen] = React.useState(steps[0].id);
  const uid = React.useId();
  const filter = query.trim().toLowerCase();
  const groups = views.flatMap((view, index) => {
    if (!filter && index !== tab) return [];
    return view.groups.map(group => ({
      name: group.name,
      section: view.label,
      items: group.items.filter(item =>
        [item.id.replaceAll('-', ' '), ...Object.values(item)].join(' ').toLowerCase().includes(filter)),
    })).filter(group => group.items.length);
  });
  const matches = groups.reduce((sum, g) => sum + g.items.length, 0);

  return (
    <div className="baton-roadmap">
      <style>{styles}</style>
      <div className="br-banner">
        <MapArt />
        <div className="br-copy">
          <div className="br-kicker"><i /> Baton &nbsp;/&nbsp; Product roadmap</div>
          <div className="br-title">From ticket to<br/>verified delivery</div>
          <div className="br-sub">Spend fewer human minutes per change that reaches users and stays healthy.</div>
        </div>
      </div>
      <div className="br-meta">
        <span>Proposed order · 1 Jan 2027</span>
        <Link href={`${repo}/tree/${revision}/spec/proposals`}>{count} files at {revision.slice(0, 9)}</Link>
      </div>

      <div className="br-tools">
        <div role="group" aria-label="Roadmap view" className="br-switch">
          {views.map((view, i) => (
            <button type="button" key={view.label} aria-pressed={!filter && tab === i}
              onClick={() => { setTab(i); setQuery(''); }}>
              {view.label} <span>{view.groups.flatMap(g => g.items).length}</span>
            </button>
          ))}
        </div>
        <label className="br-search">
          <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <circle cx="8" cy="8" r="6"/><path d="m13 13 5 5"/>
          </svg>
          <input type="search" aria-label="Search all proposals" placeholder="Search all" value={query}
            onChange={event => setQuery(event.target.value)} />
        </label>
      </div>
      <div className="br-hint" role="status">
        {filter ? `${matches} ${matches === 1 ? 'result' : 'results'} across all views` : views[tab].hint}
        {filter && <button type="button" onClick={() => setQuery('')}>Clear search</button>}
      </div>

      {groups.map(group => (
        <section key={group.name} aria-label={group.name}>
          <div className="br-group" role="heading" aria-level={2}>
            {filter && `${group.section} / `}{group.name}
          </div>
          {group.items.map(item => {
            const index = steps.findIndex(step => step.id === item.id);
            const step = steps[index];
            const expanded = item.id === open;
            const panel = `${uid}-${item.id}`;
            if (!step) return (
              <div className="br-note" key={item.id}>
                <Link href={`${source}/spec/proposals/${item.id}.md`}>{item.title}</Link>
                <div><TicketLinks text={item.why} /></div>
              </div>
            );
            return (
              <div className="br-stop" key={item.id} data-open={expanded}>
                <button type="button" className="br-toggle" aria-expanded={expanded} aria-controls={panel}
                  onClick={event => {
                    const button = event.currentTarget;
                    setOpen(expanded ? '' : item.id);
                    // Closing a longer step above can move the selected row out of view.
                    requestAnimationFrame(() => {
                      if (button.getBoundingClientRect().top < 0) button.scrollIntoView({ block: 'start' });
                    });
                  }}>
                  <span className="br-number">{number(index + 1)}</span>
                  <span className="br-label">
                    <span className="br-name">
                      {index === 0 && <span className="br-now">Start here · </span>}
                      {item.id.replaceAll('-', ' ')}
                    </span>
                    {item.title}
                  </span>
                  <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
                    <path d="m4 7 5 5 5-5"/>
                  </svg>
                </button>
                <div className="br-panel" id={panel} hidden={!expanded}>
                  <div>{item.why}</div>
                  <div><strong>First move. </strong><TicketLinks text={step.start} /></div>
                  <div className="br-exit"><strong>Exit test</strong><TicketLinks text={step.finish} /></div>
                  <div className="br-links">
                    <Link href={`${source}/spec/proposals/${item.id}.md`}>Read proposal</Link>
                    {index === 0 && <Link href={`${source}/docs/plans/mcp-investigation.mdx`}>Investigation plan</Link>}
                  </div>
                </div>
              </div>
            );
          })}
        </section>
      ))}
    </div>
  );
}
