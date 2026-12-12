import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Box3,
  DirectionalLight,
  GridHelper,
  Group,
  HemisphereLight,
  MOUSE,
  PerspectiveCamera,
  Scene,
  Vector3,
  WebGLRenderer,
} from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { modelFormat } from "../../../lib/filePreview";
import { ZOOM_EVENT, zoomed } from "../../../lib/zoom";
import { sourceBytes } from "./documentSource";
import { type ModelPlayback, ModelTimeline, modelPlayback } from "./ModelTimeline";
import { defaultLight, type ModelActions, ModelTools } from "./ModelTools";
import { loadModel } from "./modelLoader";
import { MODEL_BYTE_LIMIT, ModelError, type ModelFailure } from "./modelSource";
import "./modelReading.css";

function addLighting(scene: Scene) {
  const lights = new Group();
  const fill = new HemisphereLight(0xffffff, 0x566173);
  const key = new DirectionalLight(0xffffff);
  key.position.set(-1, 2, 3);
  const rim = new DirectionalLight(0xd0e5ff);
  rim.position.set(2, 1, -3);
  lights.add(key, rim);
  scene.add(fill, lights);
  const adjust = ({ brightness, direction, ambient }: typeof defaultLight) => {
    const scale = brightness / 100;
    key.intensity = 2.2 * scale;
    rim.intensity = 1.3 * scale;
    fill.intensity = 1.4 * scale * (ambient / 100);
    lights.rotation.y = (direction * Math.PI) / 180;
  };
  adjust(defaultLight);
  return adjust;
}

export function ModelReading({
  source,
  name,
  path,
  active = true,
}: {
  source: string;
  name: string;
  path: string;
  active?: boolean;
}) {
  const { t } = useTranslation();
  const help = useId();
  const host = useRef<HTMLDivElement>(null);
  const [actions, setActions] = useState<(ModelActions & { playback?: ModelPlayback }) | null>(
    null,
  );
  const [status, setStatus] = useState<"loading" | "ready" | ModelFailure>("loading");
  const [materialsIgnored, setMaterialsIgnored] = useState(false);
  const format = modelFormat(path);

  useEffect(() => {
    const element = host.current;
    if (!element) return;
    const controller = new AbortController();
    const { signal } = controller;
    let renderer: WebGLRenderer | undefined;
    let controls: OrbitControls | undefined;
    let dispose: (() => void) | undefined;
    let observer: ResizeObserver | undefined;
    setStatus("loading");
    setMaterialsIgnored(false);
    setActions(null);
    const release = () => {
      controller.abort();
      observer?.disconnect();
      controls?.dispose();
      dispose?.();
      dispose = undefined;
      renderer?.dispose();
      renderer?.forceContextLoss();
      renderer = undefined;
      element.replaceChildren();
    };
    void (async () => {
      try {
        if (!format) throw new ModelError("modelFailed");
        if (source.length > Math.ceil((MODEL_BYTE_LIMIT * 4) / 3) + 256)
          throw new ModelError("modelTooLarge");
        const loaded = await loadModel(sourceBytes(source), format, path, signal);
        if (signal.aborted) {
          loaded.dispose();
          return;
        }
        dispose = loaded.dispose;
        const bounds = new Box3().setFromObject(loaded.model);
        const center = bounds.getCenter(new Vector3());
        const radius = bounds.getSize(new Vector3()).length() / 2;
        if (
          bounds.isEmpty() ||
          !Number.isFinite(radius) ||
          radius <= 0 ||
          ![center.x, center.y, center.z].every(Number.isFinite)
        )
          throw new ModelError("modelEmpty");

        // Keep camera distances and control sensitivity independent of the model's units.
        const content = new Group();
        content.add(loaded.model);
        content.scale.setScalar(1 / radius);
        content.position.copy(center).multiplyScalar(-1 / radius);
        const scene = new Scene();
        const lighting = loaded.lit ? addLighting(scene) : undefined;
        const grid = new GridHelper(4, 20, 0x6985a6, 0x8795a9);
        grid.position.y = (bounds.min.y - center.y) / radius - 0.001;
        grid.material.transparent = true;
        grid.material.opacity = 0.45;
        grid.material.depthWrite = false;
        grid.visible = false;
        signal.addEventListener("abort", () => grid.dispose(), { once: true });
        scene.add(content, grid);
        const camera = new PerspectiveCamera(45, 1, 0.001, 1000);
        try {
          renderer = new WebGLRenderer({ antialias: true, alpha: true });
        } catch {
          throw new ModelError("modelWebGLUnavailable");
        }
        renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
        renderer.domElement.setAttribute("aria-label", name);
        renderer.domElement.setAttribute("aria-describedby", help);
        renderer.domElement.setAttribute("role", "img");
        renderer.domElement.tabIndex = 0;
        element.append(renderer.domElement);
        controls = new OrbitControls(camera, renderer.domElement);
        controls.mouseButtons.MIDDLE = MOUSE.PAN;
        // Keep the browser's middle-button autoscroll from taking over a pan.
        renderer.domElement.addEventListener(
          "mousedown",
          (event) => {
            if (event.button === 1) event.preventDefault();
          },
          { signal },
        );
        controls.minDistance = 0.01;
        controls.maxDistance = 100;
        const render = () => renderer?.render(scene, camera);
        renderer.domElement.addEventListener(
          "webglcontextlost",
          () => setStatus("modelWebGLUnavailable"),
          { signal },
        );
        renderer.domElement.addEventListener(
          "webglcontextrestored",
          () => {
            render();
            setStatus("ready");
          },
          { signal },
        );
        const resize = () => {
          const width = element.clientWidth;
          const height = element.clientHeight;
          if (!renderer || !width || !height) return;
          camera.aspect = width / height;
          // Keep the shorter dimension fitted, including after a split or tab resize.
          camera.zoom = Math.min(camera.aspect, 1);
          // OrbitControls scales a pan by viewport height, even in a narrow pane.
          if (controls) controls.panSpeed = 1 / camera.zoom;
          camera.updateProjectionMatrix();
          renderer.setSize(width, height);
          render();
        };
        const fit = () => {
          const distance = 1.1 / Math.sin((camera.fov * Math.PI) / 360);
          camera.position.set(1, 0.75, 1.5).setLength(distance);
          controls?.target.set(0, 0, 0);
          controls?.update();
        };
        element.addEventListener(
          ZOOM_EVENT,
          (event) => {
            const step = (event as CustomEvent).detail;
            if (step === 0) fit();
            else if (controls && (step === -1 || step === 1)) {
              const { target } = controls;
              camera.position.sub(target).divideScalar(zoomed(1, step)).add(target);
              controls.update();
            }
          },
          { signal },
        );
        fit();
        controls.addEventListener("change", render);
        resize();
        observer = new ResizeObserver(resize);
        observer.observe(element);
        setActions({
          controls,
          fit,
          playback: modelPlayback(loaded.model, render, signal),
          grid(visible) {
            grid.visible = visible;
            render();
          },
          lighting:
            lighting &&
            ((settings) => {
              lighting(settings);
              render();
            }),
          wireframe: loaded.surfaces.size
            ? (enabled) => {
                for (const material of loaded.surfaces) material.wireframe = enabled;
                render();
              }
            : undefined,
        });
        setMaterialsIgnored(loaded.materialsIgnored);
        setStatus("ready");
      } catch (error) {
        if (signal.aborted) return;
        release();
        setStatus(error instanceof ModelError ? error.reason : "modelFailed");
      }
    })();
    return release;
  }, [source, format, name, path, help]);

  return (
    <div className="model-reading nodrag nopan nowheel">
      {status !== "ready" && (
        <p
          className="file-preview__document-status"
          role={status === "loading" ? "status" : "alert"}
        >
          {t(`filePreview.${status}`)}
        </p>
      )}
      {materialsIgnored && (
        <p className="model-reading__note">{t("filePreview.modelMaterialsIgnored")}</p>
      )}
      <div className="model-reading__stage">
        <span id={help} hidden>
          {t("filePreview.modelControls")}
        </span>
        <div className="model-reading__viewport" ref={host} />
        {actions && <ModelTools name={name} actions={actions} hidden={status !== "ready"} />}
        {actions?.playback && status === "ready" && (
          <ModelTimeline playback={actions.playback} active={active} />
        )}
      </div>
    </div>
  );
}
