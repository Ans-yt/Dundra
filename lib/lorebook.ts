export const loreEntryLimit = 1000;
export const loreImageLimit = 3;
export const loreImageBytes = 1_048_576;
export const lorebookFileLimit = 12_000_000;
export type LoreScope = "character" | "persona" | "chat";

export type LoreEntry = {
  id: string;
  name: string;
  keys: string[];
  secondary_keys: string[];
  content: string;
  images?: string[];
  enabled: boolean;
  constant: boolean;
  match_whole_words?: boolean;
  allow_partial_words?: boolean;
  selective: boolean;
  selectiveLogic?: number;
  case_sensitive: boolean;
  position: "before_char" | "after_char" | "at_depth";
  depth?: number;
  role?: "system" | "user" | "assistant";
  probability?: number;
  insertion_order: number;
  scanDepth?: number;
  automationId?: string;
  excludeRecursion?: boolean;
  preventRecursion?: boolean;
  delayUntilRecursion?: boolean | number;
  ignoreBudget?: boolean;
  group?: string;
  useGroupScoring?: boolean;
  groupOverride?: boolean;
  groupWeight?: number;
  sticky?: number;
  cooldown?: number;
  delay?: number;
  characters?: string[];
  tags?: string[];
  characterTags?: string[];
  excludeCharacters?: boolean;
  triggers?: string[];
};

export type Lorebook = { id: string; version?: string; name: string; scan_depth: number; recursive_scanning?: boolean; token_budget?: number; image_attachments?: boolean; entries: LoreEntry[] };

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function string(value: unknown, max: number) {
  return typeof value === "string" ? value.slice(0, max) : "";
}

function list(value: unknown) {
  if (typeof value === "string") {
    value = /^\/[^\n]+\/[a-z]*$/i.test(value.trim()) ? [value] : value.split(/[\n,]/);
  }
  return (Array.isArray(value) ? value : []).map(key => string(key, 200).trim()).filter(Boolean).slice(0, 100);
}

function integer(value: unknown, fallback: number, min: number, max: number) {
  return typeof value === "number" && Number.isInteger(value) ? Math.max(min, Math.min(max, value)) : fallback;
}

export type LoreMatch = { id: string; reason: string; active: boolean; tokens: number };
export type LoreResult = { matches: LoreMatch[]; tokens: number; images: number };

export function blankLoreEntry(): LoreEntry {
  return { id: crypto.randomUUID(), name: "", keys: [], secondary_keys: [], content: "", enabled: true, constant: false,
    selective: false, case_sensitive: false, match_whole_words: true, position: "before_char", insertion_order: 100 };
}

function readLoreImages(value: unknown): string[] | undefined {
  if (value === undefined) return;
  if (!Array.isArray(value) || value.length > loreImageLimit) throw Error("Use up to three images per lorebook entry.");
  if (value.some(image => typeof image !== "string" || image.length > Math.ceil(loreImageBytes / 3) * 4 + 32 ||
    !/^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$/.test(image))) {
    throw Error("Choose PNG, JPEG, WebP, or GIF images up to 1 MB each.");
  }
  return value.length ? value : undefined;
}

export function readLorebook(input: unknown, fallbackName = "Untitled lorebook"): Omit<Lorebook, "id"> {
  const root = object(input);
  const data = object(root.data);
  const raw = root.character_book ?? data.character_book ?? (data.entries ? data : input);
  const book = object(raw);
  const source = Array.isArray(raw) ? raw : book.entries ?? (typeof book.content === "string" ? [book] : undefined);
  if (!source || typeof source !== "object") {
    throw Error("This JSON does not contain a lorebook. Choose a list of lore entries or a file with an entries field.");
  }
  const entries = Array.isArray(source) ? source : Object.values(object(source));
  if (entries.length > loreEntryLimit) throw Error(`This lorebook has ${entries.length} entries. The limit is ${loreEntryLimit}.`);
  if (entries.some(entry => typeof object(entry).content !== "string")) {
    throw Error("Each lorebook entry needs a text content field.");
  }
  const recursive = book.recursive_scanning ?? book.recursiveScanning;
  const seen = new Set<string>();
  return {
    name: string(book.name, 100).trim() || fallbackName.slice(0, 100),
    scan_depth: integer(book.scan_depth ?? book.scanDepth, 4, 1, 100),
    recursive_scanning: recursive == null
      ? entries.some(value => Boolean(object(value).delayUntilRecursion || object(object(value).extensions).delay_until_recursion))
      : recursive === true,
    token_budget: integer(book.token_budget ?? book.tokenBudget, 0, 0, 1000000),
    image_attachments: book.image_attachments === true,
    entries: entries.map((value, index) => {
      const entry = object(value);
      const ext = object(entry.extensions);
      const savedId = string(entry.id, 64) || String(entry.uid ?? index).slice(0, 64);
      const filter = object(entry.characterFilter ?? entry.character_filter ?? ext.character_filter ?? ext.characterFilter);
      const depth = entry.scanDepth ?? ext.scan_depth;
      const role = entry.role ?? ext.role;
      const recursion = entry.delayUntilRecursion ?? ext.delay_until_recursion;
      const id = savedId && !seen.has(savedId) ? savedId : crypto.randomUUID();
      seen.add(id);
      return {
        id, name: string(entry.name ?? entry.comment, 100),
        keys: list(entry.keys ?? entry.key ?? entry.keywords), secondary_keys: list(entry.secondary_keys ?? entry.keysecondary ?? entry.secondaryKeys),
        scanDepth: depth == null ? undefined : integer(depth, 4, 0, 100),
        automationId: string(entry.automationId ?? ext.automation_id, 150),
        excludeRecursion: (entry.excludeRecursion ?? ext.exclude_recursion) === true,
        preventRecursion: (entry.preventRecursion ?? ext.prevent_recursion) === true,
        delayUntilRecursion: typeof recursion === "number" ? integer(recursion, 0, 0, 100) : recursion === true,
        ignoreBudget: (entry.ignoreBudget ?? ext.ignore_budget) === true,
        group: string(entry.group ?? ext.group, 200),
        groupWeight: integer(entry.groupWeight ?? ext.group_weight, 100, 0, 10000),
        groupOverride: (entry.groupOverride ?? ext.group_override) === true,
        useGroupScoring: (entry.useGroupScoring ?? ext.use_group_scoring) === true,
        sticky: integer(entry.sticky ?? ext.sticky, 0, 0, 10000),
        cooldown: integer(entry.cooldown ?? ext.cooldown, 0, 0, 10000),
        delay: integer(entry.delay ?? ext.delay, 0, 0, 10000),
        // Imported entry tags organize the book. Only explicit character filters limit activation.
        tags: list(entry.tags), characters: list(entry.characters ?? filter.names),
        characterTags: list(entry.characterTags ?? entry.character_tags ?? filter.tags),
        excludeCharacters: (entry.excludeCharacters ?? filter.isExclude) === true,
        triggers: list(entry.triggers ?? ext.triggers),
        content: string(entry.content, id.startsWith("memory-through-") ? lorebookFileLimit : 20_000),
        images: typeof book.image_attachments === "boolean" ? readLoreImages(entry.images) : undefined,
        enabled: entry.enabled !== false && entry.disable !== true,
        constant: entry.constant === true, selective: entry.selective === true,
        ...((entry.selectiveLogic ?? ext.selective_logic) != null && { selectiveLogic: integer(entry.selectiveLogic ?? ext.selective_logic, 0, 0, 3) }),
        // Older exports wrote match_whole_words: false even when the user never chose it.
        match_whole_words: entry.allow_partial_words !== true,
        allow_partial_words: entry.allow_partial_words === true,
        case_sensitive: (entry.case_sensitive ?? entry.caseSensitive ?? ext.case_sensitive) === true,
        ...(role != null && { role: role === 1 || role === "user" ? "user" as const : role === 2 || role === "assistant" ? "assistant" as const : "system" as const }),
        depth: integer(entry.depth ?? ext.depth, 4, 0, 100),
        probability: (entry.useProbability ?? ext.useProbability ?? ext.use_probability) === false ? 100 : integer(entry.probability ?? ext.probability, 100, 0, 100),
        position: entry.position === "at_depth" || entry.position === 4 || ext.position === 4 ? "at_depth" as const : entry.position === "after_char" || entry.position === 1 || ext.position === 1 ? "after_char" as const : "before_char" as const,
        insertion_order: integer(entry.insertion_order ?? entry.order, 100, -10000, 10000),
      };
    }),
  };
}

export function withEmbeddedLore(embedded: unknown, books: Lorebook[]) {
  if (!embedded) return books;
  try { return [{ ...readLorebook(embedded, "Character card"), image_attachments: false }, ...books]; }
  catch { return books; }
}
