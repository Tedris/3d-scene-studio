export type Vec3 = [number, number, number];
export type Quat = [number, number, number, number];

export type PrimitiveKind = "box" | "sphere" | "cylinder" | "cone" | "torus" | "plane";

/**
 * An asset reference. The scene graph only ever stores a reference; where the
 * asset actually comes from (built-in primitive, user upload, remote URL, or a
 * future generation pipeline such as ComfyUI / Tripo / Meshy / Hunyuan3D) is a
 * concern of the AssetSource resolver, not the scene format.
 */
export type AssetRef =
  | { kind: "primitive"; primitive: PrimitiveKind }
  | { kind: "glb"; uri: string };

export type EntityType = "mesh" | "camera" | "light" | "group";

export type Entity = {
  id: string;
  name: string;
  type: EntityType;
  /** Present for `mesh` entities. */
  asset?: AssetRef;
  /** Parent entity id, or null for a root object. */
  parent: string | null;
  /** Local transform relative to the parent. */
  transform: {
    position: Vec3;
    quaternion: Quat;
    scale: Vec3;
  };
  /** Present for `camera` entities. */
  camera?: { fov: number; near: number; far: number };
  /** Present for `light` entities. */
  light?: {
    kind: "directional" | "point" | "spot" | "ambient";
    color: string;
    intensity: number;
  };
};

export type Keyframe = {
  time: number;
  position: Vec3;
  quaternion: Quat;
  scale: Vec3;
};

export type AnimationData = {
  duration: number;
  /** entityId -> keyframes sorted by time. */
  tracks: Record<string, Keyframe[]>;
};

export type SceneFile = {
  version: 1;
  name: string;
  activeCamera: string | null;
  entities: Entity[];
  animation?: AnimationData;
};

export function newId(): string {
  return crypto.randomUUID();
}

export function identityTransform() {
  return {
    position: [0, 0, 0] as Vec3,
    quaternion: [0, 0, 0, 1] as Quat,
    scale: [1, 1, 1] as Vec3,
  };
}

export function emptyScene(name = "Untitled"): SceneFile {
  return { version: 1, name, activeCamera: null, entities: [] };
}