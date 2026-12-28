/** How the sheet of options moves, and all that makes room for it: off gently, and
 *  a long way to rest. The same curve for CSS and for what is drawn. */
export const MOVE = 0.46; // s
const [X1, Y1, X2, Y2] = [0.32, 0.72, 0, 1];
export const CURVE = `cubic-bezier(${X1}, ${Y1}, ${X2}, ${Y2})`;

/** The share of the way, 0..1, after the share `x` of the time. */
export function ease(x) {
  if (x <= 0 || x >= 1) return x <= 0 ? 0 : 1;
  const at = (a, b, t) => 3 * a * t * (1 - t) ** 2 + 3 * b * t * t * (1 - t) + t ** 3;
  let [low, high] = [0, 1];
  for (let i = 0; i < 20; i++) { const t = (low + high) / 2; if (at(X1, X2, t) < x) low = t; else high = t; }
  return at(Y1, Y2, low);
}
