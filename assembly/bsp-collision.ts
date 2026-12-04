let nodes: usize, children: usize, isCsg: usize, hullIndices: usize, hulls: usize, transform: usize;
let planeX: f64, planeY: f64, planeZ: f64, planeW: f64;
let startX: f64, startY: f64, startZ: f64, endX: f64, endY: f64, endZ: f64;
let extentX: f64, extentY: f64, extentZ: f64;
let hitX: f64, hitY: f64, hitZ: f64, hitTime: f64, hitItem: i32, hit: bool;
let clipT0: f64, clipT1: f64, clipX: f64, clipY: f64, clipZ: f64;
let edgeX: f64, edgeY: f64, edgeZ: f64, crossX: f64, crossY: f64, crossZ: f64;

@inline function dot(ax: f64, ay: f64, az: f64, bx: f64, by: f64, bz: f64): f64 {
    return ax * bx + ay * by + az * bz;
}

@inline function invLength(x: f64, y: f64, z: f64): f64 {
    const length = Math.sqrt(dot(x, y, z, x, y, z));
    return length == 0 || isNaN(length) ? 1 : 1 / length;
}

function loadPlane(x: f64, y: f64, z: f64, w: f64): void {
    if (!transform) {
        planeX = x;
        planeY = y;
        planeZ = z;
        planeW = w;
        return;
    }

    const nx = dot(load<f64>(transform, 128), load<f64>(transform, 152), load<f64>(transform, 176), x, y, z);
    const ny = dot(load<f64>(transform, 136), load<f64>(transform, 160), load<f64>(transform, 184), x, y, z);
    const nz = dot(load<f64>(transform, 144), load<f64>(transform, 168), load<f64>(transform, 192), x, y, z);
    const inverse = invLength(nx, ny, nz);

    planeX = nx * inverse;
    planeY = ny * inverse;
    planeZ = nz * inverse;

    const px = x * w, py = y * w, pz = z * w;
    const reciprocal = 1 / (dot(load<f64>(transform, 24), load<f64>(transform, 56), load<f64>(transform, 88), px, py, pz) + load<f64>(transform, 120));
    const tx = (dot(load<f64>(transform, 0), load<f64>(transform, 32), load<f64>(transform, 64), px, py, pz) + load<f64>(transform, 96)) * reciprocal;
    const ty = (dot(load<f64>(transform, 8), load<f64>(transform, 40), load<f64>(transform, 72), px, py, pz) + load<f64>(transform, 104)) * reciprocal;
    const tz = (dot(load<f64>(transform, 16), load<f64>(transform, 48), load<f64>(transform, 80), px, py, pz) + load<f64>(transform, 112)) * reciprocal;

    planeW = dot(planeX, planeY, planeZ, tx, ty, tz);
}

@inline function loadNode(iNode: i32): void {
    const p = nodes + iNode * 16;
    loadPlane(load<f32>(p), load<f32>(p, 4), load<f32>(p, 8), load<f32>(p, 12));
}

@inline function loadHullPlane(p: usize): void {
    loadPlane(load<f64>(p), load<f64>(p, 8), load<f64>(p, 16), load<f64>(p, 24));
}

@inline function child(iNode: i32, side: i32): i32 {
    return load<i32>(children + (iNode * 2 + side) * 4);
}

@inline function childOutside(iNode: i32, front: i32, outside: bool): bool {
    return front ? outside || load<u8>(isCsg + iNode) == 1 : outside && load<u8>(isCsg + iNode) == 0;
}

@inline function planeDistance(x: f64, y: f64, z: f64): f64 {
    return dot(planeX, planeY, planeZ, x, y, z) - planeW;
}

@inline function planePushOut(): f64 {
    return Math.abs(planeX * extentX * 1.1) + Math.abs(planeY * extentY * 1.1) + Math.abs(planeZ * extentZ * 1.1);
}

function lineCheck(iHit: i32, iNode: i32, ex: f64, ey: f64, ez: f64, sx: f64, sy: f64, sz: f64, outside: bool): bool {
    while (iNode != -1) {
        loadNode(iNode);

        const dist1 = planeDistance(sx, sy, sz), dist2 = planeDistance(ex, ey, ez);
        let front: i32;

        if (dist1 > -0.001 && dist2 > -0.001) front = 1;
        else if (dist1 < 0.001 && dist2 < 0.001) front = 0;
        else {
            const alpha = dist1 / (dist2 - dist1);
            const mx = sx + (sx - ex) * alpha, my = sy + (sy - ey) * alpha, mz = sz + (sz - ez) * alpha;
            const frontFirst = dist1 > 0 ? 1 : 0;

            if (!lineCheck(iHit, child(iNode, frontFirst), mx, my, mz, sx, sy, sz, childOutside(iNode, frontFirst, outside))) return false;

            front = 1 - frontFirst;
            iHit = iNode;
            sx = mx;
            sy = my;
            sz = mz;
        }

        outside = childOutside(iNode, front, outside);
        iNode = child(iNode, front);
    }

    if (!outside) {
        hitX = sx;
        hitY = sy;
        hitZ = sz;
        hitItem = iHit;
    }

    return outside;
}

@inline function boxPushOut(nx: f64, ny: f64, nz: f64): f64 {
    return Math.abs(nx * extentX) + Math.abs(ny * extentY) + Math.abs(nz * extentZ);
}

function clipPlane(nx: f64, ny: f64, nz: f64, w: f64): bool {
    const pushOut = boxPushOut(nx, ny, nz);
    const d0 = dot(nx, ny, nz, startX, startY, startZ) - w;
    const d1 = dot(nx, ny, nz, endX, endY, endZ) - w;
    let adjustedD0 = d0 - pushOut;

    if (d0 > d1 && adjustedD0 >= -pushOut && adjustedD0 < 0) adjustedD0 = 0;

    const difference = d0 - d1;
    const time = adjustedD0 / difference;

    if (difference < -0.00001) {
        if (time < clipT1) clipT1 = time;
    } else if (difference > 0.00001) {
        if (time > clipT0) {
            clipT0 = time;
            clipX = nx;
            clipY = ny;
            clipZ = nz;
        }
    } else if (d0 > pushOut && d1 > pushOut) return false;

    return clipT0 < clipT1;
}

function pointClip(nx: f64, ny: f64, nz: f64, w: f64): bool {
    const distance = boxPushOut(nx, ny, nz) - (dot(nx, ny, nz, startX, startY, startZ) - w);

    if (distance < clipT0) {
        clipT0 = distance;
        hitX = nx;
        hitY = ny;
        hitZ = nz;
    }

    return distance > 0;
}

@inline function axisFlags(x: f64, y: f64, z: f64): i32 {
    return (x < 0 ? 1 : x > 0 ? 2 : 0) | (y < 0 ? 4 : y > 0 ? 8 : 0) | (z < 0 ? 16 : z > 0 ? 32 : 0);
}

function intersectPlanes(ax: f64, ay: f64, az: f64, aw: f64, bx: f64, by: f64, bz: f64, bw: f64): bool {
    const dx = ay * bz - az * by, dy = az * bx - ax * bz, dz = ax * by - ay * bx;
    const lengthSq = dot(dx, dy, dz, dx, dy, dz);

    if (lengthSq < 1e-6) return false;

    const inverse = 1 / lengthSq;
    edgeX = ((by * dz - bz * dy) * aw + (dy * az - dz * ay) * bw) * inverse;
    edgeY = ((bz * dx - bx * dz) * aw + (dz * ax - dx * az) * bw) * inverse;
    edgeZ = ((bx * dy - by * dx) * aw + (dx * ay - dy * ax) * bw) * inverse;

    const normalInverse = invLength(dx, dy, dz);
    crossX = dx * normalInverse;
    crossY = dy * normalInverse;
    crossZ = dz * normalInverse;

    return true;
}

function clipHullEdges(planes: usize, count: u32, point: bool): bool {
    for (let i: u32 = 0; i < count; i++) {
        loadHullPlane(planes + i * 32);

        const ax = planeX, ay = planeY, az = planeZ, aw = planeW;
        const aFlags = axisFlags(ax, ay, az);

        for (let j: u32 = 0; j < i; j++) {
            loadHullPlane(planes + j * 32);

            const bx = planeX, by = planeY, bz = planeZ, bw = planeW;
            const flags = aFlags | axisFlags(bx, by, bz);
            const clipX = (flags & 3) == 3 && ay * by + az * bz > 0.001;
            const clipY = (flags & 12) == 12 && ax * bx + az * bz > 0.001;
            const clipZ = (flags & 48) == 48 && ax * bx + ay * by > 0.001;

            if (!(clipX || clipY || clipZ) || !intersectPlanes(ax, ay, az, aw, bx, by, bz, bw)) continue;
            if (clipX && !clipHullEdge(0, -crossZ, crossY, ax, ay, az, point)) return false;
            if (clipY && !clipHullEdge(crossZ, 0, -crossX, ax, ay, az, point)) return false;
            if (clipZ && !clipHullEdge(-crossY, crossX, 0, ax, ay, az, point)) return false;
        }
    }

    return true;
}

@inline function clipHullEdge(nx: f64, ny: f64, nz: f64, ax: f64, ay: f64, az: f64, point: bool): bool {
    const inverse = invLength(nx, ny, nz);

    nx *= inverse;
    ny *= inverse;
    nz *= inverse;

    if (dot(ax, ay, az, nx, ny, nz) < 0) {
        nx *= -1;
        ny *= -1;
        nz *= -1;
    }

    const w = dot(nx, ny, nz, edgeX, edgeY, edgeZ);
    return point ? pointClip(nx, ny, nz, w) : clipPlane(nx, ny, nz, w);
}

function testHull(hull: i32, point: bool): bool {
    const descriptor = hulls + hull * 12;
    const planes = load<usize>(descriptor), count = load<u32>(descriptor, 4), total = load<u32>(descriptor, 8);

    clipT0 = point ? Infinity : -1;
    clipT1 = hitTime;

    for (let i: u32 = 0; i < total; i++) {
        loadHullPlane(planes + i * 32);

        if (!(point ? pointClip(planeX, planeY, planeZ, planeW) : clipPlane(planeX, planeY, planeZ, planeW))) return false;
    }

    return clipHullEdges(planes, count, point);
}

function boxLineCheck(iParent: i32, iNode: i32, outside: bool): void {
    while (iNode != -1) {
        loadNode(iNode);

        const d0 = planeDistance(startX, startY, startZ), d1 = planeDistance(endX, endY, endZ);
        const pushOut = planePushOut();
        const useBack = d0 <= pushOut || d1 <= pushOut, useFront = d0 >= -pushOut || d1 >= -pushOut;
        const frontFirst = d0 >= d1 ? 1 : 0;
        let front = frontFirst;

        if (frontFirst ? useFront : useBack) {
            if (frontFirst ? useBack : useFront) {
                boxLineCheck(iNode, child(iNode, frontFirst), childOutside(iNode, frontFirst, outside));
                front = 1 - frontFirst;
            }
        } else if (frontFirst ? useBack : useFront) front = 1 - frontFirst;
        else return;

        iParent = iNode;
        outside = childOutside(iNode, front, outside);
        iNode = child(iNode, front);
    }

    const hull = load<i32>(hullIndices + iParent * 4);

    if (outside || hull == -1 || !testHull(hull, false)) return;
    if (!(clipT0 > -1 && clipT0 < clipT1 && clipT1 > 0)) return;

    hitTime = clipT0;
    hit = true;
    hitX = clipX;
    hitY = clipY;
    hitZ = clipZ;
}

function boxPointCheck(iParent: i32, iNode: i32, outside: bool): void {
    while (iNode != -1) {
        loadNode(iNode);

        const distance = planeDistance(startX, startY, startZ);
        const pushOut = planePushOut();
        let front = 0;

        if (distance > -pushOut) {
            if (distance > pushOut) front = 1;
            else boxPointCheck(iNode, child(iNode, 1), childOutside(iNode, 1, outside));
        } else if (distance > pushOut) return;

        iParent = iNode;
        outside = childOutside(iNode, front, outside);
        iNode = child(iNode, front);
    }

    const hull = load<i32>(hullIndices + iParent * 4);

    if (!outside && hull != -1 && testHull(hull, true)) hit = true;
}

function pointCheck(outside: bool): bool {
    let iNode = 0, iPrevNode = 0, front = 0;

    do {
        loadNode(iNode);

        iPrevNode = iNode;
        front = planeDistance(startX, startY, startZ) > 0 ? 1 : 0;
        outside = childOutside(iNode, front, outside);
        iNode = child(iNode, front);
    } while (iNode != -1);

    if (outside) return false;

    hitX = 0;
    hitY = 0;
    hitZ = 0;
    hitItem = iPrevNode * 2 + front;

    return true;
}

export function bspQuery(model: usize, result: usize, matrix: usize, point: bool, sx: f64, sy: f64, sz: f64,
    ex: f64, ey: f64, ez: f64, rx: f64, ry: f64, rz: f64): bool {
    nodes = load<usize>(model);
    children = load<usize>(model, 4);
    isCsg = load<usize>(model, 8);
    hullIndices = load<usize>(model, 12);
    hulls = load<usize>(model, 16);
    const outside = load<u32>(model, 20) != 0;

    transform = matrix;
    startX = sx;
    startY = sy;
    startZ = sz;
    endX = ex;
    endY = ey;
    endZ = ez;
    extentX = rx;
    extentY = ry;
    extentZ = rz;
    hit = false;
    hitItem = -1;
    const ray = rx == 0 && ry == 0 && rz == 0;

    if (point) {
        hitX = load<f64>(result, 8);
        hitY = load<f64>(result, 16);
        hitZ = load<f64>(result, 24);
        hitTime = 0;

        if (ray) hit = pointCheck(outside);
        else boxPointCheck(0, 0, outside);
    } else if (ray) {
        if (lineCheck(0, 0, ex, ey, ez, sx, sy, sz, outside)) return false;

        const dx = ex - sx, dy = ey - sy, dz = ez - sz;

        loadNode(hitItem);
        hitTime = dot(hitX - sx, hitY - sy, hitZ - sz, dx, dy, dz) / dot(dx, dy, dz, dx, dy, dz);
        const sign: f64 = -dx * planeX - dy * planeY - dz * planeZ < 0 ? -1 : 1;
        hitX = planeX * sign;
        hitY = planeY * sign;
        hitZ = planeZ * sign;
        hit = true;
    } else {
        hitTime = 2;
        boxLineCheck(0, 0, outside);

        if (!hit) return false;
    }

    store<f64>(result, hitTime);
    store<f64>(result, hitX, 8);
    store<f64>(result, hitY, 16);
    store<f64>(result, hitZ, 24);
    store<f64>(result, <f64>hitItem, 32);

    return hit;
}
