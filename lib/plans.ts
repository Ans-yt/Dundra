import { elementEnd } from "./message-markup";

// The HTML stays in the saved message. Only explicitly marked figures get a
// text substitute, including when a chat is reloaded, forked or summarized.
export const planSourceLimit = 250_000;
export type Plan = { start: number; end: number; html: string; caption: string; incomplete?: boolean };

function decode(value: string) {
  return value.replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
}

export function wrapPlan(html: string, caption: string) {
  const safe = caption.trim().replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return '<figure data-plan="' + safe + '">' + html + '</figure>';
}

export function plansIn(source: string): Plan[] {
  const plans: Plan[] = [];
  const pattern = /<figure\s+data-plan=(?:"([^"]*)"|'([^']*)')\s*>/gi;
  for (let match = pattern.exec(source); match; match = pattern.exec(source)) {
    const end = elementEnd(source, match.index, "figure");
    const html = source.slice(pattern.lastIndex, end).replace(/<\/figure\s*>$/i, "");
    plans.push({ start: match.index, end: end ?? source.length, incomplete: end === undefined, html, caption: decode(match[1] ?? match[2]).trim() });
    pattern.lastIndex = end ?? source.length;
  }
  return plans;
}

export function hasUnclosedPlan(source: string) {
  return !!plansIn(source).at(-1)?.incomplete;
}

export const unclosedPlanMessage = "Close the plan with </figure> so the rest of your message reaches the model.";

export function planContext(source: string) {
  let text = "", offset = 0;
  for (const plan of plansIn(source)) {
    text += source.slice(offset, plan.start) + (plan.caption ? "[Plan: " + plan.caption + "]" : "[Plan]");
    offset = plan.end;
  }
  return offset ? text + source.slice(offset) : source;
}

// Offer raw blocks in the editor without automatically changing their meaning.
export function planCandidates(source: string) {
  const blocks: Plan[] = [];
  function addRaw(from: number, to: number) {
    const raw = source.slice(from, to);
    const opening = /<(html|div|section|article|figure|table|details|style|main|svg|pre|aside)(?=[\s>])/gi;
    for (let tag = opening.exec(raw); tag; tag = opening.exec(raw)) {
      const stop = elementEnd(raw, tag.index, tag[1]);
      if (!stop) break;
      const doctype = tag[1].toLowerCase() === "html" && /<!doctype\s+html>\s*$/i.exec(raw.slice(0, tag.index));
      const start = from + (doctype ? doctype.index : tag.index), end = from + stop;
      const prev = blocks.at(-1);
      if (prev && prev.start >= from && /^[ \t]*(?:\r?\n[ \t]*)?$/.test(source.slice(prev.end, start))) {
        prev.end = end;
        prev.html = source.slice(prev.start, end);
      } else {
        blocks.push({ start, end, html: source.slice(start, end), caption: "" });
      }
      opening.lastIndex = stop;
    }
  }
  let offset = 0;
  for (const plan of plansIn(source)) {
    addRaw(offset, plan.start);
    blocks.push(plan);
    offset = plan.end;
  }
  addRaw(offset, source.length);
  return blocks;
}
