enum Particle {
    Flags, Time, Lifetime, Subdivision,
    Position, Velocity = Position + 3, OldLocation = Velocity + 3, Size = OldLocation + 3,
    StartSize = Size + 3, VelocityMultiplier = StartSize + 3, ColorMultiplier = VelocityMultiplier + 3,
    Color = ColorMultiplier + 3, StartSpin = Color + 4, SpinRate = StartSpin + 3, Acceleration = SpinRate + 3,
    StartLocation = Acceleration + 3, RevolutionCenter = StartLocation + 3, Random = RevolutionCenter + 3,
    Stride = Random + 3
}

enum EParticleFlags_T { PTF_Active = 1, PTF_NoTick = 2, PTF_InitialSpawn = 4 }
enum DrawStyle { Normal, Alpha, Modulate, AlphaModulate }

@inline function get(ptr: usize, i: i32): f64 { return load<f64>(ptr + (<usize>i << 3)); }
@inline function put(ptr: usize, i: i32, value: f64): void { store<f64>(ptr + (<usize>i << 3), value); }
@inline function write(ptr: usize, i: i32, value: f64): void { store<f32>(ptr + (<usize>i << 2), <f32>value); }
@inline function clamp(value: f64, low: f64, high: f64): f64 { return max(low, min(high, value)); }

export function particleLayout(i: i32): i32 {
    switch (i) {
        case 0: return Particle.Stride;
        case 1: return Particle.Flags;
        case 2: return Particle.Time;
        case 3: return Particle.Lifetime;
        case 4: return Particle.Subdivision;
        case 5: return Particle.Position;
        case 6: return Particle.Velocity;
        case 7: return Particle.OldLocation;
        case 8: return Particle.Size;
        case 9: return Particle.StartSize;
        case 10: return Particle.VelocityMultiplier;
        case 11: return Particle.ColorMultiplier;
        case 12: return Particle.Color;
        case 13: return Particle.StartSpin;
        case 14: return Particle.SpinRate;
        case 15: return Particle.Random;
        case 16: return Particle.Acceleration;
        case 17: return Particle.StartLocation;
        case 18: return Particle.RevolutionCenter;
        default: return -1;
    }
}

export function particleAge(particles: usize, cfg: usize, expired: usize, limit: i32, dt: f64, respawn: bool): i32 {
    let dead = 0, count = 0;
    for (let i = 0; i < limit; i++, particles += Particle.Stride * 8) {
        const flags = <i32>get(particles, Particle.Flags);
        if (!(flags & EParticleFlags_T.PTF_Active)) {
            dead++;
            continue;
        }
        let time = get(particles, Particle.Time);
        if (!(flags & EParticleFlags_T.PTF_InitialSpawn)) {
            time += dt;
            put(particles, Particle.Time, time);
        }
        if (time > get(particles, Particle.Lifetime)) {
            if (respawn) {
                store<i32>(expired + (<usize>count << 2), i);
                count++;
            } else {
                put(particles, Particle.Flags, flags & ~EParticleFlags_T.PTF_Active);
                dead++;
            }
        }
    }
    put(cfg, 23, count);
    return dead;
}

@inline function transform(particles: usize, field: i32, cfg: usize, position: bool): void {
    const x = get(particles, field), y = get(particles, field + 1), z = get(particles, field + 2);
    const w = position ? 1 / (get(cfg, 3) * x + get(cfg, 7) * y + get(cfg, 11) * z + get(cfg, 15)) : 1;
    for (let axis = 0; axis < 3; axis++) {
        const value = get(cfg, axis) * x + get(cfg, 4 + axis) * y + get(cfg, 8 + axis) * z;
        put(particles, field + axis, position ? (value + get(cfg, 12 + axis)) * w : value);
    }
}

export function particleRebase(particles: usize, cfg: usize, limit: i32): void {
    for (let i = 0; i < limit; i++, particles += Particle.Stride * 8) {
        if (!(<i32>get(particles, Particle.Flags) & EParticleFlags_T.PTF_Active)) continue;
        transform(particles, Particle.Position, cfg, true);
        transform(particles, Particle.OldLocation, cfg, true);
        transform(particles, Particle.StartLocation, cfg, true);
        transform(particles, Particle.RevolutionCenter, cfg, true);
        transform(particles, Particle.Velocity, cfg, false);
        transform(particles, Particle.Acceleration, cfg, false);
    }
}

export function particleTick(particles: usize, cfg: usize, limit: i32, dt: f64, ax: f64, ay: f64, az: f64, ox: f64, oy: f64, oz: f64, relative: bool, spray: bool, radius: f64, opacity: f64, emitterFade: f64, drawStyle: i32, stopColor: bool, fadeIn: bool, fadeOut: bool, fadeStart: f64, fadeEnd: f64, sizeMode: i32, sizeKeys: i32, sizeRepeats: f64, colorKeys: i32, colorRepeats: f64): f64 {
    let loX = Infinity, loY = Infinity, loZ = Infinity, hiX = -Infinity, hiY = -Infinity, hiZ = -Infinity, maxExtent = 0.0;
    const colorBase = 24 + sizeKeys * 2;
    const alphaOpacity = drawStyle == DrawStyle.Alpha || drawStyle == DrawStyle.Modulate || drawStyle == DrawStyle.AlphaModulate;

    for (let i = 0; i < limit; i++, particles += Particle.Stride * 8) {
        const flags = <i32>get(particles, Particle.Flags);
        if (!(flags & EParticleFlags_T.PTF_Active)) continue;
        const time = get(particles, Particle.Time), lifetime = get(particles, Particle.Lifetime);
        if (flags & EParticleFlags_T.PTF_InitialSpawn) put(particles, Particle.Flags, flags & ~EParticleFlags_T.PTF_InitialSpawn);
        else if (!(flags & EParticleFlags_T.PTF_NoTick) || relative) {
            for (let axis = 0; axis < 3; axis++) {
                const dv = spray ? get(particles, Particle.Acceleration + axis) * dt : axis == 0 ? ax : axis == 1 ? ay : az;
                const v = get(particles, Particle.Velocity + axis) + dv;
                let old = get(particles, Particle.Position + axis);
                const offset = axis == 0 ? ox : axis == 1 ? oy : oz;
                if (offset != 0) old -= offset;
                put(particles, Particle.Velocity + axis, v);
                put(particles, Particle.OldLocation + axis, old);
                put(particles, Particle.Position + axis, old + v * get(particles, Particle.VelocityMultiplier + axis) * dt);
            }
        }

        const t = lifetime ? clamp(time / lifetime, 0, 1) : 0.0;
        let size = 1.0;
        if (sizeMode == 1) size = 1 / (1 + time);
        else if (sizeMode >= 2) {
            const st = ((sizeMode == 3 ? time : t) * sizeRepeats) % 1;
            let prevTime = 0.0, prevSize = 1.0;
            for (let key = 0; key < sizeKeys; key++) {
                const kt = get(cfg, 24 + key * 2), ks = get(cfg, 25 + key * 2);
                if (kt >= st) {
                    const a = kt ? (st - prevTime) / (kt - prevTime) : 1.0;
                    size = (1 - a) * prevSize + a * ks;
                    break;
                }
                prevTime = kt;
                prevSize = ks;
            }
        }

        let maxScale = -Infinity;
        for (let axis = 0; axis < 3; axis++) {
            const scale = get(particles, Particle.StartSize + axis) * size;
            put(particles, Particle.Size + axis, scale);
            maxScale = max(maxScale, scale);
            const cap = get(cfg, axis);
            const v = cap ? clamp(get(particles, Particle.Velocity + axis), -cap, cap) : get(particles, Particle.Velocity + axis);
            const high = get(cfg, 6 + axis);
            const loss = high + get(particles, Particle.Random + axis) * (get(cfg, 3 + axis) - high);
            put(particles, Particle.Velocity + axis, v - v * loss * dt);
        }
        const extent = maxScale * radius;
        const x = get(particles, Particle.Position), y = get(particles, Particle.Position + 1), z = get(particles, Particle.Position + 2);
        loX = min(loX, min(x + extent, x - extent)); loY = min(loY, min(y + extent, y - extent)); loZ = min(loZ, min(z + extent, z - extent));
        hiX = max(hiX, max(x + extent, x - extent)); hiY = max(hiY, max(y + extent, y - extent)); hiZ = max(hiZ, max(z + extent, z - extent));
        if (extent > maxExtent) maxExtent = extent;

        let colorKey = -1, blend = 0.0;
        if (lifetime && colorKeys) {
            const ct = (t * colorRepeats) % 1;
            let prev = 0.0;
            for (let key = 0; key < colorKeys; key++) {
                const kt = get(cfg, colorBase + key * 5);
                if (kt >= ct) {
                    colorKey = key;
                    blend = kt ? (ct - prev) / (kt - prev) : 1.0;
                    break;
                }
                prev = kt;
            }
        }
        const fades = (fadeOut && time > fadeStart && lifetime != fadeStart) || (fadeIn && time < fadeEnd && fadeEnd != 0);
        const out = fadeOut && time > fadeStart;
        const fade = out ? (time - fadeStart) / (lifetime - fadeStart) : (fadeEnd - time) / fadeEnd;
        for (let ch = 0; ch < 4; ch++) {
            let c = 1.0;
            if (colorKey >= 0 && (ch < 3 || drawStyle == DrawStyle.Alpha)) {
                const offset = colorBase + colorKey * 5 + 1 + ch;
                const prev = colorKey ? get(cfg, offset - 5) : 255.0;
                c = trunc(prev + (get(cfg, offset) - prev) * blend) / 255;
            }
            if (ch < 3) {
                if (stopColor) c *= opacity;
                c *= get(particles, Particle.ColorMultiplier + ch);
            }
            if (fades) {
                const factor = get(cfg, (out ? 13 : 9) + ch);
                if (drawStyle == DrawStyle.Modulate) c = ch < 3 ? 0.5 : 1 - fade * factor;
                else if (drawStyle != DrawStyle.Alpha || ch == 3) c -= fade * factor;
                c = clamp(c, 0, 1);
            }
            if (opacity < 1 && drawStyle != DrawStyle.Normal && (alphaOpacity ? ch == 3 : ch < 3)) c *= opacity;
            if (emitterFade < 1 && (!alphaOpacity || ch == 3)) c *= emitterFade;
            put(particles, Particle.Color + ch, c);
        }
    }
    put(cfg, 17, loX); put(cfg, 18, loY); put(cfg, 19, loZ);
    put(cfg, 20, hiX); put(cfg, 21, hiY); put(cfg, 22, hiZ);
    return maxExtent;
}

@inline function writeUV(particle: usize, uv: usize, uvBlend: usize, index: i32, tilesU: f64, tilesV: f64, first: f64, end: f64): void {
    const time = get(particle, Particle.Time), lifetime = get(particle, Particle.Lifetime);
    const hasTiles = tilesU != 0 && tilesV != 0 && !isNaN(tilesU) && !isNaN(tilesV);
    const sections = end != 0 ? max(1.0, end - first) : tilesU * tilesV;
    let section = get(particle, Particle.Subdivision);
    if (section == -1 && hasTiles && lifetime != 0 && !isNaN(lifetime)) {
        section = floor(clamp(time / lifetime, 0, 1) * sections) + (end != 0 ? first : 0.0);
        section = clamp(section, 0, tilesU * tilesV - 1);
    }
    const p4 = index * 4, p3 = index * 3;
    if (section < 0 || !hasTiles) {
        write(uv, p4, 0); write(uv, p4 + 1, 0); write(uv, p4 + 2, 1); write(uv, p4 + 3, 1);
    } else {
        const scaleX = 1.0 / tilesU, scaleY = 1.0 / tilesV;
        write(uv, p4, floor(section / tilesV) * scaleX);
        write(uv, p4 + 1, (section % tilesV + 1) * scaleY);
        write(uv, p4 + 2, scaleX); write(uv, p4 + 3, -scaleY);
    }
    if (uvBlend) {
        const next = section + 1 == sections ? section : section + 1;
        const relative = clamp(time / lifetime, 0, 1) * sections;
        write(uvBlend, p3, section < 0 ? 0.0 : floor(next / tilesV) / tilesU);
        write(uvBlend, p3 + 1, section < 0 ? 0.0 : (next % tilesV + 1) / tilesV);
        write(uvBlend, p3 + 2, section < 0 ? get(particle, Particle.Color + 3) : trunc(255.0 * (relative - floor(relative))) / 255.0);
    }
}

@inline function spinAngle(particle: usize, spin: bool): f64 {
    return spin ? (get(particle, Particle.StartSpin + 2) + get(particle, Particle.Time) * get(particle, Particle.SpinRate + 2)) * (Math.PI * 2.0 / 65536.0) : 0.0;
}

export function particleWriteWorld(particles: usize, limit: i32, cfg: usize, output: usize, capacity: i32, count: i32, blend: bool, spin: bool, tilesU: f64, tilesV: f64, first: f64, end: f64): i32 {
    const right = output + <usize>(capacity * 3 * 4), up = output + <usize>(capacity * 6 * 4);
    const colors = output + <usize>(capacity * 9 * 4), uv = output + <usize>(capacity * 13 * 4);
    const uvBlend = blend ? output + <usize>(capacity * 17 * 4) : 0;
    let xSum = get(cfg, 22), ySum = get(cfg, 23), zSum = get(cfg, 24);

    for (let i = 0; i < limit; i++, particles += Particle.Stride * 8) {
        if (!(<i32>get(particles, Particle.Flags) & EParticleFlags_T.PTF_Active)) continue;
        const sx = get(particles, Particle.Size), sy = get(particles, Particle.Size + 1);
        if (sx == 0 && sy == 0) continue;

        const x = get(particles, Particle.Position), y = get(particles, Particle.Position + 1), z = get(particles, Particle.Position + 2);
        const w = 1.0 / (get(cfg, 3) * x + get(cfg, 7) * y + get(cfg, 11) * z + get(cfg, 15));
        const p3 = count * 3, p4 = count * 4;
        const px = (get(cfg, 0) * x + get(cfg, 4) * y + get(cfg, 8) * z + get(cfg, 12)) * w;
        const py = (get(cfg, 1) * x + get(cfg, 5) * y + get(cfg, 9) * z + get(cfg, 13)) * w;
        const pz = (get(cfg, 2) * x + get(cfg, 6) * y + get(cfg, 10) * z + get(cfg, 14)) * w;
        write(output, p3, px); write(output, p3 + 1, py); write(output, p3 + 2, pz);
        xSum += px; ySum += py; zSum += pz;

        const angle = spinAngle(particles, spin);
        const si = spin ? Math.sin(angle) : 0.0, co = spin ? Math.cos(angle) : 1.0;
        const rx = (get(cfg, 16) * co + get(cfg, 19) * si) * sx;
        const ry = (get(cfg, 17) * co + get(cfg, 20) * si) * sx;
        const rz = (get(cfg, 18) * co + get(cfg, 21) * si) * sx;
        const ux = (get(cfg, 19) * co - get(cfg, 16) * si) * sy;
        const uy = (get(cfg, 20) * co - get(cfg, 17) * si) * sy;
        const uz = (get(cfg, 21) * co - get(cfg, 18) * si) * sy;
        write(right, p3, get(cfg, 0) * rx + get(cfg, 4) * ry + get(cfg, 8) * rz);
        write(right, p3 + 1, get(cfg, 1) * rx + get(cfg, 5) * ry + get(cfg, 9) * rz);
        write(right, p3 + 2, get(cfg, 2) * rx + get(cfg, 6) * ry + get(cfg, 10) * rz);
        write(up, p3, get(cfg, 0) * ux + get(cfg, 4) * uy + get(cfg, 8) * uz);
        write(up, p3 + 1, get(cfg, 1) * ux + get(cfg, 5) * uy + get(cfg, 9) * uz);
        write(up, p3 + 2, get(cfg, 2) * ux + get(cfg, 6) * uy + get(cfg, 10) * uz);

        for (let c = 0; c < 4; c++) write(colors, p4 + c, get(particles, Particle.Color + c));
        writeUV(particles, uv, uvBlend, count, tilesU, tilesV, first, end);
        count++;
    }
    put(cfg, 22, xSum); put(cfg, 23, ySum); put(cfg, 24, zSum);
    return count;
}

export function particleWriteInstances(particles: usize, output: usize, capacity: i32, blend: bool, direction: bool, spin: bool, tilesU: f64, tilesV: f64, first: f64, end: f64): i32 {
    const size = output + <usize>(capacity * 3 * 4), angles = output + <usize>(capacity * 5 * 4);
    const colors = output + <usize>(capacity * 6 * 4), uv = output + <usize>(capacity * 10 * 4);
    const uvBlend = blend ? output + <usize>(capacity * 14 * 4) : 0;
    const directions = output + <usize>(capacity * (blend ? 17 : 14) * 4);
    let count = 0;

    for (let i = 0; i < capacity; i++, particles += Particle.Stride * 8) {
        const p2 = i * 2, p3 = i * 3, p4 = i * 4;
        if (!(<i32>get(particles, Particle.Flags) & EParticleFlags_T.PTF_Active)) {
            write(size, p2, 0); write(size, p2 + 1, 0);
            continue;
        }
        for (let c = 0; c < 3; c++) write(output, p3 + c, get(particles, Particle.Position + c));
        write(size, p2, get(particles, Particle.Size)); write(size, p2 + 1, get(particles, Particle.Size + 1));
        write(angles, i, spinAngle(particles, spin));
        for (let c = 0; c < 4; c++) write(colors, p4 + c, get(particles, Particle.Color + c));
        writeUV(particles, uv, uvBlend, i, tilesU, tilesV, first, end);
        if (direction) {
            const x = get(particles, Particle.Position) - get(particles, Particle.OldLocation);
            const y = get(particles, Particle.Position + 1) - get(particles, Particle.OldLocation + 1);
            const z = get(particles, Particle.Position + 2) - get(particles, Particle.OldLocation + 2);
            const len = sqrt(x * x + y * y + z * z);
            const scale = 1 / (len != 0 && !isNaN(len) ? len : 1);
            write(directions, p3, x * scale); write(directions, p3 + 1, y * scale); write(directions, p3 + 2, z * scale);
        }
        count = i + 1;
    }
    return count;
}
