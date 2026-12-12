import i18next from "i18next";
import JSZip from "jszip";
import { StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import { initReactI18next } from "react-i18next";
import { ModelReading } from "../../src/canvas/nodes/preview/ModelReading";
import en from "../../src/i18n/locales/en.json";
import "../../src/canvas/styles/reading.css";

void i18next.use(initReactI18next).init({ lng: "en", resources: { en: { translation: en } } });
const encode = (bytes: Uint8Array) =>
  `data:application/octet-stream;base64,${btoa(Array.from(bytes, (n) => String.fromCharCode(n)).join(""))}`;
const textSource = (text: string) => encode(new TextEncoder().encode(text));
const positions = new Uint8Array(new Float32Array([-1, -1, 0, 1, -1, 0, 0, 1, 0]).buffer);
function gltf(uri?: string) {
  return {
    asset: { version: "2.0" },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, material: 0 }] }],
    materials: [
      {
        doubleSided: true,
        pbrMetallicRoughness: { baseColorFactor: [0.1, 0.7, 0.8, 1], metallicFactor: 0 },
      },
    ],
    accessors: [
      {
        bufferView: 0,
        componentType: 5126,
        count: 3,
        type: "VEC3",
        min: [-1, -1, 0],
        max: [1, 1, 0],
      },
    ],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: positions.byteLength }],
    buffers: [{ byteLength: positions.byteLength, ...(uri ? { uri } : {}) }],
  };
}
function glb() {
  let json = JSON.stringify(gltf());
  json += " ".repeat((4 - (json.length % 4)) % 4);
  const bytes = new Uint8Array(28 + json.length + positions.byteLength);
  const view = new DataView(bytes.buffer);
  [0x46546c67, 2, bytes.length, json.length, 0x4e4f534a].forEach((n, index) => {
    view.setUint32(index * 4, n, true);
  });
  bytes.set(new TextEncoder().encode(json), 20);
  view.setUint32(20 + json.length, positions.byteLength, true);
  view.setUint32(24 + json.length, 0x004e4942, true);
  bytes.set(positions, 28 + json.length);
  return encode(bytes);
}
function animatedGltf() {
  const bytes = new Uint8Array(
    new Float32Array([
      -1, -1, 0, 1, -1, 0, 0, 1, 0, 0, 3, 0, 0, 0, 0.8, 0, 0, 1, 1, 1, 0.5, 0.5, 0.5,
    ]).buffer,
  );
  const model = gltf(encode(bytes));
  model.buffers[0].byteLength = bytes.length;
  model.bufferViews.push(
    { buffer: 0, byteOffset: 36, byteLength: 8 },
    { buffer: 0, byteOffset: 44, byteLength: 24 },
    { buffer: 0, byteOffset: 68, byteLength: 24 },
  );
  return textSource(
    JSON.stringify({
      ...model,
      accessors: [
        ...model.accessors,
        { bufferView: 1, componentType: 5126, count: 2, type: "SCALAR", min: [0], max: [3] },
        { bufferView: 2, componentType: 5126, count: 2, type: "VEC3" },
        { bufferView: 3, componentType: 5126, count: 2, type: "VEC3" },
      ],
      animations: ["translation", "scale"].map((path, i) => ({
        name: path,
        samplers: [{ input: 1, output: 2 + i }],
        channels: [{ sampler: 0, target: { node: 0, path } }],
      })),
    }),
  );
}

function pointCloud() {
  const header = new TextEncoder().encode(
    "ply\nformat binary_little_endian 1.0\nelement vertex 3\nproperty float x\nproperty float y\nproperty float z\nend_header\n",
  );
  const data = new Uint8Array(header.length + positions.length);
  data.set(header);
  data.set(positions, header.length);
  return encode(data);
}

async function threeMF(cyclic = false) {
  const zip = new JSZip();
  zip.file(
    "_rels/.rels",
    '<Relationships><Relationship Target="3D/part.model" Id="r1"/></Relationships>',
  );
  const mesh = `<mesh>
    <vertices>
      <vertex x="-1" y="-1" z="0"/><vertex x="1" y="-1" z="0"/>
      <vertex x="0" y="1" z="0"/><vertex x="0" y="0" z="2"/>
    </vertices>
    <triangles>
      <triangle v1="0" v2="2" v3="1"/><triangle v1="0" v2="1" v3="3"/>
      <triangle v1="1" v2="2" v3="3"/><triangle v1="2" v2="0" v3="3"/>
    </triangles>
  </mesh>`;
  zip.file(
    "3D/part.model",
    `<model unit="millimeter" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">
    <resources><object id="1" type="model">${mesh}</object>
    <object id="2" type="model"><components><component objectid="${cyclic ? 2 : 1}"/></components></object>
    </resources><build><item objectid="2"/></build>
  </model>`,
  );
  return encode(await zip.generateAsync({ type: "uint8array", compression: "DEFLATE" }));
}

const collada = `<COLLADA xmlns="http://www.collada.org/2005/11/COLLADASchema" version="1.4.1">
  <asset><up_axis>Y_UP</up_axis></asset>
  <library_geometries><geometry id="triangle"><mesh>
    <source id="positions">
      <float_array id="coords" count="9">-1 -1 0 1 -1 0 0 1 0</float_array>
      <technique_common><accessor source="#coords" count="3" stride="3"/></technique_common>
    </source>
    <vertices id="vertices"><input semantic="POSITION" source="#positions"/></vertices>
    <polylist count="1"><input semantic="VERTEX" source="#vertices" offset="0"/>
      <vcount>3</vcount><p>0 1 2</p>
    </polylist>
  </mesh></geometry></library_geometries>
  <library_nodes><node id="part"><instance_geometry url="#triangle"/></node></library_nodes>
  <library_visual_scenes><visual_scene id="view">
    <node id="root"><instance_node url="#part"/></node>
  </visual_scene></library_visual_scenes>
  <scene><instance_visual_scene url="#view"/></scene>
</COLLADA>`;

const sources: Record<string, string> = {
  obj: textSource(
    "mtllib colors.mtl\nv -1 -1 0\nv 1 -1 0\nv 0 1 0\nv 0 0 1\nf 1 2 3\nf 1 4 2\nf 2 4 3\nf 3 4 1\n",
  ),
  stl: textSource(
    "solid triangle\nfacet normal 0 0 1\nouter loop\nvertex -1 -1 0\nvertex 1 -1 0\nvertex 0 1 0\nendloop\nendfacet\nendsolid triangle\n",
  ),
  gltf: textSource(JSON.stringify(gltf(encode(positions)))),
  animated: animatedGltf(),
  glb: glb(),
  ply: textSource(`ply
format ascii 1.0
element vertex 4
property float x
property float y
property float z
property uchar red
property uchar green
property uchar blue
element face 1
property list uchar int vertex_indices
end_header
-1 -1 0 255 0 0
1 -1 0 0 255 0
1 1 0 0 0 255
-1 1 0 255 200 0
4 0 1 2 3
`),
  points: pointCloud(),
  fbx: textSource(`; FBX 7.4.0 project file
FBXHeaderExtension:  {
\tFBXVersion: 7400
}
Objects:  {
\tGeometry: 1, "Geometry::Triangle", "Mesh" {
\t\tVertices: *9 {
\t\t\ta: -1,-1,0,1,-1,0,0,1,0
\t\t}
\t\tPolygonVertexIndex: *3 {
\t\t\ta: 0,1,-3
\t\t}
\t}
\tModel: 2, "Model::Triangle", "Mesh" {
\t}
\tTexture: 3, "Texture::Color", "" {
\t\tFileName: "a.png"
\t}
\tVideo: 4, "Video::Color", "Clip" {
\t\tRelativeFilename: "https://preview-test.invalid/a.png"
\t}
\tAnimationStack: 5, "AnimStack::Turn", "" {
\t}
\tAnimationLayer: 6, "AnimLayer::Base", "" {
\t}
\tAnimationCurveNode: 7, "AnimCurveNode::R", "" {
\t}
\tAnimationCurve: 8, "AnimCurve::Y", "" {
\t\tKeyTime: *2 {
\t\t\ta: 0,92372316000
\t\t}
\t\tKeyValueFloat: *2 {
\t\t\ta: 0,90
\t\t}
\t}
}
Connections:  {
\tC: "OO",1,2
\tC: "OO",2,0
\tC: "OO",4,3
\tC: "OO",6,5
\tC: "OO",7,6
\tC: "OP",7,2,"Lcl Rotation"
\tC: "OP",8,7,"d|Y"
}
`),
  "3mf": await threeMF(),
  cyclic: await threeMF(true),
  dae: textSource(collada),
  cyclicDae: textSource(collada.replace('url="#part"', 'url="#root"')),
  largeDae: textSource(collada.replace("<vcount>3", "<vcount>999999999")),
  external: textSource(JSON.stringify(gltf("https://preview-test.invalid/mesh.bin"))),
  local: textSource(JSON.stringify(gltf("mesh.bin"))),
};
Object.assign(window, {
  __TAURI_INTERNALS__: {
    invoke: async (command: string, args: { path: string }) => {
      if (command !== "read_file_data" || args.path !== "/models/mesh.bin")
        throw new Error("Unexpected host request");
      return {
        data: encode(positions).split(",")[1],
        mime: "application/octet-stream",
        size: positions.byteLength,
      };
    },
  },
});

function Fixture() {
  const [format, setFormat] = useState("obj");
  const [broken, setBroken] = useState(false);
  const [visible, setVisible] = useState(true);
  const [active, setActive] = useState(true);
  const extensions: Record<string, string> = {
    animated: "gltf",
    external: "gltf",
    local: "gltf",
    points: "ply",
    cyclic: "3mf",
    cyclicDae: "dae",
    largeDae: "dae",
  };
  const extension = extensions[format] ?? format;
  return (
    <>
      <select
        aria-label="Format"
        value={format}
        onChange={(event) => setFormat(event.target.value)}
      >
        {Object.keys(sources).map((value) => (
          <option key={value}>{value}</option>
        ))}
      </select>
      <button type="button" onClick={() => setBroken(!broken)}>
        Toggle broken
      </button>
      <button type="button" onClick={() => setVisible(!visible)}>
        Toggle viewer
      </button>
      <button type="button" onClick={() => setActive(!active)}>
        Toggle active
      </button>
      <section aria-label="Model" style={{ width: 640, height: 480 }}>
        {visible && (
          <ModelReading
            source={broken ? textSource("broken") : sources[format]}
            active={active}
            path={`/models/sample.${extension}`}
            name={`sample.${extension}`}
          />
        )}
      </section>
    </>
  );
}
const root = document.getElementById("root");
if (!root) throw new Error("Missing fixture root");
createRoot(root).render(
  <StrictMode>
    <Fixture />
  </StrictMode>,
);
