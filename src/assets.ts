import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import type { AssetRef, PrimitiveKind } from "./schema";

export function buildPrimitive(kind: PrimitiveKind): THREE.BufferGeometry {
  switch (kind) {
    case "box":
      return new THREE.BoxGeometry(1, 1, 1);
    case "sphere":
      return new THREE.SphereGeometry(0.5, 32, 16);
    case "cylinder":
      return new THREE.CylinderGeometry(0.5, 0.5, 1, 32);
    case "cone":
      return new THREE.ConeGeometry(0.5, 1, 32);
    case "torus":
      return new THREE.TorusGeometry(0.4, 0.15, 16, 48);
    case "plane":
      return new THREE.PlaneGeometry(1, 1);
  }
}

export function defaultMaterial(): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color: 0x9aa7b8,
    metalness: 0.1,
    roughness: 0.85,
  });
}

/**
 * Resolve an asset reference into a concrete three.js object.
 *
 * This is the single extension point for asset backends. Today it handles
 * built-in primitives and GLB uploads/URLs. A generation pipeline (ComfyUI,
 * Tripo, Meshy, Hunyuan3D, image/video -> 3D) would be another resolver that
 * turns a prompt/reference into a GLB and returns the same kind of object, so
 * the scene format never needs to change.
 */
export async function resolveAsset(ref: AssetRef): Promise<THREE.Object3D> {
  if (ref.kind === "primitive") {
    return new THREE.Mesh(buildPrimitive(ref.primitive), defaultMaterial());
  }
  // glb: uri may be a data: URL (upload) or an http(s) URL.
  const loader = new GLTFLoader();
  const gltf = await loader.loadAsync(ref.uri);
  return gltf.scene;
}