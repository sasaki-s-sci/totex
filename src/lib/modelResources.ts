import { sourceBytes } from "../canvas/nodes/preview/documentSource";
import { readFileData } from "../folder/api";
import { modelResourcePath } from "./modelResourcePath";

/** Adjacent buffers and textures go through the same bounded host API as the model. */
export async function localModelResource(
  modelPath: string,
  uri: string,
): Promise<Uint8Array<ArrayBuffer>> {
  const file = await readFileData(modelResourcePath(modelPath, uri));
  if (file.data === null) throw new Error("modelTooLarge");
  return sourceBytes(file.data);
}
