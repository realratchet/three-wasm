import { SLOT_PTR, SLOT_VIEW, kernels, pawnMatrixPool as pool } from "./backend.js";

export class PawnMatrices {

    static create(sources, maxParts) {
        if (!pool || !Number.isSafeInteger(maxParts) || !sources.length || sources.length > maxParts) return null;

        for (let i = 0; i < sources.length; i++)
            if (!sources[i]) return null;

        const worlds = sources.map(source => source.matrixWorld);
        const views = sources.map(source => source.modelViewMatrix);
        const normals = sources.map(source => source.normalMatrix);
        const normalArrays = normals.map(normal => normal.elements);
        const arrNormalTargets = Array.from(new Set(normalArrays));

        for (let i = 0; i < sources.length; i++) {
            if (!worlds[i][SLOT_PTR] || !views[i][SLOT_PTR] || worlds[i][SLOT_PTR] < 0 || views[i][SLOT_PTR] < 0 || !Array.isArray(normalArrays[i])) return null;
        }

        const listBytes = sources.length * 12;
        const workOffset = Math.ceil(listBytes / 8) * 8;
        const worldOffset = workOffset + arrNormalTargets.length * 72;
        const viewOffset = worldOffset + maxParts * 64;
        const normalOffset = viewOffset + maxParts * 64;
        const block = pool.tryAllocate(normalOffset + maxParts * 36);

        if (!block) return null;

        const descriptors = new Uint32Array(pool.memory.buffer, block.ptr, sources.length * 3);
        for (let i = 0; i < sources.length; i++) {
            descriptors[3 * i] = worlds[i][SLOT_PTR];
            descriptors[3 * i + 1] = views[i][SLOT_PTR];
            descriptors[3 * i + 2] = block.ptr + workOffset + arrNormalTargets.indexOf(normalArrays[i]) * 72;
        }

        return new PawnMatrices(block, sources, worlds, views, normals, normalArrays, arrNormalTargets,
            pool.view(Float64Array, block, workOffset, arrNormalTargets.length * 9),
            pool.view(Float32Array, block, worldOffset, maxParts * 16),
            pool.view(Float32Array, block, viewOffset, maxParts * 16),
            pool.view(Float32Array, block, normalOffset, maxParts * 9));
    }

    constructor(block, sources, worlds, views, normals, normalArrays, arrNormalTargets, normalWork, world, view, normal) {
        this.block = block;
        this.sources = sources;
        this.registeredSources = sources.slice();
        this.worlds = worlds;
        this.views = views;
        this.normals = normals;
        this.normalArrays = normalArrays;
        this.arrNormalTargets = arrNormalTargets;
        this.normalWork = normalWork;
        this.world = world;
        this.view = view;
        this.normal = normal;
    }

    update(camera, pack = true) {
        if (this.block.isReleased) throw new Error(`three-wasm: pawn matrices are disposed`);

        if (!camera[SLOT_PTR] || camera[SLOT_PTR] < 0 || camera.elements !== camera[SLOT_VIEW]) return false;

        const sources = this.sources, registeredSources = this.registeredSources;
        const worlds = this.worlds, views = this.views, normals = this.normals, normalArrays = this.normalArrays;
        const count = registeredSources.length;
        if (sources.length !== count) return false;

        for (let i = 0; i < count; i++) {
            const source = sources[i], world = worlds[i], view = views[i], normal = normals[i];

            if (source !== registeredSources[i] || source.matrixWorld !== world || source.modelViewMatrix !== view || source.normalMatrix !== normal ||
                world.elements !== world[SLOT_VIEW] || view.elements !== view[SLOT_VIEW] ||
                normal.elements !== normalArrays[i] || normal.elements.length !== 9) return false;
        }

        kernels.preparePawnMatrices(this.block.ptr, count, pack ? this.world.length / 16 : 0, camera[SLOT_PTR],
            this.world.byteOffset, this.view.byteOffset, this.normal.byteOffset);

        const work = this.normalWork, targets = this.arrNormalTargets;
        for (let i = 0; i < targets.length; i++) {
            const elements = targets[i], offset = i * 9;

            for (let j = 0; j < 9; j++) elements[j] = work[offset + j];
        }

        return true;
    }

    dispose() { pool.release(this.block); }
}
