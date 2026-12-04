@inline function value(data: usize, index: i32): f64 {
    return load<f64>(data + <usize>(index * 8));
}

@inline function transform(e: usize, column: i32, x: f64, y: f64, z: f64): f64 {
    return value(e, column) * x + value(e, column + 4) * y + value(e, column + 8) * z + value(e, column + 12);
}

@inline function scaleSquared(e: usize, offset: i32): f64 {
    const x = value(e, offset), y = value(e, offset + 1), z = value(e, offset + 2);
    return x * x + y * y + z * z;
}

export function pawnBounds(matrix: usize, parts: usize, count: i32, output: usize): void {
    const scale = Math.sqrt(Math.max(scaleSquared(matrix, 0), Math.max(scaleSquared(matrix, 4), scaleSquared(matrix, 8))));

    for (let i = 0; i < 3; i++) {
        store<f64>(output + <usize>(i * 8), Infinity);
        store<f64>(output + <usize>(i * 8 + 24), -Infinity);
        store<f64>(output + <usize>(i * 8 + 48), Infinity);
        store<f64>(output + <usize>(i * 8 + 72), -Infinity);
    }

    for (let i = 0; i < count; i++) {
        const part = parts + <usize>(i * 80);
        const xmin = value(part, 0), ymin = value(part, 1), zmin = value(part, 2);
        const xmax = value(part, 3), ymax = value(part, 4), zmax = value(part, 5);
        const hasBox = !(xmax < xmin || ymax < ymin || zmax < zmin);
        const x = value(part, 6), y = value(part, 7), z = value(part, 8);
        const radius = value(part, 9) * scale, w = 1 / transform(matrix, 3, x, y, z);

        for (let j = 0; j < 3; j++) {
            const result = output + <usize>(j * 8);
            if (hasBox) {
                const a0 = value(matrix, j), a1 = value(matrix, j + 4), a2 = value(matrix, j + 8), origin = value(matrix, j + 12);
                const x0 = a0 * xmin, x1 = a0 * xmax, y0 = a1 * ymin, y1 = a1 * ymax, z0 = a2 * zmin, z1 = a2 * zmax;
                const min = Math.min(x0, x1) + Math.min(y0, y1) + Math.min(z0, z1) + origin;
                const max = Math.max(x0, x1) + Math.max(y0, y1) + Math.max(z0, z1) + origin;
                store<f64>(result, Math.min(load<f64>(result), min));
                store<f64>(result, Math.max(load<f64>(result, 24), max), 24);
            } else {
                store<f64>(result, Math.min(load<f64>(result), value(part, j)));
                store<f64>(result, Math.max(load<f64>(result, 24), value(part, j + 3)), 24);
            }

            const center = transform(matrix, j, x, y, z) * w;
            const a = center + -radius, b = center + radius;
            store<f64>(result, Math.min(Math.min(load<f64>(result, 48), a), b), 48);
            store<f64>(result, Math.max(Math.max(load<f64>(result, 72), a), b), 72);
        }
    }

    let radius = -Infinity;
    for (let i = 0; i < 3; i++) {
        const min = value(output, 6 + i), max = value(output, 9 + i);
        store<f64>(output + <usize>(i * 8), (min + max) * 0.5, 48);
        radius = Math.max(radius, max - min);
    }
    store<f64>(output, radius * 0.5, 72);
}

@inline function rounded(value: f64): f64 { return <f64><f32>value; }

@inline function transformRounded(e: usize, column: i32, x: f64, y: f64, z: f64): f64 {
    return rounded(value(e, column)) * x + rounded(value(e, column + 4)) * y + rounded(value(e, column + 8)) * z + rounded(value(e, column + 12));
}

@inline function roundedScaleSquared(e: usize, offset: i32): f64 {
    const x = rounded(value(e, offset)), y = rounded(value(e, offset + 1)), z = rounded(value(e, offset + 2));
    return rounded(x * x + y * y + z * z);
}

export function pawnPrimitiveSphere(matrix: usize, output: usize, x: f64, y: f64, z: f64, radius: f64): void {
    const scale = Math.sqrt(Math.max(roundedScaleSquared(matrix, 0), Math.max(roundedScaleSquared(matrix, 4), roundedScaleSquared(matrix, 8))));
    const w = 1 / transformRounded(matrix, 3, x, y, z);

    store<f64>(output, rounded(transformRounded(matrix, 0, x, y, z) * w), 0);
    store<f64>(output, rounded(transformRounded(matrix, 1, x, y, z) * w), 8);
    store<f64>(output, rounded(transformRounded(matrix, 2, x, y, z) * w), 16);
    store<f64>(output, rounded(radius * scale), 24);
}
