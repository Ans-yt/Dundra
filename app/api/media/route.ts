import { workspaceRequest } from "../../../lib/access";
import { failure, RequestError } from "../../../lib/http";
import { fileType } from "../../../lib/attachment";
import { chatFile, storedImage } from "../../../lib/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(request: Request) {
  try {
    workspaceRequest(request);
    const params = new URL(request.url).searchParams;
    const kind = params.get("kind");
    const id = params.get("id");
    if (kind === "attachment" && id) {
      const url = chatFile(id);
      const bytes = Buffer.from(url.slice(url.indexOf(",") + 1), "base64");
      const headers = new Headers({ "Content-Type": fileType(url), "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-store", "Accept-Ranges": "bytes" });
      const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.get("Range") ?? "");
      if (range) {
        const start = Number(range[1]);
        const end = range[2] ? Math.min(Number(range[2]), bytes.length - 1) : bytes.length - 1;
        if (start > end) return new Response(null, { status: 416, headers: { "Content-Range": "bytes */" + bytes.length } });
        headers.set("Content-Range", "bytes " + start + "-" + end + "/" + bytes.length);
        return new Response(bytes.subarray(start, end + 1), { headers, status: 206 });
      }
      return new Response(bytes, { headers });
    }
    if (!id || (kind !== "persona" && kind !== "background")) throw new RequestError("Image unavailable.", 404);
    const asset = storedImage(kind, id);
    if (!asset) throw new RequestError("Image unavailable.", 404);
    return new Response(new Uint8Array(asset.image), { headers: {
      "Content-Type": asset.mime, "X-Content-Type-Options": "nosniff", "Cache-Control": "no-store",
    } });
  } catch (error) { return failure(error); }
}
