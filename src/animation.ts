import * as THREE from "three";
import type { AnimationData, Keyframe } from "./schema";

export type PoseSample = {
  position: THREE.Vector3;
  quaternion: THREE.Quaternion;
  scale: THREE.Vector3;
};

function sampleFromKey(k: Keyframe): PoseSample {
  return {
    position: new THREE.Vector3(k.position[0], k.position[1], k.position[2]),
    quaternion: new THREE.Quaternion(
      k.quaternion[0],
      k.quaternion[1],
      k.quaternion[2],
      k.quaternion[3],
    ),
    scale: new THREE.Vector3(k.scale[0], k.scale[1], k.scale[2]),
  };
}

/**
 * Minimal keyframe store + interpolation. Tracks are per-entity lists of
 * keyframes; evaluation linearly interpolates position/scale and slerps
 * rotation between the surrounding keyframes.
 */
export class Animator {
  data: AnimationData = { duration: 0, tracks: {} };

  setTrack(entityId: string, keyframes: Keyframe[]): void {
    if (keyframes.length === 0) {
      delete this.data.tracks[entityId];
    } else {
      this.data.tracks[entityId] = keyframes;
    }
  }

  addKeyframe(entityId: string, kf: Keyframe): void {
    const track = this.data.tracks[entityId] ?? [];
    const eps = 1e-4;
    const idx = track.findIndex((k) => Math.abs(k.time - kf.time) < eps);
    if (idx >= 0) track[idx] = kf;
    else track.push(kf);
    track.sort((a, b) => a.time - b.time);
    this.data.tracks[entityId] = track;
    this.data.duration = Math.max(this.data.duration, kf.time);
  }

  clear(entityId: string): void {
    delete this.data.tracks[entityId];
  }

  /** Evaluate the track for an entity at a time, or null if no track. */
  evaluate(entityId: string, time: number): PoseSample | null {
    const track = this.data.tracks[entityId];
    if (!track || track.length === 0) return null;
    if (time <= track[0].time) return sampleFromKey(track[0]);
    const last = track[track.length - 1];
    if (time >= last.time) return sampleFromKey(last);
    for (let i = 0; i < track.length - 1; i++) {
      const a = track[i];
      const b = track[i + 1];
      if (time >= a.time && time <= b.time) {
        const span = b.time - a.time || 1;
        const t = (time - a.time) / span;
        const sa = sampleFromKey(a);
        const sb = sampleFromKey(b);
        return {
          position: sa.position.clone().lerp(sb.position, t),
          quaternion: sa.quaternion.clone().slerp(sb.quaternion, t),
          scale: sa.scale.clone().lerp(sb.scale, t),
        };
      }
    }
    return null;
  }

  toJSON(): AnimationData {
    return this.data;
  }

  load(data: AnimationData | undefined): void {
    this.data = data ?? { duration: 0, tracks: {} };
  }
}