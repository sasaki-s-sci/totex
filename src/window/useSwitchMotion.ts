import { useLayoutEffect, useRef } from "react";

export function useSwitchMotion(
  selector: string,
  id: string | undefined,
  tabIndex: number,
  terminalIndex = 0,
) {
  const previous = useRef({ id, tabIndex, terminalIndex });
  useLayoutEffect(() => {
    const before = previous.current;
    previous.current = { id, tabIndex, terminalIndex };
    if (
      !id ||
      !before.id ||
      id === before.id ||
      matchMedia("(prefers-reduced-motion: reduce)").matches
    )
      return;
    const x = Math.sign(tabIndex - before.tabIndex);
    // Ctrl+Up selects the higher terminal number inside a canvas.
    const y = x ? 0 : Math.sign(before.terminalIndex - terminalIndex);
    if (!x && !y) return;

    let animation: Animation | undefined;
    // A newly created terminal joins its sidebar host after the selection commits.
    const frame = requestAnimationFrame(() => {
      animation = document
        .querySelector(selector)
        ?.animate([{ translate: `${x * 24}px ${y * 16}px` }, { translate: "0 0" }], {
          duration: 180,
          easing: "cubic-bezier(0.16, 1, 0.3, 1)",
        });
    });
    return () => {
      cancelAnimationFrame(frame);
      animation?.cancel();
    };
  }, [id, tabIndex, terminalIndex, selector]);
}
