import { type RefObject, useEffect, useLayoutEffect, useRef } from "react";

type Bounds = { left: number; top: number; width: number; height: number };

/** Keep surviving content in place while a removed pane's sibling fills its space. */
export function usePaneReflow(
  host: RefObject<HTMLElement | null>,
  attribute: "data-canvas-pane" | "data-layout-pane",
  id: string | undefined,
  enabled: boolean,
) {
  const previous = useRef(new Map<string, Bounds>());
  const pending = useRef<Map<string, Bounds> | null>(null);
  const animations = useRef(new Map<HTMLElement, Animation>());
  const canvas = useRef(id);
  useLayoutEffect(() => {
    const root = host.current;
    if (canvas.current !== id || !enabled) {
      previous.current = new Map();
      pending.current = null;
      canvas.current = id;
    }
    if (!root || !enabled) return;
    const elements = [
      ...root.querySelectorAll<HTMLElement>(`:scope > [${attribute}]:not([hidden])`),
    ];
    const measure = () => {
      const next = new Map(
        elements.map((element) => [
          element.getAttribute(attribute) ?? "",
          {
            left: element.offsetLeft,
            top: element.offsetTop,
            width: element.offsetWidth,
            height: element.offsetHeight,
          },
        ]),
      );
      if ([...previous.current.keys()].some((key) => !next.has(key)))
        pending.current = previous.current;
      if (!next.size || [...next.keys()].some((key) => !previous.current.has(key)))
        pending.current = null;
      const before = pending.current;
      if (before) {
        let moved = false;
        for (const element of elements) {
          const key = element.getAttribute(attribute) ?? "";
          const from = before.get(key);
          const to = next.get(key);
          if (
            !from ||
            !to ||
            !from.width ||
            !from.height ||
            !to.width ||
            !to.height ||
            (Math.abs(from.left - to.left) <= 1 &&
              Math.abs(from.top - to.top) <= 1 &&
              Math.abs(from.width - to.width) <= 1 &&
              Math.abs(from.height - to.height) <= 1)
          )
            continue;
          moved = true;
          animations.current.get(element)?.cancel();
          if (matchMedia("(prefers-reduced-motion: reduce)").matches) continue;
          const animation = element.animate(
            [
              {
                transformOrigin: "top left",
                transform: `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${from.width / to.width}, ${from.height / to.height})`,
              },
              { transformOrigin: "top left", transform: "none" },
            ],
            { duration: 300, easing: "cubic-bezier(0.16, 1, 0.3, 1)" },
          );
          animations.current.set(element, animation);
          animation.onfinish = () => animations.current.delete(element);
        }
        // The miniature receives its new geometry one render after the removal.
        if (moved) pending.current = null;
      }
      previous.current = next;
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    for (const element of elements) observer.observe(element);
    return () => observer.disconnect();
  });
  // biome-ignore lint/correctness/useExhaustiveDependencies: stop motion when the canvas changes or is hidden
  useEffect(
    () => () => {
      for (const animation of animations.current.values()) animation.cancel();
      animations.current.clear();
    },
    [id, enabled],
  );
}
