import { m4Multiply } from "./index";

@inline function sample(values: usize, index: i32): f64 {
    return <f64>load<f32>(values + <usize>(index * 4));
}

const QUATERNION_IDENTICAL: i32 = 1;
const QUATERNION_NORMALIZE: i32 = 2;
const QUATERNION_NEGATE: i32 = 4;
const QUATERNION_SLERP: i32 = 8;

function sampleQuaternion(track: usize, result: usize, values: usize, a: i32, b: i32, t: f64, cachedInterval: bool): void {
    let x = sample(values, a), y = sample(values, a + 1), z = sample(values, a + 2), w = sample(values, a + 3);
    let bx = sample(values, b), by = sample(values, b + 1), bz = sample(values, b + 2), bw = sample(values, b + 3);
    let mode = cachedInterval ? load<i32>(track, 20) : 0;
    if (mode == 0) {
        if (x == bx && y == by && z == bz && w == bw) mode = QUATERNION_IDENTICAL;
        else {
            let dot = x * bx + y * by + z * bz + w * bw;
            if (dot < 0) {
                mode = QUATERNION_NEGATE;
                dot = -dot;
            }
            if (dot >= 0.9995) mode |= QUATERNION_NORMALIZE;
            else {
                mode |= QUATERNION_SLERP;
                const theta = Math.acos(dot);
                store<f64>(track, theta, 24);
                store<f64>(track, Math.sin(theta), 32);
            }
        }
        store<i32>(track, mode, 20);
    }

    if (mode != QUATERNION_IDENTICAL) {
        if (mode & QUATERNION_NEGATE) { bx = -bx; by = -by; bz = -bz; bw = -bw; }
        let s = 1 - t;
        if (mode & QUATERNION_SLERP) {
            const theta = load<f64>(track, 24), sin = load<f64>(track, 32);
            s = Math.sin(s * theta) / sin;
            t = Math.sin(t * theta) / sin;
        }

        x = x * s + bx * t; y = y * s + by * t; z = z * s + bz * t; w = w * s + bw * t;
        if (mode & QUATERNION_NORMALIZE) {
            const f = 1 / Math.sqrt(x * x + y * y + z * z + w * w);
            x *= f; y *= f; z *= f; w *= f;
        }
    }

    store<f64>(result, x, 0); store<f64>(result, y, 8); store<f64>(result, z, 16); store<f64>(result, w, 24);
}

export function samplePawnPose(tracks: usize, indices: usize, result: usize, count: i32, time: f64, trackCount: i32): bool {
    for (let i = 0; i < count; i++) {
        const index = load<u32>(indices + <usize>(i * 4));
        if (index >= <u32>trackCount) return false;
        const track = tracks + <usize>(index * 40), output = result + <usize>(index * 32);
        const times = <usize>load<u32>(track, 0), values = <usize>load<u32>(track, 4);
        const last = load<i32>(track, 8) - 1, mode = load<i32>(track, 12);
        const stride = mode < 0 ? 4 : mode;
        const previous = load<i32>(track, 16);
        let b = previous;

        if (time < sample(times, 0) || time >= sample(times, last)) {
            const offset = time < sample(times, 0) ? 0 : last * stride;
            for (let j = 0; j < stride; j++) store<f64>(output + <usize>(j * 8), sample(values, offset + j));
            continue;
        }

        if (time >= sample(times, b)) {
            b++;
            if (time >= sample(times, b)) {
                let left = b + 1, right = last;
                while (left < right) {
                    const mid = (left + right) >>> 1;
                    if (time >= sample(times, mid)) left = mid + 1;
                    else right = mid;
                }
                b = left;
            }
        } else if (time < sample(times, b - 1)) {
            b--;
            if (time < sample(times, b - 1)) {
                let left = 1, right = b - 1;
                while (left < right) {
                    const mid = (left + right) >>> 1;
                    if (time >= sample(times, mid)) left = mid + 1;
                    else right = mid;
                }
                b = left;
            }
        }
        store<i32>(track, b, 16);

        const t0 = sample(times, b - 1), t1 = sample(times, b);
        const t = (time - t0) / (t1 - t0), s = 1 - t;
        const end = b * stride, start = end - stride;

        if (mode < 0) sampleQuaternion(track, output, values, start, end, t, b == previous);
        else
            for (let j = 0; j < stride; j++)
                store<f64>(output + <usize>(j * 8), sample(values, start + j) * s + sample(values, end + j) * t);
    }
    return true;
}

@inline function composePoseMatrix(matrix: usize, pose: usize): void {
    const x = load<f64>(pose, 24), y = load<f64>(pose, 32), z = load<f64>(pose, 40), w = load<f64>(pose, 48);
    const sx = load<f64>(pose, 56), sy = load<f64>(pose, 64), sz = load<f64>(pose, 72);
    const x2 = x + x, y2 = y + y, z2 = z + z;
    const xx = x * x2, xy = x * y2, xz = x * z2;
    const yy = y * y2, yz = y * z2, zz = z * z2;
    const wx = w * x2, wy = w * y2, wz = w * z2;

    store<f64>(matrix, (1 - (yy + zz)) * sx, 0);
    store<f64>(matrix, (xy + wz) * sx, 8);
    store<f64>(matrix, (xz - wy) * sx, 16);
    store<f64>(matrix, 0, 24);
    store<f64>(matrix, (xy - wz) * sy, 32);
    store<f64>(matrix, (1 - (xx + zz)) * sy, 40);
    store<f64>(matrix, (yz + wx) * sy, 48);
    store<f64>(matrix, 0, 56);
    store<f64>(matrix, (xz + wy) * sz, 64);
    store<f64>(matrix, (yz - wx) * sz, 72);
    store<f64>(matrix, (1 - (xx + yy)) * sz, 80);
    store<f64>(matrix, 0, 88);
    store<f64>(matrix, load<f64>(pose, 0), 96);
    store<f64>(matrix, load<f64>(pose, 8), 104);
    store<f64>(matrix, load<f64>(pose, 16), 112);
    store<f64>(matrix, 1, 120);
}

export function composePawnPose(bones: usize, transforms: usize, matrices: usize, scratch: usize, count: i32, readyRoot: bool): void {
    for (let i = 0; i < count; i++) {
        const bone = bones + <usize>(i * 16);
        const local = <usize>load<u32>(bone, 0), parent = <usize>load<u32>(bone, 4), inverse = <usize>load<u32>(bone, 8);
        const matrix = matrices + <usize>(load<i32>(bone, 12) * 64);
        if (!readyRoot || i != 0) composePoseMatrix(local, transforms + <usize>(i * 80));
        if (parent) m4Multiply(local, parent, local);

        m4Multiply(scratch, local, inverse);
        for (let j = 0; j < 16; j++) store<f32>(matrix + <usize>(j * 4), <f32>load<f64>(scratch + <usize>(j * 8)));
    }
}
