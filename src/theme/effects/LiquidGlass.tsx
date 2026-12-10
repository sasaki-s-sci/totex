import glass from "./liquid-glass.css?inline";
import lens from "./liquid-glass-lens.svg?inline";
import { useStyleSheet } from "./sheet";

export function LiquidGlass() {
  useStyleSheet("liquid-glass", glass);
  return (
    <svg width="0" height="0" aria-hidden="true" focusable="false" style={{ position: "absolute" }}>
      <defs>
        <filter
          id="totex-liquid-glass-lens"
          x="0%"
          y="0%"
          width="100%"
          height="100%"
          colorInterpolationFilters="sRGB"
        >
          <feImage href={lens} preserveAspectRatio="none" result="lens" />
          <feDisplacementMap
            in="SourceGraphic"
            in2="lens"
            scale="16"
            xChannelSelector="R"
            yChannelSelector="G"
          />
        </filter>
      </defs>
    </svg>
  );
}
