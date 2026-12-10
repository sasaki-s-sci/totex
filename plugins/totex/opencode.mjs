import { fileURLToPath } from "node:url";

const bridge = fileURLToPath(new URL("./bridge.mjs", import.meta.url));

/** @satisfies {import("@opencode/plugin").Plugin.Plugin} */
export default {
  id: "totex",
  async setup(ctx) {
    if (ctx.location.workspaceID) return;
    const registration = await ctx.mcp.transform((editor) => {
      if (!editor.get("totex"))
        editor.set("totex", {
          type: "local",
          command: ["node", bridge, "mcp", "opencode"],
          environment: { TOTEX_MCP_URL: "", TOTEX_MCP_TOKEN: "" },
        });
    });
    return () => registration.dispose();
  },
};
