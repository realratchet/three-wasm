import { config, createCollisionPool } from "./backend.js";

const DESCRIPTOR_BYTES = 80;
const RESULT_BYTES = 32;

let pool, terrainSweep;

function init() {
    const backend = createCollisionPool(config.terrainCollisionBytes);
    pool = backend.pool;
    terrainSweep = backend.kernels.terrainSweep;
}

export class TerrainCollision {
    constructor(block, result) {
        this.block = block;
        this.result = result;
    }

    static get generation() { return pool ? pool.generation : 0; }

    static create(vertices, indices, grid) {
        if (!config.terrainCollisionBytes || !indices.length) return null;
        if (!pool) init();

        const resultOffset = DESCRIPTOR_BYTES;
        const verticesOffset = resultOffset + RESULT_BYTES;
        const indicesOffset = verticesOffset + vertices.byteLength;
        const offsetsOffset = indicesOffset + indices.byteLength;
        const trianglesOffset = offsetsOffset + grid.offsets.byteLength;
        const marksOffset = trianglesOffset + grid.triangleIndices.byteLength;
        const triangleCount = indices.length / 3;
        const block = pool.tryAllocate(marksOffset + triangleCount * 4);

        if (!block) return null;

        const ptr = block.ptr, buffer = pool.memory.buffer;
        new Float64Array(buffer, ptr, 4).set([grid.minX, grid.minY, grid.cellSizeX, grid.cellSizeY]);
        new Uint32Array(buffer, ptr + 32, 9).set([
            grid.sizeX, grid.sizeY, ptr + verticesOffset, ptr + indicesOffset, ptr + offsetsOffset,
            ptr + trianglesOffset, ptr + marksOffset, triangleCount, 0
        ]);
        new Float32Array(buffer, ptr + verticesOffset, vertices.length).set(vertices);
        new Uint32Array(buffer, ptr + indicesOffset, indices.length).set(indices);
        new Uint32Array(buffer, ptr + offsetsOffset, grid.offsets.length).set(grid.offsets);
        new Uint32Array(buffer, ptr + trianglesOffset, grid.triangleIndices.length).set(grid.triangleIndices);
        new Uint32Array(buffer, ptr + marksOffset, triangleCount).fill(0);

        return new TerrainCollision(block, pool.view(Float64Array, block, resultOffset, 4));
    }

    sweep(start, end, extent, maxTime) {
        if (this.block.isReleased) throw new Error(`three-wasm: terrain collision is disposed`);

        const item = terrainSweep(this.block.ptr, this.result.byteOffset, start.x, start.y, start.z, end.x, end.y, end.z, extent.x, extent.y, extent.z, maxTime);

        if (item === -2) throw new Error(`three-wasm: terrain collision grid walk exceeded its step limit`);

        return item;
    }

    dispose() { pool.release(this.block); }
}
