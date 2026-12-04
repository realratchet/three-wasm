import { m4Multiply } from "./index";

@inline function sameMatrix(a: usize, b: usize): bool {
    if (a == b) {
        for (let i: usize = 0; i < 128; i += 8)
            if (isNaN(load<f64>(a + i))) return false;

        return true;
    }

    for (let i: usize = 0; i < 128; i += 8)
        if (load<f64>(a + i) != load<f64>(b + i)) return false;

    return true;
}

function normalMatrix(target: usize, view: usize): void {
    const n11 = load<f64>(view), n21 = load<f64>(view, 8), n31 = load<f64>(view, 16);
    const n12 = load<f64>(view, 32), n22 = load<f64>(view, 40), n32 = load<f64>(view, 48);
    const n13 = load<f64>(view, 64), n23 = load<f64>(view, 72), n33 = load<f64>(view, 80);
    const t11 = n33 * n22 - n32 * n23;
    const t12 = n32 * n13 - n33 * n12;
    const t13 = n23 * n12 - n22 * n13;
    const det = n11 * t11 + n21 * t12 + n31 * t13;

    if (det == 0) {
        memory.fill(target, 0, 72);
        return;
    }

    const inverse = 1 / det;
    store<f64>(target, t11 * inverse);
    store<f64>(target, t12 * inverse, 8);
    store<f64>(target, t13 * inverse, 16);
    store<f64>(target, (n31 * n23 - n33 * n21) * inverse, 24);
    store<f64>(target, (n33 * n11 - n31 * n13) * inverse, 32);
    store<f64>(target, (n21 * n13 - n23 * n11) * inverse, 40);
    store<f64>(target, (n32 * n21 - n31 * n22) * inverse, 48);
    store<f64>(target, (n31 * n12 - n32 * n11) * inverse, 56);
    store<f64>(target, (n22 * n11 - n21 * n12) * inverse, 64);
}

@inline function packMatrix(source: usize, target: usize, size: usize): void {
    for (let i: usize = 0; i < size; i++) store<f32>(target + i * 4, <f32>load<f64>(source + i * 8));
}

export function preparePawnMatrices(list: usize, count: i32, padded: i32, camera: usize,
    worlds: usize, views: usize, normals: usize): void {
    let previousWorld: usize = 0, previousView: usize = 0, previousNormal: usize = 0;

    for (let i = 0; i < count; i++) {
        const part = list + i * 12;
        const world = load<usize>(part), view = load<usize>(part, 4), normal = load<usize>(part, 8);

        if (i > 0 && sameMatrix(world, previousWorld)) {
            if (view != previousView) memory.copy(view, previousView, 128);
            if (normal != previousNormal) memory.copy(normal, previousNormal, 72);
        } else {
            m4Multiply(view, camera, world);
            normalMatrix(normal, view);
        }

        previousWorld = world;
        previousView = view;
        previousNormal = normal;
    }

    if (!padded) return;

    for (let i = 0; i < count; i++) {
        const part = list + i * 12;

        packMatrix(load<usize>(part), worlds + i * 64, 16);
        packMatrix(load<usize>(part, 4), views + i * 64, 16);
        packMatrix(load<usize>(part, 8), normals + i * 36, 9);
    }

    for (let i = count; i < padded; i++) {
        memory.copy(worlds + i * 64, worlds + (count - 1) * 64, 64);
        memory.copy(views + i * 64, views + (count - 1) * 64, 64);
        memory.copy(normals + i * 36, normals + (count - 1) * 36, 36);
    }
}
