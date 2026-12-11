import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import type { ColorFinish, ProductPart, ShopColor } from "../api/types";
import { STAGE_SIZE, loadParts } from "./loadParts";
import "./viewer.css";

export type LightPreset = "studio" | "sunset" | "night";
const PRESETS: LightPreset[] = ["studio", "sunset", "night"];

interface LightSetup {
  environment: number;
  hemi: [sky: number, ground: number, intensity: number];
  key: [color: number, intensity: number, x: number, y: number, z: number];
  rims: [color: number, intensity: number, x: number, y: number, z: number][];
  shadow: number;
  exposure: number;
}

/** Light: studio (even white), sunset (a low warm sun), night (colored rim lights). */
const LIGHTS: Record<LightPreset, LightSetup> = {
  studio: {
    environment: 0.55, hemi: [0xffffff, 0xd8d2cc, 0.35], key: [0xffffff, 1.9, 70, 150, 90],
    rims: [[0xffffff, 0.7, -120, 80, -100]], shadow: 0.22, exposure: 0.95,
  },
  sunset: {
    environment: 0.3, hemi: [0xffd3ad, 0x3a2418, 0.35], key: [0xffa25c, 3, -150, 55, 70],
    rims: [[0x7fa8ff, 1.1, 130, 60, -120]], shadow: 0.32, exposure: 1,
  },
  night: {
    environment: 0.18, hemi: [0x9fb0ff, 0x101014, 0.22], key: [0xc6d2ff, 1.1, 60, 160, 120],
    rims: [[0xff7a2e, 4, -140, 70, -90], [0x4a86ff, 3.2, 150, 50, -80]], shadow: 0.5, exposure: 1.05,
  },
};

/** How a surface looks: matte, gloss, silk, metallic, translucent. */
function applyFinish(material: THREE.MeshPhysicalMaterial, finish: ColorFinish) {
  const settings: Record<ColorFinish, Partial<THREE.MeshPhysicalMaterialParameters>> = {
    matte: { roughness: 0.62, metalness: 0, clearcoat: 0, sheen: 0.35, sheenRoughness: 0.6, iridescence: 0, transmission: 0, envMapIntensity: 0.75 },
    gloss: { roughness: 0.24, metalness: 0, clearcoat: 0.6, clearcoatRoughness: 0.12, sheen: 0, iridescence: 0, transmission: 0, envMapIntensity: 1 },
    silk: { roughness: 0.3, metalness: 0.42, clearcoat: 0.35, clearcoatRoughness: 0.2, sheen: 0.6, sheenRoughness: 0.3, iridescence: 0.18, transmission: 0, envMapIntensity: 1.25 },
    metal: { roughness: 0.3, metalness: 0.88, clearcoat: 0.15, clearcoatRoughness: 0.3, sheen: 0, iridescence: 0, transmission: 0, envMapIntensity: 1.4 },
    clear: { roughness: 0.16, metalness: 0, clearcoat: 0.4, clearcoatRoughness: 0.1, sheen: 0, iridescence: 0, transmission: 0.82, thickness: 6, ior: 1.46, envMapIntensity: 1 },
  };
  material.setValues(settings[finish]);
  material.needsUpdate = true;
}

/** A soft shadow right under the model: it stands rather than floats, in any light. */
function contactShadowTexture() {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 128;
  const context = canvas.getContext("2d")!;
  const gradient = context.createRadialGradient(64, 64, 0, 64, 64, 64);
  gradient.addColorStop(0, "rgba(0,0,0,0.55)");
  gradient.addColorStop(0.45, "rgba(0,0,0,0.22)");
  gradient.addColorStop(1, "rgba(0,0,0,0)");
  context.fillStyle = gradient;
  context.fillRect(0, 0, 128, 128);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

interface View {
  scene: THREE.Scene;
  renderer: THREE.WebGLRenderer;
  camera: THREE.PerspectiveCamera;
  controls: OrbitControls;
  hemi: THREE.HemisphereLight;
  key: THREE.DirectionalLight;
  rims: THREE.DirectionalLight[];
  ground: THREE.Mesh<THREE.PlaneGeometry, THREE.ShadowMaterial>;
  /** Recolorable meshes by part index (undefined for parts with their own materials). */
  meshes: (THREE.Mesh<THREE.BufferGeometry, THREE.MeshPhysicalMaterial> | undefined)[];
  targets: THREE.Color[];
  fit: () => void;
}

/**
 * 3D view of a product: parts in the chosen colors, soft light and shadows, studio reflections.
 * Rotates with a mouse or a finger, the wheel zooms. Until touched, the model slowly spins.
 */
export default function ProductStage({ parts, colors }: {
  parts: ProductPart[];
  /** Color of each part, in the order of parts. */
  colors: (ShopColor | undefined)[];
}) {
  const { t } = useTranslation();
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<View | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [preset, setPreset] = useState<LightPreset>("studio");
  const [spinning, setSpinning] = useState(true);
  const [touched, setTouched] = useState(false);
  const colorsRef = useRef(colors);
  colorsRef.current = colors;
  const urls = parts.map((part) => `${part.model}|${part.keep_materials ? 1 : 0}`).join("\n");

  useEffect(() => {
    const host = hostRef.current!;
    const abort = new AbortController();
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    } catch {
      setState("error");
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    // Neutral tone mapping keeps colors as they are in the palette.
    renderer.toneMapping = THREE.NeutralToneMapping;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.domElement.className = "stage3d__canvas";
    host.prepend(renderer.domElement);

    const scene = new THREE.Scene();
    const pmrem = new THREE.PMREMGenerator(renderer);
    const environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();
    scene.environment = environment;

    const camera = new THREE.PerspectiveCamera(30, 1, 1, 4000);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.07;
    controls.enablePan = false;
    controls.autoRotate = true;
    controls.autoRotateSpeed = 1.1;
    controls.maxPolarAngle = Math.PI * 0.5;
    controls.rotateSpeed = 0.8;
    controls.addEventListener("start", () => {
      controls.autoRotate = false;
      setSpinning(false);
      setTouched(true);
    });

    const hemi = new THREE.HemisphereLight();
    scene.add(hemi);
    const key = new THREE.DirectionalLight();
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    const reach = STAGE_SIZE * 0.9;
    Object.assign(key.shadow.camera, { left: -reach, right: reach, top: reach, bottom: -reach, near: 1, far: 600 });
    key.shadow.bias = -0.0004;
    key.shadow.normalBias = 0.35;
    scene.add(key, key.target);
    const rims = [new THREE.DirectionalLight(), new THREE.DirectionalLight()];
    scene.add(...rims);

    const ground = new THREE.Mesh(new THREE.PlaneGeometry(STAGE_SIZE * 8, STAGE_SIZE * 8), new THREE.ShadowMaterial({ opacity: 0.2 }));
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    scene.add(ground);
    const contactTexture = contactShadowTexture();
    const contact = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1),
      new THREE.MeshBasicMaterial({ map: contactTexture, transparent: true, depthWrite: false, toneMapped: false }),
    );
    contact.rotation.x = -Math.PI / 2;
    contact.position.y = 0.05;
    scene.add(contact);

    const model = new THREE.Group();
    scene.add(model);
    const meshes: View["meshes"] = [];
    const disposables: (() => void)[] = [];
    const targets: THREE.Color[] = [];

    function fit() {
      const box = new THREE.Box3().setFromObject(model);
      if (box.isEmpty()) return;
      const sphere = box.getBoundingSphere(new THREE.Sphere());
      const distance = (sphere.radius / Math.sin(THREE.MathUtils.degToRad(camera.fov / 2))) * 1.08;
      const target = new THREE.Vector3(0, sphere.center.y * 0.9, 0);
      camera.position.set(target.x + distance * 0.55, target.y + distance * 0.42, target.z + distance * 0.72);
      controls.target.copy(target);
      controls.minDistance = sphere.radius * 1.3;
      controls.maxDistance = distance * 2.2;
      camera.near = distance / 50;
      camera.far = distance * 12;
      camera.updateProjectionMatrix();
      controls.update();
    }

    const view: View = { scene, renderer, camera, controls, hemi, key, rims, ground, meshes, targets, fit };
    viewRef.current = view;

    let raf = 0;
    function frame() {
      raf = requestAnimationFrame(frame);
      // A color changes smoothly, not at once.
      meshes.forEach((mesh, index) => mesh?.material.color.lerp(targets[index], 0.16));
      controls.update();
      renderer.render(scene, camera);
    }

    const resize = new ResizeObserver(() => {
      const { clientWidth, clientHeight } = host;
      renderer.setSize(clientWidth, clientHeight, false);
      camera.aspect = clientWidth / Math.max(clientHeight, 1);
      camera.updateProjectionMatrix();
    });
    resize.observe(host);

    const sources = urls.split("\n").map((line) => {
      const [url, keep] = line.split("|");
      return { url, keepMaterials: keep === "1" };
    });
    loadParts(sources, abort.signal)
      .then((loaded) => {
        loaded.forEach((part, index) => {
          if (part.kind === "scene") {
            model.add(part.object);
            meshes.push(undefined);
            targets.push(new THREE.Color("#BDBDBD"));
            disposables.push(() => part.object.traverse((object) => {
              const mesh = object as THREE.Mesh;
              if (!mesh.isMesh) return;
              mesh.geometry.dispose();
              (Array.isArray(mesh.material) ? mesh.material : [mesh.material]).forEach((material) => material.dispose());
            }));
            return;
          }
          const geometry = part.geometry;
          const material = new THREE.MeshPhysicalMaterial({ color: 0xbdbdbd });
          const mesh = new THREE.Mesh(geometry, material);
          mesh.castShadow = true;
          mesh.receiveShadow = true;
          model.add(mesh);
          meshes.push(mesh);
          const color = colorsRef.current[index];
          targets.push(new THREE.Color(color?.hex ?? "#BDBDBD"));
          material.color.copy(targets[index]);
          applyFinish(material, color?.finish ?? "matte");
          mesh.userData.finish = color?.finish ?? "matte";
        });
        const box = new THREE.Box3().setFromObject(model);
        const footprint = Math.max(box.max.x - box.min.x, box.max.z - box.min.z);
        contact.scale.set(footprint * 1.5, footprint * 1.5, 1);
        fit();
        setState("ready");
      })
      .catch((failure) => {
        if (!abort.signal.aborted) {
          console.error(failure);
          setState("error");
        }
      });
    frame();

    return () => {
      abort.abort();
      cancelAnimationFrame(raf);
      resize.disconnect();
      controls.dispose();
      meshes.forEach((mesh) => { mesh?.geometry.dispose(); mesh?.material.dispose(); });
      disposables.forEach((dispose) => dispose());
      ground.geometry.dispose();
      ground.material.dispose();
      contact.geometry.dispose();
      (contact.material as THREE.Material).dispose();
      contactTexture.dispose();
      environment.dispose();
      renderer.dispose();
      renderer.domElement.remove();
      viewRef.current = null;
    };
  }, [urls]);

  // A new color: a smooth change in the frame loop, the surface at once.
  useEffect(() => {
    const view = viewRef.current;
    if (!view || state !== "ready") return;
    view.meshes.forEach((mesh, index) => {
      const color = colors[index];
      if (!color || !mesh) return;
      view.targets[index].set(color.hex);
      if (mesh.userData.finish !== color.finish) {
        applyFinish(mesh.material, color.finish);
        mesh.userData.finish = color.finish;
      }
    });
  }, [colors, state]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const light = LIGHTS[preset];
    view.scene.environmentIntensity = light.environment;
    view.renderer.toneMappingExposure = light.exposure;
    view.hemi.color.set(light.hemi[0]);
    view.hemi.groundColor.set(light.hemi[1]);
    view.hemi.intensity = light.hemi[2];
    const [color, intensity, x, y, z] = light.key;
    view.key.color.set(color);
    view.key.intensity = intensity;
    view.key.position.set(x, y, z);
    view.rims.forEach((rim, index) => {
      const setup = light.rims[index];
      rim.visible = Boolean(setup);
      if (!setup) return;
      rim.color.set(setup[0]);
      rim.intensity = setup[1];
      rim.position.set(setup[2], setup[3], setup[4]);
    });
    view.ground.material.opacity = light.shadow;
  }, [preset, urls]);

  function toggleSpin() {
    const view = viewRef.current;
    if (!view) return;
    view.controls.autoRotate = !spinning;
    setSpinning(!spinning);
  }

  return (
    <div className={`stage3d stage3d--${preset}`} ref={hostRef}>
      {state === "loading" && (
        <div className="stage3d__status"><span className="spinner" /> {t("viewer.loading")}</div>
      )}
      {state === "error" && <div className="stage3d__status">{t("viewer.error")}</div>}
      {state === "ready" && !touched && <span className="stage3d__hint">{t(window.matchMedia("(pointer: coarse)").matches ? "viewer.hintTouch" : "viewer.hint")}</span>}
      <div className="stage3d__bar">
        <div className="stage3d__lights" role="group" aria-label={t("viewer.light")}>
          {PRESETS.map((item) => (
            <button key={item} type="button" className={preset === item ? "is-active" : ""} aria-pressed={preset === item} onClick={() => setPreset(item)}>
              {t(`viewer.lights.${item}`)}
            </button>
          ))}
        </div>
        <div className="stage3d__tools">
          <button type="button" onClick={toggleSpin} aria-label={spinning ? t("viewer.pause") : t("viewer.spin")} title={spinning ? t("viewer.pause") : t("viewer.spin")}>
            {spinning
              ? <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="5" width="4" height="14" rx="1.2" /><rect x="14" y="5" width="4" height="14" rx="1.2" /></svg>
              : <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20 12a8 8 0 1 1-2.3-5.6M20 4v4.5h-4.5" /></svg>}
          </button>
          <button type="button" onClick={() => viewRef.current?.fit()} aria-label={t("viewer.reset")} title={t("viewer.reset")}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 9V4h5M20 15v5h-5M4 4l6 6M20 20l-6-6" /></svg>
          </button>
        </div>
      </div>
    </div>
  );
}
