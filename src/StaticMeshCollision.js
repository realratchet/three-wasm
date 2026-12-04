import { config, createCollisionPool } from "./backend.js";

const DESCRIPTOR_BYTES = 80;
const MATRIX_BYTES = 128;
const QUERY_BYTES = 408;
const RESULT_BYTES = 32;

const cacheVertices = new WeakMap();
// The finalizer retains slot records, while only a live cell retains its box wrappers.
const cellBoxes = new WeakMap();
const registry = new FinalizationRegistry(release);
let pool, staticMeshQuery, collisionActorSweep, worldCollisionNext, matrixView, queryView, resultView;
let allocationGeneration = 0;

function release({ block, vertices, slots, memberships }) {
    if (slots) {
        for (const slot of slots) slot.bounds[slot.index] = 0;
        slots.clear();
    }
    if (memberships)
        for (const slot of memberships) slot.slots.delete(slot);

    pool.release(block);
    allocationGeneration++;

    if (vertices && --vertices.refs === 0) {
        cacheVertices.delete(vertices.source);
        pool.release(vertices.block);
    }
}

function init() {
    const backend = createCollisionPool(config.staticMeshCollisionBytes);
    pool = backend.pool;
    staticMeshQuery = backend.kernels.staticMeshQuery;
    collisionActorSweep = backend.kernels.collisionActorSweep;
    worldCollisionNext = backend.kernels.worldCollisionNext;

    const block = pool.tryAllocate(MATRIX_BYTES + QUERY_BYTES + RESULT_BYTES);

    if (block) {
        const buffer = pool.memory.buffer;
        matrixView = new Float64Array(buffer, block.ptr, 16);
        queryView = new Float64Array(buffer, block.ptr + MATRIX_BYTES, 18);
        resultView = new Float64Array(buffer, block.ptr + MATRIX_BYTES + QUERY_BYTES, 4);
    }
}

function triangleBounds(vertices, indices, bounds) {
    for (let i = 0; i < indices.length; i += 3) {
        const a = indices[i] * 3, b = indices[i + 1] * 3, c = indices[i + 2] * 3;

        for (let axis = 0; axis < 3; axis++) {
            bounds[i * 2 + axis] = Math.min(vertices[a + axis], vertices[b + axis], vertices[c + axis]);
            bounds[i * 2 + axis + 3] = Math.max(vertices[a + axis], vertices[b + axis], vertices[c + axis]);
        }
    }
}

function writeVector(offset, vector) {
    queryView[offset] = vector.x;
    queryView[offset + 1] = vector.y;
    queryView[offset + 2] = vector.z;
}

export class StaticMeshCollision {
    constructor(block, vertices) {
        this.block = block;
        this.vertices = vertices;
        this.result = resultView;
        vertices.refs++;
        registry.register(this, { block, vertices }, this);
    }

    static get generation() { return allocationGeneration; }

    static create(vertices, indices, nodes, nodeBounds, grid) {
        if (!config.staticMeshCollisionBytes || !indices.length) return null;
        if (!pool) init();
        if (!queryView) return null;

        const count = indices.length / 3;
        const indicesOffset = DESCRIPTOR_BYTES;
        const nodesOffset = indicesOffset + indices.byteLength;
        const nodeBoundsOffset = nodesOffset + (nodes ? nodes.byteLength : 0);
        const offsetsOffset = nodeBoundsOffset + (nodeBounds ? nodeBounds.byteLength : 0);
        const trianglesOffset = offsetsOffset + (grid ? grid.offsets.byteLength : 0);
        const triangleBoundsOffset = trianglesOffset + (grid ? grid.triangleIndices.byteLength : 0);
        const marksOffset = triangleBoundsOffset + (grid ? count * 24 : 0);
        const block = pool.tryAllocate(marksOffset + (grid ? count * 4 : 0));

        if (!block) return null;

        let residentVertices = cacheVertices.get(vertices);

        if (!residentVertices) {
            const verticesBlock = pool.tryAllocate(vertices.byteLength);

            if (!verticesBlock) {
                pool.release(block);
                return null;
            }

            residentVertices = { block: verticesBlock, source: vertices, refs: 0 };
            new Float32Array(pool.memory.buffer, verticesBlock.ptr, vertices.length).set(vertices);
            cacheVertices.set(vertices, residentVertices);
        }

        const ptr = block.ptr, buffer = pool.memory.buffer;
        const descriptor = new Uint32Array(buffer, ptr + 32, 12);
        descriptor.set([
            residentVertices.block.ptr, ptr + indicesOffset, count, nodes ? ptr + nodesOffset : 0, nodeBounds ? ptr + nodeBoundsOffset : 0,
            grid ? grid.sizeX : 0, grid ? grid.sizeY : 0, grid ? ptr + offsetsOffset : 0, grid ? ptr + trianglesOffset : 0,
            grid ? ptr + triangleBoundsOffset : 0, grid ? ptr + marksOffset : 0, 0
        ]);
        new Uint32Array(buffer, ptr + indicesOffset, indices.length).set(indices);
        if (nodes) new Int32Array(buffer, ptr + nodesOffset, nodes.length).set(nodes);
        if (nodeBounds) new Float32Array(buffer, ptr + nodeBoundsOffset, nodeBounds.length).set(nodeBounds);

        if (grid) {
            new Float64Array(buffer, ptr, 4).set([grid.minX, grid.minY, grid.cellSizeX, grid.cellSizeY]);
            new Uint32Array(buffer, ptr + offsetsOffset, grid.offsets.length).set(grid.offsets);
            new Uint32Array(buffer, ptr + trianglesOffset, grid.triangleIndices.length).set(grid.triangleIndices);
            new Uint32Array(buffer, ptr + marksOffset, count).fill(0);

            const bounds = new Float32Array(buffer, ptr + triangleBoundsOffset, count * 6);
            if (grid.triangleBounds) bounds.set(grid.triangleBounds);
            else triangleBounds(vertices, indices, bounds);
        }

        return new StaticMeshCollision(block, residentVertices);
    }

    query(matrix, start, end, extent, localStart, localEnd, localExtent, point, maxTime) {
        if (this.block.isReleased) throw new Error(`three-wasm: static mesh collision is disposed`);

        matrixView.set(matrix.elements);
        writeVector(0, start);
        writeVector(3, end);
        writeVector(6, extent);
        writeVector(9, localStart);
        writeVector(12, localEnd);
        writeVector(15, localExtent);

        const item = staticMeshQuery(this.block.ptr, matrixView.byteOffset, queryView.byteOffset, resultView.byteOffset, point, maxTime);

        if (item === -2) throw new Error(`three-wasm: static mesh collision grid walk exceeded its step limit`);

        return item;
    }

    dispose() {
        if (!registry.unregister(this)) return;

        release({ block: this.block, vertices: this.vertices });
        this.vertices = null;
    }
}

export class CollisionActorBounds {
    constructor(block, result) {
        this.block = block;
        this.result = result;
        registry.register(this, { block }, this);
    }

    static get generation() { return allocationGeneration; }

    static create(records, cells) {
        if (!config.staticMeshCollisionBytes || !records.length) return null;
        if (!pool) init();

        const keys = [...cells.keys()].sort((a, b) => a - b);
        let cellEntries = 0;

        for (const cell of cells.values()) cellEntries += cell.length;

        const boundsOffset = 40, keysOffset = boundsOffset + records.length * 48;
        const offsetsOffset = keysOffset + keys.length * 8, actorsOffset = offsetsOffset + (keys.length + 1) * 4;
        const marksOffset = actorsOffset + cellEntries * 4, resultOffset = marksOffset + records.length * 4;
        const block = pool.tryAllocate(resultOffset + records.length * 4);

        if (!block) return null;

        const ptr = block.ptr, buffer = pool.memory.buffer;
        const descriptor = new Uint32Array(buffer, ptr, 9);
        descriptor.set([ptr + boundsOffset, ptr + keysOffset, ptr + offsetsOffset, ptr + actorsOffset,
            ptr + marksOffset, ptr + resultOffset, keys.length, records.length, 0]);

        const bounds = new Float64Array(buffer, ptr + boundsOffset, records.length * 6);
        for (let i = 0; i < records.length; i++) {
            const { min, max } = records[i].primitive.bounds;
            const offset = i * 6;

            bounds[offset] = min.x;
            bounds[offset + 1] = min.y;
            bounds[offset + 2] = min.z;
            bounds[offset + 3] = max.x;
            bounds[offset + 4] = max.y;
            bounds[offset + 5] = max.z;
        }

        new Float64Array(buffer, ptr + keysOffset, keys.length).set(keys);
        new Uint32Array(buffer, ptr + marksOffset, records.length).fill(0);

        const offsets = new Uint32Array(buffer, ptr + offsetsOffset, keys.length + 1);
        const actors = new Uint32Array(buffer, ptr + actorsOffset, cellEntries);
        let offset = 0;

        for (let i = 0; i < keys.length; i++) {
            offsets[i] = offset;

            const cell = cells.get(keys[i]);
            actors.set(cell, offset);
            offset += cell.length;
        }

        offsets[keys.length] = offset;

        return new CollisionActorBounds(block, new Int32Array(buffer, ptr + resultOffset, records.length));
    }

    sweep(start, end, extent, minX, minY, maxX, maxY) {
        if (this.block.isReleased) throw new Error(`three-wasm: collision actor bounds are disposed`);

        return collisionActorSweep(this.block.ptr, start.x, start.y, start.z, end.x, end.y, end.z,
            extent.x, extent.y, extent.z, minX, minY, maxX, maxY);
    }

    dispose() {
        if (registry.unregister(this)) release({ block: this.block });
    }
}

export class WorldCollisionBox {
    constructor(block, values, mark) {
        this.block = block;
        this.values = values;
        this.mark = mark;
        this.slots = new Set();
        registry.register(this, { block, slots: this.slots }, this);
    }

    get queryMark() {
        if (this.block.isReleased) throw new Error(`three-wasm: world collision box is disposed`);
        return this.mark[0];
    }

    set queryMark(mark) {
        if (this.block.isReleased) throw new Error(`three-wasm: world collision box is disposed`);
        this.mark[0] = mark;
    }

    static create(bounds) {
        if (!config.staticMeshCollisionBytes) return null;
        if (!pool) init();

        const block = pool.tryAllocate(52);

        if (!block) return null;

        const buffer = pool.memory.buffer;
        const box = new WorldCollisionBox(block, new Float64Array(buffer, block.ptr, 6), new Int32Array(buffer, block.ptr + 48, 1));
        box.update(bounds);
        box.queryMark = 0;

        return box;
    }

    update({ min, max }) {
        if (this.block.isReleased) throw new Error(`three-wasm: world collision box is disposed`);

        const values = this.values;

        values[0] = min.x;
        values[1] = min.y;
        values[2] = min.z;
        values[3] = max.x;
        values[4] = max.y;
        values[5] = max.z;
    }

    dispose() {
        if (registry.unregister(this)) release({ block: this.block, slots: this.slots });
    }
}

export class WorldCollisionCell {
    constructor(block, boxes, bounds) {
        this.block = block;
        this.count = bounds.length;
        this.memberships = [];
        cellBoxes.set(this, boxes);

        for (let i = 0; i < bounds.length; i++) {
            const box = boxes[i];
            if (!box || box.block.isReleased) {
                bounds[i] = 0;
                continue;
            }

            bounds[i] = box.block.ptr;
            const slot = { bounds, index: i, slots: box.slots };
            box.slots.add(slot);
            this.memberships.push(slot);
        }

        registry.register(this, { block, memberships: this.memberships }, this);
    }

    get isDisposed() { return this.block.isReleased; }

    static get generation() { return allocationGeneration; }

    static create(boxes) {
        if (!config.staticMeshCollisionBytes) return null;
        if (!pool) init();

        const members = boxes.slice();
        const block = pool.tryAllocate(members.length * 4);

        if (!block) return null;

        const bounds = new Uint32Array(pool.memory.buffer, block.ptr, members.length);

        return new WorldCollisionCell(block, members, bounds);
    }

    next(first, mark, start, end, extent) {
        if (this.block.isReleased) throw new Error(`three-wasm: world collision cell is disposed`);
        if (!Number.isInteger(first) || first < 0 || first > this.count) throw new RangeError(`three-wasm: invalid world collision cell index ${first}`);

        return worldCollisionNext(this.block.ptr, this.count, first, mark,
            start.x, start.y, start.z, end.x, end.y, end.z, extent.x, extent.y, extent.z);
    }

    dispose() {
        if (registry.unregister(this)) {
            release({ block: this.block, memberships: this.memberships });
            this.memberships.length = 0;
            cellBoxes.delete(this);
        }
    }
}
