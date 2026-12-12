import DOMPurify from "dompurify";
import JSZip from "jszip";
import { validateZip, zipEntries } from "./boundedZip.ts";

const EPUB_LIMITS = {
  maxEntry: 8 * 1024 * 1024,
  tooLarge: () => new Error("epub-too-large"),
};

export function validateEpubZip(bytes: Uint8Array) {
  validateZip(bytes, EPUB_LIMITS);
}

export const EPUB_POLICY =
  "default-src 'none'; script-src 'none'; style-src 'unsafe-inline' blob: data:; img-src blob: data:; font-src blob: data:; media-src blob: data:; base-uri 'none'; form-action 'none'";

export function internalEpubLink(value: string): boolean {
  return (
    ![...value].some(
      (character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127,
    ) &&
    !/^(?:[a-z][a-z\d+.-]*:|[/\\]{2})/i.test(value.trim()) &&
    !value.includes("\\")
  );
}

export function cleanEpubDocument(text: string, chapter: boolean, generated = false): string {
  if (!chapter) {
    const xml = new DOMParser().parseFromString(text, "application/xml");
    if (xml.querySelector("parsererror")) throw new Error("invalid-epub");
    for (const element of xml.querySelectorAll("*")) {
      for (const attribute of [...element.attributes]) {
        if (
          ["href", "src", "full-path"].includes(attribute.localName) &&
          !internalEpubLink(attribute.value)
        )
          element.removeAttributeNode(attribute);
      }
    }
    return new XMLSerializer().serializeToString(xml);
  }
  const page = DOMPurify.sanitize(text, {
    ALLOWED_URI_REGEXP: /^(?:(?:blob|data):|[^a-z]|[a-z+.-]+(?:[^a-z+.-:]|$))/i,
    WHOLE_DOCUMENT: true,
    RETURN_DOM: true,
    ADD_TAGS: ["link"],
    ADD_ATTR: ["epub:type", "xmlns:epub"],
    FORBID_TAGS: [
      "script",
      "noscript",
      "iframe",
      "frame",
      "frameset",
      "object",
      "embed",
      "base",
      "meta",
      "form",
      "foreignObject",
      "animate",
      "animateMotion",
      "animateTransform",
      "set",
      "discard",
    ],
    FORBID_ATTR: [
      "target",
      "ping",
      "download",
      "srcset",
      "action",
      "formaction",
      "autoplay",
      "autofocus",
      "contenteditable",
    ],
  }) as HTMLElement;
  for (const element of page.querySelectorAll("*")) {
    for (const attribute of [...element.attributes]) {
      if (
        ["href", "src", "poster", "background"].includes(attribute.localName) &&
        !internalEpubLink(attribute.value) &&
        !(generated && /^(?:blob:|data:)/i.test(attribute.value))
      )
        element.removeAttributeNode(attribute);
    }
  }
  page.setAttribute("xmlns:epub", "http://www.idpf.org/2007/ops");
  const head =
    page.querySelector("head") ??
    page.insertBefore(document.createElement("head"), page.firstChild);
  const policy = document.createElement("meta");
  policy.setAttribute("http-equiv", "Content-Security-Policy");
  policy.setAttribute("content", EPUB_POLICY);
  head.prepend(policy);
  return new XMLSerializer().serializeToString(page);
}

export async function prepareEpub(bytes: Uint8Array, signal: AbortSignal): Promise<ArrayBuffer> {
  const result = new JSZip();
  for await (const { name, data } of zipEntries(bytes, signal, EPUB_LIMITS)) {
    if (/\.(?:xhtml|html|htm|xml|opf|ncx)$/i.test(name)) {
      result.file(
        name,
        cleanEpubDocument(new TextDecoder().decode(data), /\.(?:xhtml|html|htm)$/i.test(name)),
      );
    } else {
      result.file(name, data);
    }
  }
  if (!result.file("META-INF/container.xml")) throw new Error("invalid-epub");
  return result.generateAsync({ type: "arraybuffer", compression: "STORE" });
}
