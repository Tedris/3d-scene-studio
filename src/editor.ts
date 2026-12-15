import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { TransformControls } from "three/examples/jsm/controls/TransformControls.js";
import type { Entity, Keyframe, PrimitiveKind, SceneFile } from "./schema";
import { emptyScene, identityTransform, newId } from "./schema";
import { collectEntities, ENTITY_ID, instantiateEntity, readTransform } from "./engine";
import { Animator } from "./animation";

function $(id: string): HTMLElement {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing element #${id}`);
  return el;
}
function input(id: string): HTMLInputElement {
  return $(id) as HTMLInputElement;
}
function num(id: string): number {
  const v = parseFloat(input(id).value);
  return Number.isFinite(v) ? v : 0;
}
function fmt(n: number): string {
  return String(Number(n.toFixed(3)));
}
function readAsDataURL(file: File): Promise<string> {
  const { promise, resolve, reject } = Promise.withResolvers<string>();
  const r = new FileReader();
  // readAsDataURL always yields a string data URL; result is string|ArrayBuffer|null otherwise.
  r.onload = () => resolve(r.result as string);
  r.onerror = () => reject(r.error);
  r.readAsDataURL(file);
  return promise;
}

export class Editor {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private freeCamera: THREE.PerspectiveCamera;
  private orbit: OrbitControls;
  private tc: TransformControls;
  private tcHelper: THREE.Object3D;
  private raycaster = new THREE.Raycaster();
  private objects = new Map<string, THREE.Object3D>();
  private animator = new Animator();

  private selectedId: string | null = null;
  private activeCameraId: string | null = null;
  private viewThroughCamera = false;
  private playing = false;
  private time = 0;
  private sceneName = "Untitled";
  private gizmoDragging = false;
  private gizmoInteracted = false;
  private lastFrameTime = 0;
  private downX = 0;
  private downY = 0;

  // UI references
  private sceneNameInput = input("scene-name");
  // The primitive picker is a <select>; getElementById types it as HTMLElement, so downcast to the known DOM type.
  private primSelect = $("add-primitive") as HTMLSelectElement;
  private entityList = $("entity-list") as HTMLUListElement;
  private viewport = $("viewport");
  private btnPlay = $("btn-play") as HTMLButtonElement;
  private timelineRange = input("timeline-range");
  private timelineTime = $("timeline-time");
  private noSelection = $("no-selection");
  private props = $("props");
  private propName = input("prop-name");
  private cameraProps = $("camera-props") as HTMLElement;
  private lightProps = $("light-props") as HTMLElement;
  private btnViewCam = $("btn-viewcam") as HTMLButtonElement;
  private fileGlb = input("file-glb");
  private fileScene = input("file-scene");

  constructor() {
    // Renderer
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.viewport.appendChild(this.renderer.domElement);

    // Static "studio" chrome (not part of the scene file): grid + default lights.
    this.scene.background = new THREE.Color(0x14171c);
    this.scene.add(new THREE.GridHelper(20, 20, 0x3a4450, 0x232a33));
    this.scene.add(new THREE.AmbientLight(0xffffff, 0.45));
    this.scene.add(new THREE.HemisphereLight(0xbfd4ff, 0x30281e, 0.5));
    const dir = new THREE.DirectionalLight(0xffffff, 1.1);
    dir.position.set(5, 10, 5);
    this.scene.add(dir);

    // Editor camera (orbit-controlled), distinct from scene camera entities.
    this.freeCamera = new THREE.PerspectiveCamera(50, 1, 0.1, 2000);
    this.freeCamera.position.set(6, 5, 8);

    this.orbit = new OrbitControls(this.freeCamera, this.renderer.domElement);
    this.orbit.enableDamping = true;
    this.orbit.dampingFactor = 0.1;
    this.orbit.target.set(0, 0.5, 0);
    this.orbit.update();

    this.tc = new TransformControls(this.freeCamera, this.renderer.domElement);
    this.tc.setMode("translate");
    this.tcHelper = this.tc.getHelper();
    this.scene.add(this.tcHelper);
    this.tc.addEventListener("dragging-changed", (e) => {
      this.gizmoDragging = typeof e.value === "boolean" ? e.value : false;
      this.updateControls();
    });
    this.tc.addEventListener("change", () => this.syncPropsFromObject());
    this.tc.addEventListener("mouseDown", () => {
      this.gizmoInteracted = true;
    });

    this.wireUI();
    this.wirePointer();
    this.wireKeyboard();

    const ro = new ResizeObserver(() => this.onResize());
    ro.observe(this.viewport);
    this.onResize();

    this.lastFrameTime = performance.now();
    requestAnimationFrame(this.animate);

    // A default cube so the viewport isn't empty on first load.
    void this.addEntity({ type: "mesh", name: "Cube", asset: { kind: "primitive", primitive: "box" } });
  }

  // ---- UI wiring -------------------------------------------------------

  private wireUI() {
    this.sceneNameInput.addEventListener("input", () => {
      this.sceneName = this.sceneNameInput.value;
    });

    $("btn-new").addEventListener("click", () => {
      void this.populateScene(emptyScene("Untitled"));
    });
    $("btn-add-prim").addEventListener("click", () => {
      void this.addEntity({
        type: "mesh",
        name: this.primSelect.value,
        asset: { kind: "primitive", primitive: this.primSelect.value as PrimitiveKind },
      });
    });
    $("btn-add-camera").addEventListener("click", () => {
      void this.addEntity({
        type: "camera",
        name: "Camera",
        camera: { fov: 50, near: 0.1, far: 1000 },
      });
    });
    $("btn-add-light").addEventListener("click", () => {
      void this.addEntity({
        type: "light",
        name: "Light",
        light: { kind: "directional", color: "#ffffff", intensity: 1 },
      });
    });
    $("btn-add-group").addEventListener("click", () => {
      void this.addEntity({ type: "group", name: "Group" });
    });
    $("btn-upload").addEventListener("click", () => this.fileGlb.click());
    this.fileGlb.addEventListener("change", () => {
      void this.onGlbPicked();
    });
    $("btn-add-url").addEventListener("click", () => {
      const uri = input("glb-url").value.trim();
      if (!uri) return;
      void this.addEntity({
        type: "mesh",
        name: uri.split("/").pop()?.split("?")[0] || "GLB",
        asset: { kind: "glb", uri },
      }).catch((e) => window.alert(`Could not load GLB: ${(e as Error).message}`));
    });
    $("btn-save").addEventListener("click", () => this.saveScene());
    $("btn-load").addEventListener("click", () => this.fileScene.click());
    this.fileScene.addEventListener("change", () => {
      void this.onScenePicked();
    });
    $("btn-delete").addEventListener("click", () => this.deleteSelected());
    this.btnViewCam.addEventListener("click", () => {
      this.viewThroughCamera = !this.viewThroughCamera;
      this.btnViewCam.classList.toggle("active", this.viewThroughCamera);
      this.updateControls();
    });

    // Transform fields
    const applyTransformFields = () => {
      const obj = this.selectedObject();
      if (!obj) return;
      obj.position.set(num("prop-px"), num("prop-py"), num("prop-pz"));
      obj.rotation.set(
        THREE.MathUtils.degToRad(num("prop-rx")),
        THREE.MathUtils.degToRad(num("prop-ry")),
        THREE.MathUtils.degToRad(num("prop-rz")),
      );
      obj.scale.set(num("prop-sx"), num("prop-sy"), num("prop-sz"));
    };
    for (const id of ["prop-px", "prop-py", "prop-pz", "prop-rx", "prop-ry", "prop-rz", "prop-sx", "prop-sy", "prop-sz"]) {
      $(id).addEventListener("change", applyTransformFields);
    }
    this.propName.addEventListener("change", () => {
      const e = this.selectedEntity();
      if (!e) return;
      e.name = this.propName.value;
      const obj = this.objects.get(e.id);
      if (obj) obj.name = e.name;
      this.refreshEntityList();
    });

    // Camera props
    const applyCameraProps = () => {
      const obj = this.selectedObject();
      const e = this.selectedEntity();
      if (obj instanceof THREE.PerspectiveCamera && e?.camera) {
        obj.fov = num("prop-fov");
        obj.near = num("prop-near");
        obj.far = num("prop-far");
        obj.updateProjectionMatrix();
        e.camera.fov = obj.fov;
        e.camera.near = obj.near;
        e.camera.far = obj.far;
      }
    };
    for (const id of ["prop-fov", "prop-near", "prop-far"]) {
      $(id).addEventListener("change", applyCameraProps);
    }
    $("btn-set-active").addEventListener("click", () => {
      if (this.selectedId && this.selectedObject() instanceof THREE.PerspectiveCamera) {
        this.activeCameraId = this.selectedId;
      }
    });

    // Light props
    $("prop-intensity").addEventListener("change", () => {
      const obj = this.selectedObject();
      const e = this.selectedEntity();
      if (obj instanceof THREE.Light && e?.light) {
        obj.intensity = num("prop-intensity");
        e.light.intensity = obj.intensity;
      }
    });

    // Animation
    $("btn-keyframe").addEventListener("click", () => this.recordKeyframe());
    $("btn-clear-track").addEventListener("click", () => {
      if (!this.selectedId) return;
      this.animator.clear(this.selectedId);
      this.updateTimelineMax();
    });
    this.btnPlay.addEventListener("click", () => this.togglePlay());
    this.timelineRange.addEventListener("input", () => {
      this.time = parseFloat(this.timelineRange.value) || 0;
      this.applyAnimation();
      this.syncPropsFromObject();
      this.timelineTime.textContent = `${this.time.toFixed(2)}s`;
    });
  }

  private wirePointer() {
    const dom = this.renderer.domElement;
    dom.addEventListener("pointerdown", (e) => {
      this.downX = e.clientX;
      this.downY = e.clientY;
    });
    dom.addEventListener("pointerup", (e) => {
      const moved = Math.hypot(e.clientX - this.downX, e.clientY - this.downY);
      if (moved < 5 && !this.gizmoInteracted) this.pick(e);
      this.gizmoInteracted = false;
    });
  }

  private wireKeyboard() {
    window.addEventListener("keydown", (e) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "SELECT" || t.tagName === "TEXTAREA")) return;
      switch (e.key.toLowerCase()) {
        case "w":
          this.tc.setMode("translate");
          break;
        case "e":
          this.tc.setMode("rotate");
          break;
        case "r":
          this.tc.setMode("scale");
          break;
        case "delete":
        case "backspace":
          this.deleteSelected();
          break;
        case "escape":
          this.select(null);
          break;
        case " ":
          e.preventDefault();
          this.togglePlay();
          break;
      }
    });
  }

  // ---- Helpers ----------------------------------------------------------

  private selectedObject(): THREE.Object3D | undefined {
    return this.selectedId ? this.objects.get(this.selectedId) : undefined;
  }
  private selectedEntity(): Entity | undefined {
    const obj = this.selectedObject();
    return obj?.userData.entity as Entity | undefined;
  }

  private getRenderCamera(): THREE.Camera {
    if (this.viewThroughCamera && this.activeCameraId) {
      const obj = this.objects.get(this.activeCameraId);
      if (obj instanceof THREE.PerspectiveCamera) return obj;
    }
    return this.freeCamera;
  }

  private findEntityRoot(obj: THREE.Object3D): THREE.Object3D | null {
    let o: THREE.Object3D | null = obj;
    while (o) {
      if (o.userData && o.userData[ENTITY_ID]) return o;
      o = o.parent;
    }
    return null;
  }

  private pick(e: PointerEvent) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(ndc, this.getRenderCamera());
    const hits = this.raycaster.intersectObjects(this.scene.children, true);
    for (const hit of hits) {
      const root = this.findEntityRoot(hit.object);
      if (root) {
        this.select(root.userData[ENTITY_ID] as string);
        return;
      }
    }
    this.select(null);
  }

  private updateControls() {
    this.orbit.enabled = !this.viewThroughCamera && !this.gizmoDragging;
    this.tc.enabled = !this.viewThroughCamera && this.selectedId !== null;
    this.tcHelper.visible = !this.viewThroughCamera && this.selectedId !== null;
  }

  private select(id: string | null) {
    this.selectedId = id;
    if (id) {
      const obj = this.objects.get(id);
      if (obj) this.tc.attach(obj);
      else this.tc.detach();
    } else {
      this.tc.detach();
    }
    this.updateControls();
    this.refreshEntityList();
    this.updatePropsPanel();
  }

  private refreshEntityList() {
    this.entityList.innerHTML = "";
    this.scene.traverse((obj) => {
      const e = obj.userData.entity as Entity | undefined;
      if (!e) return;
      const li = document.createElement("li");
      li.textContent = `${e.name} · ${e.type}`;
      if (e.id === this.selectedId) li.classList.add("selected");
      li.addEventListener("click", () => this.select(e.id));
      this.entityList.appendChild(li);
    });
  }

  private updatePropsPanel() {
    const has = this.selectedId !== null;
    this.noSelection.style.display = has ? "none" : "";
    this.props.hidden = !has;
    if (!has) return;
    const obj = this.selectedObject();
    const e = this.selectedEntity();
    if (!obj || !e) return;
    this.propName.value = e.name;
    input("prop-px").value = fmt(obj.position.x);
    input("prop-py").value = fmt(obj.position.y);
    input("prop-pz").value = fmt(obj.position.z);
    input("prop-rx").value = fmt(THREE.MathUtils.radToDeg(obj.rotation.x));
    input("prop-ry").value = fmt(THREE.MathUtils.radToDeg(obj.rotation.y));
    input("prop-rz").value = fmt(THREE.MathUtils.radToDeg(obj.rotation.z));
    input("prop-sx").value = fmt(obj.scale.x);
    input("prop-sy").value = fmt(obj.scale.y);
    input("prop-sz").value = fmt(obj.scale.z);
    this.cameraProps.hidden = e.type !== "camera";
    if (e.type === "camera" && obj instanceof THREE.PerspectiveCamera) {
      input("prop-fov").value = String(obj.fov);
      input("prop-near").value = String(obj.near);
      input("prop-far").value = String(obj.far);
    }
    this.lightProps.hidden = e.type !== "light";
    if (e.type === "light" && obj instanceof THREE.Light) {
      input("prop-intensity").value = String(obj.intensity);
    }
  }

  private syncPropsFromObject() {
    const obj = this.selectedObject();
    if (!obj) return;
    input("prop-px").value = fmt(obj.position.x);
    input("prop-py").value = fmt(obj.position.y);
    input("prop-pz").value = fmt(obj.position.z);
    input("prop-rx").value = fmt(THREE.MathUtils.radToDeg(obj.rotation.x));
    input("prop-ry").value = fmt(THREE.MathUtils.radToDeg(obj.rotation.y));
    input("prop-rz").value = fmt(THREE.MathUtils.radToDeg(obj.rotation.z));
    input("prop-sx").value = fmt(obj.scale.x);
    input("prop-sy").value = fmt(obj.scale.y);
    input("prop-sz").value = fmt(obj.scale.z);
  }

  // ---- Entity lifecycle -------------------------------------------------

  private async addEntity(partial: Partial<Entity> & { type: Entity["type"] }) {
    const entity: Entity = {
      id: newId(),
      name: partial.name ?? partial.type,
      type: partial.type,
      asset: partial.asset,
      parent: null,
      transform: identityTransform(),
      camera: partial.camera,
      light: partial.light,
    };
    if (entity.type === "mesh" && partial.asset?.kind === "primitive") {
      entity.transform.position = [0, 0.5, 0];
    }
    const obj = await instantiateEntity(entity);
    this.scene.add(obj);
    this.objects.set(entity.id, obj);
    this.select(entity.id);
    this.refreshEntityList();
  }

  private async onGlbPicked() {
    const file = this.fileGlb.files?.[0];
    this.fileGlb.value = "";
    if (!file) return;
    try {
      const uri = await readAsDataURL(file);
      await this.addEntity({ type: "mesh", name: file.name, asset: { kind: "glb", uri } });
    } catch (e) {
      window.alert(`Could not load GLB: ${(e as Error).message}`);
    }
  }

  private deleteSelected() {
    if (!this.selectedId) return;
    const obj = this.objects.get(this.selectedId);
    if (obj) {
      obj.parent?.remove(obj);
      this.objects.delete(this.selectedId);
    }
    this.animator.clear(this.selectedId);
    if (this.activeCameraId === this.selectedId) this.activeCameraId = null;
    this.select(null);
    this.refreshEntityList();
    this.updateTimelineMax();
  }

  private clearEntities() {
    const toRemove: THREE.Object3D[] = [];
    this.scene.traverse((o) => {
      if (o.userData.entity) toRemove.push(o);
    });
    for (const o of toRemove) o.parent?.remove(o);
    this.objects.clear();
  }

  private async populateScene(file: SceneFile) {
    this.clearEntities();
    this.sceneName = file.name;
    this.sceneNameInput.value = file.name;
    this.activeCameraId = file.activeCamera;
    this.animator.load(file.animation);
    const byId = new Map<string, THREE.Object3D>();
    for (const e of file.entities) byId.set(e.id, await instantiateEntity(e));
    for (const e of file.entities) {
      const obj = byId.get(e.id)!;
      const parent = e.parent ? byId.get(e.parent) : undefined;
      if (parent) parent.add(obj);
      else this.scene.add(obj);
      this.objects.set(e.id, obj);
    }
    this.select(null);
    this.refreshEntityList();
    this.updateTimelineMax();
  }

  private saveScene() {
    const file: SceneFile = {
      version: 1,
      name: this.sceneName,
      activeCamera: this.activeCameraId,
      entities: collectEntities(this.scene),
      animation: this.animator.toJSON(),
    };
    const blob = new Blob([JSON.stringify(file, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${this.sceneName || "scene"}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  private async onScenePicked() {
    const file = this.fileScene.files?.[0];
    this.fileScene.value = "";
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text()) as SceneFile;
      await this.populateScene(parsed);
    } catch (err) {
      window.alert(`Could not load scene: ${(err as Error).message}`);
    }
  }

  // ---- Animation --------------------------------------------------------

  private recordKeyframe() {
    if (!this.selectedId) return;
    const obj = this.selectedObject();
    if (!obj) return;
    const t = readTransform(obj);
    const kf: Keyframe = {
      time: this.time,
      position: t.position,
      quaternion: t.quaternion,
      scale: t.scale,
    };
    this.animator.addKeyframe(this.selectedId, kf);
    this.updateTimelineMax();
  }

  private togglePlay() {
    this.playing = !this.playing;
    this.btnPlay.textContent = this.playing ? "❚❚" : "▶";
  }

  private applyAnimation() {
    for (const [id, obj] of this.objects) {
      const s = this.animator.evaluate(id, this.time);
      if (s) {
        obj.position.copy(s.position);
        obj.quaternion.copy(s.quaternion);
        obj.scale.copy(s.scale);
      }
    }
  }

  private updateTimelineMax() {
    // A generous scrub floor so keyframes can be placed beyond the current
    // duration; playback still loops within [0, duration].
    this.timelineRange.max = String(Math.max(this.animator.data.duration, 30));
  }

  // ---- Render loop ------------------------------------------------------

  private onResize() {
    const w = this.viewport.clientWidth;
    const h = this.viewport.clientHeight;
    if (w === 0 || h === 0) return;
    this.renderer.setSize(w, h);
    const aspect = w / h;
    this.freeCamera.aspect = aspect;
    this.freeCamera.updateProjectionMatrix();
    for (const obj of this.objects.values()) {
      if (obj instanceof THREE.PerspectiveCamera) {
        obj.aspect = aspect;
        obj.updateProjectionMatrix();
      }
    }
  }

  private animate = () => {
    requestAnimationFrame(this.animate);
    const now = performance.now();
    if (this.playing) {
      const dt = Math.min((now - this.lastFrameTime) / 1000, 0.1);
      this.time += dt;
      const dur = this.animator.data.duration;
      this.time = dur > 0 ? this.time % dur : 0;
      this.applyAnimation();
      this.syncPropsFromObject();
      this.timelineRange.value = String(this.time);
      this.timelineTime.textContent = `${this.time.toFixed(2)}s`;
    }
    this.lastFrameTime = now;
    this.orbit.update();
    const cam = this.getRenderCamera();
    this.renderer.render(this.scene, cam);
  };
}