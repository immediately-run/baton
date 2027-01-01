// Scope the styles to the entry, whether opened in the docs wiki or on its own.
export const styles = `
.baton-roadmap {
  container: roadmap / inline-size;
  --ink: #143036;
  --soft: #51666b;
  --paper: #fff;
  --rule: #d6e2e0;
  --accent: #006a5f;
  --tint: #e7f6f1;
  --rail: 17px;
  color: var(--ink);
  background: var(--paper);
  font: 15px/1.53 system-ui, sans-serif;
  margin: 1.25rem 0 2rem;
  border-radius: 17px;
  padding-bottom: 12px;
  text-align: left;
  overflow-wrap: anywhere;
}
.baton-roadmap * { box-sizing: border-box }
.baton-roadmap section { margin: 0; padding: 0; border: 0 }
.baton-roadmap button, .baton-roadmap input {
  display: inline-flex; align-items: center; gap: 6px; cursor: pointer;
  appearance: none; font: inherit; letter-spacing: normal; text-transform: none;
  color: inherit; padding: 0; margin: 0; background: none; border: 0; box-shadow: none;
  text-align: left; min-height: 0; border-radius: 6px;
}
.baton-roadmap a { color: var(--accent); text-decoration: none; font-weight: 650 }
.baton-roadmap a:hover, .baton-roadmap .br-hint button { text-decoration: underline; text-underline-offset: 3px }
.baton-roadmap :is(a,button):focus-visible, .baton-roadmap .br-search:focus-within {
  outline: 3px solid #d9743b; outline-offset: 2px;
}
.baton-roadmap .br-banner {
  position: relative; isolation: isolate; overflow: hidden; border-radius: 16px;
  background: radial-gradient(ellipse at right top, #1d5858, transparent 70%), #102e36;
  color: #fffdf6;
}
.baton-roadmap .br-map {
  position: absolute; width: 51%; height: auto; right: -3%; top: 50%; transform: translateY(-50%);
  mask-image: linear-gradient(90deg, transparent, black 31%); z-index: -1;
}
.baton-roadmap .br-copy { padding: clamp(22px, 4.2cqi, 42px); max-width: 67% }
.baton-roadmap :is(.br-kicker,.br-group,.br-name,.br-exit strong) {
  font: 700 11px/1.45 ui-monospace, monospace; text-transform: uppercase; letter-spacing: .095em;
}
.baton-roadmap .br-kicker { color: #9ce8d3; display: flex; align-items: center; gap: 13px }
.baton-roadmap .br-kicker i {
  width: 6px; height: 17px; background: #ffac78; transform: skew(-25deg);
  border-radius: 2px; box-shadow: 8px 0 #9ce8d3; margin-right: 7px;
}
.baton-roadmap .br-title {
  font-size: clamp(31px, 6.5cqi, 58px); letter-spacing: -.05em; font-weight: 740;
  line-height: 1.06; margin: .4em 0 .32em; text-wrap: balance;
}
.baton-roadmap .br-sub { color: #d4e9e7; max-width: 39ch; font-size: clamp(14px, 2.2cqi, 17px) }
.baton-roadmap :is(.br-meta,.br-tools,.br-hint,.br-links) {
  display: flex; align-items: center; justify-content: space-between; gap: 8px 14px; flex-wrap: wrap;
}
.baton-roadmap .br-meta { color: var(--soft); font-size: 12px; padding: 11px 2px 22px }
.baton-roadmap .br-forecast {
  background: var(--tint); padding: 19px clamp(14px, 3.5cqi, 30px); border-radius: 14px;
  margin-bottom: 22px; font-size: 14px;
}
.baton-roadmap .br-forecast .br-kicker { color: var(--accent) }
.baton-roadmap .br-headline { font-size: clamp(20px, 3.5cqi, 25px); font-weight: 720; line-height: 1.2; margin: 6px 0 }
.baton-roadmap .br-chart { position: relative; margin: 40px 65px 16px 42px; font-size: 12px; font-variant-numeric: tabular-nums }
.baton-roadmap .br-marker {
  position: absolute; top: -23px; bottom: -3px; white-space: nowrap; transform: translateX(-50%);
  font-weight: 650; z-index: 1;
}
.baton-roadmap .br-marker::after {
  content: ''; position: absolute; left: 50%; top: 21px; bottom: 0; border-left: 2px dashed #d9743b;
}
.baton-roadmap .br-bar { display: grid; align-items: center; grid-template-columns: 42px 1fr 65px; margin: 7px -65px 7px -42px }
.baton-roadmap .br-bar strong { text-align: right }
.baton-roadmap .br-bar div, .baton-roadmap .br-bar i { height: 9px; border-radius: 6px; background: var(--paper); display: block }
.baton-roadmap .br-bar i { background: var(--accent); opacity: .48 }
.baton-roadmap .br-bar[data-base=true] i { opacity: 1 }
.baton-roadmap .br-forecast details { border: 0; padding: 0; margin: 0; background: none }
.baton-roadmap .br-forecast summary { cursor: pointer; color: var(--accent); font-weight: 650 }
.baton-roadmap .br-forecast details > div { margin-top: 8px }
.baton-roadmap .br-days, .baton-roadmap .br-group span {
  color: var(--accent); font: 650 12px/1.5 ui-monospace, monospace; white-space: nowrap;
  text-transform: none; letter-spacing: normal;
}
.baton-roadmap .br-group span { order: 1 }
.baton-roadmap .br-basis { padding-left: 14px; border-left: 3px solid #ed9b66; font-size: 14px }
.baton-roadmap .br-basis div { margin-top: 4px }
.baton-roadmap .br-basis div:last-child { color: var(--soft); font-size: 13px }
.baton-roadmap .br-switch { display: flex; gap: 2px; border-radius: 10px; padding: 4px; background: var(--tint) }
.baton-roadmap .br-switch button { font-size: 13px; font-weight: 650; padding: 9px 12px }
.baton-roadmap .br-switch span { font-size: 11px; opacity: .84; font-variant-numeric: tabular-nums }
.baton-roadmap .br-switch button:hover { color: var(--accent); background: var(--paper) }
.baton-roadmap .br-switch button[aria-pressed=true] { color: var(--paper); background: var(--accent) }
.baton-roadmap .br-search {
  display: flex; align-items: center; gap: 9px; color: var(--soft); font-size: 14px;
  border: 1px solid var(--rule); border-radius: 9px; padding: 0 12px; width: 170px; margin: 0;
}
.baton-roadmap .br-search input { width: 100%; min-width: 0; height: 42px; cursor: text; outline: none }
.baton-roadmap .br-search input::placeholder { color: var(--soft); opacity: 1 }
.baton-roadmap .br-hint { color: var(--soft); font-size: 13px; margin: 12px 0 }
.baton-roadmap .br-hint button { color: var(--accent); padding: 4px }
.baton-roadmap .br-group {
  display: flex; align-items: center; gap: 14px; color: var(--soft); margin: 28px 0 8px;
}
.baton-roadmap .br-group::after { content: ''; height: 1px; background: var(--rule); flex: 1 }
.baton-roadmap .br-stop { position: relative }
.baton-roadmap .br-stop:not(:last-child)::before {
  content: ''; position: absolute; top: 30px; bottom: -30px; left: var(--rail);
  border-left: 2px solid var(--rule);
}
.baton-roadmap .br-toggle {
  position: relative; display: flex; width: 100%; gap: 14px; padding: 12px 4px 12px 0;
  font-size: 17px; line-height: 1.3; font-weight: 670; letter-spacing: -.018em; scroll-margin-top: 85px;
}
.baton-roadmap .br-toggle:hover, .baton-roadmap .br-toggle[aria-expanded=true] { color: var(--accent) }
.baton-roadmap .br-number {
  flex: 0 0 36px; height: 36px; display: grid; place-items: center;
  border: 1.5px solid var(--rule); border-radius: 50%; color: var(--soft);
  background: var(--paper); font: 650 13px ui-monospace, monospace;
}
.baton-roadmap .br-toggle:hover .br-number { border-color: var(--accent) }
.baton-roadmap .br-toggle[aria-expanded=true] .br-number {
  background: var(--accent); color: var(--paper); border-color: var(--accent); box-shadow: 0 0 0 4px var(--tint);
}
.baton-roadmap .br-label { flex: 1 }
.baton-roadmap .br-name { display: block; color: var(--soft); margin-bottom: 2px; font-size: 10px }
.baton-roadmap .br-now { color: var(--accent) }
.baton-roadmap .br-toggle svg { color: var(--soft); flex-shrink: 0 }
.baton-roadmap .br-toggle[aria-expanded=true] svg { transform: rotate(180deg) }
.baton-roadmap .br-panel { padding: 0 8px 12px 50px }
.baton-roadmap .br-panel > div + div { margin-top: 12px }
.baton-roadmap .br-panel strong { color: var(--ink) }
.baton-roadmap .br-exit { background: var(--tint); padding: 14px 18px; border-radius: 10px }
.baton-roadmap .br-exit strong { display: block; color: var(--accent); margin-bottom: 5px }
.baton-roadmap .br-links { justify-content: flex-start; font-size: 14px; gap: 8px 22px }
.baton-roadmap .br-panel a, .baton-roadmap .br-note a { white-space: normal }
.baton-roadmap :is(.br-panel,.br-note) a[href*="/tickets/"] { white-space: nowrap; text-decoration: underline; text-underline-offset: 3px }
.baton-roadmap .br-note { padding: 14px 0; color: var(--soft) }
.baton-roadmap .br-note + .br-note { border-top: 1px solid var(--rule) }
.baton-roadmap .br-note div { margin: 3px 0 0 }
@container roadmap (max-width: 565px) {
  .baton-roadmap .br-copy { max-width: 85% }
  .baton-roadmap .br-map { width: 232px; right: -24px; top: 84px; mask-image: linear-gradient(90deg, transparent 38%, black 70%) }
  .baton-roadmap .br-sub { max-width: 29ch }
  .baton-roadmap .br-switch, .baton-roadmap .br-search { width: 100% }
  .baton-roadmap .br-switch button { flex: 1 1 auto; justify-content: center; font-size: 12px; padding: 11px 3px; gap: 4px }
  .baton-roadmap .br-toggle { font-size: 16px; gap: 11px }
  .baton-roadmap .br-days { font-size: 11px }
  .baton-roadmap .br-group { gap: 7px }
  .baton-roadmap .br-panel { padding: 0 0 12px 47px; font-size: 14px }
  .baton-roadmap .br-exit { padding: 12px }
}
@container roadmap (max-width: 375px) {
  .baton-roadmap .br-map { opacity: .28; right: -20px; width: 186px; top: 64px }
  .baton-roadmap .br-copy { max-width: 100%; padding: 18px }
  .baton-roadmap .br-switch span { display: none }
  .baton-roadmap .br-stop::before { display: none }
  .baton-roadmap .br-panel { padding-left: 0 }
}
@media (prefers-color-scheme: dark) {
  .baton-roadmap {
    --ink: #eaf3f3; --soft: #b6c8c9; --paper: #10232a;
    --rule: #375257; --accent: #8be4c9; --tint: #19383b;
  }
  .baton-roadmap :is(.br-meta,.br-tools,.br-hint,section,.br-forecast) { margin-inline: 14px }
}
`;
