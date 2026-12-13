/** Replace C0/C1 controls, bidi controls and Unicode line separators with inert text. */
export function inert(s) {
  return s.replace(/[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/g, '?');
}
