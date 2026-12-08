/**
 * MenuPath — the way the menu's camera goes from one view to another.
 *
 * Shared by the tool that bakes the place behind the menus
 * (tools/gen_menu_scene.mjs), which keeps only what the camera can see along
 * the way, and by the menu that flies it (src/scripts/MenuScene.js): the two
 * must agree exactly, or the camera would pass places that were never kept.
 * No Three.js, no DOM.
 *
 * A pose is a pure function of `s`, how far along the way it is (0 at `from`,
 * 1 at `to`): so going back is the same flight in reverse, and a flight
 * turned round half way picks up where it is.
 *
 * - **Where**: a cubic Bézier from `from.at` to `to.at` through the path's two
 *   control points (`c1`, `c2`, world positions). Without them it is the
 *   straight line between (the old menus' way).
 * - **Which way it looks**: yaw, pitch and field of view go from one view's to
 *   the other's over the first `turn` of the way (smoothly), so the camera
 *   has turned to what it is going to see before it gets there — and then
 *   glides in on it.
 * - **When**: `ease(t)` turns the time spent (0 … 1) into `s`: slow away,
 *   slow in.
 */

const smooth = (e0, e1, x) => {
    const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
    return t * t * (3 - 2 * t);
};

/** Time spent (0 … 1) → how far along the way (0 … 1): gentle at both ends (smootherstep). */
export function ease(t) {
    t = Math.max(0, Math.min(1, t));
    return t * t * t * (t * (t * 6 - 15) + 10);
}

/**
 * The camera at `s` of the way from view `from` to view `to` (each
 * `{ at: [x, y, z], yaw, pitch, fov }`), along `path` (`{ c1, c2, turn }`,
 * every field optional). Writes into and returns `out`.
 */
export function pathPose(from, to, path, s, out = { at: [0, 0, 0], yaw: 0, pitch: 0, fov: 70 }) {
    const a = from.at, b = to.at;
    const c1 = path?.c1 ?? [0, 1, 2].map(i => a[i] + (b[i] - a[i]) / 3);
    const c2 = path?.c2 ?? [0, 1, 2].map(i => a[i] + (b[i] - a[i]) * 2 / 3);
    const u = 1 - s, w0 = u * u * u, w1 = 3 * u * u * s, w2 = 3 * u * s * s, w3 = s * s * s;
    for (let i = 0; i < 3; i++) out.at[i] = w0 * a[i] + w1 * c1[i] + w2 * c2[i] + w3 * b[i];
    const k = smooth(0, path?.turn ?? 1, s);
    // The short way round.
    let dy = to.yaw - from.yaw;
    dy -= Math.round(dy / (2 * Math.PI)) * 2 * Math.PI;
    out.yaw = from.yaw + dy * k;
    out.pitch = from.pitch + (to.pitch - from.pitch) * k;
    out.fov = from.fov + (to.fov - from.fov) * k;
    return out;
}
