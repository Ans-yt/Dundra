const mediaTypes = ["image/jpeg","image/png","image/webp","image/gif","audio/wav","audio/mpeg","video/mp4","video/webm"];
export function attachmentKinds(audio:boolean,video:boolean) {
  return mediaTypes.filter(t=>t.startsWith("image/") || (audio && t.startsWith("audio/")) || (video && t.startsWith("video/")));
}
export const attachmentLimit = 8 * 1024 * 1024;

export const attachmentCount = 8;
export const batchLimit = 24 * 1024 * 1024;
export const mediaRequestLimit = 42_000_000;
export type Media = string | string[];
export const asFiles = (media?: Media | null) => typeof media === "string" ? [media] : media ?? [];

export function fileType(url: string) {
  return url.startsWith("data:") ? url.slice(5, url.indexOf(";")) : new URLSearchParams(url.split("?")[1]).get("type") ?? "";
}

export function fileSize(url: string) {
  if (!url.startsWith("data:")) return Number(new URLSearchParams(url.split("?")[1]).get("size"));
  return (url.length - url.indexOf(",") - 1) * 3 / 4 - (url.endsWith("==") ? 2 : url.endsWith("=") ? 1 : 0);
}

export function validMedia(value: unknown, allowed: string[], existing?: Media): value is Media {
  if (!Array.isArray(value) && typeof value !== "string") return false;
  const files = asFiles(value);
  return files.length > 0 && files.length <= attachmentCount
    && files.every(url => typeof url === "string" && (asFiles(existing).includes(url) || validAttachment(url, allowed)))
    && files.reduce((total, url) => total + fileSize(url), 0) <= batchLimit;
}

function validAttachment(url: string, allowed: string[]) {
  const comma = url.indexOf(",");
  if (!allowed.some(type => url.slice(0, comma) === "data:" + type + ";base64")) return false;
  const encoded = url.slice(comma + 1);
  const bytes = fileSize(url);
  return bytes > 0 && bytes <= attachmentLimit && encoded.length % 4 === 0 && /^[A-Za-z0-9+/]+={0,2}$/.test(encoded);
}

export function mediaParts(content: string, data: string | string[], quality: 'auto' | 'low' | 'high' = 'auto') {
  const files = (typeof data === "string" ? [data] : data).map(url => {
    const separator = url.indexOf(",");
    const mime = url.slice(5, separator - 7);
    if (mime.startsWith("image/")) return { type: "image_url", image_url: { url, ...(quality !== "auto" && { detail: quality }) } };
    if (mime.startsWith("video/")) return { type: "video_url", video_url: { url } };
    return { type: "input_audio", input_audio: { data: url.slice(separator + 1), format: mime === "audio/wav" ? "wav" : "mp3" } };
  });
  return [...(content ? [{ type: "text", text: content }] : []), ...files];
}
