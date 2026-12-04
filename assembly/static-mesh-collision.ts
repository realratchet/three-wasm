@unmanaged class Vec {
    x: f64;
    y: f64;
    z: f64;

    @inline set(x: f64, y: f64, z: f64): void {
        this.x = x;
        this.y = y;
        this.z = z;
    }

    @inline difference(a: Vec, b: Vec): void {
        this.set(a.x - b.x, a.y - b.y, a.z - b.z);
    }

    @inline cross(a: Vec, b: Vec): void {
        this.set(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);
    }

    @inline dot(b: Vec): f64 {
        return this.x * b.x + this.y * b.y + this.z * b.z;
    }

    @inline scale(s: f64): void {
        this.set(this.x * s, this.y * s, this.z * s);
    }

    @inline normalize(): void {
        const length = Math.sqrt(this.dot(this));
        this.scale(length == 0 || isNaN(length) ? 1 : 1 / length);
    }

    @inline pushOut(x: f64, y: f64, z: f64): f64 {
        return Math.abs(x * this.x) + Math.abs(y * this.y) + Math.abs(z * this.z);
    }
}

@unmanaged class Mesh {
    minX: f64;
    minY: f64;
    cellSizeX: f64;
    cellSizeY: f64;
    vertices: usize;
    indices: usize;
    count: i32;
    nodes: usize;
    nodeBounds: usize;
    sizeX: i32;
    sizeY: i32;
    offsets: usize;
    triangles: usize;
    triangleBounds: usize;
    marks: usize;
    tag: u32;
}

let mesh: Mesh = changetype<Mesh>(0);
let arrMatrix: usize = 0;
let result: usize = 0;
let start: Vec = changetype<Vec>(0);
let end: Vec = changetype<Vec>(0);
let extent: Vec = changetype<Vec>(0);
let localStart: Vec = changetype<Vec>(0);
let localEnd: Vec = changetype<Vec>(0);
let localExtent: Vec = changetype<Vec>(0);
let a: Vec = changetype<Vec>(0);
let b: Vec = changetype<Vec>(0);
let c: Vec = changetype<Vec>(0);
let d: Vec = changetype<Vec>(0);
let e: Vec = changetype<Vec>(0);
let n: Vec = changetype<Vec>(0);
let plane: Vec = changetype<Vec>(0);
let intersection: Vec = changetype<Vec>(0);
let hitNormal: Vec = changetype<Vec>(0);
let boundsMin: Vec = changetype<Vec>(0);
let boundsMax: Vec = changetype<Vec>(0);
let isPoint: bool = false;
let bestTime: f64 = 0;
let bestItem: i32 = -1;
let clipT0: f64 = 0;
let clipT1: f64 = 0;
let clipHit: bool = false;
let pointDistance: f64 = 0;
let gridT0: f64 = 0;
let gridT1: f64 = 0;

@inline function loadVertex(offset: usize, target: Vec, world: bool): void {
    const ptr = mesh.vertices + load<u32>(offset) * 12;
    const x = <f64>load<f32>(ptr), y = <f64>load<f32>(ptr, 4), z = <f64>load<f32>(ptr, 8);

    if (world) {
        const m = arrMatrix;
        const w = 1 / (load<f64>(m, 24) * x + load<f64>(m, 56) * y + load<f64>(m, 88) * z + load<f64>(m, 120));
        target.set(
            (load<f64>(m) * x + load<f64>(m, 32) * y + load<f64>(m, 64) * z + load<f64>(m, 96)) * w,
            (load<f64>(m, 8) * x + load<f64>(m, 40) * y + load<f64>(m, 72) * z + load<f64>(m, 104)) * w,
            (load<f64>(m, 16) * x + load<f64>(m, 48) * y + load<f64>(m, 80) * z + load<f64>(m, 112)) * w
        );
    } else target.set(x, y, z);
}

@inline function loadTriangle(item: i32, world: bool): void {
    const offset = mesh.indices + item * 12;
    loadVertex(offset, a, world);
    loadVertex(offset + 4, b, world);
    loadVertex(offset + 8, c, world);
}

function clip(x: f64, y: f64, z: f64, constant: f64): bool {
    const pushOut = extent.pushOut(x, y, z);
    const startDist = x * start.x + y * start.y + z * start.z - constant;

    if (isPoint) {
        const distance = pushOut - startDist;
        if (distance < pointDistance) {
            pointDistance = distance;
            hitNormal.set(x, y, z);
        }
        return distance > 0;
    }

    const endDist = x * end.x + y * end.y + z * end.z - constant;
    const difference = startDist - endDist;

    if (difference > 0.00001) {
        const time = (pushOut - startDist) / (endDist - startDist);

        if (time > clipT0) {
            clipT0 = time;
            hitNormal.set(x, y, z);
            clipHit = true;
        }
    } else if (difference < -0.00001) {
        const time = (pushOut - startDist) / (endDist - startDist);

        if (time < clipT1) clipT1 = time;
    } else if (startDist > pushOut && endDist > pushOut) return false;

    return clipT0 < clipT1 && clipT1 > 0;
}

@inline function clipEdge(point: Vec, x: f64, y: f64, z: f64): bool {
    n.set(x, y, z);
    n.normalize();

    if (e.dot(n) < 0) n.scale(-1);

    return clip(n.x, n.y, n.z, n.dot(point));
}

function clipTriangleEdge(point: Vec, next: Vec): bool {
    d.difference(next, point);
    e.cross(plane, d);

    if ((d.y != 0 || d.z != 0) && !clipEdge(point, 0, -d.z, d.y)) return false;
    if ((d.x != 0 || d.z != 0) && !clipEdge(point, d.z, 0, -d.x)) return false;
    if ((d.x != 0 || d.y != 0) && !clipEdge(point, -d.y, d.x, 0)) return false;

    return true;
}

@inline function triangleSide(point: Vec, next: Vec): bool {
    d.difference(next, point);
    e.cross(d, plane);
    d.difference(intersection, point);

    return e.dot(d) <= 0;
}

@inline function acceptHit(item: i32, time: f64, normal: Vec): void {
    bestItem = item;
    bestTime = time;
    store<f64>(result, time);
    store<f64>(result, normal.x, 8);
    store<f64>(result, normal.y, 16);
    store<f64>(result, normal.z, 24);
}

function lineTriangle(item: i32): void {
    d.difference(b, a);
    e.difference(c, a);
    plane.cross(d, e);

    if (plane.dot(plane) < 1e-12) return;

    plane.normalize();
    d.difference(end, start);

    const denominator = plane.dot(d);

    if (Math.abs(denominator) < 1e-9) return;

    const time = (plane.dot(a) - plane.dot(start)) / denominator;

    if (time < 0 || time >= bestTime) return;

    intersection.set(d.x * time + start.x, d.y * time + start.y, d.z * time + start.z);

    if (!triangleSide(a, b) || !triangleSide(b, c) || !triangleSide(c, a)) return;
    if (denominator > 0) plane.scale(-1);

    acceptHit(item, time, plane);
}

function testTriangle(item: i32): void {
    loadTriangle(item, true);

    if (!isPoint && extent.x == 0 && extent.y == 0 && extent.z == 0) {
        lineTriangle(item);
        return;
    }

    clipT0 = -1;
    clipT1 = bestTime;
    clipHit = false;
    pointDistance = Infinity;

    if (!clip(-1, 0, 0, -Math.min(a.x, Math.min(b.x, c.x)))) return;
    if (!clip(1, 0, 0, Math.max(a.x, Math.max(b.x, c.x)))) return;
    if (!clip(0, -1, 0, -Math.min(a.y, Math.min(b.y, c.y)))) return;
    if (!clip(0, 1, 0, Math.max(a.y, Math.max(b.y, c.y)))) return;
    if (!clip(0, 0, -1, -Math.min(a.z, Math.min(b.z, c.z)))) return;
    if (!clip(0, 0, 1, Math.max(a.z, Math.max(b.z, c.z)))) return;

    d.difference(b, c);
    e.difference(a, c);
    plane.cross(d, e);

    if (plane.dot(plane) < 1e-12) return;

    plane.normalize();

    const constant = plane.dot(a);

    if (!clip(plane.x, plane.y, plane.z, constant)) return;
    if (!clip(-plane.x, -plane.y, -plane.z, -constant)) return;
    if (!clipTriangleEdge(a, b) || !clipTriangleEdge(b, c) || !clipTriangleEdge(c, a)) return;

    if (isPoint) acceptHit(item, 0, hitNormal);
    else if (clipHit && clipT0 >= 0 && clipT0 < bestTime) acceptHit(item, clipT0, hitNormal);
}

@inline function clipAxis(start: f64, delta: f64, min: f64, max: f64): bool {
    if (Math.abs(delta) < 1e-12) return start >= min && start <= max;

    const a = (min - start) / delta, b = (max - start) / delta;
    gridT0 = Math.max(gridT0, Math.min(a, b));
    gridT1 = Math.min(gridT1, Math.max(a, b));

    return gridT0 <= gridT1;
}

@inline function nodeIntersects(index: i32): bool {
    const bounds = mesh.nodeBounds + index * 24;
    gridT0 = 0;
    gridT1 = bestTime;

    if (!clipAxis(localStart.x, localEnd.x - localStart.x, <f64>load<f32>(bounds) - localExtent.x, <f64>load<f32>(bounds, 12) + localExtent.x)) return false;
    if (!clipAxis(localStart.y, localEnd.y - localStart.y, <f64>load<f32>(bounds, 4) - localExtent.y, <f64>load<f32>(bounds, 16) + localExtent.y)) return false;

    return clipAxis(localStart.z, localEnd.z - localStart.z, <f64>load<f32>(bounds, 8) - localExtent.z, <f64>load<f32>(bounds, 20) + localExtent.z);
}

function sweepNode(index: i32): void {
    while (index != -1) {
        if (!nodeIntersects(index)) return;

        const offset = mesh.nodes + index * 16;
        const triangle = load<i32>(offset, 12);

        loadTriangle(triangle, false);
        d.difference(b, c);
        e.difference(a, c);
        plane.cross(e, d);
        plane.normalize();

        const d0 = plane.dot(localStart) - plane.dot(a), d1 = plane.dot(localEnd) - plane.dot(a);
        const pushOut = localExtent.pushOut(plane.x, plane.y, plane.z);

        if (d0 <= -pushOut && d1 <= -pushOut) index = load<i32>(offset);
        else if (d0 >= pushOut && d1 >= pushOut) index = load<i32>(offset, 4);
        else {
            const frontFirst = d0 >= d1 ? 1 : 0;

            sweepNode(load<i32>(offset + frontFirst * 4));
            sweepNode(load<i32>(offset, 8));
            testTriangle(triangle);

            index = load<i32>(offset + (1 - frontFirst) * 4);
        }
    }
}

@inline function indexCell(x: i32, y: i32): void {
    const cell = mesh.offsets + (y * mesh.sizeX + x) * 4;
    const end = load<u32>(cell, 4);

    for (let i = load<u32>(cell); i < end; i++) {
        const triangle = load<i32>(mesh.triangles + i * 4);
        const mark = mesh.marks + triangle * 4;

        if (load<u32>(mark) == mesh.tag) continue;

        store<u32>(mark, mesh.tag);

        if (isPoint) {
            if (bestItem >= 0 && triangle >= bestItem) continue;
        } else {
            const bounds = mesh.triangleBounds + triangle * 24;

            if (<f64>load<f32>(bounds) > boundsMax.x || <f64>load<f32>(bounds, 12) < boundsMin.x
                || <f64>load<f32>(bounds, 4) > boundsMax.y || <f64>load<f32>(bounds, 16) < boundsMin.y
                || <f64>load<f32>(bounds, 8) > boundsMax.z || <f64>load<f32>(bounds, 20) < boundsMin.z) continue;
        }

        testTriangle(triangle);
    }
}

function pointIndex(): void {
    const x0 = Math.max(0, Math.floor((localStart.x - localExtent.x - mesh.minX) / mesh.cellSizeX) - 1);
    const y0 = Math.max(0, Math.floor((localStart.y - localExtent.y - mesh.minY) / mesh.cellSizeY) - 1);
    const x1 = Math.min(mesh.sizeX - 1, Math.floor((localStart.x + localExtent.x - mesh.minX) / mesh.cellSizeX) + 1);
    const y1 = Math.min(mesh.sizeY - 1, Math.floor((localStart.y + localExtent.y - mesh.minY) / mesh.cellSizeY) + 1);

    if (!(x0 <= x1 && y0 <= y1)) return;

    for (let y = <i32>y0; y <= <i32>y1; y++)
        for (let x = <i32>x0; x <= <i32>x1; x++) indexCell(x, y);
}

function sweepIndex(): i32 {
    const startX = (localStart.x - mesh.minX) / mesh.cellSizeX, startY = (localStart.y - mesh.minY) / mesh.cellSizeY;
    const endX = (localEnd.x - mesh.minX) / mesh.cellSizeX, endY = (localEnd.y - mesh.minY) / mesh.cellSizeY;
    const extentX = localExtent.x / mesh.cellSizeX, extentY = localExtent.y / mesh.cellSizeY;
    const padX = Math.ceil(extentX), padY = Math.ceil(extentY);
    const minCellX = Math.max(0, Math.floor(Math.min(startX, endX) - extentX));
    const maxCellX = Math.min(mesh.sizeX - 1, Math.floor(Math.max(startX, endX) + extentX));
    const minCellY = Math.max(0, Math.floor(Math.min(startY, endY) - extentY));
    const maxCellY = Math.min(mesh.sizeY - 1, Math.floor(Math.max(startY, endY) + extentY));

    if (minCellX > maxCellX || minCellY > maxCellY) return -1;

    gridT0 = 0;
    gridT1 = 1;

    const dx = endX - startX, dy = endY - startY;
    if (!clipAxis(startX, dx, minCellX - padX, maxCellX + 1 + padX)) return -1;
    if (!clipAxis(startY, dy, minCellY - padY, maxCellY + 1 + padY)) return -1;

    boundsMin.set(Math.min(localStart.x, localEnd.x) - localExtent.x, Math.min(localStart.y, localEnd.y) - localExtent.y, Math.min(localStart.z, localEnd.z) - localExtent.z);
    boundsMax.set(Math.max(localStart.x, localEnd.x) + localExtent.x, Math.max(localStart.y, localEnd.y) + localExtent.y, Math.max(localStart.z, localEnd.z) + localExtent.z);

    const fromX = startX + dx * gridT0, fromY = startY + dy * gridT0;
    const toX = startX + dx * gridT1, toY = startY + dy * gridT1;
    const stepX = Math.sign(toX - fromX), stepY = Math.sign(toY - fromY);
    const rateX = stepX != 0 ? 1 / Math.abs(toX - fromX) : Infinity;
    const rateY = stepY != 0 ? 1 / Math.abs(toY - fromY) : Infinity;
    const lastX = Math.min(maxCellX + padX, Math.floor(toX)), lastY = Math.min(maxCellY + padY, Math.floor(toY));
    const maxSteps = (maxCellX - minCellX + 2 * padX) + (maxCellY - minCellY + 2 * padY) + 8;

    let cellX = Math.min(maxCellX + padX, Math.floor(fromX)), cellY = Math.min(maxCellY + padY, Math.floor(fromY));
    let nextX = stepX > 0 ? (cellX + 1 - fromX) * rateX : stepX < 0 ? (fromX - cellX) * rateX : Infinity;
    let nextY = stepY > 0 ? (cellY + 1 - fromY) * rateY : stepY < 0 ? (fromY - cellY) * rateY : Infinity;
    let walkBestTime = Infinity;

    for (let steps: f64 = 0; steps <= maxSteps; steps++) {
        const x0 = <i32>Math.max(minCellX, cellX - padX), x1 = <i32>Math.min(maxCellX, cellX + padX);
        const y0 = <i32>Math.max(minCellY, cellY - padY), y1 = <i32>Math.min(maxCellY, cellY + padY);

        for (let y = y0; y <= y1; y++)
            for (let x = x0; x <= x1; x++) {
                indexCell(x, y);
                walkBestTime = bestTime;
            }

        if (cellX == lastX && cellY == lastY) return bestItem;
        if (gridT0 + Math.min(nextX, nextY) * (gridT1 - gridT0) >= walkBestTime) return bestItem;

        if (nextX <= nextY) {
            if (nextX > 1) return bestItem;

            cellX += stepX;
            nextX += rateX;
        } else {
            if (nextY > 1) return bestItem;

            cellY += stepY;
            nextY += rateY;
        }
    }

    return -2;
}

export function staticMeshQuery(geometry: usize, matrix: usize, query: usize, target: usize, point: bool, maxTime: f64): i32 {
    mesh = changetype<Mesh>(geometry);
    arrMatrix = matrix;
    result = target;
    isPoint = point;
    bestTime = maxTime;
    bestItem = -1;

    start = changetype<Vec>(query);
    end = changetype<Vec>(query + 24);
    extent = changetype<Vec>(query + 48);
    localStart = changetype<Vec>(query + 72);
    localEnd = changetype<Vec>(query + 96);
    localExtent = changetype<Vec>(query + 120);
    a = changetype<Vec>(query + 144);
    b = changetype<Vec>(query + 168);
    c = changetype<Vec>(query + 192);
    d = changetype<Vec>(query + 216);
    e = changetype<Vec>(query + 240);
    n = changetype<Vec>(query + 264);
    plane = changetype<Vec>(query + 288);
    intersection = changetype<Vec>(query + 312);
    hitNormal = changetype<Vec>(query + 336);
    boundsMin = changetype<Vec>(query + 360);
    boundsMax = changetype<Vec>(query + 384);

    if (!point && mesh.nodes) sweepNode(0);
    else if (mesh.offsets) {
        if (++mesh.tag == 0) {
            memory.fill(mesh.marks, 0, mesh.count * 4);
            mesh.tag = 1;
        }

        if (!point) return sweepIndex();

        pointIndex();
    } else {
        for (let i = 0; i < mesh.count; i++) {
            testTriangle(i);

            if (point && bestItem >= 0) break;
        }
    }

    return bestItem;
}

@inline function findActorCell(keys: usize, count: i32, key: f64): i32 {
    let first = 0, last = count;

    while (first < last) {
        const mid = (first + last) >>> 1, value = load<f64>(keys + mid * 8);

        if (value < key) first = mid + 1;
        else if (value > key) last = mid;
        else return mid;
    }

    return -1;
}

export function collisionActorSweep(geometry: usize, sx: f64, sy: f64, sz: f64, ex: f64, ey: f64, ez: f64,
    extentX: f64, extentY: f64, extentZ: f64, minX: f64, minY: f64, maxX: f64, maxY: f64): i32 {
    const bounds = load<usize>(geometry), keys = load<usize>(geometry, 4), offsets = load<usize>(geometry, 8);
    const actors = load<usize>(geometry, 12), marks = load<usize>(geometry, 16), result = load<usize>(geometry, 20);
    const cellCount = load<i32>(geometry, 24), actorCount = load<i32>(geometry, 28);
    let tag = load<u32>(geometry, 32) + 1;

    if (tag == 0) {
        memory.fill(marks, 0, actorCount * 4);
        tag = 1;
    }

    store<u32>(geometry, tag, 32);

    const dx = ex - sx, dy = ey - sy, dz = ez - sz;
    let count = 0;

    if ((maxX - minX + 1) * (maxY - minY + 1) > actorCount) {
        for (let i = 0; i < actorCount; i++) {
            if (!actorBoundsIntersect(bounds + i * 48, sx, sy, sz, dx, dy, dz, extentX, extentY, extentZ)) continue;

            store<i32>(result + count++ * 4, i);
        }

        return count;
    }

    for (let x = minX; x <= maxX; x++)
        for (let y = minY; y <= maxY; y++) {
            const cell = findActorCell(keys, cellCount, (x + 32768) * 65536 + (y + 32768));

            if (cell == -1) continue;

            const last = load<i32>(offsets + (cell + 1) * 4);

            for (let i = load<i32>(offsets + cell * 4); i < last; i++) {
                const index = load<i32>(actors + i * 4);
                const mark = marks + index * 4;

                if (load<u32>(mark) == tag) continue;

                store<u32>(mark, tag);
                if (!actorBoundsIntersect(bounds + index * 48, sx, sy, sz, dx, dy, dz, extentX, extentY, extentZ)) continue;

                store<i32>(result + count++ * 4, index);
            }
        }

    return count;
}

@inline function actorBoundsIntersect(bounds: usize, sx: f64, sy: f64, sz: f64, dx: f64, dy: f64, dz: f64,
    extentX: f64, extentY: f64, extentZ: f64): bool {
    gridT0 = 0;
    gridT1 = 1;

    if (!clipAxis(sx, dx, load<f64>(bounds) - extentX, load<f64>(bounds, 24) + extentX)) return false;
    if (!clipAxis(sy, dy, load<f64>(bounds, 8) - extentY, load<f64>(bounds, 32) + extentY)) return false;

    return clipAxis(sz, dz, load<f64>(bounds, 16) - extentZ, load<f64>(bounds, 40) + extentZ);
}

export function worldCollisionNext(bounds: usize, count: i32, first: i32, mark: i32, sx: f64, sy: f64, sz: f64, ex: f64, ey: f64, ez: f64,
    extentX: f64, extentY: f64, extentZ: f64): i32 {
    const dx = ex - sx, dy = ey - sy, dz = ez - sz;

    for (let i = first; i < count; i++) {
        const ptr = load<usize>(bounds + i * 4);

        if (!ptr) return ~i;
        if (load<i32>(ptr, 48) == mark) continue;
        if (actorBoundsIntersect(ptr, sx, sy, sz, dx, dy, dz, extentX, extentY, extentZ)) return i;

        store<i32>(ptr, mark, 48);
    }

    return count;
}
