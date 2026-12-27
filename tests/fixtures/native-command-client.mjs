// Actual DSH command registry, popup controller/view, model directory and slot
// renderer. Transport/session retention, locale, artwork and layout are seams.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import React, { act } from 'react';
import { Context, Service } from '@deepseek-ai/cordis';
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store';
import { JSDOM } from 'jsdom';
import { findDshInstallation } from './dsh-installation.mjs';
import { installedPackageFile } from './installed-package.mjs';

export const installation = await findDshInstallation();
const require = createRequire(import.meta.url);
const h = React.createElement;
const noop = () => {};
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/', pretendToBeVisual: true });
const win = dom.window;
for (const key of ['window', 'document', 'Node', 'Element', 'HTMLElement', 'HTMLButtonElement', 'navigator']) {
  Object.defineProperty(globalThis, key, { configurable: true, value: key === 'window' ? win : win[key] });
}
win.HTMLElement.prototype.scrollIntoView = noop; // jsdom has no scrolling layout.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
export function closeDom() { dom.window.close(); }

const icon = ({ className, size = 14 }) => h('svg', { className, width: size, height: size, 'aria-hidden': true });
const primitives = {
  IconDataOutlineRegular: icon, IconChevronDownOutlineRegular: icon, IconChevronRightOutlineRegular: icon,
  IconChevronLeftOutlineRegular: icon, IconCheckOutlineRegular: icon, IconWarningOutlineRegular: icon,
  IconCloseFillRegular: icon, IconCompactOutlineRegular: icon, IconDownloadOutlineRegular: icon,
  IconGoalOutlineRegular: icon, IconPaperPlaneOutlineRegular: icon, IconPlanOutlineRegular: icon,
  PermissionIconFullAccessRegular: icon, StateDot: icon,
  Tag: ({ children, ...props }) => h('span', props, children),
  RiskConfirmation: ({ title, description }) => h('div', { role: 'dialog' }, title, description),
  isMobileDevice: () => false,
  useAnchoredPosition: () => ({}),
  Toast: ({ text }) => h('div', { role: 'status' }, text),
  MenuSurface: React.forwardRef((props, ref) => h('div', { ...props, ref })),
  MenuGroup: ({ label, children }) => h('section', null, h('h3', null, label), children),
  Input: React.forwardRef((props, ref) => h('input', { ...props, ref })),
  useAnchoredMaxHeight: () => 320,
  observeStickyMenuGroups: () => noop,
};
let consoleSink;
const bundleCache = new Map();
function loadClient(path) {
  if (bundleCache.has(path)) return bundleCache.get(path);
  let registration;
  runInNewContext(readFileSync(path, 'utf8'), {
    window: { ...win, __ModuleLoader__: { load(value) { registration = value; } }, innerWidth: 1024, innerHeight: 768,
      addEventListener: win.addEventListener.bind(win), removeEventListener: win.removeEventListener.bind(win) },
    document: win.document, Node: win.Node, Element: win.Element, HTMLElement: win.HTMLElement,
    HTMLButtonElement: win.HTMLButtonElement, AbortController, AbortSignal, queueMicrotask, setTimeout, clearTimeout,
    console: { ...console, error: (...args) => consoleSink?.push(args) },
  });
  assert.ok(registration?.factory, `${path} must register a native browser factory`);
  const localRequire = createRequire(path);
  const resolveModule = (name) => {
    if (name === '@deepseek-ai/dsh-client-ui-primitives' || name === '@deepseek-ai/dsh-client-ui-primitives/client') return primitives;
    // The browser shell shares one React, Cordis and store instance across
    // every dynamic package. Do the same in the Node harness.
    if (['react', 'react/jsx-runtime', 'react-dom', 'react-dom/client',
      '@deepseek-ai/cordis', '@deepseek-ai/dsh-client-store'].includes(name)) return require(name);
    let resolved;
    try { resolved = localRequire.resolve(name); } catch { return localRequire(name); }
    if (resolved.endsWith('/lib/client.js')) return loadClient(resolved);
    return localRequire(name);
  };
  const exports = registration.factory(resolveModule);
  bundleCache.set(path, exports);
  return exports;
}
const fromInstall = (name) => loadClient(installedPackageFile(installation, `@deepseek-ai/${name}`, 'lib/client.js'));
const commands = installation ? fromInstall('dsh-client-ui-commands') : undefined;
const native = installation ? fromInstall('dsh-client-ui-model-selection') : undefined;
const responsive = installation ? fromInstall('dsh-client-ui-responsive') : undefined;
const renderer = installation ? fromInstall('dsh-client-ui-renderer') : undefined;
const candidate = installation ? loadClient(join(process.env.DSH_TEST_PACKAGE_ROOT ?? fileURLToPath(new URL('../..', import.meta.url)), 'dist/client.js')) : undefined;
class RemoteFacade extends Service {
  constructor(ctx) { super(ctx, 'remote'); }
  $on() { return noop; }
  get session() { return this.ctx['remote:session']; }
  get settings() { return this.ctx['remote:settings']; }
  get commands() { return this.ctx['remote:commands']; }
  get agentPresets() { return this.ctx['remote:agentPresets']; }
  get teamSettings() { return this.ctx['remote:teamSettings']; }
  get models() { return this.ctx['remote:models']; }
  get subagents() { return this.ctx['remote:subagents']; }
  async $mount(contribution) { assert.equal(contribution.package, '@lolkda/dsh-agent-team-model-pin'); return async () => {}; }
}

export async function mount(t, options = {}) {
  assert.ok(candidate && commands && native && responsive && renderer);
  const root = new Context();
  const container = win.document.createElement('div');
  win.document.body.append(container);
  const calls = { settings: [], main: [], executed: [], consumed: [], focused: 0, catalog: 0, presetCatalog: 0, presetWrites: [], presetCalls: [] };
  const errors = [], consoleErrors = [];
  consoleSink = consoleErrors;
  const bindings = new Map(), projections = new Map(), listeners = new Set();
  const parents = new Map(Object.entries(options.parents ?? {}));
  let currentBinding, slash, stopMount, candidateFiber;
  const triggerSources = new Map();
  let language = 'zh', localeRevision = 0;
  const dictionaries = new Map(), localeListeners = new Set();
  const locale = {
    register(ns, dicts) { dictionaries.set(ns, dicts); return () => dictionaries.delete(ns); },
    bind(ns) { return (key, params = {}) => {
      let text = dictionaries.get(ns)?.[language]?.[key] ?? key;
      for (const [name, value] of Object.entries(params)) text = text.replaceAll(`{${name}}`, String(value));
      return text;
    }; },
    resolveText(value) {
      if (typeof value === 'string') return value;
      return value?.[language] ?? value?.en ?? '';
    },
    getSnapshot: () => ({ revision: localeRevision }),
    subscribe(fn) { localeListeners.add(fn); return () => localeListeners.delete(fn); },
  };
  const groups = options.groups ?? [{ id: 'p', name: 'Provider', models: ['main', 'team'].map((id) => ({
    id, name: id, reasoning: { defaultEffort: 'high', efforts: [{ id: 'low', name: 'Low' }, { id: 'high', name: 'High' }] },
  })) }];
  let view = { ns: 'agent-team-model-pin', revision: 1,
    base: { scope: 'teammates', defaults: {}, sessions: {} }, value: { sessions: {} }, ...options.view };
  // This remains a Host RPC seam, not a fake native popup: actual DSH command
  // discovery, decoration, popup, search, selection and token handling run below.
  const presetRows = options.presetRows ?? [
    { id: 'standard', name: 'Standard', description: 'Main tools', isDefault: true },
    { id: 'reviewer', name: 'Reviewer', description: 'Review tools', isDefault: false },
    { id: 'broken', name: 'Broken', broken: 'activation failed', isDefault: false },
  ];
  const commandResult = (kind, text) => ({ ok: true, value: { kind, text } });
  const applyPresetCommand = async (leadId, revision, choice, signal) => {
    // Mirrors the Host gate: explicit null (follow Lead) is stock child
    // behavior and is safe without the pre-publication hook.
    if (choice !== null && options.presetSupported === false) return commandResult('error', 'Team preset runtime unsupported; install the pre-publication hook');
    if (options.readOnly) return commandResult('error', 'settings/read-only');
    if (revision !== view.revision) return commandResult('error', 'settings/conflict');
    if (typeof choice !== 'string' && choice !== null) return commandResult('error', 'invalid preset choice');
    if (choice !== null && !presetRows.some(row => row.id === choice && row.broken === undefined)) {
      return commandResult('error', 'preset unavailable');
    }
    signal?.throwIfAborted();
    if (options.presetApply) return options.presetApply(leadId, revision, choice, signal);
    calls.presetWrites.push({ leadId, revision, choice });
    view = { ...view, revision: view.revision + 1,
      value: { ...view.value, presetSessions: { ...view.value.presetSessions, [leadId]: choice } } };
    return commandResult('success', 'Saved for future teammates; existing teammates unchanged');
  };
  const ensureSession = async (id) => {
    if (bindings.has(id)) return bindings.get(id);
    const fiber = await root.plugin({ name: `command-session-${id}`, apply() {} });
    const projected = createSnapshotStore({ lastUsed: null, next: { provider: 'p', model: 'main', reasoningEffort: 'high' } });
    projections.set(id, projected);
    const address = parents.has(id) ? { parentSessionId: parents.get(id), childSessionId: id, mode: 'continuable' } : undefined;
    const session = { sessionId: id, projections: { faceOf: () => projected },
      subscribe: () => noop,
      getSnapshot: () => ({ openState: 'open', blank: true, subagent: address ? { address } : null }) };
    const binding = { sessionId: id, ctx: fiber.ctx, session };
    bindings.set(id, binding);
    fiber.ctx.on('slash/input-consume-token', (event) => { calls.consumed.push({ id, ...event }); return true; });
    return binding;
  };
  await ensureSession('lead-A');
  await ensureSession('lead-B');
  const setCurrent = async (id) => {
    const binding = await ensureSession(id);
    currentBinding = { key: id, ctx: binding.ctx, hooks: { session: binding.session },
      keyedHooks: {
        projection: key => binding.session.projections.faceOf(key),
        access: () => false,
      }, props: { sessionId: id } };
    for (const fn of listeners) fn();
  };
  await setCurrent(options.session ?? 'lead-A');
  const sessions = {
    scope: (id) => bindings.get(id)?.ctx, binding: (id) => bindings.get(id),
    subagentAddress: (id) => bindings.get(id)?.session.getSnapshot().subagent?.address,
    sessionOf: (ctx) => [...bindings.values()].find((b) => b.ctx === ctx)?.session,
    using: async (id, _reason, fn) => fn({ binding: bindings.get(id) }),
  };
  const source = { getSnapshot: () => currentBinding,
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); } };
  // Production gateway namespaces are tracked Services. The optional variant
  // reproduces Cordis returning a fresh caller-bound Proxy on each lookup.
  const provideRemote = (ctx, name, implementation) => {
    if (!options.tracedRemotes) return ctx.provide(`remote:${name}`, implementation);
    class Namespace extends Service {
      constructor(owner) { super(owner, `remote:${name}`); }
    }
    const service = new Namespace(ctx);
    Object.assign(service, implementation);
    return service;
  };
  await root.plugin({ name: 'command-io', apply(ctx) {
    ctx.provide('locale', locale);
    ctx.provide('sessions', sessions);
    ctx.provide('conversation', { input: { for: () => ({ focus: () => { calls.focused++; }, notify: () => {} }) } });
    ctx.provide('inputTriggers', { registerSource(value) { triggerSources.set(value.name, value); if (value.name === 'command') slash = value; return () => { triggerSources.delete(value.name); if (value.name === 'command') slash = undefined; }; } });
    provideRemote(ctx, 'commands', {
      list: async () => ({ ok: true, value: [{ name: 'host-example', description: 'Unrelated Host command', input: { hint: '<message>' } }] }),
      execute: async (...args) => { calls.executed.push(args); return { ok: true, value: { result: { kind: 'success' } } }; },
    });
    if (options.teamPreset) provideRemote(ctx, 'teamSettings', {
      async preset(...args) { calls.presetCalls.push(args); return applyPresetCommand(...args); },
    });
    if (options.teamPreset && !options.omitPresetCatalog) provideRemote(ctx, 'agentPresets', {
      async list() {
        calls.presetCatalog++;
        return options.presetCatalog?.() ?? { ok: true, value: { presets: presetRows } };
      },
    });
    provideRemote(ctx, 'models', {
      async catalog() {
        calls.catalog++;
        return options.catalog?.() ?? { ok: true, value: { default: { provider: 'p', model: 'main' }, groups, failures: [], routableProviders: groups.map(g => g.id) } };
      },
    });
    provideRemote(ctx, 'subagents', {
      async selectModelByUser(request) {
        calls.main.push(structuredClone(request));
        projections.get(request.sessionId)?.set({ lastUsed: null, next: {
          provider: request.provider, model: request.model,
          ...(request.reasoningEffort === undefined ? {} : { reasoningEffort: request.reasoningEffort }),
        } });
        return { ok: true, value: {} };
      },
    });
    provideRemote(ctx, 'session', {
      async selectModel(request) {
        calls.main.push(structuredClone(request));
        const { sessionId, ...selection } = request;
        projections.get(sessionId).set({ lastUsed: null, next: selection });
        return { ok: true };
      },
    });
    provideRemote(ctx, 'settings', {
      describe: async () => options.describe?.() ?? { ok: true, value: { writable: !options.readOnly, namespaces: [view] } },
      async mutate(...args) {
        calls.settings.push(structuredClone(args));
        if (options.mutate) return options.mutate(...args);
        const [, [op], rev] = structuredClone(args);
        if (rev !== view.revision) return { ok: false, error: { code: 'settings/conflict', message: 'settings/conflict' } };
        view = { ...view, revision: view.revision + 1, value: { ...view.value, sessions: { ...view.value.sessions, [op.path[1]]: op.value } } };
        return { ok: true, value: view };
      },
    });
  } });
  await root.plugin(RemoteFacade);
  await root.plugin({ name: 'command-modules', apply(ctx) {
    ctx.provide('modules', {
      subscribeModules: () => noop,
      activeRecords: () => [],
      resolveAsset: reference => reference,
    });
  } });
  await root.plugin(renderer);
  const slots = root.get('slots');
  slots.installLocale(locale);
  slots.installScope('session', { current: source, bindingSource: () => source, renderArea: (_binding, props) => props.children });
  slots.provideRoot({
    hooks: {
      sessions: {
        getSnapshot: () => ({ byId: Object.fromEntries([...bindings].map(([id]) => [id,
          { sessionId: id, origin: parents.has(id) ? 'subagent' : undefined }])) }),
        subscribe: () => noop,
      },
    },
  });
  slots.onEntryError((key, entry, error, info) => errors.push({ key, registrant: entry.registrant, message: String(error), ...info }));
  await root.plugin({ name: 'command-frame', inject: ['slots'], apply(ctx) {
    ctx.slots.register({ name: 'root', children: {
      'conversation.input.model': { kind: 'single', scope: 'session' },
      'conversation.input.overlay': { kind: 'list', scope: 'session' },
    } }, ({ renderSlot, SessionProvider }) => h(SessionProvider, null,
      renderSlot('conversation.input.model', { locked: false }), renderSlot('conversation.input.overlay')));
  } });
  await root.plugin(responsive);
  await root.plugin(commands);
  await root.plugin(native);
  const before = slots.snapshot('conversation.input.model')[0].occupants;
  candidateFiber = await root.plugin({ ...candidate, inject: candidate.inject.filter(name => name !== options.omitNamespace) });
  await act(async () => { stopMount = root.get('uiRenderer').mount(container); });
  t.after(async () => {
    try { await act(async () => { stopMount?.(); await root.fiber.dispose(); }); }
    finally { consoleSink = undefined; container.remove(); }
  });
  const session = (id = currentBinding.key) => ({ sessionId: id });
  const popup = (id = currentBinding.key) => root.get('commandUi').popupFor(bindings.get(id).ctx);
  const enter = async (line, id = currentBinding.key, envelope = { attachments: 0 }) => {
    let result;
    await act(async () => {
      for (const source of triggerSources.values()) {
        result = await source.matchEnter?.(session(id), line, AbortSignal.timeout(5000), envelope);
        if (result !== undefined) break;
      }
    });
    return result;
  };
  const click = async (element) => { assert.ok(element); await act(async () => { element.dispatchEvent(new win.MouseEvent('click', { bubbles: true })); }); };
  const settle = async () => act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
  const modelMenu = () => document.querySelector('[data-model-menu]');
  const teamPane = kind => document.querySelector(`[data-dsh-team-settings-pane="${kind}"]`);
  const openModelMenu = async () => {
    const trigger = container.querySelector('button[aria-haspopup="menu"]');
    assert.ok(trigger, 'the native model trigger renders');
    if (trigger.getAttribute('aria-expanded') !== 'true') await click(trigger);
    for (let attempt = 0; attempt < 20; attempt++) {
      await settle();
      if (modelMenu()?.querySelector('[data-dsh-team-settings-rows]')) return trigger;
    }
    assert.fail('the model menu must render the Team settings rows');
  };
  const openTeamPane = async (kind) => {
    await openModelMenu();
    const row = modelMenu().querySelector(`[data-model-menu-pane="team-${kind}"]`);
    assert.ok(row, `the model menu must render the ${kind} Team settings row`);
    await click(row);
    for (let attempt = 0; attempt < 20; attempt++) {
      await settle();
      if (teamPane(kind)) return teamPane(kind);
    }
    assert.fail(`the native model menu must open the ${kind} Team pane`);
  };
  return {
    root, slots, calls, errors, consoleErrors, container, before, candidateName: candidate.name,
    popup, enter, click, settle, modelMenu, teamPane, openModelMenu, openTeamPane, groups, presetRows, session,
    occupants: () => slots.snapshot('conversation.input.model')[0].occupants,
    panel: () => container.querySelector('[role="listbox"]'),
    candidates: async (id = currentBinding.key) => slash.candidates(session(id), { query: '', position: 'leading', signal: AbortSignal.timeout(5000) }),
    async choose(id, sessionId = currentBinding.key) {
      const controller = popup(sessionId);
      const rows = commands.filterOptions(controller.state.getSnapshot().options, controller.state.getSnapshot().search);
      const index = rows.findIndex(row => row.id === id);
      assert.notEqual(index, -1, `missing choice ${id}: ${JSON.stringify(rows)}`);
      await act(async () => { await controller.select(index); });
    },
    async search(text) { await act(async () => { popup().setSearch(text); }); },
    async key(key) { await act(async () => {
      container.querySelector('input')?.dispatchEvent(new win.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    }); },
    async switchSession(id) { await act(async () => { await setCurrent(id); }); },
    async selectMain(selection, id = 'lead-A') { await act(async () => { await root.get('modelDirectories').directoryFor(id).select(selection); }); },
    async unload() { await act(async () => { await candidateFiber.dispose(); }); },
    async setLanguage(value) { await act(async () => { language = value; localeRevision++; for (const fn of localeListeners) fn(); }); },
    setView(value) { view = value; },
    get view() { return view; },
  };
}
