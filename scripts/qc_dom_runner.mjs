/** Run the offline workbench against its public datasets without a browser or npm packages. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const root = fileURLToPath(new URL("../", import.meta.url));
const prototypes = [
  "p1_audit_workbench", "p2_rare_cancer_navigator", "p3_trajectory_forecaster",
  "p4_discovery_studio", "p5_local_copilot_hub",
];
const faultSelector = '[data-qc-fault-boundary="true"]';

function compileSelector(selector) {
  // The workbench uses selector lists, descendant/child combinators, and simple compounds.
  const tokens = /\s+|[,>]|[.#]?[\w-]+|\[([\w-]+)(?:(\^?=)"((?:\\.|[^"\\])*)")?\]/gy;
  const branches = [[]];
  let compound = [];
  let direct = false;
  function finishCompound() {
    if (!compound.length) return;
    branches.at(-1).push({ tests: compound, direct });
    compound = [];
    direct = false;
  }
  while (tokens.lastIndex < selector.length) {
    const token = tokens.exec(selector);
    if (!token) throw new Error(`Unsupported DOM selector: ${selector}`);
    const [value, attr, operator, operand] = token;
    if (/^\s/.test(value)) {
      finishCompound();
    } else if (value === ">") {
      finishCompound();
      direct = true;
    } else if (value === ",") {
      finishCompound();
      branches.push([]);
    } else if (attr) {
      const expected = operand?.replace(/\\(.)/g, "$1");
      compound.push((node) => {
        const actual = node.getAttribute(attr);
        if (operator === "=") return actual === expected;
        if (operator === "^=") return actual?.startsWith(expected);
        return actual !== null;
      });
    } else if (value.startsWith(".")) {
      compound.push((node) => node.classList.contains(value.slice(1)));
    } else if (value.startsWith("#")) {
      compound.push((node) => node.id === value.slice(1));
    } else {
      compound.push((node) => node.localName === value);
    }
  }
  finishCompound();

  function matches(node, branch, index) {
    const part = branch[index];
    if (!part || !node || !part.tests.every((test) => test(node))) return false;
    if (index === 0) return true;
    let parent = node.parentElement;
    while (parent) {
      if (matches(parent, branch, index - 1)) return true;
      if (part.direct) break;
      parent = parent.parentElement;
    }
    return false;
  }
  return (node) => branches.some((branch) => matches(node, branch, branch.length - 1));
}

class DomEvent {
  constructor(type, options = {}) {
    Object.assign(this, { type, bubbles: false, cancelable: false, defaultPrevented: false }, options);
  }

  preventDefault() {
    if (this.cancelable) this.defaultPrevented = true;
  }

  stopPropagation() {
    this.stopped = true;
  }
}

class EventHost {
  #listeners = new Map();

  addEventListener(type, callback) {
    if (!this.#listeners.has(type)) this.#listeners.set(type, new Set());
    this.#listeners.get(type).add(callback);
  }

  removeEventListener(type, callback) {
    this.#listeners.get(type)?.delete(callback);
  }

  dispatchEvent(event) {
    event.target = this;
    for (let host = this; host; host = host.parentElement) {
      event.currentTarget = host;
      for (const callback of [...(host.#listeners.get(event.type) ?? [])]) {
        callback.call(host, event);
      }
      if (!event.bubbles || event.stopped) break;
    }
    event.currentTarget = null;
    return !event.defaultPrevented;
  }
}

class Element extends EventHost {
  constructor(tag, ownerDocument, namespaceURI = "http://www.w3.org/1999/xhtml") {
    super();
    this.nodeType = 1;
    this.ownerDocument = ownerDocument;
    this.namespaceURI = namespaceURI;
    this.localName = tag;
    this.tagName = namespaceURI.endsWith("xhtml") ? tag.toUpperCase() : tag;
    this.childNodes = [];
    this.parentElement = null;
    this.attributes = new Map();
    this.style = Object.create(null);

    const dataAttribute = (key) => "data-" + key.replace(/[A-Z]/g, (letter) => "-" + letter.toLowerCase());
    this.dataset = new Proxy({}, {
      get: (_, key) => this.getAttribute(dataAttribute(key)) ?? undefined,
      set: (_, key, value) => {
        this.setAttribute(dataAttribute(key), value);
        return true;
      },
    });
    const classes = () => this.className.split(/\s+/).filter(Boolean);
    this.classList = {
      contains: (name) => classes().includes(name),
      add: (...names) => { this.className = [...new Set([...classes(), ...names])].join(" "); },
      remove: (...names) => { this.className = classes().filter((name) => !names.includes(name)).join(" "); },
      toggle: (name, force = !classes().includes(name)) => {
        if (force) this.classList.add(name);
        else this.classList.remove(name);
        return force;
      },
    };
  }

  setAttribute(name, value) {
    this.attributes.set(name, String(value));
    if (name === "style") {
      for (const declaration of String(value).split(";")) {
        const colon = declaration.indexOf(":");
        if (colon < 0) continue;
        const key = declaration.slice(0, colon).trim().replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
        this.style[key] = declaration.slice(colon + 1).trim();
      }
    }
  }

  getAttribute(name) { return this.attributes.get(name) ?? null; }
  hasAttribute(name) { return this.attributes.has(name); }
  removeAttribute(name) { this.attributes.delete(name); }

  get children() { return this.childNodes.filter((node) => node.nodeType === 1); }
  get firstElementChild() { return this.children[0] ?? null; }
  get textContent() { return this.childNodes.map((node) => node.textContent).join(""); }

  set textContent(value) {
    this.replaceChildren();
    if (value != null && value !== "") this.append(String(value));
  }

  appendChild(node) {
    node.parentElement?.removeChild(node);
    this.childNodes.push(node);
    node.parentElement = this;
    return node;
  }

  append(...nodes) {
    for (const node of nodes) {
      this.appendChild(typeof node === "string" ? this.ownerDocument.createTextNode(node) : node);
    }
  }

  removeChild(node) {
    const index = this.childNodes.indexOf(node);
    if (index < 0) throw new Error("Cannot remove a node from a different parent");
    this.childNodes.splice(index, 1);
    node.parentElement = null;
    return node;
  }

  replaceChildren(...nodes) {
    for (const node of this.childNodes) node.parentElement = null;
    this.childNodes = [];
    this.append(...nodes);
  }

  remove() { this.parentElement?.removeChild(this); }

  contains(node) {
    for (let cursor = node; cursor; cursor = cursor.parentElement) {
      if (cursor === this) return true;
    }
    return false;
  }

  *descendants() {
    for (const node of this.children) {
      yield node;
      yield* node.descendants();
    }
  }

  querySelectorAll(selector) {
    const matches = compileSelector(selector);
    return [...this.descendants()].filter(matches);
  }

  querySelector(selector) {
    const matches = compileSelector(selector);
    for (const node of this.descendants()) {
      if (matches(node)) return node;
    }
    return null;
  }

  closest(selector) {
    const matches = compileSelector(selector);
    for (let node = this; node; node = node.parentElement) {
      if (matches(node)) return node;
    }
    return null;
  }

  get options() { return this.querySelectorAll("option"); }

  get selectedOptions() {
    const options = this.options;
    const selected = options.filter((option) => option.selected);
    if (this.multiple) return selected;
    if (selected.length) return selected.slice(-1);
    return this.selectionCleared ? [] : options.filter((option) => !option.disabled).slice(0, 1);
  }

  get value() {
    if (this.localName === "select") return this.selectedOptions[0]?.value ?? "";
    if (this.currentValue !== undefined) return this.currentValue;
    if (this.localName === "textarea") return this.textContent;
    if (this.localName === "option") return this.getAttribute("value") ?? this.textContent;
    return this.getAttribute("value") ?? (this.type === "checkbox" || this.type === "radio" ? "on" : "");
  }

  set value(value) {
    value = String(value);
    if (this.localName !== "select") {
      this.currentValue = value;
      return;
    }
    const options = this.options;
    const selected = options.find((option) => option.value === value);
    for (const option of options) option.selected = option === selected;
    this.selectionCleared = !selected;
  }

  add(option, before = null) {
    const next = typeof before === "number" ? this.options[before] : before;
    if (!next) return this.appendChild(option);
    option.remove();
    const parent = next.parentElement;
    parent.childNodes.splice(parent.childNodes.indexOf(next), 0, option);
    option.parentElement = parent;
  }

  createTHead() {
    return this.children.find((node) => node.localName === "thead") ??
      this.appendChild(this.ownerDocument.createElement("thead"));
  }

  createTBody() { return this.appendChild(this.ownerDocument.createElement("tbody")); }

  insertRow(index = -1) {
    const section = this.localName === "table"
      ? this.children.filter((node) => ["thead", "tbody", "tfoot"].includes(node.localName)).at(-1) ?? this.createTBody()
      : this;
    return section.insertTableItem("tr", index);
  }

  insertCell(index = -1) { return this.insertTableItem("td", index); }

  insertTableItem(tag, index) {
    const node = this.ownerDocument.createElement(tag);
    if (index === -1 || index === this.children.length) return this.appendChild(node);
    const next = this.children[index];
    if (!next) throw new RangeError(`Invalid table position ${index}`);
    this.childNodes.splice(this.childNodes.indexOf(next), 0, node);
    node.parentElement = this;
    return node;
  }

  click() {
    if (!this.disabled) this.dispatchEvent(new DomEvent("click", { bubbles: true, cancelable: true }));
  }

  focus() { this.ownerDocument.activeElement = this; }
}

for (const [property, attr] of Object.entries({ id: "id", className: "class", htmlFor: "for", name: "name", type: "type" })) {
  Object.defineProperty(Element.prototype, property, {
    get() { return this.getAttribute(attr) ?? ""; },
    set(value) { this.setAttribute(attr, value); },
  });
}
for (const property of ["disabled", "hidden", "multiple", "open", "required", "readOnly"]) {
  Object.defineProperty(Element.prototype, property, {
    get() { return this.hasAttribute(property.toLowerCase()); },
    set(value) {
      if (value) this.setAttribute(property.toLowerCase(), "");
      else this.removeAttribute(property.toLowerCase());
    },
  });
}
for (const property of ["checked", "selected"]) {
  const state = Symbol(property);
  Object.defineProperty(Element.prototype, property, {
    get() { return this[state] ?? this.hasAttribute(property); },
    set(value) { this[state] = Boolean(value); },
  });
}

class Document extends EventHost {
  constructor() {
    super();
    this.documentElement = this.createElement("html");
    this.body = this.documentElement.appendChild(this.createElement("body"));
    this.activeElement = this.body;
  }

  createElement(tag) { return new Element(tag.toLowerCase(), this); }
  createElementNS(namespace, tag) { return new Element(tag, this, namespace); }
  createTextNode(value) { return { nodeType: 3, textContent: String(value), parentElement: null }; }
  getElementById(id) {
    return [...this.documentElement.descendants()].find((node) => node.id === id) ?? null;
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null; }
  querySelectorAll(selector) {
    const matches = compileSelector(selector);
    return [this.documentElement, ...this.documentElement.descendants()].filter(matches);
  }
}

class DomFormData extends FormData {
  constructor(form) {
    super();
    if (!form) return;
    for (const field of form.querySelectorAll("input, select, textarea")) {
      if (!field.name || field.disabled || ["submit", "button", "reset", "file"].includes(field.type)) continue;
      if (["checkbox", "radio"].includes(field.type) && !field.checked) continue;
      const values = field.localName === "select" ? field.selectedOptions.map((option) => option.value) : [field.value];
      for (const value of values) this.append(field.name, value);
    }
  }
}

function createWindow(assets, errors) {
  const window = new EventHost();
  const document = new Document();
  const storage = new Map();
  const location = new URL("https://cme.invalid/");
  const capture = (callback) => (...args) => {
    try {
      callback(...args);
    } catch (error) {
      errors.push(String(error));
    }
  };
  Object.assign(window, {
    window, document, assets, location, URL, URLSearchParams, Blob, performance,
    Event: DomEvent, CustomEvent: DomEvent, FormData: DomFormData,
    console: { ...console, log: console.error, info: console.error, debug: console.error },
    setTimeout: (callback, delay, ...args) => setTimeout(capture(callback), delay, ...args).unref(),
    clearTimeout,
    queueMicrotask: (callback) => queueMicrotask(capture(callback)),
    navigator: {},
    localStorage: {
      getItem: (key) => storage.get(String(key)) ?? null,
      setItem: (key, value) => storage.set(String(key), String(value)),
      removeItem: (key) => storage.delete(String(key)),
      clear: () => storage.clear(),
    },
    history: { replaceState: (_state, _title, url) => { location.href = new URL(url, location).href; } },
    matchMedia: (media) => Object.assign(new EventHost(), { media, matches: false }),
    getComputedStyle: (element) => element.style,
    fetch: (url) => { throw new Error(`Unexpected network request for ${url}`); },
    addEventListener: window.addEventListener.bind(window),
    removeEventListener: window.removeEventListener.bind(window),
    dispatchEvent: window.dispatchEvent.bind(window),
  });
  return window;
}

function loadManifest() {
  // The Python server owns URL aliases and the HTML owns module order.
  const source = `
import json
from qc_check import ASSETS, ROOT, read_page
print(json.dumps({
    "assets": ASSETS,
    "scripts": [url for kind, url in read_page(ROOT / ASSETS["/"][0]).references if kind == "module"],
}))
`;
  return JSON.parse(execFileSync(process.argv[2] || "python3", ["-B", "-c", source], {
    cwd: join(root, "scripts"), encoding: "utf8",
  }));
}

function checkStage(CME, document, prototypeId, expectedIds, faultId = null) {
  const stage = document.getElementById("cme-workbench-stage");
  const shell = stage?.querySelector(`[data-prototype-id="${prototypeId}"]`);
  assert.ok(shell?.textContent.trim(), `No domain content rendered for ${prototypeId}`);
  const handles = CME.workbench.getMountedHandles();
  assert.deepEqual(Array.from(handles, (handle) => handle.featureId).sort(), [...expectedIds].sort());
  const hosts = shell.querySelectorAll(".cme-feature-host");
  assert.equal(hosts.length, handles.length, `Wrong number of DOM feature hosts in ${prototypeId}`);
  for (const handle of handles) {
    const expected = handle.featureId === faultId ? "error" : "ok";
    assert.equal(handle.status, expected, `${handle.featureId}/${handle.variant}: ${handle.error?.stack ?? handle.status}`);
    const host = shell.querySelector(`[data-instance-id="${handle.instanceId}"]`);
    assert.ok(host?.children.length && host.textContent.trim(), `Empty feature host for ${handle.featureId}`);
    assert.equal(host.dataset.featureId, handle.featureId);
    assert.equal(host.dataset.variant, handle.variant);
  }
  const boundaries = stage.querySelectorAll(faultSelector);
  assert.equal(boundaries.length, faultId ? 1 : 0, "Unexpected number of fault boundaries");
  if (faultId) {
    assert.equal(boundaries[0].dataset.featureId, faultId);
    assert.equal(boundaries[0].closest(".cme-feature-host")?.dataset.featureId, faultId);
  }
  return { shell, handles };
}

async function run(report) {
  const manifest = loadManifest();
  const assetFiles = Object.entries(manifest.assets).filter(([url]) => /\.(json|csv)$/.test(url));
  const assets = Object.fromEntries(assetFiles.map(([url, [path]]) => [url, readFileSync(join(root, path), "utf8")]));
  report.assets = Object.keys(assets).length;
  const window = createWindow(assets, report.uncaughtErrors);
  const { document } = window;
  const mount = document.createElement("div");
  mount.id = "cme-workbench-root";
  document.body.appendChild(mount);
  const context = vm.createContext(window);
  for (const url of manifest.scripts) {
    const path = manifest.assets[url]?.[0];
    assert.ok(path, `Module URL has no mapping: ${url}`);
    new vm.Script(readFileSync(join(root, path), "utf8"), { filename: path }).runInContext(context);
  }
  report.modules = manifest.scripts.length;

  const { CME } = window;
  assert.deepEqual(Array.from(CME.listPrototypes(), (prototype) => prototype.id).sort(), [...prototypes].sort());
  const features = CME.listFeatures();
  assert.equal(features.length, 15);
  const boot = await CME.workbench.boot(mount);
  assert.ok(boot?.data && boot.qc, document.querySelector(".cme-stage-status")?.textContent || "Boot failed");

  for (const prototypeId of prototypes) {
    const members = features.filter((feature) => feature.prototype === prototypeId);
    const ids = Array.from(members, (feature) => feature.id);
    const defaults = Array.from(CME.getPrototype(prototypeId).defaultFeatures, (feature) => feature.featureId);
    assert.equal(ids.length, 3, `Wrong feature count for ${prototypeId}`);
    assert.deepEqual([...ids].sort(), defaults.sort());
    CME.state.set({ activePrototype: prototypeId });
    checkStage(CME, document, prototypeId, ids);
    report.prototypes.push(prototypeId);

    for (const feature of members) {
      for (const variant of feature.variants) {
        CME.state.setFeatureVariant(prototypeId, feature.id, variant.id);
        const { handles, shell } = checkStage(CME, document, prototypeId, ids);
        const handle = handles.find((item) => item.featureId === feature.id);
        assert.equal(handle.variant, variant.id, `Selected variant did not mount for ${feature.id}`);
        assert.ok(
          shell.querySelector(`.cme-feature-host[data-feature-id="${feature.id}"][data-variant="${variant.id}"]`),
          `Missing rendered variant ${feature.id}/${variant.id}`,
        );
        report.variants++;
      }
    }
    CME.state.resetPrototypeOverrides(prototypeId);
    checkStage(CME, document, prototypeId, ids);
  }
  report.features = features.length;

  for (const [prototypeId, original, borrowed] of [
    [prototypes[0], "p1-evidence-exporter", "p4-drug-heatmap"],
    [prototypes[1], "p2-evidence-explainer", "p3-svg-timeline"],
  ]) {
    const ids = Array.from(CME.listFeatures({ prototype: prototypeId }), (feature) => feature.id);
    CME.state.set({ activePrototype: prototypeId });
    CME.state.swapFeature(prototypeId, original, borrowed);
    const { shell } = checkStage(CME, document, prototypeId, ids.map((id) => id === original ? borrowed : id));
    assert.ok(shell.querySelector(`[data-feature-id="${borrowed}"][data-swapped-from="${original}"] .cme-feature-host`));
    CME.state.resetPrototypeOverrides(prototypeId);
    const restored = checkStage(CME, document, prototypeId, ids);
    assert.ok(restored.shell.querySelector(`.cme-feature-host[data-feature-id="${original}"]`));
    assert.equal(restored.shell.querySelector(`.cme-feature-host[data-feature-id="${borrowed}"]`), null);
    report.swaps++;
  }

  const prototypeId = prototypes[0];
  const faultId = "p1-evidence-exporter";
  const ids = Array.from(CME.listFeatures({ prototype: prototypeId }), (feature) => feature.id);
  CME.state.set({ activePrototype: prototypeId });
  CME.simulateFault(faultId);
  CME.workbench.renderStage(true);
  checkStage(CME, document, prototypeId, ids, faultId);
  CME.clearSimulatedFault(faultId);
  CME.workbench.renderStage(true);
  checkStage(CME, document, prototypeId, ids);
  report.faultIsolation = true;

  const qc = await CME.qc.runAll();
  report.summary = qc.summary;
  report.errors.push(...qc.results.filter((check) => check.status === "fail")
    .map((check) => `${check.id}: ${check.detail}`));
  assert.deepEqual([...new Set(Array.from(qc.results, (check) => check.scope))].sort(), ["global", ...prototypes].sort());
  assert.ok(qc.summary.fail === 0, `${qc.summary.fail} workbench QC check(s) failed`);
}

const report = {
  ok: false, assets: 0, modules: 0, prototypes: [], features: 0, variants: 0, swaps: 0,
  faultIsolation: false, summary: null, uncaughtErrors: [], errors: [],
};
const onUncaught = (error) => report.uncaughtErrors.push(String(error));
process.on("unhandledRejection", onUncaught);
process.on("uncaughtException", onUncaught);
try {
  await run(report);
} catch (error) {
  report.errors.push(error.stack ?? String(error));
}
await new Promise(setImmediate);
process.off("unhandledRejection", onUncaught);
process.off("uncaughtException", onUncaught);
report.errors.push(...report.uncaughtErrors);
report.ok = report.errors.length === 0;
process.stdout.write(JSON.stringify(report, null, 2) + "\n");
process.exitCode = report.ok ? 0 : 1;
