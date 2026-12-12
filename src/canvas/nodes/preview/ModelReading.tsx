import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Box3,
  DirectionalLight,
  Group,
  HemisphereLight,
  PerspectiveCamera,
  Scene,
  Vector3,
  WebGLRenderer,
} from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { modelFormat } from "../../../lib/filePreview";
import { ZOOM_EVENT, zoomed } from "../../../lib/zoom";
import { sourceBytes } from "./documentSource";
import { loadModel } from "./modelLoader";
import { MODEL_BYTE_LIMIT, ModelError, type ModelFailure } from "./modelSource";
import "./modelReading.css";

export function ModelReading({
  source,
  name,
  path,
}: {
  source: string;
  name: string;
  path: string;
}) {
  const { t } = useTranslation();
  const host = useRef<HTMLDivElement>(null);
  const fit = useRef<(() => void) | null>(null);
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
    const release = () => {
      controller.abort();
      observer?.disconnect();
      controls?.dispose();
      dispose?.();
      dispose = undefined;
      renderer?.dispose();
      renderer?.forceContextLoss();
      renderer = undefined;
      fit.current = null;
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
        const light = new DirectionalLight(0xffffff, 2.2);
        light.position.set(-1, 2, 3);
        const rim = new DirectionalLight(0xd0e5ff, 1.3);
        rim.position.set(2, 1, -3);
        scene.add(content, new HemisphereLight(0xffffff, 0x566173, 1.4), light, rim);
        const camera = new PerspectiveCamera(45, 1, 0.001, 1000);
        try {
          renderer = new WebGLRenderer({ antialias: true, alpha: true });
        } catch {
          throw new ModelError("modelWebGLUnavailable");
        }
        renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
        renderer.domElement.setAttribute("aria-label", name);
        renderer.domElement.setAttribute("role", "img");
        renderer.domElement.tabIndex = 0;
        element.append(renderer.domElement);
        controls = new OrbitControls(camera, renderer.domElement);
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
          camera.updateProjectionMatrix();
          renderer.setSize(width, height);
          render();
        };
        fit.current = () => {
          const distance = 1.1 / Math.sin((camera.fov * Math.PI) / 360);
          camera.position.set(1, 0.75, 1.5).setLength(distance);
          controls?.target.set(0, 0, 0);
          controls?.update();
        };
        element.addEventListener(
          ZOOM_EVENT,
          (event) => {
            const step = (event as CustomEvent).detail;
            if (step === 0) fit.current?.();
            else if (controls && (step === -1 || step === 1)) {
              const { target } = controls;
              camera.position.sub(target).divideScalar(zoomed(1, step)).add(target);
              controls.update();
            }
          },
          { signal },
        );
        fit.current();
        controls.addEventListener("change", render);
        resize();
        observer = new ResizeObserver(resize);
        observer.observe(element);
        setMaterialsIgnored(loaded.materialsIgnored);
        setStatus("ready");
      } catch (error) {
        if (signal.aborted) return;
        release();
        setStatus(error instanceof ModelError ? error.reason : "modelFailed");
      }
    })();
    return release;
  }, [source, format, name, path]);

  return (
    <div className="model-reading nodrag nopan nowheel">
      <div className="file-preview__document-tools">
        <span>{format?.toUpperCase()}</span>
        <button type="button" disabled={status !== "ready"} onClick={() => fit.current?.()}>
          {t("filePreview.fitView")}
        </button>
        {status === "ready" && (
          <span className="model-reading__hint">{t("filePreview.modelControls")}</span>
        )}
      </div>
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
      <div className="model-reading__viewport" ref={host} />
    </div>
  );
}
