import {
  type BufferGeometry,
  DoubleSide,
  Loader,
  LoadingManager,
  type Material,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  MeshPhongMaterial,
  MeshStandardMaterial,
  type Object3D,
  Points,
  PointsMaterial,
  Texture,
} from "three";
import type { ModelFormat } from "../../../lib/filePreview";
import { localModelResource } from "../../../lib/modelResources";
import { prepareModel } from "./modelAssets";
import {
  inspectModel,
  inspectPly,
  MODEL_BYTE_LIMIT,
  MODEL_VERTEX_LIMIT,
  ModelError,
} from "./modelSource";

const DEFAULT_COLOR = 0x83b9d3;

function materialsOf(mesh: Mesh): Material[] {
  if (!mesh.material) return [];
  return Array.isArray(mesh.material) ? mesh.material : [mesh.material];
}

function disposeModel(roots: Object3D[]) {
  const geometries = new Set<BufferGeometry>();
  const materials = new Set<Material>();
  const textures = new Set<Texture>();
  for (const root of roots)
    root.traverse((object) => {
      const mesh = object as Mesh;
      if (mesh.geometry) geometries.add(mesh.geometry);
      for (const material of materialsOf(mesh)) materials.add(material);
      const skinned = object as Mesh & { skeleton?: { dispose(): void } };
      skinned.skeleton?.dispose();
    });
  for (const geometry of geometries) geometry.dispose();
  for (const material of materials) {
    for (const value of Object.values(material)) if (value instanceof Texture) textures.add(value);
    material.dispose();
  }
  for (const texture of textures) {
    const image = texture.source?.data;
    if (typeof ImageBitmap !== "undefined" && image instanceof ImageBitmap) image.close();
    texture.dispose();
  }
}

function prepareScene(model: Object3D, format: ModelFormat) {
  let vertices = 0;
  let texturePixels = 0;
  const textures = new Set<Texture>();
  const surfaces = new Set<
    MeshBasicMaterial | MeshLambertMaterial | MeshPhongMaterial | MeshStandardMaterial
  >();
  let lit = false;
  model.traverse((object) => {
    const mesh = object as Mesh;
    vertices += mesh.geometry?.getAttribute("position")?.count ?? 0;
    if (vertices > MODEL_VERTEX_LIMIT) throw new ModelError("modelTooLarge");
    if (
      (format === "fbx" || format === "dae") &&
      mesh.isMesh &&
      !mesh.geometry.hasAttribute("normal")
    )
      mesh.geometry.computeVertexNormals();
    for (const material of materialsOf(mesh)) {
      // Only toggle solid meshes. Leave authored lines, wireframes and point clouds intact.
      if (
        mesh.isMesh &&
        (material instanceof MeshBasicMaterial ||
          material instanceof MeshLambertMaterial ||
          material instanceof MeshPhongMaterial ||
          material instanceof MeshStandardMaterial)
      ) {
        if (!material.wireframe) surfaces.add(material);
        if (!(material instanceof MeshBasicMaterial)) lit = true;
      }
      // Leave authored colours and glTF's face culling intact. Geometry-only exports
      // often have inconsistent winding or white defaults that disappear on light themes.
      if (
        material instanceof MeshPhongMaterial &&
        (format === "obj" ||
          material.name === Loader.DEFAULT_MATERIAL_NAME ||
          (format === "dae" && !material.name && material.color.getHex() === 0xffffff))
      ) {
        material.side = DoubleSide;
        if (!material.vertexColors && !material.map) material.color.setHex(DEFAULT_COLOR);
      }
      for (const value of Object.values(material)) {
        if (!(value instanceof Texture) || textures.has(value)) continue;
        textures.add(value);
        const image = value.source?.data;
        const pixels = (image?.width ?? 0) * (image?.height ?? 0);
        texturePixels += pixels;
        if (pixels > 16_777_216 || texturePixels > 33_554_432)
          throw new ModelError("modelTooLarge");
      }
    }
  });
  if (!vertices) throw new ModelError("modelEmpty");
  return { surfaces, lit };
}

function surface(geometry: BufferGeometry) {
  const vertexColors = geometry.hasAttribute("color");
  if (!geometry.hasAttribute("normal")) geometry.computeVertexNormals();
  return new Mesh(
    geometry,
    new MeshStandardMaterial({
      color: vertexColors ? 0xffffff : DEFAULT_COLOR,
      vertexColors,
      roughness: 0.65,
      side: DoubleSide,
    }),
  );
}

async function loadPly(bytes: Uint8Array<ArrayBuffer>, signal: AbortSignal) {
  const { PLYLoader } = await import("three/examples/jsm/loaders/PLYLoader.js");
  signal.throwIfAborted();
  const { vertices, faces } = inspectPly(bytes);
  const geometry = new PLYLoader().parse(bytes.buffer);
  const count = geometry.getAttribute("position").count;
  // PLYLoader expands faces with per-face colours or UVs into non-indexed triangles.
  if (faces) {
    const indices = geometry.getIndex();
    if (indices) {
      if (count !== vertices || indices.count < faces * 3) throw new ModelError("modelFailed");
      for (const index of indices.array) if (index >= count) throw new ModelError("modelFailed");
    } else if (
      count < faces * 3 ||
      (!geometry.hasAttribute("uv") && !geometry.hasAttribute("color"))
    ) {
      throw new ModelError("modelFailed");
    }
    return surface(geometry);
  }
  if (count !== vertices) throw new ModelError("modelFailed");
  const vertexColors = geometry.hasAttribute("color");
  return new Points(
    geometry,
    new PointsMaterial({
      color: vertexColors ? 0xffffff : DEFAULT_COLOR,
      vertexColors,
      size: count < 10_000 ? 4 : 2,
      sizeAttenuation: false,
    }),
  );
}

export async function loadModel(
  bytes: Uint8Array<ArrayBuffer>,
  format: ModelFormat,
  path: string,
  signal: AbortSignal,
) {
  if (bytes.byteLength > MODEL_BYTE_LIMIT) throw new ModelError("modelTooLarge");
  let model: Object3D;
  let roots: Object3D[] | undefined;
  let materialsIgnored = false;
  switch (format) {
    case "ply":
      model = await loadPly(bytes, signal);
      break;
    case "stl": {
      const { STLLoader } = await import("three/examples/jsm/loaders/STLLoader.js");
      signal.throwIfAborted();
      inspectModel(bytes, format);
      model = surface(new STLLoader().parse(bytes.buffer));
      break;
    }
    case "obj": {
      const { OBJLoader } = await import("three/examples/jsm/loaders/OBJLoader.js");
      signal.throwIfAborted();
      materialsIgnored = inspectModel(bytes, format).materialsIgnored;
      model = new OBJLoader().parse(new TextDecoder().decode(bytes));
      break;
    }
    case "fbx":
    case "dae":
    case "3mf": {
      const { loadScene } = await import("./sceneLoader");
      const result = await loadScene(bytes, format, signal);
      model = result.model;
      materialsIgnored = result.materialsIgnored;
      break;
    }
    case "gltf":
    case "glb": {
      const { GLTFLoader } = await import("three/examples/jsm/loaders/GLTFLoader.js");
      signal.throwIfAborted();
      inspectModel(bytes, format);
      const manager = new LoadingManager();
      manager.setURLModifier((url) => {
        if (!/^(?:data:|blob:)/i.test(url)) throw new ModelError("modelExternalResources");
        return url;
      });
      const assets = await prepareModel(bytes, format, path, localModelResource, signal);
      try {
        signal.throwIfAborted();
        const gltf = await new GLTFLoader(manager).parseAsync(assets.data, "");
        model = gltf.scene;
        model.animations = gltf.animations;
        roots = gltf.scenes;
      } finally {
        assets.release();
      }
      break;
    }
  }
  const dispose = () => disposeModel(roots ?? [model]);
  try {
    signal.throwIfAborted();
    return { model, materialsIgnored, dispose, ...prepareScene(model, format) };
  } catch (error) {
    dispose();
    throw error;
  }
}
