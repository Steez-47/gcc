// Just enough of a page for the renderer's views to be built and clicked in Node.
// It lays nothing out and runs no stylesheet: it only holds the tree.

class Node {
  constructor(tag) {
    this.tagName = tag.toUpperCase();
    this.childNodes = [];
    this.parentNode = null;
    this.listeners = {};
    this.attributes = {};
    this.dataset = {};
    this.style = { setProperty() {} };
    this.className = '';
    this.id = '';
  }

  append(...nodes) {
    for (let node of nodes) {
      if (!(node instanceof Node)) {
        const text = new Node('#text');
        text.text = String(node);
        node = text;
      }
      node.parentNode?.removeChild(node);
      node.parentNode = this;
      this.childNodes.push(node);
    }
  }
  prepend(...nodes) {
    const before = [...this.childNodes];
    this.childNodes = [];
    this.append(...nodes);
    this.childNodes.push(...before);
  }
  removeChild(node) {
    this.childNodes = this.childNodes.filter((child) => child !== node);
    node.parentNode = null;
  }
  remove() {
    this.parentNode?.removeChild(this);
  }
  replaceChildren(...nodes) {
    for (const child of this.childNodes) child.parentNode = null;
    this.childNodes = [];
    this.append(...nodes);
  }
  before(node) {
    const parent = this.parentNode;
    if (!parent) return;
    node.parentNode?.removeChild(node);
    parent.childNodes.splice(parent.childNodes.indexOf(this), 0, node);
    node.parentNode = parent;
  }
  replaceWith(node) {
    const parent = this.parentNode;
    if (!parent) return;
    node.parentNode?.removeChild(node);
    parent.childNodes[parent.childNodes.indexOf(this)] = node;
    node.parentNode = parent;
    this.parentNode = null;
  }
  cloneNode() {
    const copy = new Node(this.tagName.toLowerCase());
    Object.assign(copy.attributes, this.attributes);
    copy.className = this.className;
    return copy;
  }

  get children() {
    return this.childNodes.filter((child) => child.tagName !== '#TEXT');
  }
  get firstChild() {
    return this.childNodes[0] ?? null;
  }
  get lastChild() {
    return this.childNodes.at(-1) ?? null;
  }
  contains(node) {
    return this === node || this.childNodes.some((child) => child.contains(node));
  }
  get textContent() {
    return this.tagName === '#TEXT' ? this.text : this.childNodes.map((child) => child.textContent).join('');
  }
  set textContent(value) {
    this.replaceChildren(...(value === '' ? [] : [value]));
  }

  setAttribute(name, value) {
    if (name.startsWith('data-')) this.dataset[name.slice(5)] = String(value);
    else if (name === 'class') this.className = String(value);
    else this.attributes[name] = String(value);
  }
  getAttribute(name) {
    return name.startsWith('data-') ? (this.dataset[name.slice(5)] ?? null) : (this.attributes[name] ?? null);
  }
  get classList() {
    const names = () => new Set(this.className.split(' ').filter(Boolean));
    const write = (set) => (this.className = [...set].join(' '));
    return {
      contains: (name) => names().has(name),
      add: (...more) => write(new Set([...names(), ...more])),
      remove: (...less) => write(new Set([...names()].filter((name) => !less.includes(name)))),
      toggle: (name, on = !names().has(name)) => (on ? this.classList.add(name) : this.classList.remove(name)),
    };
  }

  addEventListener(type, listener) {
    (this.listeners[type] ??= []).push(listener);
  }
  emit(type, event = {}) {
    return Promise.all((this.listeners[type] ?? []).map((listener) => listener({ preventDefault() {}, target: this, currentTarget: this, ...event })));
  }
  /** A press, as the browser would deliver it: nothing happens on a disabled control. */
  click() {
    return this.disabled ? Promise.resolve() : this.emit('click');
  }
  focus() {
    globalThis.document.activeElement = this;
  }
  select() {}
  scrollIntoView() {}
  show() {
    this.open = true;
  }
  close() {
    this.open = false;
    this.emit('close');
  }
  get isConnected() {
    return true;
  }

  /** Every element below this one, in page order. */
  all() {
    return this.children.flatMap((child) => [child, ...child.all()]);
  }
  /** Tags, #ids, .classes and data attributes, separated by spaces for descendants. */
  matches(selector) {
    const parts = selector.trim().split(/\s+/);
    const one = (node, part) => {
      const data = part.match(/^\[data-([\w-]+)="([^"]*)"\]$/);
      if (data) return node.dataset[data[1]] === data[2];
      return [...part.matchAll(/([#.]?)([\w-]+)/g)].every(([, kind, name]) =>
        kind === '#' ? node.id === name : kind === '.' ? node.classList.contains(name) : node.tagName === name.toUpperCase(),
      );
    };
    if (!one(this, parts.pop())) return false;
    let node = this.parentNode;
    while (parts.length && node) {
      if (one(node, parts.at(-1))) parts.pop();
      node = node.parentNode;
    }
    return !parts.length;
  }
  closest(selector) {
    for (let node = this; node; node = node.parentNode) if (node.matches(selector)) return node;
    return null;
  }
  querySelectorAll(selector) {
    return this.all().filter((node) => node.matches(selector));
  }
  querySelector(selector) {
    return this.querySelectorAll(selector)[0] ?? null;
  }
}

const IDS = ['app', 'head', 'rail', 'main', 'cart', 'welcome', 'winbar', 'scrim', 'toast', 'storeNotice'];
const DIALOGS = ['settings', 'picker', 'tools', 'detail', 'data', 'rewards', 'aiWelcome', 'news'];

/**
 * Puts a page up as the globals the renderer expects. `calls` answers
 * `window.gcc.call(name, ...args)`. Call it before importing any view.
 */
export function createPage(calls = {}) {
  const body = new Node('body');
  const make = (tag, id) => {
    const node = new Node(tag);
    node.id = id;
    body.append(node);
    return node;
  };
  for (const id of IDS) make('div', id);
  for (const id of DIALOGS) make('dialog', id);

  const asked = [];
  globalThis.document = {
    body,
    activeElement: body,
    createElement: (tag) => new Node(tag),
    createElementNS: (_space, tag) => new Node(tag),
    querySelector: (selector) => body.querySelector(selector),
    querySelectorAll: (selector) => body.querySelectorAll(selector),
    addEventListener: (type, listener) => body.addEventListener(type, listener),
  };
  globalThis.window = {
    devicePixelRatio: 1,
    gcc: {
      async call(name, ...args) {
        asked.push([name, ...args]);
        if (!(name in calls)) throw new Error(`The test page has no answer for ${name}`);
        return calls[name](...args);
      },
      onProgress() {},
    },
  };
  return { body, asked, find: (selector) => body.querySelector(selector), findAll: (selector) => body.querySelectorAll(selector) };
}

/** Lets promises started by a press run to their end. */
export const settle = () => new Promise((resolve) => setImmediate(resolve));
