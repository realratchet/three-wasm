@inline
export function sortedIndexVertexKeys(positions: usize, vertexKeys: usize, vertexCount: i32, cameraX: f32, cameraY: f32, cameraZ: f32): void {
    let vertex = 0;
    if (ASC_FEATURE_SIMD && vertexCount >= 4) {
        const cx = f32x4.splat(cameraX), cy = f32x4.splat(cameraY), cz = f32x4.splat(cameraZ), limit = f32x4.splat(2147483648), invalidKey = i32x4.splat(i32.MIN_VALUE);
        for (; vertex + 3 < vertexCount; vertex += 4) {
            const offset = positions + <usize>(vertex * 12), a = v128.load(offset), b = v128.load(offset + 16), c = v128.load(offset + 32);
            const x0 = i32x4.shuffle(a, b, 0, 3, 6, 6), y0 = i32x4.shuffle(a, b, 1, 4, 7, 7), z0 = i32x4.shuffle(a, b, 2, 5, 5, 5);
            const x = f32x4.sub(i32x4.shuffle(x0, c, 0, 1, 2, 5), cx), y = f32x4.sub(i32x4.shuffle(y0, c, 0, 1, 2, 6), cy), z = f32x4.sub(i32x4.shuffle(z0, c, 0, 1, 4, 7), cz);
            const xl = f64x2.promote_low_f32x4(x), yl = f64x2.promote_low_f32x4(y), zl = f64x2.promote_low_f32x4(z);
            const xh = f64x2.promote_low_f32x4(i32x4.shuffle(x, x, 2, 3, 2, 3)), yh = f64x2.promote_low_f32x4(i32x4.shuffle(y, y, 2, 3, 2, 3)), zh = f64x2.promote_low_f32x4(i32x4.shuffle(z, z, 2, 3, 2, 3));
            const low = f32x4.demote_f64x2_zero(f64x2.add(f64x2.add(f64x2.mul(xl, xl), f64x2.mul(yl, yl)), f64x2.mul(zl, zl)));
            const high = f32x4.demote_f64x2_zero(f64x2.add(f64x2.add(f64x2.mul(xh, xh), f64x2.mul(yh, yh)), f64x2.mul(zh, zh)));
            const distances = i32x4.shuffle(low, high, 0, 1, 4, 5), invalid = v128.or(f32x4.ge(distances, limit), f32x4.ne(distances, distances));
            v128.store(vertexKeys + <usize>(vertex << 2), v128.bitselect(invalidKey, i32x4.trunc_sat_f32x4_s(f32x4.nearest(distances)), invalid));
        }
    }
    for (; vertex < vertexCount; vertex++) {
        const position = positions + <usize>(vertex * 12), x: f32 = load<f32>(position) - cameraX, y: f32 = load<f32>(position, 4) - cameraY, z: f32 = load<f32>(position, 8) - cameraZ;
        const dx = <f64>x, dy = <f64>y, dz = <f64>z, distance = <f32>(dx * dx + dy * dy + dz * dz);
        store<i32>(vertexKeys + <usize>(vertex << 2), distance >= 2147483648 || distance != distance ? i32.MIN_VALUE : <i32>nearest(distance));
    }
}
