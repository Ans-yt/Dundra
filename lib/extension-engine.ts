import { getQuickJS, shouldInterruptAfterDeadline, type QuickJSWASMModule } from "quickjs-emscripten";
import { RequestError } from "./http";

export { getQuickJS };
export type Bundle = { entry: string; files: Record<string, string> };
export type Invocation = {
  chat: { mes: string; is_user: boolean; extra?: object }[];
  event?: "MESSAGE_RECEIVED" | "MESSAGE_EDITED" | "MESSAGE_SWIPED";
  command?: string;
  argument?: string;
};
type Result = { commands: string[]; text?: string; extra?: object; error?: string };

// Guest code has no Node or browser bindings. Only strings cross the VM boundary.
const bridge = `
globalThis.console = { log(){}, info(){}, warn(){}, error(){}, debug(){} };
globalThis.structuredClone = value => JSON.parse(JSON.stringify(value));
globalThis.setup = ({chat, event, command, argument}) => {
  const handlers = new Map(), commands = new Map();
  const events = Object.fromEntries(["MESSAGE_RECEIVED","MESSAGE_EDITED","MESSAGE_SWIPED","GENERATION_ENDED"].map(name => [name,name]));
  let error;
  globalThis.toastr = { error(message) { error = String(message); }, info(){}, success(){}, warning(){} };
  const ctx = {
    chat, eventTypes: events, event_types: events,
    eventSource: { on(name, fn) {
      if (!events[name] || typeof fn !== "function") return;
      if (!handlers.has(name)) handlers.set(name, []);
      handlers.get(name).push(fn);
    } },
    updateMessageBlock(){}, async saveChat(){},
    SlashCommand: { fromProps: spec => spec },
    SlashCommandParser: { addCommandObject(spec) {
      if (/^[a-z][a-z0-9_-]{0,47}$/.test(spec.name) && typeof spec.callback === "function")
        commands.set(spec.name, spec.callback);
    } }
  };
  globalThis.SillyTavern = { getContext: () => ctx };
  globalThis.dispatch = async () => {
    const index = chat.length - 1;
    if (command) await commands.get(command)({}, argument);
    else if (event) {
      for (const fn of handlers.get(event) || []) await fn(index);
      if (event === "MESSAGE_RECEIVED" && !handlers.has(event))
        for (const fn of handlers.get("GENERATION_ENDED") || []) await fn(chat.length);
    }
    const target = chat[index];
    if (!commands.size && !handlers.size) throw Error("No supported chat hooks found.");
    return JSON.stringify({commands: [...commands.keys()], text: target?.mes, extra: target?.extra, error});
  };
};
`;

export function runGuest(engine: QuickJSWASMModule, bundle: Bundle, input: Invocation): Result {
  const runtime = engine.newRuntime();
  runtime.setMemoryLimit(48 * 1024 * 1024);
  runtime.setMaxStackSize(512 * 1024);
  runtime.setInterruptHandler(shouldInterruptAfterDeadline(Date.now() + 350));
  runtime.setModuleLoader(name => Object.hasOwn(bundle.files, name)
    ? bundle.files[name] : { error: new Error("Missing local module") });
  const vm = runtime.newContext();
  try {
    const code = bridge + "\nsetup(JSON.parse(" + JSON.stringify(JSON.stringify(input)) + "));" +
      "import(" + JSON.stringify("./" + bundle.entry) + ").then(() => dispatch())" +
      ".then(value => globalThis.__result = value).catch(e => globalThis.__result = JSON.stringify({error:String(e)}));";
    const start = vm.evalCode(code, "bootstrap.js", { type: "global" });
    if (start.error) {
      start.error.dispose();
      throw new RequestError("Extension failed to run or exceeded its time limit.");
    }
    start.value.dispose();
    const jobs = runtime.executePendingJobs(128);
    if (jobs.error) jobs.error.dispose();
    const output = vm.evalCode("globalThis.__result", "result.js", { type: "global" });
    if (output.error) {
      output.error.dispose();
      throw new RequestError("Extension returned no result.");
    }
    const raw = output.value.consume(value => vm.typeof(value) === "string" ? vm.getString(value) : "");
    if (!raw || raw.length > 9_000_000) throw new RequestError("Extension timed out or returned too much data.");
    const result: Result = JSON.parse(raw);
    if (typeof result?.error === "string") throw new RequestError(result.error.slice(0, 360));
    if (!Array.isArray(result?.commands) || result.commands.length > 64 ||
        result.commands.some(c => typeof c !== "string" || !/^[a-z][a-z0-9_-]{0,47}$/.test(c)))
      throw new RequestError("Invalid extension commands.");
    return result;
  } finally {
    vm.dispose();
    runtime.dispose();
  }
}
