let clipT0: f64 = 0;
let clipT1: f64 = 1;

@inline function clipGridAxis(start: f64, delta: f64, min: f64, max: f64): bool {
    if (Math.abs(delta) < 1e-12) return start >= min && start <= max;

    const a = (min - start) / delta, b = (max - start) / delta;
    clipT0 = Math.max(clipT0, Math.min(a, b));
    clipT1 = Math.min(clipT1, Math.max(a, b));

    return clipT0 <= clipT1;
}

@inline function terrainSide(ax: f64, ay: f64, az: f64, bx: f64, by: f64, bz: f64, nx: f64, ny: f64, nz: f64,
    x: f64, y: f64, z: f64, extent: f64, winding: f64): bool {
    const dx = bx - ax, dy = by - ay;
    const px = x - ax, py = y - ay;

    if (extent == 0) return (dx * py - dy * px) * winding >= 0;

    const dz = bz - az, pz = z - az;
    const ex = dy * nz - dz * ny, ey = dz * nx - dx * nz, ez = dx * ny - dy * nx;

    return (ex * px + ey * py + ez * pz) * winding <= extent;
}

function terrainTriangle(vertices: usize, indices: usize, triangle: u32, sx: f64, sy: f64, sz: f64, dx: f64, dy: f64, dz: f64,
    ex: f64, ez: f64, maxTime: f64, result: usize): f64 {
    const offset = indices + triangle * 12;
    const a = vertices + load<u32>(offset) * 12, b = vertices + load<u32>(offset, 4) * 12, c = vertices + load<u32>(offset, 8) * 12;
    const ax = <f64>load<f32>(a), ay = <f64>load<f32>(a, 4), az = <f64>load<f32>(a, 8) + ez;
    const bx = <f64>load<f32>(b), by = <f64>load<f32>(b, 4), bz = <f64>load<f32>(b, 8) + ez;
    const cx = <f64>load<f32>(c), cy = <f64>load<f32>(c, 4), cz = <f64>load<f32>(c, 8) + ez;
    const ux = bx - ax, uy = by - ay, uz = bz - az;
    const vx = cx - ax, vy = cy - ay, vz = cz - az;
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const lengthSq = nx * nx + ny * ny + nz * nz;

    if (lengthSq < 1e-12) return maxTime;

    const inverseLength = 1 / Math.sqrt(lengthSq);
    nx *= inverseLength;
    ny *= inverseLength;
    nz *= inverseLength;

    const winding: f64 = nz < 0 ? -1 : 1;
    if (winding < 0) {
        nx *= -1;
        ny *= -1;
        nz *= -1;
    }

    const denominator = nx * dx + ny * dy + nz * dz;

    if (denominator >= -0.0001) return maxTime;

    const time = ((nx * ax + ny * ay + nz * az) - (nx * sx + ny * sy + nz * sz)) / denominator;

    if (time < 0 || time >= maxTime) return maxTime;

    const x = dx * time + sx, y = dy * time + sy, z = dz * time + sz;

    if (!terrainSide(ax, ay, az, bx, by, bz, nx, ny, nz, x, y, z, ex, winding)) return maxTime;
    if (!terrainSide(bx, by, bz, cx, cy, cz, nx, ny, nz, x, y, z, ex, winding)) return maxTime;
    if (!terrainSide(cx, cy, cz, ax, ay, az, nx, ny, nz, x, y, z, ex, winding)) return maxTime;

    store<f64>(result, time);
    store<f64>(result, nx, 8);
    store<f64>(result, ny, 16);
    store<f64>(result, nz, 24);

    return time;
}

export function terrainSweep(geometry: usize, result: usize, sx: f64, sy: f64, sz: f64, ex: f64, ey: f64, ez: f64,
    extentX: f64, extentY: f64, extentZ: f64, maxTime: f64): i32 {
    const gridX = load<f64>(geometry), gridY = load<f64>(geometry, 8);
    const cellSizeX = load<f64>(geometry, 16), cellSizeY = load<f64>(geometry, 24);
    const sizeX = load<u32>(geometry, 32), sizeY = load<u32>(geometry, 36);
    const vertices = load<usize>(geometry, 40), indices = load<usize>(geometry, 44);
    const offsets = load<usize>(geometry, 48), triangles = load<usize>(geometry, 52), marks = load<usize>(geometry, 56);
    const count = load<u32>(geometry, 60);
    let tag = load<u32>(geometry, 64) + 1;

    if (tag == 0) {
        for (let i: u32 = 0; i < count; i++) store<u32>(marks + i * 4, 0);
        tag = 1;
    }

    store<u32>(geometry, tag, 64);

    const startX = (sx - gridX) / cellSizeX, startY = (sy - gridY) / cellSizeY;
    const endX = (ex - gridX) / cellSizeX, endY = (ey - gridY) / cellSizeY;
    const padX = Math.ceil(extentX / cellSizeX), padY = Math.ceil(extentY / cellSizeY);
    const minCellX = Math.max(0, Math.floor(Math.min(startX, endX) - extentX / cellSizeX));
    const maxCellX = Math.min(<f64>sizeX - 1, Math.floor(Math.max(startX, endX) + extentX / cellSizeX));
    const minCellY = Math.max(0, Math.floor(Math.min(startY, endY) - extentY / cellSizeY));
    const maxCellY = Math.min(<f64>sizeY - 1, Math.floor(Math.max(startY, endY) + extentY / cellSizeY));

    if (minCellX > maxCellX || minCellY > maxCellY) return -1;

    clipT0 = 0;
    clipT1 = 1;

    const deltaX = endX - startX, deltaY = endY - startY;
    if (!clipGridAxis(startX, deltaX, minCellX - padX, maxCellX + 1 + padX)) return -1;
    if (!clipGridAxis(startY, deltaY, minCellY - padY, maxCellY + 1 + padY)) return -1;

    const fromX = startX + deltaX * clipT0, fromY = startY + deltaY * clipT0;
    const toX = startX + deltaX * clipT1, toY = startY + deltaY * clipT1;
    const stepX = Math.sign(toX - fromX), stepY = Math.sign(toY - fromY);
    const rateX = stepX != 0 ? 1 / Math.abs(toX - fromX) : Infinity;
    const rateY = stepY != 0 ? 1 / Math.abs(toY - fromY) : Infinity;
    const lastX = Math.min(maxCellX + padX, Math.floor(toX)), lastY = Math.min(maxCellY + padY, Math.floor(toY));
    const maxSteps = (maxCellX - minCellX + 2 * padX) + (maxCellY - minCellY + 2 * padY) + 8;
    const dx = ex - sx, dy = ey - sy, dz = ez - sz;

    let cellX = Math.min(maxCellX + padX, Math.floor(fromX)), cellY = Math.min(maxCellY + padY, Math.floor(fromY));
    let nextX = stepX > 0 ? (cellX + 1 - fromX) * rateX : stepX < 0 ? (fromX - cellX) * rateX : Infinity;
    let nextY = stepY > 0 ? (cellY + 1 - fromY) * rateY : stepY < 0 ? (fromY - cellY) * rateY : Infinity;
    let bestTime = maxTime, walkBestTime = Infinity;
    let item: i32 = -1;

    for (let steps: f64 = 0; steps <= maxSteps; steps++) {
        const x0 = <i32>Math.max(minCellX, cellX - padX), x1 = <i32>Math.min(maxCellX, cellX + padX);
        const y0 = <i32>Math.max(minCellY, cellY - padY), y1 = <i32>Math.min(maxCellY, cellY + padY);

        for (let y = y0; y <= y1; y++) {
            for (let x = x0; x <= x1; x++) {
                const cell = offsets + (<u32>y * sizeX + <u32>x) * 4;
                const end = load<u32>(cell, 4);

                for (let i = load<u32>(cell); i < end; i++) {
                    const triangle = load<u32>(triangles + i * 4);
                    const mark = marks + triangle * 4;

                    if (load<u32>(mark) == tag) continue;

                    store<u32>(mark, tag);

                    const time = terrainTriangle(vertices, indices, triangle, sx, sy, sz, dx, dy, dz, extentX, extentZ, bestTime, result);

                    if (time < bestTime) {
                        bestTime = time;
                        item = <i32>triangle;
                    }
                }

                walkBestTime = bestTime;
            }
        }

        if (cellX == lastX && cellY == lastY) return item;
        if (clipT0 + Math.min(nextX, nextY) * (clipT1 - clipT0) >= walkBestTime) return item;

        if (nextX <= nextY) {
            if (nextX > 1) return item;

            cellX += stepX;
            nextX += rateX;
        } else {
            if (nextY > 1) return item;

            cellY += stepY;
            nextY += rateY;
        }
    }

    return -2;
}
