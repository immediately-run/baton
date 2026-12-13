// brand.ts — Baton's mark as the browser tab's icon: the front serves it at
// `/dashboard/favicon.svg` beside the dashboard's two code assets (src/core/front.ts), and
// src/dashboard/index.html links it. A same-origin file, since the R-BTN-16 policy
// (`default-src 'self'`) refuses a `data:` icon. The sidebar draws the same mark inline
// (src/dashboard/app/Sidebar.tsx), its colours from the theme.
export const FAVICON_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512" fill="none">'
  + '<rect width="512" height="512" rx="112" fill="#cd6f49"/>'
  + '<path d="M406.688 169 A174 174 0 1 0 406.688 343" stroke="#fcf9f5" stroke-width="20" stroke-linecap="round"/>'
  + '<g transform="rotate(40 256 256)"><rect x="236" y="112" width="40" height="288" rx="20" fill="#fcf9f5"/>'
  + '<g stroke-linecap="round" stroke-linejoin="round">'
  + '<path d="M144 192 H208 M278 162 H234 Q208 162 208 188 V196 Q208 222 234 222 H278" stroke="#cd6f49" stroke-width="42"/>'
  + '<path d="M144 192 H208 M278 162 H234 Q208 162 208 188 V196 Q208 222 234 222 H278" stroke="#fcf9f5" stroke-width="24"/>'
  + '<path d="M368 320 H304 M234 290 H278 Q304 290 304 316 V324 Q304 350 278 350 H234" stroke="#cd6f49" stroke-width="42"/>'
  + '<path d="M368 320 H304 M234 290 H278 Q304 290 304 316 V324 Q304 350 278 350 H234" stroke="#fcf9f5" stroke-width="24"/>'
  + '</g></g></svg>';
