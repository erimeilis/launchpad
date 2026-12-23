import { after, afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { setTimeout as wait } from "node:timers/promises";
import { createServer } from "vite";
import { JSDOM } from "jsdom";
import { act, createElement, StrictMode } from "react";

const { window } = new JSDOM('<div id="root"></div>', { url: "https://test.local/" });
for (const key of [
  "window",
  "document",
  "localStorage",
  "HTMLElement",
  "HTMLInputElement",
  "Node",
  "Element",
  "MouseEvent",
]) {
  globalThis[key] = window[key];
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
globalThis.confirm = () => true;
const { createRoot } = await import("react-dom/client");
const stub = fileURLToPath(new URL("./tauri.mjs", import.meta.url));
const vite = await createServer({
  configFile: false,
  appType: "custom",
  server: { middlewareMode: true, hmr: false, watch: null, ws: false },
  esbuild: { jsx: "automatic" },
  optimizeDeps: { noDiscovery: true },
  resolve: { alias: [{ find: /^(@tauri-apps\/api\/.*|react-i18next)$/, replacement: stub }] },
});
after(async () => {
  await vite.close();
  window.close();
});
const { catalog, events } = await vite.ssrLoadModule("/tests/tauri.mjs");
const { default: App } = await vite.ssrLoadModule("/src/App.tsx");
const $ = (selector) => document.querySelector(selector);
const icon = (title) => $('[title="' + title + '"]');
const read = (key) => JSON.parse(localStorage.getItem("launchpad-" + key));
const app = (name) => ({
  name,
  bundle_id: name,
  path: "/Applications/" + name + ".app",
  icon: null,
  tags: [],
});
const [a, b] = ["Alpha", "Beta"].map(app);
const saved = { folders: [{ id: "one", name: "Tools", apps: [a, b] }] };
let root;
async function mount(apps, storage = {}, strict = false) {
  catalog.apps = apps;
  for (const [key, value] of Object.entries(storage))
    localStorage.setItem("launchpad-" + key, JSON.stringify(value));
  root = createRoot($("#root"));
  const tree = createElement(App);
  await act(async () => root.render(strict ? createElement(StrictMode, null, tree) : tree));
}
afterEach(async () => {
  await act(async () => root?.unmount());
  events.clear();
  localStorage.clear();
});
async function scan(apps) {
  catalog.apps = apps;
  await act(async () => {
    for (const fn of events.get("apps-changed")) fn();
  });
}
async function mouse(target, type, x = 200) {
  document.elementsFromPoint = () => {
    const chain = [];
    for (let el = target; el; el = el.parentElement) chain.push(el);
    return chain;
  };
  await act(async () => {
    target.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX: x, clientY: 180 }));
  });
}
const click = (target) => mouse(target, "click");
const button = (key) =>
  [...document.querySelectorAll("button")].find((el) => el.textContent.includes(key));

test("01 resetting tags preserves saved folders", async () => {
  await mount([a, b], saved);
  await mouse($(".launchpad"), "contextmenu");
  await click(button("contextMenu.resetAllTags"));
  assert.deepEqual(read("folders"), saved.folders);
  assert.ok(icon("Tools"));
});
test("02 deleting a custom tag removes persisted assignments, including folder members", async () => {
  await mount([a, b], {
    ...saved,
    "custom-tags": [{ key: "custom-desk", label: "Desk", iconName: "StarIcon" }],
    "tag-assignments": { Alpha: ["custom-desk"], Beta: ["dev-tools", "custom-desk"] },
  });
  await mouse($(".launchpad"), "contextmenu");
  await click(button("contextMenu.customTags"));
  await click($('[aria-label="appContextMenu.deleteTag"]'));
  assert.deepEqual(read("tag-assignments"), { Alpha: [], Beta: ["dev-tools"] });
});
test("03 deleting an automatic folder keeps its members on the grid", async () => {
  await mount([{ ...a, source_folder: "Utilities" }]);
  await click(icon("Utilities"));
  await click(icon("Delete folder"));
  await click(button("folder.deleteFolder"));
  assert.equal(!!icon("Utilities"), false);
  assert.ok(icon("Alpha"));
});
test("04 releasing a drag inside an open folder keeps the app inside", async () => {
  await mount([a, b], saved);
  await click(icon("Tools"));
  await mouse(icon("Alpha"), "mousedown");
  await mouse(icon("Beta"), "mousemove", 300);
  await mouse(icon("Beta"), "mouseup", 300);
  assert.equal(read("folders")[0].apps.length, 2);
  await mouse(icon("Alpha"), "mousedown");
  await mouse($(".launchpad"), "mousemove", 300);
  await mouse($(".launchpad"), "mouseup", 300);
  assert.deepEqual(
    read("folders")[0].apps.map((x) => x.name),
    ["Beta"]
  );
});
const many = Array.from({ length: 71 }, (_, i) => app("App" + i));
test("05 dragging to the right edge uses the loaded page count", async () => {
  await mount(many);
  await mouse(icon("App0"), "mousedown");
  await mouse($(".launchpad"), "mousemove", 400);
  await mouse($(".launchpad"), "mousemove", window.innerWidth - 1);
  await act(async () => wait(550));
  assert.ok(icon("App70"));
});
test("06 an open folder drops removed apps on a new scan", async () => {
  await mount([a, b], saved);
  await click(icon("Tools"));
  assert.ok(icon("Alpha"));
  await scan([b]);
  assert.equal(!!icon("Alpha"), false);
  assert.ok(icon("Beta"));
});
test("07 a shrinking catalog cannot leave the grid on a nonexistent page", async () => {
  await mount(many);
  await click(icon("Page 2"));
  assert.ok(icon("App70"));
  await scan([a]);
  assert.ok(icon("Alpha"));
});
test("08 an event during an in-flight scan triggers a trailing scan", async () => {
  await mount([a]);
  const pending = Promise.withResolvers();
  await scan(pending.promise);
  await scan([b]);
  await act(async () => pending.resolve([a]));
  assert.ok(icon("Beta"));
});
test("09 removing the last app with the active built-in tag clears the filter", async () => {
  await mount([{ ...a, tags: ["dev-tools"] }, b]);
  await click(button("tags.devTools"));
  assert.equal(!!icon("Beta"), false);
  await scan([b]);
  assert.ok(icon("Beta"));
});
test("10 StrictMode re-mount does not duplicate catalog subscriptions", async () => {
  await mount([a], {}, true);
  assert.equal(events.get("apps-changed").size, 1);
});

test("guard: shrinking the catalog cancels an already armed edge switch", async () => {
  await mount(many);
  await mouse(icon("App0"), "mousedown");
  await mouse($(".launchpad"), "mousemove", 400);
  await mouse($(".launchpad"), "mousemove", window.innerWidth - 1);
  await scan(many.slice(0, 1));
  assert.ok(icon("App0"));
  await act(async () => wait(550));
  await mouse($(".launchpad"), "mouseup", 400);
  assert.ok(icon("App0"), "the remaining app must be visible after the delayed edge switch");
});
test("guard: a cancelled reset preserves tags as well as folders", async () => {
  await mount([a, b], { ...saved, "tag-assignments": { Alpha: ["dev-tools"], Beta: [] } });
  const confirm = globalThis.confirm;
  try {
    globalThis.confirm = () => false;
    await mouse($(".launchpad"), "contextmenu");
    await click(button("contextMenu.resetAllTags"));
    assert.deepEqual(read("folders"), saved.folders);
    assert.deepEqual(read("tag-assignments"), { Alpha: ["dev-tools"], Beta: [] });
  } finally {
    globalThis.confirm = confirm;
  }
});
test("guard: a completely empty scan clears the folder and permits recovery", async () => {
  await mount([a, b], saved);
  await click(icon("Tools"));
  await scan([]);
  assert.equal(!!icon("Alpha"), false);
  await scan([a, b]);
  assert.ok(icon("Tools"));
  assert.equal(!!icon("Alpha"), false);
  await click(icon("Tools"));
  assert.ok(icon("Beta"));
});
