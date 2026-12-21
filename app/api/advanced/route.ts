import { workspaceRequest } from "../../../lib/access";
import { advancedConfig, saveAdvanced } from "../../../lib/store";
import { importRules, importPreset, type Preset, type SavedPreset } from "../../../lib/tavern";
import { applyRules } from "../../../lib/regex-server";
import { field, fields, failure, RequestError } from "../../../lib/http";
export const dynamic = "force-dynamic";

function readPreset(value: unknown): SavedPreset {
  if (!value || typeof value !== "object") throw Error("Invalid preset.");
  const { name, preset, bundledRegex } = value as Record<string, unknown>;
  if (typeof name !== "string" || !name.trim()) throw Error("Name the preset.");
  return { name, preset: importPreset(preset as Preset),
    ...(typeof bundledRegex === "boolean" && { bundledRegex }) };
}

export async function GET(req:Request) {
  try { workspaceRequest(req); return Response.json(advancedConfig(), {headers:{"Cache-Control":"no-store"}}); } catch(e) {return failure(e);}
}
export async function POST(req:Request) {
  try {
    workspaceRequest(req);
    const cfg = await fields(req, 3000000);
    const current = advancedConfig();
    const previousLibrary = current.library;
    const chat = cfg.chatId === undefined ? undefined : {
      id: field(cfg, "chatId", 64, true),
      profileId: field(cfg, "profileId", 64, true),
      preset: cfg.selected === null ? null : field(cfg, "selected", 512),
    };
    if (chat && cfg.selected === undefined) throw new RequestError("Choose a chat preset.");
    try {
      if (cfg.action === "preview-regex") {
        if (!current.enabled || !current.regex) throw Error("Enable regex scripts to test a rule.");
        if (typeof cfg.text !== "string" || cfg.text.length > 40_000) throw Error("Enter up to 40,000 characters to test.");
        const [rule] = importRules(cfg.rule);
        if (!rule) throw Error("Enter a regex script.");
        const sample = { ...rule, disabled: false, placement: [1], promptOnly: false, markdownOnly: false };
        const result = applyRules({ ...current, rules: [sample] }, cfg.text, 1, "save", -1, "You", "Character");
        return Response.json({ text: result });
      }
      for (const key of ["enabled","regex","presets","audio","video"] as const) if (typeof cfg[key] === "boolean") current[key] = cfg[key];
      if (cfg.rules !== undefined) current.rules = importRules(cfg.rules);
      if (cfg.library !== undefined) {
        if (!Array.isArray(cfg.library)) throw Error("Invalid preset list.");
        current.library = cfg.library.map(readPreset);
      }
      if (cfg.savePreset !== undefined) {
        const entry = readPreset(cfg.savePreset);
        const index = current.library.findIndex(item => item.name === entry.name);
        if (index < 0) current.library.push(entry);
        else current.library[index] = entry;
      }
      if (typeof cfg.removePreset === "string") {
        current.library = current.library.filter(item => item.name !== cfg.removePreset);
      }
      if (!chat && typeof cfg.selected === "string") current.selected = cfg.selected;
      if (!current.library.some(p=>p.name===current.selected)) current.selected = "";
    } catch(e) {throw new RequestError(e instanceof Error ? e.message : "Invalid advanced settings.");}
    const removed = previousLibrary === current.library ? [] : previousLibrary
      .filter(old => !current.library.some(entry => entry.name === old.name))
      .map(entry => entry.name);
    saveAdvanced(current, chat, removed);
    return Response.json(current);
  } catch(e) {return failure(e);}
}
