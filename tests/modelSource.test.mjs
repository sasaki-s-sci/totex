import assert from "node:assert/strict";
import { test } from "node:test";
import { deflateSync } from "node:zlib";
import { Euler, Quaternion } from "three";
import { FBXLoader } from "three/examples/jsm/loaders/FBXLoader.js";
import { inspectFbx } from "../src/canvas/nodes/preview/fbxSource.ts";
import { prepareModel } from "../src/canvas/nodes/preview/modelAssets.ts";
import {
  inspectModel,
  inspectPly,
  MODEL_BYTE_LIMIT,
  modelJson,
} from "../src/canvas/nodes/preview/modelSource.ts";

const bytes = (value) =>
  new TextEncoder().encode(typeof value === "string" ? value : JSON.stringify(value));
const gltf = (extra = {}) => ({ asset: { version: "2.0" }, ...extra });

test("PLY validates mesh and point cloud declarations before parsing their records", () => {
  const header = (elements, format = "ascii") =>
    bytes(`ply\r\nformat ${format} 1.0\r\n${elements}\r\nend_header\r\n`);
  assert.deepEqual(inspectPly(header("element vertex 4\nelement face 2")), {
    vertices: 4,
    faces: 2,
  });
  assert.deepEqual(inspectPly(header("element vertex 5", "binary_big_endian")), {
    vertices: 5,
    faces: 0,
  });
  assert.throws(() => inspectPly(header("element vertex 0")), /modelEmpty/);
  assert.throws(() => inspectPly(header("element vertex -1")), /modelFailed/);
  assert.throws(() => inspectPly(bytes("ply\nformat ascii 1.0\n")), /modelFailed/);
  assert.throws(() => inspectPly(header("element vertex 1000001")), /modelTooLarge/);
  assert.throws(
    () => inspectPly(header("element vertex 1\nelement edge 100000000")),
    /modelTooLarge/,
  );
});

test("FBX rotation tracks preserve unkeyed angles and interpolate different sample times", () => {
  const data = bytes(`; FBX 7.4.0 project file
FBXHeaderExtension:  {
\tFBXVersion: 7400
}
Objects:  {
\tModel: 1, "Model::Turn", "Null" {
\t\tProperties70:  {
\t\t\tP: "Lcl Rotation", "Lcl Rotation", "", "A",30,0,0
\t\t}
\t}
\tAnimationStack: 2, "AnimStack::Stack", "" {
\t}
\tAnimationLayer: 3, "AnimLayer::Base", "" {
\t}
\tAnimationCurveNode: 4, "AnimCurveNode::R", "" {
\t}
\tAnimationCurve: 5, "AnimCurve::Y", "" {
\t\tKeyTime: *2 {
\t\t\ta: 0,92372316000
\t\t}
\t\tKeyValueFloat: *2 {
\t\t\ta: 0,90
\t\t}
\t}
\tAnimationCurve: 6, "AnimCurve::Z", "" {
\t\tKeyTime: *3 {
\t\t\ta: 0,46186158000,92372316000
\t\t}
\t\tKeyValueFloat: *3 {
\t\t\ta: 0,60,0
\t\t}
\t}
}
Connections:  {
\tC: "OO",1,0
\tC: "OO",3,2
\tC: "OO",4,3
\tC: "OP",4,1,"Lcl Rotation"
\tC: "OP",5,4,"d|Y"
\tC: "OP",6,4,"d|Z"
}
`);
  const scene = new FBXLoader().parse(data.buffer, "");
  const track = scene.animations[0].tracks[0];
  assert.deepEqual([...track.times], [0, 1, 2]);
  const midpoint = new Quaternion().fromArray(track.values, 4);
  const rotation = new Euler().setFromQuaternion(midpoint, "ZYX");
  const degrees = [rotation.x, rotation.y, rotation.z].map((value) =>
    Math.round((value * 180) / Math.PI),
  );
  assert.deepEqual(degrees, [30, 45, 60]);
});

// One binary FBX record containing a compressed vertex array, followed by a footer.
function fbxArray(version, count) {
  const wide = version >= 7500;
  const name = bytes("Vertices");
  const array = deflateSync(new Uint8Array(12));
  const length = 13 + array.length;
  const end = 27 + (wide ? 25 : 13) + name.length + length;
  const data = new Uint8Array(end + 176);
  const view = new DataView(data.buffer);
  data.set(bytes("Kaydara FBX Binary  \0\x1a\0"));
  view.setUint32(23, version, true);
  let offset = 27;
  for (const value of [end, 1, length]) {
    view.setUint32(offset, value, true);
    offset += wide ? 8 : 4;
  }
  data[offset++] = name.length;
  data.set(name, offset);
  offset += name.length;
  data[offset++] = "f".charCodeAt(0);
  view.setUint32(offset, count, true);
  view.setUint32(offset + 4, 1, true);
  view.setUint32(offset + 8, array.length, true);
  data.set(array, offset + 12);
  return data;
}

test("FBX validates short and wide records and bounds actual zlib expansion", async () => {
  const { signal } = new AbortController();
  for (const version of [7400, 7500]) {
    await inspectFbx(fbxArray(version, 3), signal);
    await assert.rejects(inspectFbx(fbxArray(version, 1), signal), /modelTooLarge/);
    await assert.rejects(inspectFbx(fbxArray(version, 4), signal), /modelFailed/);
    await assert.rejects(inspectFbx(fbxArray(version, 3_000_001), signal), /modelTooLarge/);
    const damaged = fbxArray(version, 3);
    new DataView(damaged.buffer).setUint32(27, 0xffffffff, true);
    await assert.rejects(inspectFbx(damaged, signal), /modelFailed/);
  }
  await assert.rejects(inspectFbx(bytes("invalid"), signal), /modelFailed/);
  await assert.rejects(
    inspectFbx(bytes("FBXVersion: 7400\nPolygonVertexIndex: *1000001 {"), signal),
    /modelTooLarge/,
  );
});

test("model preflight rejects excessive allocations and decoder extensions before loading", () => {
  assert.throws(() => inspectModel(new Uint8Array(MODEL_BYTE_LIMIT + 1), "stl"), /modelTooLarge/);
  assert.throws(
    () => inspectModel(bytes(gltf({ accessors: [{ count: 1e10 }] })), "gltf"),
    /modelTooLarge/,
  );
  assert.throws(
    () => inspectModel(bytes(gltf({ buffers: [{ byteLength: 1e10 }] })), "gltf"),
    /modelTooLarge/,
  );
  assert.throws(
    () => inspectModel(bytes(gltf({ extensionsUsed: ["KHR_draco_mesh_compression"] })), "gltf"),
    /modelCompressionUnsupported/,
  );
  assert.throws(() => inspectModel(bytes("broken"), "glb"), /modelFailed/);
  assert.throws(() => inspectModel(new Uint8Array(100), "stl"), /modelFailed/);
  assert.throws(
    () => inspectModel(bytes(gltf({ nodes: [{ children: [0] }] })), "gltf"),
    /modelFailed/,
  );
  assert.throws(
    () =>
      inspectModel(
        bytes(
          gltf({
            nodes: Array.from({ length: 140 }, (_, index) => ({
              children: index ? [index - 1] : [],
            })),
          }),
        ),
        "gltf",
      ),
    /modelTooLarge/,
  );
  assert.deepEqual(inspectModel(bytes("mtllib colors.mtl\nv 0 0 0\nf 1 2 3"), "obj"), {
    materialsIgnored: true,
  });
});

test("model resources resolve sibling assets without network and revoke generated URLs", async () => {
  const calls = [];
  const source = bytes(
    gltf({
      buffers: [{ byteLength: 3, uri: "mesh.bin" }],
      images: [{ uri: "textures/color.png" }],
    }),
  );
  const prepared = await prepareModel(source, "gltf", "/models/scene.gltf", async (...args) => {
    calls.push(args);
    return Uint8Array.of(1, 2, 3);
  });
  const result = JSON.parse(prepared.data);
  assert.deepEqual(calls, [
    ["/models/scene.gltf", "mesh.bin"],
    ["/models/scene.gltf", "textures/color.png"],
  ]);
  assert.match(result.buffers[0].uri, /^blob:/);
  assert.deepEqual(
    new Uint8Array(await (await fetch(result.buffers[0].uri)).arrayBuffer()),
    Uint8Array.of(1, 2, 3),
  );
  prepared.release();
  await assert.rejects(fetch(result.buffers[0].uri));
});

test("closing a glTF stops the remaining adjacent file reads", async () => {
  const controller = new AbortController();
  const read = [];
  const source = bytes(gltf({ images: [{ uri: "a.png" }, { uri: "b.png" }] }));
  await assert.rejects(
    prepareModel(
      source,
      "gltf",
      "/models/scene.gltf",
      async (_, uri) => {
        read.push(uri);
        controller.abort();
        return Uint8Array.of(1);
      },
      controller.signal,
    ),
    { name: "AbortError" },
  );
  assert.deepEqual(read, ["a.png"]);
});

test("embedded resources become blobs and forbidden paths never reach the host reader", async () => {
  const noRead = async () => {
    throw new Error("Unexpected host read");
  };
  const prepared = await prepareModel(
    bytes(gltf({ buffers: [{ byteLength: 3, uri: "data:application/octet-stream;base64,AQID" }] })),
    "gltf",
    "/models/scene.gltf",
    noRead,
  );
  assert.match(JSON.parse(prepared.data).buffers[0].uri, /^blob:/);
  prepared.release();
  for (const uri of ["https://example.com/a.bin", "../secret.bin", "/secret.bin", "blob:foreign"]) {
    await assert.rejects(
      prepareModel(bytes(gltf({ buffers: [{ uri }] })), "gltf", "/models/scene.gltf", noRead),
      /modelExternalResources/,
    );
  }
});

test("GLB JSON and binary chunks are validated and resolved without a host read", async () => {
  let json = JSON.stringify(gltf({ buffers: [{ byteLength: 4 }] }));
  json += " ".repeat((4 - (json.length % 4)) % 4);
  const data = new Uint8Array(12 + 8 + json.length + 8 + 4);
  const view = new DataView(data.buffer);
  [0x46546c67, 2, data.length, json.length, 0x4e4f534a].forEach((n, i) => {
    view.setUint32(i * 4, n, true);
  });
  data.set(bytes(json), 20);
  view.setUint32(20 + json.length, 4, true);
  view.setUint32(24 + json.length, 0x004e4942, true);
  data.set([1, 2, 3, 4], 28 + json.length);
  assert.deepEqual(modelJson(data, "glb").binary, Uint8Array.of(1, 2, 3, 4));
  const prepared = await prepareModel(data, "glb", "/models/a.glb", async () => {
    throw new Error("Unexpected read");
  });
  assert.match(JSON.parse(prepared.data).buffers[0].uri, /^blob:/);
  prepared.release();
  view.setUint32(12, 0xffffffff, true);
  assert.throws(() => modelJson(data, "glb"), /modelFailed/);
});
