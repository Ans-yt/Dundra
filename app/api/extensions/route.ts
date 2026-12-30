import { workspaceRequest } from "../../../lib/access";
import { database } from "../../../lib/store";
import { archiveBytes, changeExtension, extensionList, githubArchive, installExtension } from "../../../lib/extensions";
import { failure, field, fields } from "../../../lib/http";

export async function GET(req: Request) {
  try {
    workspaceRequest(req);
    return Response.json(extensionList(database()), { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return failure(error); }
}

export async function POST(req: Request) {
  try {
    workspaceRequest(req);
    const db = database();
    if (req.headers.get("content-type") === "application/zip") {
      await installExtension(db, await archiveBytes(req), "");
    } else {
      const body = await fields(req, 2048);
      const action = field(body, "action", 20, true);
      if (action === "install") {
        const { bytes, source } = await githubArchive(field(body, "url", 300, true));
        await installExtension(db, bytes, source);
      } else changeExtension(db, action, field(body, "id", 64, true));
    }
    return Response.json(extensionList(db));
  } catch (error) { return failure(error); }
}
