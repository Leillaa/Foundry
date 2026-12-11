import * as THREE from "three";
import { ThreeMFLoader } from "three/examples/jsm/loaders/3MFLoader.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { OBJLoader } from "three/examples/jsm/loaders/OBJLoader.js";
import { STLLoader } from "three/examples/jsm/loaders/STLLoader.js";
import { mergeGeometries, toCreasedNormals } from "three/examples/jsm/utils/BufferGeometryUtils.js";

/** Size of the model on the stage: its longest side. Light, shadows and camera are tuned for it. */
export const STAGE_SIZE = 100;

/** Edges sharper than this stay faceted, smooth surfaces are smoothed. */
const CREASE_ANGLE = THREE.MathUtils.degToRad(32);

/** A loaded part: a plain shape the buyer can recolor, or a GLB scene with its own materials. */
export type LoadedPart =
  | { kind: "geometry"; geometry: THREE.BufferGeometry }
  | { kind: "scene"; object: THREE.Object3D };

export interface PartSource {
  url: string;
  /** GLB only: keep textures and colors of the file (the part is not recolored). */
  keepMaterials?: boolean;
}

function extensionOf(url: string) {
  const path = new URL(url, window.location.href).pathname.toLowerCase();
  return path.slice(path.lastIndexOf(".") + 1);
}

/** All meshes of an object as one geometry: positions only, in the file's scene coordinates. */
function flatten(root: THREE.Object3D) {
  root.updateMatrixWorld(true);
  const pieces: THREE.BufferGeometry[] = [];
  root.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh || !mesh.geometry) return;
    const source = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry;
    const clean = new THREE.BufferGeometry();
    clean.setAttribute("position", source.getAttribute("position").clone());
    clean.applyMatrix4(mesh.matrixWorld);
    pieces.push(clean);
  });
  if (pieces.length === 0) throw new Error("empty");
  return pieces.length === 1 ? pieces[0] : mergeGeometries(pieces)!;
}

async function parse({ url, keepMaterials }: PartSource, signal: AbortSignal): Promise<LoadedPart> {
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error(`http ${response.status}`);
  const extension = extensionOf(url);
  if (extension === "obj") return { kind: "geometry", geometry: flatten(new OBJLoader().parse(await response.text())) };
  const buffer = await response.arrayBuffer();
  if (extension === "glb" || extension === "gltf") {
    const scene = (await new GLTFLoader().parseAsync(buffer, "")).scene;
    if (keepMaterials) {
      scene.traverse((object) => {
        const mesh = object as THREE.Mesh;
        if (mesh.isMesh) { mesh.castShadow = true; mesh.receiveShadow = true; }
      });
      return { kind: "scene", object: scene };
    }
    return { kind: "geometry", geometry: flatten(scene) };
  }
  // STL and 3MF are Z-up: turn them for the screen, where Y is up.
  const geometry = extension === "3mf" ? flatten(new ThreeMFLoader().parse(buffer)) : flatten(new THREE.Mesh(new STLLoader().parse(buffer)));
  geometry.rotateX(-Math.PI / 2);
  return { kind: "geometry", geometry };
}

function boxOf(part: LoadedPart) {
  if (part.kind === "geometry") {
    part.geometry.computeBoundingBox();
    return part.geometry.boundingBox!.clone();
  }
  part.object.updateMatrixWorld(true);
  return new THREE.Box3().setFromObject(part.object);
}

/**
 * Loads the part files of a product. Parts are exported from one project, so shared coordinates
 * are kept: the whole model is centred, stands on the floor and is scaled to STAGE_SIZE.
 * Normals are smoothed on smooth surfaces only.
 */
export async function loadParts(sources: PartSource[], signal: AbortSignal): Promise<LoadedPart[]> {
  const parts = await Promise.all(sources.map((source) => parse(source, signal)));
  const box = new THREE.Box3();
  for (const part of parts) box.union(boxOf(part));
  const size = box.getSize(new THREE.Vector3());
  const scale = STAGE_SIZE / Math.max(size.x, size.y, size.z, 1e-6);
  const center = box.getCenter(new THREE.Vector3());
  return parts.map((part) => {
    if (part.kind === "scene") {
      // The scene keeps its own transforms; a wrapper moves and scales it as a whole.
      const wrapper = new THREE.Group();
      wrapper.scale.setScalar(scale);
      wrapper.position.set(-center.x * scale, -box.min.y * scale, -center.z * scale);
      wrapper.add(part.object);
      return { kind: "scene", object: wrapper };
    }
    const { geometry } = part;
    geometry.translate(-center.x, -box.min.y, -center.z);
    geometry.scale(scale, scale, scale);
    const smooth = toCreasedNormals(geometry, CREASE_ANGLE);
    smooth.computeBoundingBox();
    smooth.computeBoundingSphere();
    geometry.dispose();
    return { kind: "geometry", geometry: smooth };
  });
}
