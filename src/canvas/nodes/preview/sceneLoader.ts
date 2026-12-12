import { LoadingManager, type Object3D } from "three";
import { inspectFbx } from "./fbxSource";
import { MODEL_BYTE_LIMIT, MODEL_VERTEX_LIMIT, ModelError } from "./modelSource";

// The loaders clone component trees, including every repeated instance.
function checkComponents<Key>(objects: Map<Key, Key[]>, build: Key[] = []) {
  type Size = { count: number; height: number };
  const sizes = new Map<Key, Size | null>();
  const size = (id: Key, depth: number): Size => {
    if (depth > 128) throw new ModelError("modelTooLarge");
    const cached = sizes.get(id);
    if (cached === null) throw new ModelError("modelFailed");
    if (cached) return cached;
    const children = objects.get(id);
    if (!children) throw new ModelError("modelFailed");
    sizes.set(id, null);
    const result = { count: 1, height: 0 };
    for (const child of children) {
      const part = size(child, depth + 1);
      result.count += part.count;
      result.height = Math.max(result.height, part.height + 1);
      if (result.count > 10_000 || result.height > 128) throw new ModelError("modelTooLarge");
    }
    sizes.set(id, result);
    return result;
  };
  let total = 0;
  for (const id of [...objects.keys(), ...build]) {
    total += size(id, 0).count;
    if (total > 20_000) throw new ModelError("modelTooLarge");
  }
}

function xmlPart(xml: string, root: string) {
  if (xml.includes("<!DOCTYPE")) throw new ModelError("modelFailed");
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  if (doc.documentElement.localName !== root || doc.querySelector("parsererror"))
    throw new ModelError("modelFailed");
  return doc;
}

function colladaSource(bytes: Uint8Array) {
  const xml = new TextDecoder().decode(bytes);
  const doc = xmlPart(xml, "COLLADA");
  const nodes = new Map<Element, Element[]>();
  for (const node of doc.querySelectorAll("node")) {
    const children: Element[] = [];
    for (const child of node.children) {
      if (child.localName === "node") children.push(child);
      if (child.localName !== "instance_node") continue;
      const url = child.getAttribute("url");
      if (!url?.startsWith("#")) throw new ModelError("modelExternalResources");
      const target = doc.getElementById(url.slice(1));
      if (!target) throw new ModelError("modelFailed");
      children.push(target);
    }
    nodes.set(node, children);
  }
  checkComponents(nodes);
  // ColladaLoader uses these XML values as loop bounds when expanding mesh data.
  const integer = (value: string | null) => {
    if (value === null || !/^\d+$/.test(value.trim())) throw new ModelError("modelFailed");
    return Number(value);
  };
  for (const node of doc.querySelectorAll("accessor[stride], input[offset]")) {
    const stride = node.getAttribute("stride");
    const width = stride === null ? integer(node.getAttribute("offset")) + 1 : integer(stride);
    if (!width || width > 64) throw new ModelError("modelTooLarge");
  }
  let vertices = 0;
  for (const primitive of doc.querySelectorAll("triangles, lines, polylist")) {
    const count = integer(primitive.getAttribute("count"));
    if (count > MODEL_VERTEX_LIMIT) throw new ModelError("modelTooLarge");
    if (primitive.localName !== "polylist")
      vertices += count * (primitive.localName === "lines" ? 2 : 3);
  }
  for (const list of doc.querySelectorAll("vcount")) {
    let total = 0;
    for (const [value] of list.textContent.matchAll(/\S+/g)) {
      const count = integer(value);
      total += count;
      if (total > MODEL_VERTEX_LIMIT * 4) throw new ModelError("modelTooLarge");
      if (list.parentElement?.localName === "polylist") vertices += Math.max(count - 2, 0) * 3;
    }
  }
  if (vertices > MODEL_VERTEX_LIMIT) throw new ModelError("modelTooLarge");
  return xml;
}

async function prepare3mf(bytes: Uint8Array, signal: AbortSignal) {
  const [{ default: JSZip }, { zipEntries }] = await Promise.all([
    import("jszip"),
    import("./boundedZip"),
  ]);
  signal.throwIfAborted();
  const zip = new JSZip();
  const decoder = new TextDecoder();
  const objects = new Map<string, string[]>();
  const build: string[] = [];
  const limits = {
    maxEntry: MODEL_BYTE_LIMIT * 2,
    tooLarge: () => new ModelError("modelTooLarge"),
  };
  for await (const { name, data } of zipEntries(bytes, signal, limits)) {
    if (name === "_rels/.rels" || /^3D\/_rels\/.*\.model\.rels$/.test(name)) {
      const doc = xmlPart(decoder.decode(data), "Relationships");
      // ThreeMFLoader removes the first slash, even when a writer uses a relative path.
      for (const link of doc.querySelectorAll("Relationship")) {
        const path = link.getAttribute("Target")?.replace(/^\.\//, "");
        if (path?.startsWith("3D/")) link.setAttribute("Target", `/${path}`);
      }
      zip.file(name, new XMLSerializer().serializeToString(doc));
      continue;
    }
    if (/^3D\/.*\.model$/.test(name)) {
      const doc = xmlPart(decoder.decode(data), "model");
      const reference = (node: Element) => node.getAttribute("objectid") ?? "";
      for (const node of doc.querySelectorAll("object")) {
        const id = node.getAttribute("id");
        if (!id || !/^\d+$/.test(id) || objects.has(id)) throw new ModelError("modelFailed");
        objects.set(id, Array.from(node.querySelectorAll("component"), reference));
      }
      for (const item of doc.querySelectorAll("build item")) build.push(reference(item));
    } else if (!/^3D\/Textures?\//.test(name)) continue;
    zip.file(name, data);
  }
  if (!zip.file("_rels/.rels") || !objects.size) throw new ModelError("modelFailed");
  checkComponents(objects, build);
  // Give the synchronous loader only entries whose expansion was bounded above.
  return zip.generateAsync({ type: "arraybuffer", compression: "STORE" });
}

export async function loadScene(
  bytes: Uint8Array<ArrayBuffer>,
  format: "3mf" | "fbx" | "dae",
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  let materialsIgnored = false;
  let textures = 0;
  const urls = new Set<string>();
  const manager = new LoadingManager();
  manager.setURLModifier((url) => {
    if (++textures > 32) throw new ModelError("modelTooLarge");
    if (url.startsWith("blob:")) {
      urls.add(url);
      return url;
    }
    if (/^data:image\/(?:png|jpe?g|webp|bmp|tiff);base64,/i.test(url)) return url;
    // A neutral white texel keeps the material's own colour without making a request.
    materialsIgnored = true;
    return "data:image/gif;base64,R0lGODlhAQABAIAAAP///wAAACH5BAAAAAAALAAAAAABAAEAAAICRAEAOw==";
  });
  manager.onError = () => {
    materialsIgnored = true;
  };
  try {
    let model: Object3D;
    switch (format) {
      case "3mf": {
        const [data, { ThreeMFLoader }] = await Promise.all([
          prepare3mf(bytes, signal),
          import("three/examples/jsm/loaders/3MFLoader.js"),
        ]);
        signal.throwIfAborted();
        model = new ThreeMFLoader(manager).parse(data);
        model.rotation.x = -Math.PI / 2;
        break;
      }
      case "fbx": {
        const [{ FBXLoader }] = await Promise.all([
          import("three/examples/jsm/loaders/FBXLoader.js"),
          inspectFbx(bytes, signal),
        ]);
        signal.throwIfAborted();
        model = new FBXLoader(manager).parse(bytes.buffer, "");
        break;
      }
      case "dae": {
        const { ColladaLoader } = await import("three/examples/jsm/loaders/ColladaLoader.js");
        signal.throwIfAborted();
        model = new ColladaLoader(manager).parse(colladaSource(bytes), "").scene;
        break;
      }
    }
    // These loaders return synchronously, before embedded textures finish decoding.
    if (textures)
      await new Promise<void>((resolve) => {
        const finish = () => {
          signal.removeEventListener("abort", finish);
          resolve();
        };
        manager.onLoad = finish;
        signal.addEventListener("abort", finish, { once: true });
      });
    return { model, materialsIgnored };
  } finally {
    for (const url of urls) URL.revokeObjectURL(url);
  }
}
