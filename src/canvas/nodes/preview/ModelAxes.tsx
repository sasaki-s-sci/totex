import { memo, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Vector3 } from "three";
import type { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";

const axes = [
  ["right", "X", 1, 0, 0],
  ["left", "X", -1, 0, 0],
  ["top", "Y", 0, 1, 0],
  ["bottom", "Y", 0, -1, 0],
  ["front", "Z", 0, 0, 1],
  ["back", "Z", 0, 0, -1],
] as const;

export const ModelAxes = memo(function ModelAxes({ controls }: { controls: OrbitControls }) {
  const { t } = useTranslation();
  const dial = useRef<HTMLDivElement>(null);
  const focusAxis = useRef<string | null>(null);
  const drag = useRef({ x: 0, y: 0, radians: 0, moved: false });
  const [rotation, setRotation] = useState(() => controls.object.quaternion.clone().invert());

  useLayoutEffect(() => {
    const orientation = controls.object.quaternion;
    const last = orientation.clone();
    const sync = () => {
      if (Math.abs(last.dot(orientation)) > 1 - 1e-10) return;
      last.copy(orientation);
      setRotation(orientation.clone().invert());
    };
    controls.addEventListener("change", sync);
    return () => controls.removeEventListener("change", sync);
  }, [controls]);

  // Snapping merges the two buttons on that axis. Keep focus on the remaining end.
  useLayoutEffect(() => {
    if (!focusAxis.current) return;
    dial.current
      ?.querySelector<HTMLButtonElement>(`button[data-axis="${focusAxis.current}"]`)
      ?.focus({ preventScroll: true });
    focusAxis.current = null;
  });

  // Project the three world axes using the same camera as the model.
  const ends = axes.map(([name, axis, x, y, z]) => {
    const direction = new Vector3(x, y, z);
    const point = direction.clone().applyQuaternion(rotation);
    return {
      name,
      axis,
      direction,
      negative: x + y + z < 0,
      x: 50 + 36 * point.x,
      y: 50 - 36 * point.y,
      depth: point.z,
    };
  });
  return (
    <div
      ref={dial}
      className="model-axes"
      title={t("filePreview.modelTools.axes")}
      onPointerDown={(event) => {
        if (!event.isPrimary || event.button !== 0 || !(event.target instanceof Element)) return;
        event.target.setPointerCapture(event.pointerId);
        drag.current = {
          x: event.clientX,
          y: event.clientY,
          radians: Math.PI / event.currentTarget.clientWidth,
          moved: false,
        };
      }}
      onPointerMove={(event) => {
        if (
          !event.isPrimary ||
          !(event.target instanceof Element) ||
          !event.target.hasPointerCapture(event.pointerId)
        )
          return;
        const dx = event.clientX - drag.current.x;
        const dy = event.clientY - drag.current.y;
        if (!drag.current.moved) {
          if (Math.hypot(dx, dy) < 3) return;
          // An axis end can move or disappear during a drag.
          event.currentTarget.setPointerCapture(event.pointerId);
          drag.current.moved = true;
        }
        drag.current.x = event.clientX;
        drag.current.y = event.clientY;
        const { radians } = drag.current;
        const polar = Math.min(Math.PI, Math.max(0, controls.getPolarAngle() - dy * radians));
        controls.object.position
          .setFromSphericalCoords(
            controls.getDistance(),
            polar,
            controls.getAzimuthalAngle() - dx * radians,
          )
          .add(controls.target);
        controls.update();
      }}
    >
      <svg aria-hidden="true" viewBox="0 0 100 100" fill="none" stroke="currentColor">
        <circle
          cx="50"
          cy="50"
          r="48"
          strokeWidth="2.5"
          strokeDasharray="0.9 5.383"
          opacity=".42"
        />
        <path d="M50 0v6m0 88v6M0 50h6m88 0h6" opacity=".7" />
        {ends.map(({ name, axis, x, y, negative }) => (
          <line
            key={name}
            data-axis={axis}
            x1="50"
            y1="50"
            x2={x}
            y2={y}
            strokeWidth={negative ? 1 : 1.8}
            strokeDasharray={negative ? "3 2" : undefined}
          />
        ))}
        <circle cx="50" cy="50" r="2.5" />
      </svg>
      {ends.map(({ name, axis, direction, x, y, depth, negative }) => {
        // When aligned, both ends coincide. Leave the opposite view clickable.
        if (depth > 0.99999) return null;
        const label = t(`filePreview.modelTools.${name}`);
        return (
          <button
            key={name}
            type="button"
            data-axis={axis}
            data-negative={negative || undefined}
            aria-label={label}
            title={`${label} (${negative ? "−" : "+"}${axis})`}
            style={{ left: `${x}%`, top: `${y}%`, zIndex: Math.round(100 * depth) + 101 }}
            onClick={(event) => {
              if (event.detail && drag.current.moved) return;
              focusAxis.current = axis;
              const distance = controls.getDistance();
              controls.object.position
                .copy(direction)
                .multiplyScalar(distance)
                .add(controls.target);
              controls.update();
            }}
          >
            {negative && depth > -0.99999 ? "−" : axis}
          </button>
        );
      })}
    </div>
  );
});
