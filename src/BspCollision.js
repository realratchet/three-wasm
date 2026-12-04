import { config, createCollisionPool } from "./backend.js";

const MATRIX_BYTES = 25 * 8;
const MODEL_BYTES = 24;
const RESULT_BYTES = 40;

let pool, matrix, bspQuery;

function init() {
    const backend = createCollisionPool(config.bspCollisionBytes, MATRIX_BYTES);
    pool = backend.pool;
    matrix = new Float64Array(pool.memory.buffer, backend.scratch, MATRIX_BYTES / 8);
    bspQuery = backend.kernels.bspQuery;
}

export class BspCollision {
    constructor(block, result) {
        this.block = block;
        this.result = result;
    }

    static get generation() { return pool ? pool.generation : 0; }

    static create(model) {
        if (!config.bspCollisionBytes || !model.children.length) return null;
        if (!pool) init();

        const resultOffset = MODEL_BYTES;
        const nodesOffset = resultOffset + RESULT_BYTES;
        const childrenOffset = nodesOffset + model.planes.byteLength;
        const csgOffset = childrenOffset + model.children.byteLength;
        const hullIndicesOffset = Math.ceil((csgOffset + model.isCsg.byteLength) / 4) * 4;
        const hullsOffset = hullIndicesOffset + model.hullIndices.byteLength;
        const planesOffset = Math.ceil((hullsOffset + model.hulls.length * 12) / 8) * 8;
        let size = planesOffset;

        for (const hull of model.hulls) size += (hull.planes.length + hull.boxPlanes.length) * 32;

        const block = pool.tryAllocate(size);

        if (!block) return null;

        const ptr = block.ptr, buffer = pool.memory.buffer;
        new Uint32Array(buffer, ptr, 6).set([ptr + nodesOffset, ptr + childrenOffset, ptr + csgOffset, ptr + hullIndicesOffset, ptr + hullsOffset, model.rootOutside ? 1 : 0]);
        new Float32Array(buffer, ptr + nodesOffset, model.planes.length).set(model.planes);
        new Int32Array(buffer, ptr + childrenOffset, model.children.length).set(model.children);
        new Uint8Array(buffer, ptr + csgOffset, model.isCsg.length).set(model.isCsg);
        new Int32Array(buffer, ptr + hullIndicesOffset, model.hullIndices.length).set(model.hullIndices);

        const descriptors = new Uint32Array(buffer, ptr + hullsOffset, model.hulls.length * 3);
        const planes = new Float64Array(buffer, ptr + planesOffset, (size - planesOffset) / 8);
        let offset = 0;

        for (let i = 0; i < model.hulls.length; i++) {
            const hull = model.hulls[i];

            descriptors[i * 3] = ptr + planesOffset + offset * 8;
            descriptors[i * 3 + 1] = hull.planes.length;
            descriptors[i * 3 + 2] = hull.planes.length + hull.boxPlanes.length;

            for (const group of [hull.planes, hull.boxPlanes]) {
                for (const plane of group) {
                    planes[offset++] = plane[0];
                    planes[offset++] = plane[1];
                    planes[offset++] = plane[2];
                    planes[offset++] = plane[3];
                }
            }
        }

        return new BspCollision(block, pool.view(Float64Array, block, resultOffset, 5));
    }

    query(worldMatrix, normalMatrix, point, start, end, extent) {
        if (this.block.isReleased) throw new Error(`three-wasm: BSP collision is disposed`);

        if (worldMatrix) {
            matrix.set(worldMatrix, 0);
            matrix.set(normalMatrix, 16);
        }

        return !!bspQuery(this.block.ptr, this.result.byteOffset, worldMatrix ? matrix.byteOffset : 0, point,
            start.x, start.y, start.z, end.x, end.y, end.z, extent.x, extent.y, extent.z);
    }

    dispose() { pool.release(this.block); }
}
