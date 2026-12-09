import { createRoot } from "react-dom/client";
import { HtmlReading } from "../../src/canvas/nodes/preview/HtmlReading";

const root = document.getElementById("root");
if (!root) throw new Error("Missing fixture root");
createRoot(root).render(
  <section style={{ width: 640, height: 480 }}>
    <HtmlReading path="/tmp/reorder.html" />
  </section>,
);
