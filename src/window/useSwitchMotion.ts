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

    const enter = () => {
      const target = document.querySelector<HTMLElement>(selector);
      if (!target || (target.dataset.sessionCanvas ?? target.dataset.terminal) !== id) return;
      return target.animate([{ translate: `${x * 24}px ${y * 16}px` }, { translate: "0 0" }], {
        duration: 180,
        easing: "cubic-bezier(0.16, 1, 0.3, 1)",
        fill: "backwards",
      });
    };
    // Start before the selected canvas paints. A new terminal's portal may mount one frame later.
    let animation = enter();
    let frame: number | undefined;
    if (!animation) {
      frame = requestAnimationFrame(() => {
        animation = enter();
      });
    }
    return () => {
      if (frame !== undefined) cancelAnimationFrame(frame);
      animation?.cancel();
    };
  }, [id, tabIndex, terminalIndex, selector]);
}
