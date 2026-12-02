import { kernels, particlePool } from "./backend.js";

const layout = ["stride", "flags", "time", "maxLifetime", "subdivision", "position", "velocity", "oldLocation", "scale", "startSize", "velocityMultiplier", "colorMultiplier", "color", "startSpin", "spinsPerSecond", "random", "acceleration", "startLocation", "revolutionCenter"];
const particleFields = Object.freeze(Object.fromEntries(layout.map((field, index) => [field, kernels.particleLayout(index)])));
const { stride, flags, random } = particleFields;
const PTF_Active = 1;

class SpriteParticles {
    static create(capacity, sizeScale, colorScale) {

        const configLength = 24 + sizeScale.length * 2 + colorScale.length * 5;
        const block = particlePool.tryAllocate(capacity * (stride * 8 + 4) + configLength * 8);
        if (!block) return null;
        return new SpriteParticles(block, capacity, sizeScale, colorScale, configLength);
    }

    constructor(block, capacity, sizeScale, colorScale, configLength) {

        this.block = block;
        this.capacity = capacity;
        this.values = particlePool.view(Float64Array, block, 0, capacity * stride);
        this.values.fill(0);
        this.config = particlePool.view(Float64Array, block, this.values.byteLength, configLength);
        this.expired = particlePool.view(Uint32Array, block, this.values.byteLength + this.config.byteLength, capacity);
        this.sizeKeys = sizeScale.length;
        this.colorKeys = colorScale.length;

        let index = 24;
        for (const key of sizeScale) {
            this.config[index++] = key.relTime;
            this.config[index++] = key.relSize;
        }
        for (const key of colorScale) {
            this.config[index++] = key.relativeTime;
            key.color.toArray(this.config, index);
            index += 4;
        }
    }

    age(limit, dt, respawn) {

        return kernels.particleAge(this.rangePtr(limit), this.config.byteOffset, this.expired.byteOffset, limit, dt, respawn);
    }

    rangePtr(limit) {
        if (this.block.isReleased) throw new Error(`three-wasm: sprite particle state is disposed`);
        if (limit > this.capacity) throw new Error(`three-wasm: sprite particle limit ${limit} exceeds capacity ${this.capacity}`);
        return this.block.ptr;
    }

    get expiredCount() { return this.config[23]; }

    rebase(limit, matrix) {

        const ptr = this.rangePtr(limit);
        this.config.set(matrix.elements, 0);
        kernels.particleRebase(ptr, this.config.byteOffset, limit);
    }

    tick(limit, dt, acceleration, ownerOffset, relative, spray, radius, opacity, emitterFade, drawStyle, stopColor, fadeIn, fadeOut, fadeStart, fadeEnd, sizeMode, sizeRepeats, colorRepeats) {

        const ptr = this.rangePtr(limit), values = this.values;
        for (let i = 0, at = 0; i < limit; i++, at += stride) {
            if (!(values[at + flags] & PTF_Active)) continue;
            values[at + random] = Math.random();
            values[at + random + 1] = Math.random();
            values[at + random + 2] = Math.random();
        }

        return kernels.particleTick(ptr, this.config.byteOffset, limit, dt, acceleration.x, acceleration.y, acceleration.z,
            ownerOffset.x, ownerOffset.y, ownerOffset.z, relative, spray, radius, opacity, emitterFade, drawStyle, stopColor,
            fadeIn, fadeOut, fadeStart, fadeEnd, sizeMode, this.sizeKeys, sizeRepeats, this.colorKeys, colorRepeats);
    }

    writeWorld(buffer, limit, count, matrix, right, up, center, spin, tilesU, tilesV, first, end) {

        if (count < 0 || count + Math.max(0, limit) > buffer.capacity) throw new Error(`three-wasm: sprite world batch exceeds capacity ${buffer.capacity}`);
        const ptr = this.rangePtr(limit), output = buffer.ptr;
        const config = buffer.config;
        config.set(matrix.elements, 0);
        right.toArray(config, 16);
        up.toArray(config, 19);
        center.toArray(config, 22);
        count = kernels.particleWriteWorld(ptr, limit, config.byteOffset, output, buffer.capacity, count, buffer.blend, spin, tilesU, tilesV, first, end || 0);
        center.fromArray(config, 22);
        return count;
    }

    writeInstances(buffer, spin, tilesU, tilesV, first, end) {

        if (buffer.capacity !== this.capacity || buffer.config) throw new Error(`three-wasm: invalid sprite instance buffer for ${this.capacity} particles`);
        return kernels.particleWriteInstances(this.rangePtr(this.capacity), buffer.ptr, buffer.capacity, buffer.blend, buffer.direction, spin, tilesU, tilesV, first, end || 0);
    }

    dispose() {

        if (this.block.isReleased) return;
        this.values = this.values.slice();
        this.config = this.expired = null;
        particlePool.release(this.block);
    }
}

class SpriteBuffers {
    static create(capacity, world, blend, direction = false) {

        const sizes = world ? [3, 3, 3, 4, 4] : [3, 2, 1, 4, 4];
        if (blend) sizes.push(3);
        if (direction) sizes.push(3);
        const length = sizes.reduce((n, size) => n + size, 0) * capacity;
        const dataBytes = Math.ceil(length / 2) * 8;
        const block = particlePool.tryAllocate(dataBytes + (world ? 25 * 8 : 0));
        if (!block) return null;
        return new SpriteBuffers(block, sizes, capacity, dataBytes, world, blend, direction);
    }

    constructor(block, sizes, capacity, dataBytes, world, blend, direction) {

        this.block = block;
        this.capacity = capacity;
        this.blend = blend;
        this.direction = direction;
        let offset = 0;
        this.attributes = sizes.map(size => {
            const array = particlePool.view(Float32Array, block, offset, capacity * size);
            array.fill(0);
            offset += array.byteLength;
            return array;
        });
        if (world) this.config = particlePool.view(Float64Array, block, dataBytes, 25);
    }

    get ptr() {
        if (this.block.isReleased) throw new Error(`three-wasm: sprite buffers are disposed`);
        return this.block.ptr;
    }

    dispose() { particlePool.release(this.block); }
}

export { particleFields, SpriteParticles, SpriteBuffers };
