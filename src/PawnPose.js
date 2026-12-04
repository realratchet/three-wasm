import { LinearInterpolant } from "three/src/math/interpolants/LinearInterpolant.js";
import { QuaternionLinearInterpolant } from "three/src/math/interpolants/QuaternionLinearInterpolant.js";
import { SLOT_PTR, SLOT_VIEW, config, kernels, memory, pawnPoseBase, pawnPoseStats } from "./backend.js";
import { BufferPool } from "./buffer-pool.js";

const cacheTracks = new WeakMap();
const interpolantMethods = ["evaluate", "interpolate_", "copySampleValue_", "beforeStart_", "afterEnd_", "intervalChanged_"];
let pool;

function getPool() {
    if (!pool && config.pawnPoseBytes) pool = new BufferPool(memory, pawnPoseBase, config.pawnPoseBytes);
    return pool;
}

function getTrackKind(track, interpolant, linear, quaternion) {
    if (!track || !interpolant) return 0;
    const { parameterPositions: times, sampleValues: values, valueSize: stride } = interpolant;
    if (track.times !== times || track.values !== values || !(times instanceof Float32Array) || !(values instanceof Float32Array) ||
        !times.length || !Number.isInteger(stride) || stride < 1 || stride > 4 || times.length * stride !== values.length) return 0;

    const prototype = Object.getPrototypeOf(interpolant);
    if (!prototype) return 0;
    for (const key of interpolantMethods) if (interpolant[key] !== prototype[key]) return 0;
    if (prototype === linear) return stride;
    return prototype === quaternion && stride === 4 ? -4 : 0;
}

function retainTrack(track, pool) {
    const { times, values } = track;
    let cached = cacheTracks.get(track);
    if (cached && cached.times === times && cached.values === values) return cached;
    for (let i = 0; i < times.length; i++)
        if (!Number.isFinite(times[i]) || i && times[i] < times[i - 1]) return null;

    const block = pool.tryAllocate(times.byteLength + values.byteLength);
    if (!block) return null;

    const data = pool.view(Float32Array, block, 0, times.length + values.length);
    data.set(times);
    data.set(values, times.length);
    cacheTracks.set(track, cached = { data, times, values });
    return cached;
}

export class PawnPoseTracks {
    constructor(block, tracks, descriptors, indices, values) {
        this.block = block;
        this.tracks = tracks;
        this.descriptors = descriptors;
        this.indices = indices;
        this.values = values;
    }

    static create(tracks, interpolants, constructors) {
        if (!kernels.samplePawnPose || !Array.isArray(tracks) || !Array.isArray(interpolants) || tracks.length < 4 || interpolants.length !== tracks.length) return null;
        const linear = (constructors?.LinearInterpolant || LinearInterpolant).prototype;
        const quaternion = (constructors?.QuaternionLinearInterpolant || QuaternionLinearInterpolant).prototype;
        const kinds = new Int32Array(tracks.length);
        for (let i = 0; i < tracks.length; i++) {
            const kind = getTrackKind(tracks[i], interpolants[i], linear, quaternion);
            if (!kind) return null;
            kinds[i] = kind;
        }

        const pool = getPool();
        if (!pool) return null;

        const cached = tracks.map(track => retainTrack(track, pool));
        if (cached.some(track => !track)) return null;

        const count = tracks.length;
        const block = pool.tryAllocate(count * 80);
        if (!block) return null;

        const descriptors = pool.view(Uint32Array, block, 0, count * 10);
        const indices = pool.view(Uint32Array, block, count * 40, count);
        const values = pool.view(Float64Array, block, count * 48, count * 4);

        for (let i = 0; i < count; i++) {
            const { data, times } = cached[i];
            const offset = i * 10;
            descriptors[offset] = data.byteOffset;
            descriptors[offset + 1] = data.byteOffset + times.byteLength;
            descriptors[offset + 2] = times.length;
            descriptors[offset + 3] = kinds[i];
            descriptors[offset + 4] = 1;
            descriptors[offset + 5] = 0;
        }

        return new PawnPoseTracks(block, cached, descriptors, indices, values);
    }

    dispose() { pool.release(this.block); }

    sample(count, time) {
        if (this.block.isReleased) throw new Error(`three-wasm: pawn pose tracks are disposed`);

        const length = this.block.bytes / 80;
        if (!Number.isInteger(count) || count < 0 || count > length || !Number.isFinite(time))
            throw new RangeError(`three-wasm: invalid pawn pose sample count or time`);

        const { ptr } = this.block;
        if (!kernels.samplePawnPose(ptr, ptr + length * 40, ptr + length * 48, count, time, length))
            throw new RangeError(`three-wasm: pawn pose track index is out of bounds`);
        pawnPoseStats.samples++;
        pawnPoseStats.sampledChannels += count;
    }
}

function matrixPointer(matrix) {
    return matrix && matrix.elements === matrix[SLOT_VIEW] && matrix[SLOT_PTR] > 0 ? matrix[SLOT_PTR] : 0;
}

export class PawnPoseSkeleton {
    constructor(block, bones, parents, locals, active, parentIndices, slots, descriptors, transforms, matrices, scratch, matrixRuns) {
        this.block = block;
        this.bones = bones;
        this.parents = parents;
        this.locals = locals;
        this.active = active;
        this.parentIndices = parentIndices;
        this.slots = slots;
        this.descriptors = descriptors;
        this.transforms = transforms;
        this.matrices = matrices;
        this.scratch = scratch;
        this.matrixRuns = matrixRuns;
    }

    static create(bones, parents, locals, active) {
        if (!kernels.composePawnPose || !active.length) return null;

        const pool = getPool();
        if (!pool) return null;

        const count = active.length, matrixCount = bones.length * 16, localSlots = new Map(), parentIndices = [];
        for (const index of active) {
            if (!Number.isInteger(index) || index < 0 || index >= bones.length) return null;
            const parent = parents[index];
            if (!Number.isInteger(parent) || parent >= bones.length) return null;
            parentIndices.push(parent);
            for (const local of [index, parent]) {
                if (local < 0 || localSlots.has(local)) continue;
                const matrix = locals[local], pointer = matrixPointer(matrix);
                if (!pointer) return null;
                localSlots.set(local, { index: local, matrix, pointer });
            }
        }

        const block = pool.tryAllocate(count * 96 + matrixCount * 4 + 128);
        if (!block) return null;

        const descriptors = pool.view(Uint32Array, block, 0, count * 4);
        const transforms = pool.view(Float64Array, block, count * 16, count * 10);
        const matrices = pool.view(Float32Array, block, count * 96, matrixCount);
        const matrixRuns = [];

        for (let j = 0; j < count; j++) {
            const index = active[j], offset = j * 4, parent = parents[index];

            descriptors[offset] = localSlots.get(index).pointer;
            descriptors[offset + 1] = parent < 0 ? 0 : localSlots.get(parent).pointer;
            descriptors[offset + 3] = index;
        }

        for (let start = 0; start < count;) {
            let end = start + 1;
            while (end < count && active[end] === active[end - 1] + 1) end++;
            const offset = active[start] * 16;
            matrixRuns.push({ offset, values: matrices.subarray(offset, (active[end - 1] + 1) * 16) });
            start = end;
        }

        return new PawnPoseSkeleton(block, bones, parents, locals, active, parentIndices, Array.from(localSlots.values()),
            descriptors, transforms, matrices, matrices.byteOffset + matrices.byteLength, matrixRuns);
    }

    dispose() { pool.release(this.block); }

    update(inverses, target, readyRoot) {
        if (this.block.isReleased) throw new Error(`three-wasm: pawn pose skeleton is disposed`);

        const { bones, parents, locals, active, parentIndices, slots, descriptors, transforms } = this;
        const count = descriptors.length / 4;
        if (active.length !== count) return false;
        for (const { index, matrix, pointer } of slots)
            if (locals[index] !== matrix || matrixPointer(matrix) !== pointer) return false;

        for (let i = 0; i < count; i++) {
            const index = active[i], offset = i * 10, bone = bones[index], descriptor = i * 4;
            if (index !== descriptors[descriptor + 3] || parents[index] !== parentIndices[i] || !bone) return false;
            const inverse = matrixPointer(inverses[index]);
            if (!inverse) return false;

            descriptors[descriptor + 2] = inverse;
            if (i === 0 && readyRoot) continue;

            const { position, quaternion, scale } = bone;
            transforms[offset] = position.x; transforms[offset + 1] = position.y; transforms[offset + 2] = position.z;
            transforms[offset + 3] = quaternion.x; transforms[offset + 4] = quaternion.y; transforms[offset + 5] = quaternion.z; transforms[offset + 6] = quaternion.w;
            transforms[offset + 7] = scale.x; transforms[offset + 8] = scale.y; transforms[offset + 9] = scale.z;
        }

        kernels.composePawnPose(descriptors.byteOffset, transforms.byteOffset, this.matrices.byteOffset, this.scratch, count, readyRoot);
        pawnPoseStats.skeletons++;
        pawnPoseStats.composedBones += count;

        for (const { offset, values } of this.matrixRuns) target.set(values, offset);
        return true;
    }
}

let tmpPrimitiveSphere;

export class PawnRenderBounds {
    constructor(block, meshes, input, result) {
        this.block = block;
        this.meshes = meshes;
        this.input = input;
        this.result = result;
    }

    static create(meshes) {
        if (!kernels.pawnBounds || !meshes.length) return null;

        const pool = getPool();
        if (!pool) return null;

        const count = meshes.length * 10, block = pool.tryAllocate(count * 8 + 96);
        if (!block) return null;

        const input = pool.view(Float64Array, block, 0, count);
        const result = pool.view(Float64Array, block, count * 8, 12);

        return new PawnRenderBounds(block, meshes, input, result);
    }

    static primitiveSphere(matrix, source, target) {
        const ptr = matrixPointer(matrix);
        if (!ptr || !kernels.pawnPrimitiveSphere) return false;

        if (!tmpPrimitiveSphere) {
            const pool = getPool();
            if (!pool) return false;

            const block = pool.tryAllocate(32);
            if (!block) return false;

            tmpPrimitiveSphere = pool.view(Float64Array, block, 0, 4);
        }

        const { center, radius } = source;
        const result = tmpPrimitiveSphere;
        kernels.pawnPrimitiveSphere(ptr, result.byteOffset, center.x, center.y, center.z, radius);
        target.center.set(result[0], result[1], result[2]);
        target.radius = result[3];
        pawnPoseStats.primitiveSpheres++;
        return true;
    }

    dispose() { pool.release(this.block); }

    update(matrix, box, sphere) {
        if (this.block.isReleased) throw new Error(`three-wasm: pawn bounds are disposed`);

        const ptr = matrixPointer(matrix);
        if (!ptr) return false;

        const { meshes, input, result } = this;
        const count = input.length / 10;
        if (meshes.length !== count) return false;

        for (let i = 0; i < count; i++) {
            const geometry = meshes[i].geometry, offset = i * 10;

            if (!geometry.boundingBox) geometry.computeBoundingBox();
            if (!geometry.boundingSphere) geometry.computeBoundingSphere();

            geometry.boundingBox.min.toArray(input, offset);
            geometry.boundingBox.max.toArray(input, offset + 3);
            geometry.boundingSphere.center.toArray(input, offset + 6);
            input[offset + 9] = geometry.boundingSphere.radius;
        }

        kernels.pawnBounds(ptr, input.byteOffset, count, result.byteOffset);
        box.min.set(result[0], result[1], result[2]);
        box.max.set(result[3], result[4], result[5]);
        sphere.center.set(result[6], result[7], result[8]);
        sphere.radius = result[9];
        pawnPoseStats.bounds++;
        return true;
    }
}
