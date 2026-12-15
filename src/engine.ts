import * as THREE from "three";
import type { Entity, Quat, Vec3 } from "./schema";
import { identityTransform } from "./schema";
import { buildPrimitive, defaultMaterial, resolveAsset } from "./assets";

export const ENTITY_ID = "entityId";

export function applyTransform(
  obj: THREE.Object3D,
  t: { position: Vec3; quaternion: Quat; scale: Vec3 },
): void {
  obj.position.set(t.position[0], t.position[1], t.position[2]);
  obj.quaternion.set(
    t.quaternion[0],
    t.quaternion[1],
    t.quaternion[2],
    t.quaternion[3],
  );
  obj.scale.set(t.scale[0], t.scale[1], t.scale[2]);
}

export function readTransform(obj: THREE.Object3D) {
  return {
    position: [obj.position.x, obj.position.y, obj.position.z] as Vec3,
    quaternion: [
      obj.quaternion.x,
      obj.quaternion.y,
      obj.quaternion.z,
      obj.quaternion.w,
    ] as Quat,
    scale: [obj.scale.x, obj.scale.y, obj.scale.z] as Vec3,
  };
}

/** Create the three.js object for an entity, resolving its asset if needed. */
export async function instantiateEntity(entity: Entity): Promise<THREE.Object3D> {
  let obj: THREE.Object3D;
  switch (entity.type) {
    case "mesh": {
      obj = entity.asset
        ? await resolveAsset(entity.asset)
        : new THREE.Mesh(buildPrimitive("box"), defaultMaterial());
      break;
    }
    case "camera": {
      const c = entity.camera ?? { fov: 50, near: 0.1, far: 1000 };
      obj = new THREE.PerspectiveCamera(c.fov, 1, c.near, c.far);
      break;
    }
    case "light": {
      const l = entity.light ?? {
        kind: "directional" as const,
        color: "#ffffff",
        intensity: 1,
      };
      obj =
        l.kind === "directional"
          ? new THREE.DirectionalLight(l.color, l.intensity)
          : l.kind === "point"
            ? new THREE.PointLight(l.color, l.intensity)
            : l.kind === "spot"
              ? new THREE.SpotLight(l.color, l.intensity)
              : new THREE.AmbientLight(l.color, l.intensity);
      break;
    }
    case "group":
    default:
      obj = new THREE.Group();
      break;
  }
  obj.name = entity.name;
  obj.userData[ENTITY_ID] = entity.id;
  obj.userData.entity = entity;
  applyTransform(obj, entity.transform ?? identityTransform());
  return obj;
}

/** Collect entities from a live scene, refreshing transforms and parents. */
export function collectEntities(scene: THREE.Scene): Entity[] {
  const out: Entity[] = [];
  scene.traverse((obj) => {
    const e = obj.userData.entity as Entity | undefined;
    if (!e) return;
    e.transform = readTransform(obj);
    e.parent = obj.parent?.userData?.[ENTITY_ID] ?? null;
    out.push(e);
  });
  return out;
}