const mediaTypes = ["image/jpeg","image/png","image/webp","image/gif","audio/wav","audio/mpeg","video/mp4","video/webm"];
export function attachmentKinds(audio:boolean,video:boolean) {
  return mediaTypes.filter(t=>t.startsWith("image/") || (audio && t.startsWith("audio/")) || (video && t.startsWith("video/")));
}
export const attachmentLimit = 8 * 1024 * 1024;

export function validAttachment(url: string, allowed: string[]) {
  const comma = url.indexOf(",");
  if (!allowed.some(type => url.slice(0, comma) === "data:" + type + ";base64")) return false;
  const encoded = url.slice(comma + 1);
  const bytes = encoded.length * 3 / 4 - (encoded.endsWith("==") ? 2 : encoded.endsWith("=") ? 1 : 0);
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
