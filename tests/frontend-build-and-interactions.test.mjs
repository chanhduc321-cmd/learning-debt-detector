import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { registerHooks } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as babelParser from '@babel/parser';
import generatePkg from '@babel/generator';
import * as t from '@babel/types';
import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';

const generate = generatePkg.default || generatePkg;
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const FRONTEND_DIR = path.join(REPO_ROOT, 'src', 'frontend');

const CODEX_SAMPLES = JSON.parse(
  readFileSync(path.join(__dirname, 'fixtures', 'codex-ux-samples.json'), 'utf8'),
);

function collectFiles(dir) {
  const results = [];
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) results.push(...collectFiles(full));
    else if (/\.(js|jsx|mjs)$/.test(entry)) results.push(full);
  }
  return results;
}

function getExportInfo(ast) {
  const exports = new Set();
  const duplicates = [];
  const addExp = (name) => {
    if (exports.has(name)) duplicates.push(name);
    exports.add(name);
  };
  for (const node of ast.program.body) {
    if (node.type === 'ExportDefaultDeclaration') {
      addExp('default');
    } else if (node.type === 'ExportNamedDeclaration') {
      if (node.declaration) {
        if (node.declaration.id) addExp(node.declaration.id.name);
        if (node.declaration.declarations) {
          for (const d of node.declaration.declarations) {
            if (d.id?.name) addExp(d.id.name);
          }
        }
      }
      for (const spec of node.specifiers || []) {
        addExp(spec.exported?.name || spec.exported?.value);
      }
    }
  }
  return { exports, duplicates };
}

test('P0-01 static build check: all src/frontend modules parse cleanly with zero duplicate or broken exports', () => {
  const files = collectFiles(FRONTEND_DIR);
  assert.ok(files.length >= 12, 'Expected all frontend modules to be present');

  const parsedMap = new Map();
  for (const filePath of files) {
    const src = readFileSync(filePath, 'utf8');
    const ast = babelParser.parse(src, { sourceType: 'module', plugins: ['jsx'] });
    const { exports, duplicates } = getExportInfo(ast);
    assert.deepEqual(
      duplicates,
      [],
      `Duplicate export(s) in ${path.relative(REPO_ROOT, filePath)}: ${duplicates.join(', ')}`,
    );
    parsedMap.set(path.resolve(filePath), { ast, exports });
  }

  // Verify every relative import across both entry points resolves to an exported symbol.
  const queue = [
    path.join(FRONTEND_DIR, 'issue-panel.jsx'),
    path.join(FRONTEND_DIR, 'project-dashboard.jsx'),
  ];
  const visited = new Set();

  while (queue.length > 0) {
    const current = path.resolve(queue.shift());
    if (visited.has(current)) continue;
    visited.add(current);

    let entry = parsedMap.get(current);
    if (!entry) {
      const src = readFileSync(current, 'utf8');
      const ast = babelParser.parse(src, { sourceType: 'module', plugins: ['jsx'] });
      entry = { ast, ...getExportInfo(ast) };
      parsedMap.set(current, entry);
    }

    for (const node of entry.ast.program.body) {
      if (node.type !== 'ImportDeclaration' && node.type !== 'ExportNamedDeclaration') continue;
      const sourceVal = node.source?.value;
      if (!sourceVal || !sourceVal.startsWith('.')) continue;

      const resolvedTarget = path.resolve(path.dirname(current), sourceVal);
      queue.push(resolvedTarget);

      let targetEntry = parsedMap.get(resolvedTarget);
      if (!targetEntry) {
        const src = readFileSync(resolvedTarget, 'utf8');
        const ast = babelParser.parse(src, { sourceType: 'module', plugins: ['jsx'] });
        targetEntry = { ast, ...getExportInfo(ast) };
        parsedMap.set(resolvedTarget, targetEntry);
      }

      if (node.type === 'ImportDeclaration') {
        for (const spec of node.specifiers) {
          if (spec.type === 'ImportDefaultSpecifier') {
            assert.ok(
              targetEntry.exports.has('default'),
              `${path.relative(REPO_ROOT, current)} imports missing default from ${sourceVal}`,
            );
          } else if (spec.type === 'ImportSpecifier') {
            const importedName = spec.imported.name || spec.imported.value;
            assert.ok(
              targetEntry.exports.has(importedName),
              `${path.relative(REPO_ROOT, current)} imports missing "${importedName}" from ${sourceVal}`,
            );
          }
        }
      }
    }
  }

  assert.ok(visited.has(path.join(FRONTEND_DIR, 'issue-panel.jsx')));
  assert.ok(visited.has(path.join(FRONTEND_DIR, 'project-dashboard.jsx')));
});

// ---- In-memory JSX transpiler + Forge mock hooks for real component tests ----

function cleanJsxText(raw) {
  if (!raw.includes('\n')) return raw;
  const lines = raw.split(/\r?\n/);
  const cleaned = [];
  for (let i = 0; i < lines.length; i++) {
    let line = lines[i];
    if (i > 0) line = line.replace(/^\s+/, '');
    if (i < lines.length - 1) line = line.replace(/\s+$/, '');
    if (line) cleaned.push(line);
  }
  return cleaned.join(' ');
}

function jsxNameToExpr(nameNode) {
  if (nameNode.type === 'JSXIdentifier') {
    const n = nameNode.name;
    return /^[a-z]/.test(n) ? t.stringLiteral(n) : t.identifier(n);
  }
  if (nameNode.type === 'JSXMemberExpression') {
    return t.memberExpression(jsxNameToExpr(nameNode.object), t.identifier(nameNode.property.name));
  }
  return t.stringLiteral('div');
}

function transformAstNode(node) {
  if (!node || typeof node !== 'object') return node;
  if (Array.isArray(node)) return node.map(transformAstNode);

  for (const key of Object.keys(node)) {
    if (key === 'loc' || key === 'start' || key === 'end') continue;
    const val = node[key];
    if (val && typeof val === 'object') {
      node[key] = transformAstNode(val);
    }
  }

  if (node.type === 'JSXElement') {
    const tagExpr = jsxNameToExpr(node.openingElement.name);
    const props = [];
    for (const attr of node.openingElement.attributes || []) {
      if (attr.type === 'JSXSpreadAttribute') {
        props.push(t.spreadElement(attr.argument));
      } else if (attr.type === 'JSXAttribute') {
        const keyName = attr.name.name;
        const keyNode = /^[a-zA-Z_$][a-zA-Z0-9_$]*$/.test(keyName)
          ? t.identifier(keyName)
          : t.stringLiteral(keyName);
        let valNode;
        if (!attr.value) valNode = t.booleanLiteral(true);
        else if (attr.value.type === 'JSXExpressionContainer') valNode = attr.value.expression;
        else valNode = attr.value;
        props.push(t.objectProperty(keyNode, valNode));
      }
    }
    const children = [];
    for (const child of node.children || []) {
      if (child.type === 'JSXText') {
        const txt = cleanJsxText(child.value);
        if (txt) children.push(t.stringLiteral(txt));
      } else if (child.type === 'JSXExpressionContainer') {
        if (child.expression.type !== 'JSXEmptyExpression') {
          children.push(child.expression);
        }
      } else {
        children.push(child);
      }
    }
    return t.callExpression(
      t.memberExpression(t.identifier('__TestReact'), t.identifier('createElement')),
      [tagExpr, props.length ? t.objectExpression(props) : t.nullLiteral(), ...children],
    );
  }

  if (node.type === 'JSXFragment') {
    const children = [];
    for (const child of node.children || []) {
      if (child.type === 'JSXText') {
        const txt = cleanJsxText(child.value);
        if (txt) children.push(t.stringLiteral(txt));
      } else if (child.type === 'JSXExpressionContainer') {
        if (child.expression.type !== 'JSXEmptyExpression') {
          children.push(child.expression);
        }
      } else {
        children.push(child);
      }
    }
    return t.callExpression(
      t.memberExpression(t.identifier('__TestReact'), t.identifier('createElement')),
      [
        t.memberExpression(t.identifier('__TestReact'), t.identifier('Fragment')),
        t.nullLiteral(),
        ...children,
      ],
    );
  }

  return node;
}

function transpileJsxSource(src) {
  const ast = babelParser.parse(src, { sourceType: 'module', plugins: ['jsx'] });
  transformAstNode(ast);
  const reactImport = t.importDeclaration(
    [t.importNamespaceSpecifier(t.identifier('__TestReact'))],
    t.stringLiteral('react'),
  );
  ast.program.body.unshift(reactImport);
  return generate(ast).code;
}

globalThis.__TestReact = React;

globalThis.__forgeMockState = {
  capturedRoot: null,
  productContext: { timezone: 'Asia/Ho_Chi_Minh' },
  getContext: async () => ({ timezone: 'Asia/Ho_Chi_Minh' }),
  invoke: async () => ({ status: 'ok' }),
};

const FORGE_REACT_MOCK = `
  const React = globalThis.__TestReact;
  const make = (name) => (props) => {
    const { children, ...rest } = props || {};
    return React.createElement('ui-' + name, rest, children);
  };
  export const xcss = (s) => s;
  export const useProductContext = () => globalThis.__forgeMockState.productContext;
  export default {
    render: (el) => { globalThis.__forgeMockState.capturedRoot = el; },
  };
  export const Pressable = make('Pressable');
  export const Tabs = make('Tabs');
  export const TabList = make('TabList');
  export const Tab = make('Tab');
  export const TabPanel = make('TabPanel');
  export const Badge = make('Badge');
  export const Box = make('Box');
  export const Button = make('Button');
  export const Checkbox = make('Checkbox');
  export const Code = make('Code');
  export const DatePicker = make('DatePicker');
  export const ErrorMessage = make('ErrorMessage');
  export const FormSection = ({ title, children }) => React.createElement('ui-FormSection', { title }, children);
  export const Heading = make('Heading');
  export const HelperMessage = make('HelperMessage');
  export const Icon = make('Icon');
  export const Inline = make('Inline');
  export const Label = make('Label');
  export const Link = make('Link');
  export const LinkButton = make('LinkButton');
  export const LoadingButton = make('LoadingButton');
  export const Lozenge = make('Lozenge');
  export const Modal = make('Modal');
  export const ModalBody = make('ModalBody');
  export const ModalFooter = make('ModalFooter');
  export const ModalHeader = make('ModalHeader');
  export const ModalTitle = make('ModalTitle');
  export const ModalTransition = ({ children }) => React.createElement(React.Fragment, null, children);
  export const ProgressBar = make('ProgressBar');
  export const ProgressTracker = ({ items = [], label, spacing }) =>
    React.createElement(
      'ui-ProgressTracker',
      { label, spacing },
      items.map((item) => React.createElement('ui-ProgressStep', { key: item.id, status: item.status }, item.label)),
    );
  export const RadioGroup = make('RadioGroup');
  export const RequiredAsterisk = () => React.createElement('ui-RequiredAsterisk', null, '*');
  export const SectionMessage = ({ title, appearance, children }) =>
    React.createElement('ui-SectionMessage', { title, appearance }, title, children);
  export const Select = make('Select');
  export const Spinner = make('Spinner');
  export const Stack = make('Stack');
  export const Tag = make('Tag');
  export const Text = make('Text');
  export const TextArea = make('TextArea');
  export const Textfield = make('Textfield');
  export const Tooltip = ({ content, children }) =>
    React.createElement('ui-Tooltip', { content }, children);
  export const User = ({ accountId }) => React.createElement('ui-User', { accountId }, accountId);
  export const UserPicker = make('UserPicker');
  export const EmptyState = ({ header, description, primaryAction, secondaryAction }) =>
    React.createElement('ui-EmptyState', { header, description }, header, description, primaryAction, secondaryAction);
  export const DynamicTable = ({ head, rows = [], emptyView }) =>
    React.createElement(
      'ui-DynamicTable',
      { head },
      rows.length === 0
        ? emptyView
        : rows.map((r) =>
            React.createElement(
              'ui-Row',
              { key: r.key },
              (r.cells || []).map((c) => React.createElement('ui-Cell', { key: c.key }, c.content)),
            ),
          ),
    );
`;

const FORGE_BRIDGE_MOCK = `
  export const invoke = (name, payload) => globalThis.__forgeMockState.invoke(name, payload);
  export const view = {
    getContext: () => globalThis.__forgeMockState.getContext(),
  };
`;

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === '@forge/react') {
      return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(FORGE_REACT_MOCK) };
    }
    if (specifier === '@forge/bridge') {
      return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(FORGE_BRIDGE_MOCK) };
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.startsWith('file:')) {
      const cleanUrl = new URL(url);
      if (cleanUrl.pathname.endsWith('.jsx')) {
        cleanUrl.search = '';
        cleanUrl.hash = '';
        const fsPath = fileURLToPath(cleanUrl);
        const src = readFileSync(fsPath, 'utf8');
        const code = transpileJsxSource(src);
        return { shortCircuit: true, format: 'module', source: code };
      }
    }
    return nextLoad(url, context);
  },
});

function collectText(node) {
  if (node == null || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(collectText).join(' ');
  const own = node.children ? node.children.map(collectText).join(' ') : '';
  return own;
}

function findAll(root, predicate) {
  const out = [];
  const visit = (n) => {
    if (!n || typeof n !== 'object') return;
    if (predicate(n)) out.push(n);
    for (const c of n.children || []) visit(c);
  };
  visit(root);
  return out;
}

const findButton = (root, textSubstr) =>
  findAll(
    root,
    (n) =>
      (n.type === 'ui-Button' || n.type === 'ui-LoadingButton') &&
      collectText(n).includes(textSubstr),
  )[0];

const flush = () => new Promise((r) => setTimeout(r, 0));

async function mountEntry(relPath, mockSetup) {
  Object.assign(globalThis.__forgeMockState, {
    capturedRoot: null,
    productContext: { timezone: 'Asia/Ho_Chi_Minh' },
    getContext: async () => ({ timezone: 'Asia/Ho_Chi_Minh' }),
    ...mockSetup,
  });
  const modUrl = pathToFileURL(path.join(FRONTEND_DIR, relPath)).href + '?v=' + Math.random();
  await import(modUrl);
  let renderer;
  await act(async () => {
    renderer = TestRenderer.create(globalThis.__forgeMockState.capturedRoot);
    await flush();
  });
  return renderer;
}

test('P0-01, P0-02, P1-05 UI interaction: Dashboard renders Observing neutrally and preserves partial warning on empty filter', async () => {
  const observingPayload = {
    status: 'ok',
    projectKey: 'PAY',
    summaryKpis: { totalClasses: 1, needsAttentionCount: 0, urgentCount: 0, notVerifiedCount: 0, verifiedCount: 0, unconfirmedCount: 0 },
    classes: [
      {
        classId: 'obs-1',
        name: 'Single spike',
        components: [],
        status: 'Observing',
        wording: 'Single incident · No recurrence yet',
        lozengeAppearance: 'default',
        counts: { incidents: 1, doneActions: 0, acceptedEvidence: 0, insufficientAccess: 0, readErrors: 0 },
        topReason: 'Single incident observed.',
        actions: [],
        needsAttention: false,
      },
    ],
    unconfirmedIncidents: [],
  };

  const renderer = await mountEntry('project-dashboard.jsx', {
    invoke: async () => observingPayload,
  });

  const text = collectText(renderer.toJSON());
  assert.match(text, /No items need attention/);
  assert.doesNotMatch(text, /All tracked failure classes are verified/);
  renderer.unmount();

  // Partial scope remains visible even when active filter (`needs_attention`) is empty
  const partialDashboard = {
    ...observingPayload,
    partialData: true,
  };
  const partialRenderer = await mountEntry('project-dashboard.jsx', {
    invoke: async () => partialDashboard,
  });
  assert.match(collectText(partialRenderer.toJSON()), /Partial scope/);
  partialRenderer.unmount();
});

test('P0-03, P1-01, P1-02, P1-03, P1-04, P1-06, P2-01, P2-02 UI interaction: Issue Panel & Modals end-to-end', async () => {
  // 1. P1-01 & P0-03: multiAction + evidence missing result & confirmedBy -> Unknown (neutral), exact PAY-2 URL
  const panelWithUnknown = structuredClone(CODEX_SAMPLES.multiAction);
  panelWithUnknown.evidenceHistory = [
    {
      actionKey: 'PAY-3',
      evidenceId: 'ev-legacy',
      controlId: 'breaker',
      title: 'Legacy evidence',
      runId: 'run-legacy',
      url: 'https://ci.example.com/legacy',
      executedAt: '2026-12-10T01:00:00Z',
      result: null,
      reviewer: null,
      confirmedBy: null,
      confirmedAt: '2026-12-10T01:05:00Z',
      source: 'manual',
      revocation: null,
      canRevoke: true,
    },
  ];

  let submitCalls = 0;
  let revokeCalls = 0;
  let refreshAttempt = 0;
  let deferredPerm;
  let permCallIndex = 0;

  const renderer = await mountEntry('issue-panel.jsx', {
    productContext: null,
    getContext: async () => ({}), // Missing Jira profile timezone -> P1-06 test!
    invoke: async (name, payload) => {
      if (name === 'getPanelData') {
        if (revokeCalls > 0) {
          refreshAttempt += 1;
          if (refreshAttempt === 1) return panelWithUnknown; // Stale snapshot!
          if (refreshAttempt === 2) throw new Error('Temporary 500'); // Refresh error!
          // 3rd attempt returns synced snapshot with revocation
          const synced = structuredClone(panelWithUnknown);
          synced.evidenceHistory[0].revocation = { reason: 'Wrong test', by: 'acct-9', at: '2026-12-13T10:00:00Z' };
          synced.evidenceHistory[0].canRevoke = false;
          return synced;
        }
        return panelWithUnknown;
      }
      if (name === 'getEditPermission') {
        permCallIndex += 1;
        if (permCallIndex === 1) {
          // Return controllable promise for P1-03 rapid switch / pending check
          return new Promise((res) => {
            deferredPerm = res;
          });
        }
        return { allowed: true, reason: null };
      }
      if (name === 'revokeEvidence') {
        revokeCalls += 1;
        return { accepted: true, refreshRequired: true, data: null };
      }
      if (name === 'submitEvidence') {
        submitCalls += 1;
        return { accepted: true, record: { evidenceId: 'ev-new', runId: payload.runId }, verdict: { status: 'Verified', wording: 'Verified' }, data: panelWithUnknown };
      }
      return {};
    },
  });

  // Verify P1-01 link matches PAY-2 + /browse/PAY-2
  const pay2Link = findAll(renderer.toJSON(), (n) => n.type === 'ui-LinkButton' && collectText(n).includes('Open PAY-2'))[0];
  assert.equal(pay2Link.props.href, 'https://demo.invalid/browse/PAY-2');

  // Expand Evidence history -> verify P0-03 renders Unknown (not PASS / Jira user)
  const histBtn = findButton(renderer.toJSON(), 'Evidence history');
  await act(async () => {
    histBtn.props.onClick();
    await flush();
  });
  const histText = collectText(renderer.toJSON());
  assert.match(histText, /Unknown/);
  assert.doesNotMatch(histText, /Jira user/);

  // Open Revoke Modal -> P1-03: stays locked while pending, unlocks when allowed=true
  const revokeBtn = findButton(renderer.toJSON(), 'Revoke');
  await act(async () => {
    revokeBtn.props.onClick();
    await flush();
  });
  let modalRevokeBtn = findButton(renderer.toJSON(), 'Revoke evidence');
  assert.equal(modalRevokeBtn.props.isDisabled, true);

  await act(async () => {
    deferredPerm({ allowed: true, reason: null });
    await flush();
  });
  modalRevokeBtn = findButton(renderer.toJSON(), 'Revoke evidence');
  assert.equal(modalRevokeBtn.props.isDisabled, false);

  // Submit revocation returning refreshRequired=true -> P1-04 pendingWrite lock
  const reasonArea = findAll(renderer.toJSON(), (n) => n.type === 'ui-TextArea')[0];
  await act(async () => {
    reasonArea.props.onChange({ target: { value: 'Wrong test' } });
    await flush();
  });
  await act(async () => {
    findButton(renderer.toJSON(), 'Revoke evidence').props.onClick();
    await flush();
  });
  assert.equal(revokeCalls, 1);
  assert.match(collectText(renderer.toJSON()), /Refresh required/);
  // Add evidence button in Next-Step box must be disabled while sync locked
  assert.equal(findButton(renderer.toJSON(), 'Add evidence').props.isDisabled, true);

  // Refresh #1 (stale) & Refresh #2 (error) keep lock + stale notice; Refresh #3 (synced) unlocks!
  for (let i = 0; i < 2; i++) {
    await act(async () => {
      findButton(renderer.toJSON(), 'Refresh panel').props.onClick();
      await flush();
    });
    assert.equal(findButton(renderer.toJSON(), 'Add evidence').props.isDisabled, true);
  }

  await act(async () => {
    findButton(renderer.toJSON(), 'Refresh panel').props.onClick();
    await flush();
  });

  // Synced! P1-02: Banner has "Add replacement evidence", clicking opens EvidenceModal with PAY-3 (not PAY-2!)
  const replaceBtn = findButton(renderer.toJSON(), 'Add replacement evidence');
  assert.ok(replaceBtn);
  await act(async () => {
    replaceBtn.props.onClick();
    await flush();
  });
  const actionSelect = findAll(renderer.toJSON(), (n) => n.type === 'ui-Select' && n.props.id === 'ev-action')[0];
  assert.equal(actionSelect.props.value.value, 'PAY-3');

  // P1-06: Missing Jira TZ never renders "Jira profile timezone", renders device TZ confirmation checkbox
  const modalText = collectText(renderer.toJSON());
  assert.doesNotMatch(modalText, /Jira profile timezone/);
  assert.ok(findAll(renderer.toJSON(), (n) => n.type === 'ui-Checkbox')[0]);

  // P2-02: Submit empty -> error summary shown; fill valid URL -> error summary advances/clears URL error
  await act(async () => {
    findButton(renderer.toJSON(), 'Attach evidence').props.onClick();
    await flush();
  });
  assert.match(collectText(renderer.toJSON()), /Fix \d+ highlighted/);
  await act(async () => {
    findAll(renderer.toJSON(), (n) => n.type === 'ui-Textfield' && n.props.id === 'ev-url')[0].props.onChange({
      target: { value: 'https://ci.example.com/run/55' },
    });
    await flush();
  });
  // Error summary immediately updates to next remaining field (runId, not URL)
  assert.doesNotMatch(collectText(renderer.toJSON()), /first: Evidence URL/);
  assert.equal(submitCalls, 0);

  renderer.unmount();

  // P2-01: Challenged primary CTA opens Recurrence Comparison card; Not identified Review incidents filters <=6 timeline items immediately
  const challengedRenderer = await mountEntry('issue-panel.jsx', {
    invoke: async () => FIXTURE_CHALLENGED_P2_SAMPLE(),
  });
  const reviewRecurrenceBtn = findButton(challengedRenderer.toJSON(), 'Review recurrence');
  assert.ok(reviewRecurrenceBtn);
  await act(async () => {
    reviewRecurrenceBtn.props.onClick();
    await flush();
  });
  assert.match(collectText(challengedRenderer.toJSON()), /Recurrence comparison/);
  challengedRenderer.unmount();

  const notIdRenderer = await mountEntry('issue-panel.jsx', {
    invoke: async () => FIXTURE_NOT_IDENTIFIED_SHORT_TIMELINE(),
  });
  await act(async () => {
    findButton(notIdRenderer.toJSON(), 'Review incidents').props.onClick();
    await flush();
  });
  assert.match(collectText(notIdRenderer.toJSON()), /Showing incidents only/);
  notIdRenderer.unmount();

  // P1-03 rapid action switch A -> B: delayed allow for PAY-2 must NOT unlock PAY-3 when PAY-3 is denied
  let resolvePay2Perm;
  const rapidRenderer = await mountEntry('issue-panel.jsx', {
    invoke: async (name, payload) => {
      if (name === 'getPanelData') return CODEX_SAMPLES.multiAction;
      if (name === 'getEditPermission') {
        if (payload?.actionKey === 'PAY-2') {
          return new Promise((r) => { resolvePay2Perm = r; });
        }
        return { allowed: false, reason: 'editRequired' };
      }
      return {};
    },
  });
  await act(async () => {
    findButton(rapidRenderer.toJSON(), 'Add evidence').props.onClick();
    await flush();
  });
  assert.equal(findButton(rapidRenderer.toJSON(), 'Attach evidence').props.isDisabled, true);
  await act(async () => {
    const sel = findAll(rapidRenderer.toJSON(), (n) => n.type === 'ui-Select' && n.props.id === 'ev-action')[0];
    sel.props.onChange({ value: 'PAY-3' });
    await flush();
  });
  // Resolve stale PAY-2 promise -> PAY-3 must remain disabled (denied)
  await act(async () => {
    resolvePay2Perm({ allowed: true, reason: null });
    await flush();
  });
  assert.equal(findButton(rapidRenderer.toJSON(), 'Attach evidence').props.isDisabled, true);
  assert.match(collectText(rapidRenderer.toJSON()), /Edit permission required/);
  rapidRenderer.unmount();
});

test('Round-2 regression interactions: P1-04 Repro B (read_error -> stale), P1-03 retry button, P1-06 late profile, Dashboard B-before-A race', async () => {
  // 1. P1-04 Repro B: Revoke -> refreshRequired -> Refresh returns read_error -> Refresh panel -> stale ok snapshot -> STILL locked!
  const basePanel = structuredClone(CODEX_SAMPLES.multiAction);
  basePanel.evidenceHistory = [
    {
      actionKey: 'PAY-2',
      evidenceId: 'ev-1',
      controlId: 'retry',
      title: 'Run 1',
      runId: 'run-1',
      url: 'https://ci.example.com/1',
      executedAt: '2026-12-10T01:00:00Z',
      result: 'PASS',
      reviewer: 'Lead',
      confirmedBy: 'acct-1',
      confirmedAt: '2026-12-10T01:05:00Z',
      source: 'manual',
      revocation: null,
      canRevoke: true,
    },
  ];
  let refreshStep = 0;
  let revokeWrites = 0;
  const reproBRenderer = await mountEntry('issue-panel.jsx', {
    invoke: async (name) => {
      if (name === 'getPanelData') {
        if (revokeWrites === 0) return basePanel;
        refreshStep += 1;
        if (refreshStep === 1) return { status: 'read_error', message: 'Temporary Jira error' };
        if (refreshStep === 2) return basePanel; // Stale snapshot after read_error!
        const synced = structuredClone(basePanel);
        synced.evidenceHistory[0].revocation = { reason: 'Old stub', by: 'acct-1', at: '2026-12-13T10:00:00Z' };
        synced.evidenceHistory[0].canRevoke = false;
        return synced;
      }
      if (name === 'getEditPermission') return { allowed: true, reason: null };
      if (name === 'revokeEvidence') {
        revokeWrites += 1;
        return { accepted: true, refreshRequired: true, data: null };
      }
      return {};
    },
  });

  await act(async () => {
    findButton(reproBRenderer.toJSON(), 'Evidence history').props.onClick();
    await flush();
  });
  await act(async () => {
    findButton(reproBRenderer.toJSON(), 'Revoke').props.onClick();
    await flush();
  });
  await act(async () => {
    findAll(reproBRenderer.toJSON(), (n) => n.type === 'ui-TextArea')[0].props.onChange({
      target: { value: 'Old stub' },
    });
    await flush();
  });
  await act(async () => {
    findButton(reproBRenderer.toJSON(), 'Revoke evidence').props.onClick();
    await flush();
  });
  assert.equal(revokeWrites, 1);

  // Refresh #1 returns { status: 'read_error' }
  await act(async () => {
    findButton(reproBRenderer.toJSON(), 'Refresh panel').props.onClick();
    await flush();
  });
  assert.match(collectText(reproBRenderer.toJSON()), /Temporary Jira error/);

  // Refresh #2 from error screen returns stale `ok` snapshot -> MUST remain locked!
  await act(async () => {
    findButton(reproBRenderer.toJSON(), 'Refresh panel').props.onClick();
    await flush();
  });
  assert.equal(findButton(reproBRenderer.toJSON(), 'Add evidence').props.isDisabled, true);
  assert.equal(findButton(reproBRenderer.toJSON(), 'Revoke'), undefined);
  assert.match(collectText(reproBRenderer.toJSON()), /Refresh required/);

  // Refresh #3 returns synced revocation -> unlocks!
  await act(async () => {
    findButton(reproBRenderer.toJSON(), 'Refresh panel').props.onClick();
    await flush();
  });
  assert.ok(findButton(reproBRenderer.toJSON(), 'Add replacement evidence'));
  reproBRenderer.unmount();

  // 2. P1-03 retry reason -> renders Retry permission check button and keeps submit locked
  let permTry = 0;
  const retryPermRenderer = await mountEntry('issue-panel.jsx', {
    invoke: async (name) => {
      if (name === 'getPanelData') return CODEX_SAMPLES.multiAction;
      if (name === 'getEditPermission') {
        permTry += 1;
        return permTry === 1 ? { allowed: false, reason: 'retry' } : { allowed: true, reason: null };
      }
      return {};
    },
  });
  await act(async () => {
    findButton(retryPermRenderer.toJSON(), 'Add evidence').props.onClick();
    await flush();
  });
  assert.equal(findButton(retryPermRenderer.toJSON(), 'Attach evidence').props.isDisabled, true);
  const retryBtn = findButton(retryPermRenderer.toJSON(), 'Retry permission check');
  assert.ok(retryBtn);
  await act(async () => {
    retryBtn.props.onClick();
    await flush();
  });
  assert.equal(findButton(retryPermRenderer.toJSON(), 'Attach evidence').props.isDisabled, false);
  retryPermRenderer.unmount();

  // 3. P1-06 late Jira profile: waits for bridge before offering device TZ; once device TZ is confirmed,
  //    late-arriving Jira TZ does NOT silently shift preview or submitted payload.
  let resolveBridgeCtx;
  let submittedPayload = null;
  const lateTzRenderer = await mountEntry('issue-panel.jsx', {
    productContext: {}, // object present without timezone!
    getContext: () => new Promise((r) => { resolveBridgeCtx = r; }),
    invoke: async (name, payload) => {
      if (name === 'getPanelData') return CODEX_SAMPLES.multiAction;
      if (name === 'getEditPermission') return { allowed: true, reason: null };
      if (name === 'submitEvidence') {
        submittedPayload = payload;
        return { accepted: true, record: { evidenceId: 'ev-tz', runId: payload.runId }, verdict: { status: 'Verified', wording: 'Verified' }, data: CODEX_SAMPLES.multiAction };
      }
      return {};
    },
  });
  await act(async () => {
    findButton(lateTzRenderer.toJSON(), 'Add evidence').props.onClick();
    await flush();
  });
  // While bridge is pending, device TZ checkbox must NOT appear
  assert.equal(findAll(lateTzRenderer.toJSON(), (n) => n.type === 'ui-Checkbox').length, 0);
  assert.match(collectText(lateTzRenderer.toJSON()), /Loading your Jira profile timezone/);

  // Resolve bridge without timezone -> device TZ checkbox appears
  await act(async () => {
    resolveBridgeCtx({});
    await flush();
  });
  const tzCheckbox = findAll(lateTzRenderer.toJSON(), (n) => n.type === 'ui-Checkbox')[0];
  assert.ok(tzCheckbox);

  // Fill fields and confirm device timezone (system Intl TZ)
  await act(async () => {
    tzCheckbox.props.onChange({ target: { checked: true } });
    findAll(lateTzRenderer.toJSON(), (n) => n.type === 'ui-Textfield' && n.props.id === 'ev-url')[0].props.onChange({ target: { value: 'https://ci.example.com/1' } });
    findAll(lateTzRenderer.toJSON(), (n) => n.type === 'ui-Textfield' && n.props.id === 'ev-run')[0].props.onChange({ target: { value: 'run-tz-1' } });
    findAll(lateTzRenderer.toJSON(), (n) => n.type === 'ui-Textfield' && n.props.id === 'ev-title')[0].props.onChange({ target: { value: 'TZ check' } });
    findAll(lateTzRenderer.toJSON(), (n) => n.type === 'ui-DatePicker')[0].props.onChange('2026-01-01');
    findAll(lateTzRenderer.toJSON(), (n) => n.type === 'ui-Textfield' && n.props.id === 'ev-time')[0].props.onChange({ target: { value: '10:00' } });
    findAll(lateTzRenderer.toJSON(), (n) => n.type === 'ui-Select' && n.props.id === 'ev-control')[0].props.onChange({ value: 'retry' });
    findAll(lateTzRenderer.toJSON(), (n) => n.type === 'ui-RadioGroup')[0].props.onChange({ target: { value: 'PASS' } });
    findAll(lateTzRenderer.toJSON(), (n) => n.type === 'ui-UserPicker' && n.props.name === 'ev-reviewer')[0].props.onChange({ id: 'acct-lead', name: 'Lead' });
    await flush();
  });
  const previewBeforeLateJira = collectText(lateTzRenderer.toJSON()).match(/Will submit as ISO 8601: (\S+)/)?.[1];
  assert.ok(previewBeforeLateJira);

  // Late Jira profile arrives with Pacific/Honolulu (-10:00) -> confirmed device TZ must NOT shift!
  globalThis.__forgeMockState.productContext = { timezone: 'Pacific/Honolulu' };
  await act(async () => {
    const rootEl = globalThis.__forgeMockState.capturedRoot;
    lateTzRenderer.update(
      React.createElement(React.StrictMode, null, React.cloneElement(rootEl.props.children, { __tick: 1 })),
    );
    await flush();
  });
  const previewAfterLateJira = collectText(lateTzRenderer.toJSON()).match(/Will submit as ISO 8601: (\S+)/)?.[1];
  assert.equal(previewAfterLateJira, previewBeforeLateJira);

  await act(async () => {
    findButton(lateTzRenderer.toJSON(), 'Attach evidence').props.onClick();
    await flush();
  });
  assert.equal(submittedPayload.executedAt, previewBeforeLateJira);
  lateTzRenderer.unmount();

  // 4. Dashboard stale response race (B resolves before A)
  let resolveDashA;
  let resolveDashB;
  let resolveDashBridge;
  let dashCall = 0;
  const dashRaceRenderer = await mountEntry('project-dashboard.jsx', {
    productContext: null,
    getContext: () => new Promise((r) => { resolveDashBridge = r; }),
    invoke: (name) => {
      if (name === 'getDashboardData') {
        dashCall += 1;
        if (dashCall === 1) return new Promise((r) => { resolveDashA = r; });
        return new Promise((r) => { resolveDashB = r; });
      }
      return {};
    },
  });

  // Bridge returns Asia/Ho_Chi_Minh -> fires Request B while A is still pending
  await act(async () => {
    resolveDashBridge({ timezone: 'Asia/Ho_Chi_Minh' });
    await flush();
  });

  // Resolve B FIRST with fresh data
  await act(async () => {
    resolveDashB({
      status: 'ok',
      projectKey: 'PAY',
      classes: [{ classId: 'b', name: 'Class B Fresh', status: 'Applied', wording: 'Applied', counts: {}, actions: [], needsAttention: true }],
      unconfirmedIncidents: [],
    });
    await flush();
  });
  assert.match(collectText(dashRaceRenderer.toJSON()), /Class B Fresh/);

  // Resolve A AFTER B with stale data -> MUST be ignored!
  await act(async () => {
    resolveDashA({
      status: 'ok',
      projectKey: 'PAY',
      classes: [{ classId: 'a', name: 'Class A Stale', status: 'Applied', wording: 'Applied', counts: {}, actions: [], needsAttention: true }],
      unconfirmedIncidents: [],
    });
    await flush();
  });
  const finalDashText = collectText(dashRaceRenderer.toJSON());
  assert.match(finalDashText, /Class B Fresh/);
  assert.doesNotMatch(finalDashText, /Class A Stale/);
  dashRaceRenderer.unmount();
});

function FIXTURE_CHALLENGED_P2_SAMPLE() {
  return {
    status: 'ok',
    issue: { key: 'INC-12', url: 'https://demo.invalid/browse/INC-12', components: [], failureClass: { classId: 'db', name: 'DB Pool' } },
    confirmationState: 'confirmed',
    nextStep: 'reviewRecurrence',
    evidenceActions: [{ value: 'INC-8', label: 'INC-8 · Cap pool · db-pool', controlId: 'db-pool' }],
    evidenceHistory: [],
    ruleEvaluation: {
      status: 'Challenged',
      wording: 'Challenged · Verified, then recurred',
      reasons: ['Recurred after verification'],
      challengedInfo: {
        latestVerifiedAt: '2026-12-10',
        latestEvidenceTitle: 'Load Test #51',
        latestEvidenceUrl: 'https://ci.invalid/51',
        recurrences: [{ key: 'INC-12', occurredAt: '2026-12-13', summary: 'Pool 503', priority: 'Highest' }],
      },
      counts: { incidents: 2, doneActions: 1, postmortems: 1, runbooks: 1, requiredControls: 1, verifiedControls: 0 },
    },
    timeline: [],
  };
}

function FIXTURE_NOT_IDENTIFIED_SHORT_TIMELINE() {
  return {
    status: 'ok',
    issue: { key: 'INC-10', url: 'https://demo.invalid/browse/INC-10', components: [], failureClass: { classId: 'wh', name: 'Webhook' } },
    confirmationState: 'confirmed',
    nextStep: 'reviewIncidents',
    evidenceActions: [],
    evidenceHistory: [],
    ruleEvaluation: {
      status: 'Not identified',
      wording: 'Recurring · No lesson recorded',
      reasons: ['2 recurring incidents'],
      counts: { incidents: 2, doneActions: 0, postmortems: 0, runbooks: 0, requiredControls: 0, verifiedControls: 0 },
    },
    timeline: [
      { date: '2026-12-10', kind: 'incident', keyOrId: 'INC-10', title: 'Webhook 401', url: 'https://demo.invalid/INC-10', statusLabel: 'Open' },
      { date: '2026-12-01', kind: 'incident', keyOrId: 'INC-9', title: 'Webhook drop', url: 'https://demo.invalid/INC-9', statusLabel: 'Done' },
    ],
  };
}

test('UI-UX-POLISH regression: ProgressTracker, horizontal metrics, semantic icons, and long timeline collapse', async () => {
  const longTimelineFixture = {
    status: 'ok',
    issue: {
      key: 'INC-11',
      url: 'https://demo.invalid/browse/INC-11',
      components: ['catalog-cache'],
      failureClass: { classId: 'cache', name: 'Corrupted cache warm-up on deploy' },
    },
    confirmationState: 'confirmed',
    nextStep: 'addEvidence',
    evidenceActions: [
      {
        value: 'INC-11',
        label: 'INC-11 · Add schema validation',
        controlId: 'cache-warmup-schema-validation',
        url: 'https://demo.invalid/browse/INC-11',
      },
    ],
    evidenceHistory: [],
    ruleEvaluation: {
      status: 'Applied',
      wording: 'Applied · Not verified',
      targetActionKey: 'INC-11',
      expectedControlId: 'cache-warmup-schema-validation',
      reasons: ['INC-11 (cache-warmup-schema-validation): Done without verification evidence'],
      counts: { incidents: 0, doneActions: 1, postmortems: 1, runbooks: 0, requiredControls: 1, verifiedControls: 0 },
    },
    timeline: [
      { date: '2026-10-01', kind: 'incident', keyOrId: 'INC-1', title: 'Oldest incident 1', statusLabel: 'Done' },
      { date: '2026-10-15', kind: 'postmortem', keyOrId: 'PM-1', title: 'Initial postmortem', statusLabel: '' },
      { date: '2026-11-01', kind: 'corrective-action', keyOrId: 'INC-2', title: 'Older action', statusLabel: 'Done' },
      { date: '2026-12-03', kind: 'postmortem', keyOrId: 'PM-2', title: 'Corrupted cache on deploy', statusLabel: '' },
      { date: '2026-12-13', kind: 'corrective-action', keyOrId: 'INC-11', title: 'Add schema validation before cache warm-up', statusLabel: 'Done' },
    ],
  };

  globalThis.__forgeMockState.invoke = async (fn) => {
    if (fn === 'getPanelData') return longTimelineFixture;
    return { status: 'ok' };
  };

  const renderer = await mountEntry('issue-panel.jsx', 'polish-long-timeline');
  const initialText = collectText(renderer.root);

  assert.ok(initialText.includes("Done doesn't mean verified."), 'Should render assessment heading');
  assert.ok(initialText.includes('Actions completed'), 'Should render Actions completed metric');
  assert.ok(initialText.includes('1/1'), 'Should render 1/1 completed actions');
  assert.ok(initialText.includes('0/1'), 'Should render 0/1 verification');
  assert.ok(initialText.includes('Learning progress'), 'Should render Learning progress section');
  assert.ok(initialText.includes('Awaiting verification evidence'), 'Should render pending verification row');

  // Verify native icon stepper stages under Learning progress (BUG-19)
  assert.ok(initialText.includes('Identified'), 'Should render Identified stage');
  assert.ok(initialText.includes('Applied'), 'Should render Applied stage');
  assert.ok(initialText.includes('Verified'), 'Should render Verified stage');
  const stepIcons = renderer.root
    .findAllByType('ui-Icon')
    .map((icon) => icon.props.glyph);
  assert.ok(stepIcons.includes('status-success'), 'Should render completed stage icon');
  assert.ok(stepIcons.includes('clock'), 'Should render pending Verified stage icon');
  assert.ok(stepIcons.includes('chevron-right'), 'Should render stage separator icon');

  // Verify timeline collapses 5 events -> latest 3 visible + "Show 2 earlier events"
  assert.ok(initialText.includes('Show 2 earlier events'), 'Should collapse 2 earlier events');
  assert.ok(!initialText.includes('Oldest incident 1'), 'Earlier collapsed event should be hidden initially');
  assert.ok(initialText.includes('Add schema validation before cache warm-up'), 'Latest event should be visible');

  // Expand earlier events
  const expandBtn = findButton(renderer.root, 'Show 2 earlier events');
  assert.ok(expandBtn, 'Expand earlier events button should exist');
  await act(async () => {
    expandBtn.props.onClick();
  });
  const expandedText = collectText(renderer.root);
  assert.ok(expandedText.includes('Oldest incident 1'), 'All earlier events should appear after expanding');
  assert.ok(expandedText.includes('Collapse earlier events'), 'Should toggle to Collapse earlier events');

  // Collapse back
  const collapseBtn = findButton(renderer.root, 'Collapse earlier events');
  await act(async () => {
    collapseBtn.props.onClick();
  });
  assert.ok(!collectText(renderer.root).includes('Oldest incident 1'), 'Should hide earlier events again');

  // Verify zero emojis in rendered UI
  assert.equal(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(expandedText), false, 'Should not render emojis');

  await act(async () => {
    renderer.unmount();
  });
});

test('Dashboard keeps KPI selection, tabs and refresh in sync while incidents toggle independently', async () => {
  const payload = {
    ...CODEX_SAMPLES.dashboard,
    unconfirmedIncidents: [{ key: 'PAY-9', summary: 'Check pending incident', components: [] }],
  };
  const renderer = await mountEntry('project-dashboard.jsx', { invoke: async () => payload });
  const cards = () => findAll(renderer.toJSON(), n => n.type === 'ui-Pressable');
  const tabs = () => findAll(renderer.toJSON(), n => n.type === 'ui-Tabs')[0].props;
  const click = async (handler) => act(async () => { handler(); await flush(); });
  assert.equal(cards().length, 4);
  assert.equal(tabs().selected, 0);
  assert.match(collectText(cards()[0]), /1\s+class/);
  const inactive = cards()[2].props.xcss;
  await click(cards()[2].props.onClick);
  assert.equal(tabs().selected, 2);
  assert.notDeepEqual(cards()[2].props.xcss, inactive);
  assert.doesNotMatch(collectText(renderer.toJSON()), /timeout/);
  await click(() => tabs().onChange(3));
  assert.deepEqual(cards()[2].props.xcss, inactive);
  assert.match(collectText(renderer.toJSON()), /timeout/);
  await click(findButton(renderer.toJSON(), 'Show 2').props.onClick);
  assert.ok(findButton(renderer.toJSON(), 'Hide 2'));
  await click(cards()[3].props.onClick);
  assert.match(collectText(renderer.toJSON()), /Check pending incident/);
  await click(findButton(renderer.toJSON(), 'Refresh').props.onClick);
  assert.equal(tabs().selected, 3);
  assert.match(collectText(renderer.toJSON()), /timeout/);
});

test('Reopening a ticket previews counts only, then replaces them with a live result', async t => {
  const storage = new Map();
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: {
    getItem: key => storage.get(key), removeItem: key => storage.delete(key),
    setItem: (key, value) => storage.set(key, value),
  } });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'sessionStorage', previous);
    else delete globalThis.sessionStorage;
  });
  const productContext = {
    cloudId: 'site', accountId: 'viewer', extension: { project: { key: 'PAY' }, issue: { key: 'PAY-1' } },
  };
  const first = await mountEntry('issue-panel.jsx', {
    productContext, invoke: async () => CODEX_SAMPLES.multiAction,
  });
  first.unmount();
  assert.equal(storage.size, 1);
  const [key, raw] = [...storage.entries()][0];
  const entry = JSON.parse(raw);
  assert.deepEqual(Object.keys(entry).sort(), ['classes', 'documents', 'incidents', 'time']);
  const { panelPreviewKey, readPreview } = await import('../src/frontend/lib/panel-preview.js');
  for (const change of [{ cloudId: 'elsewhere' }, { accountId: 'other' },
    { extension: { ...productContext.extension, issue: { key: 'PAY-2' } } },
    { extension: { ...productContext.extension, project: { key: 'OTHER' } } }]) {
    assert.equal(readPreview(panelPreviewKey({ ...productContext, ...change })), null);
  }
  for (const [age, expected] of [[31000, { classes: 1, documents: 0 }], [121000, { classes: 1 }], [301000, null]]) {
    storage.set(key, JSON.stringify({ ...entry, time: Date.now() - age }));
    assert.deepEqual(readPreview(key), expected);
  }
  storage.set(key, raw);
  const live = Promise.withResolvers();
  const requests = [];
  const second = await mountEntry('issue-panel.jsx', {
    productContext, invoke: async (name, payload) => {
      if (name !== 'getPanelData') return {};
      requests.push(payload);
      return requests.length === 1 ? live.promise : CODEX_SAMPLES.multiAction;
    },
  });
  assert.match(collectText(second.toJSON()), /Last check · 1 incident/);
  assert.doesNotMatch(collectText(second.toJSON()), /Applied|Verified|PAY-2/);
  await act(async () => {
    live.resolve({ status: 'insufficient_access', message: 'Permission changed' });
    await flush();
  });
  assert.equal(storage.size, 0);
  assert.doesNotMatch(collectText(second.toJSON()), /Last check/);
  await act(async () => {
    findButton(second.root, 'Refresh panel').props.onClick();
    await flush();
  });
  assert.deepEqual(requests, [{ bypassCache: false }, { bypassCache: true }]);
  assert.match(collectText(second.toJSON()), /Applied/);
  second.unmount();
});

test('BUG-20, BUG-21, BUG-22, BUG-24 UI regressions: Action closure banner, non-truncated Challenged label, control config/selector, and due states', async () => {
  // 1. BUG-21: Action closure check visible when Done corrective action lacks evidence, hidden when Verified or Open
  const actionDoneUnverified = {
    status: 'ok',
    issue: { key: 'INC-11', url: 'https://demo.invalid/browse/INC-11', kind: 'corrective-action', statusCategory: 'done', components: ['catalog-cache'], failureClass: { classId: 'cache', name: 'Corrupted cache' }, controlId: 'cache-warmup-schema-validation' },
    confirmationState: 'confirmed',
    nextStep: 'addEvidence',
    evidenceActions: [{ value: 'INC-11', label: 'INC-11 · Add schema validation', controlId: 'cache-warmup-schema-validation' }],
    availableControls: [{ controlId: 'cache-warmup-schema-validation', name: 'Cache warmup schema validation' }],
    evidenceHistory: [],
    ruleEvaluation: {
      status: 'Applied',
      wording: 'Applied · Not verified',
      expectedControlId: 'cache-warmup-schema-validation',
      targetActionKey: 'INC-11',
      actionClosureWarning: {
        badge: 'Done · Not verified',
        message: 'This corrective action is marked Done, but no passing verification evidence is linked to its control yet.',
      },
      reasons: ['INC-11 (cache-warmup-schema-validation): Done without verification evidence'],
      counts: { incidents: 0, doneActions: 1, postmortems: 1, runbooks: 0, requiredControls: 1, verifiedControls: 0 },
    },
    timeline: [],
  };
  const closureRenderer = await mountEntry('issue-panel.jsx', { invoke: async () => actionDoneUnverified });
  const closureText = collectText(closureRenderer.toJSON());
  assert.match(closureText, /Action closure check/);
  assert.match(closureText, /Done · Not verified/);
  assert.ok(findButton(closureRenderer.toJSON(), 'Add evidence'));
  closureRenderer.unmount();

  const verifiedAction = {
    ...actionDoneUnverified,
    nextStep: 'viewEvidence',
    ruleEvaluation: {
      ...actionDoneUnverified.ruleEvaluation,
      status: 'Verified',
      wording: 'Verified · with evidence link',
      actionClosureWarning: null,
      counts: { incidents: 0, doneActions: 1, postmortems: 1, runbooks: 0, requiredControls: 1, verifiedControls: 1 },
    },
  };
  const verifiedRenderer = await mountEntry('issue-panel.jsx', { invoke: async () => verifiedAction });
  assert.doesNotMatch(collectText(verifiedRenderer.toJSON()), /Action closure check/);
  verifiedRenderer.unmount();

  // 2. BUG-20 UI: Non-seed Done corrective action without Control: shows ControlConfigSection and saves generated Control ID;
  //    EvidenceModal shows required control read-only & leaves tested control selector unselected
  let savedControlPayload = null;
  const actionNoControl = {
    status: 'ok',
    issue: { key: 'INC-99', url: 'https://demo.invalid/browse/INC-99', kind: 'corrective-action', statusCategory: 'done', components: [], failureClass: { classId: 'stripe', name: 'Stripe timeout' }, controlId: null },
    confirmationState: 'confirmed',
    nextStep: 'reviewActions',
    evidenceActions: [],
    availableControls: [{ controlId: 'payment-request-validation', name: 'Payment request validation' }],
    evidenceHistory: [],
    ruleEvaluation: { status: 'Applied', wording: 'Applied · Not verified', reasons: ['INC-99 (missing control ID): Done without verification evidence'], counts: { incidents: 1, doneActions: 1, postmortems: 1, runbooks: 0, requiredControls: 1, verifiedControls: 0 } },
    timeline: [],
  };
  const ctrlRenderer = await mountEntry('issue-panel.jsx', {
    invoke: async (name, payload) => {
      if (name === 'getPanelData') return actionNoControl;
      if (name === 'getEditPermission') return { allowed: true, reason: null };
      if (name === 'saveControl') {
        savedControlPayload = payload;
        return actionDoneUnverified;
      }
      return {};
    },
  });
  const ctrlText = collectText(ctrlRenderer.toJSON());
  assert.match(ctrlText, /Assign verification control/);
  await act(async () => {
    findButton(ctrlRenderer.toJSON(), '+ Create new control').props.onClick();
    await flush();
  });
  await act(async () => {
    findAll(ctrlRenderer.toJSON(), (n) => n.type === 'ui-Textfield' && n.props.id === 'new-control-name')[0]
      .props.onChange({ target: { value: 'Stripe Circuit Breaker' } });
    await flush();
  });
  assert.match(collectText(ctrlRenderer.toJSON()), /Generated Control ID: stripe-circuit-breaker/);
  await act(async () => {
    findButton(ctrlRenderer.toJSON(), 'Save control').props.onClick();
    await flush();
  });
  assert.equal(savedControlPayload.controlName, 'Stripe Circuit Breaker');

  // Open EvidenceModal after control saved -> required control read-only + tested control selector starts empty
  await act(async () => {
    findButton(ctrlRenderer.toJSON(), 'Add evidence').props.onClick();
    await flush();
  });
  const evModalText = collectText(ctrlRenderer.toJSON());
  assert.match(evModalText, /Required control for selected action \(read-only\)/);
  assert.match(evModalText, /cache-warmup-schema-validation/);
  const evControlSelect = findAll(ctrlRenderer.toJSON(), (n) => n.type === 'ui-Select' && n.props.id === 'ev-control')[0];
  assert.equal(evControlSelect.props.value, null);
  ctrlRenderer.unmount();

  // 3. BUG-22 & BUG-24 Dashboard UI: full Challenged wording (no truncation) + all due date labels across tabs
  const dashPayload = {
    status: 'ok',
    projectKey: 'INC',
    summaryKpis: { totalClasses: 4, needsAttentionCount: 3, urgentCount: 2, notVerifiedCount: 1, verifiedCount: 1, unclassifiedIncidents: 0 },
    classes: [
      {
        classId: 'db',
        name: 'Database connection pool exhaustion',
        status: 'Challenged',
        wording: 'Challenged · Verified, then recurred',
        source: 'manual',
        sourceLabel: 'Manual attestation',
        topReason: 'Verified on 2026-12-14 14:44 (Asia/Saigon, +07:00)',
        needsAttention: true,
        dueDate: '2026-12-14',
        dueStatus: 'due_today',
        actions: [{ key: 'INC-8', summary: 'Cap pool size', nextStep: 'reviewRecurrence', dueDate: '2026-12-14', dueStatus: 'due_today' }],
      },
      {
        classId: 'stripe',
        name: 'Stripe timeout',
        status: 'Applied',
        wording: 'Applied · Not verified',
        topReason: 'Missing evidence',
        needsAttention: true,
        dueDate: '2026-12-20',
        dueStatus: 'upcoming',
        actions: [
          { key: 'INC-3', summary: 'Circuit breaker', nextStep: 'addEvidence', dueDate: '2026-12-20', dueStatus: 'upcoming' },
          { key: 'INC-4', summary: 'Retry guard', nextStep: 'addEvidence', overdueSince: '2026-12-01', dueDate: '2026-12-01', dueStatus: 'overdue' },
        ],
      },
      {
        classId: 'webhook',
        name: 'Webhook signature failure',
        status: 'Not identified',
        wording: 'Recurring · No lesson recorded',
        topReason: 'No postmortem',
        needsAttention: true,
        dueStatus: 'not_applicable',
        actions: [],
      },
      {
        classId: 'future',
        name: 'Rate limiting',
        status: 'Applied',
        topReason: 'Upcoming due date',
        needsAttention: true,
        dueDate: '2026-12-20',
        dueStatus: 'upcoming',
        actions: [{ key: 'INC-21', summary: 'Add rate limiter', nextStep: 'addEvidence', dueDate: '2026-12-20', dueStatus: 'upcoming' }],
      },
      {
        classId: 'auth',
        name: 'Token refresh',
        status: 'Applied',
        wording: 'Applied · Not verified',
        topReason: 'No due set',
        needsAttention: true,
        dueStatus: 'none',
        actions: [{ key: 'INC-20', summary: 'Rotate key', nextStep: 'addEvidence', dueStatus: 'none' }],
      },
    ],
    unconfirmedIncidents: [],
  };
  const dashRenderer = await mountEntry('project-dashboard.jsx', { invoke: async () => dashPayload });
  const dashText = collectText(dashRenderer.toJSON());
  assert.match(dashText, /Challenged · Verified, then recurred/);
  assert.match(dashText, /Manual attestation/);
  assert.match(dashText, /Due today \(2026-12-14\)/);
  assert.match(dashText, /Overdue since 2026-12-01/);
  assert.match(dashText, /Due 2026-12-20/);
  assert.match(dashText, /No due date/);
  assert.match(dashText, /\bN\/A\b/);

  // Expand Stripe multi-action drawer -> shows both INC-3 Due 2026-12-20 and INC-4 Overdue since 2026-12-01
  await act(async () => {
    findButton(dashRenderer.toJSON(), 'Show 2 actions').props.onClick();
    await flush();
  });
  const expandedDashText = collectText(dashRenderer.toJSON());
  assert.match(expandedDashText, /Corrective actions \(2 actions\)/);
  assert.match(expandedDashText, /INC-3/);
  assert.match(expandedDashText, /Due 2026-12-20/);

  // Switch to All tab -> full Challenged wording & Manual attestation still render cleanly
  await act(async () => {
    findAll(dashRenderer.toJSON(), (n) => n.type === 'ui-Tabs')[0].props.onChange(3);
    await flush();
  });
  const allTabText = collectText(dashRenderer.toJSON());
  assert.match(allTabText, /Challenged · Verified, then recurred/);
  assert.match(allTabText, /Manual attestation/);
  dashRenderer.unmount();

  // 4. BUG-25 Dashboard UI: separates Status, Action & Due, and Latest incident clearly
  const bug25Dash = {
    status: 'ok',
    projectKey: 'INC',
    summaryKpis: { totalClasses: 4, needsAttentionCount: 3, urgentCount: 2, notVerifiedCount: 1, verifiedCount: 1, unclassifiedIncidents: 0 },
    classes: [
      {
        classId: 'db',
        name: 'Database connection pool exhaustion',
        status: 'Challenged',
        wording: 'Challenged · Verified, then recurred',
        source: 'manual',
        sourceLabel: 'Manual attestation',
        topReason: 'INC-12 recurred',
        needsAttention: true,
        dueDate: null,
        dueStatus: 'none',
        dueActionKey: 'INC-8',
        dueActionUrl: 'https://demo.invalid/browse/INC-8',
        latestIncidentKey: 'INC-12',
        latestIncidentUrl: 'https://demo.invalid/browse/INC-12',
        counts: { incidents: 2, doneActions: 1 },
        actions: [{ key: 'INC-8', url: 'https://demo.invalid/browse/INC-8', summary: 'Cap pool', nextStep: 'reviewRecurrence', dueStatus: 'none' }],
      },
      {
        classId: 'stripe',
        name: 'Stripe timeout',
        status: 'Verified',
        wording: 'Verified · with evidence link',
        source: 'manual',
        sourceLabel: 'Manual attestation',
        topReason: 'Verified via #88',
        needsAttention: false,
        dueDate: null,
        dueStatus: 'none',
        dueActionKey: 'INC-3',
        dueActionUrl: 'https://demo.invalid/browse/INC-3',
        latestIncidentKey: 'INC-6',
        latestIncidentUrl: 'https://demo.invalid/browse/INC-6',
        counts: { incidents: 4, doneActions: 1 },
        actions: [{ key: 'INC-3', url: 'https://demo.invalid/browse/INC-3', summary: 'Circuit breaker', nextStep: 'viewEvidence', dueStatus: 'none' }],
      },
      {
        classId: 'cache',
        name: 'Corrupted cache warm-up',
        status: 'Applied',
        wording: 'Applied · Not verified',
        topReason: 'INC-11 Done without evidence',
        needsAttention: true,
        dueDate: '2026-12-15',
        dueStatus: 'upcoming',
        dueActionKey: 'INC-11',
        dueActionUrl: 'https://demo.invalid/browse/INC-11',
        latestIncidentKey: null,
        latestIncidentUrl: null,
        counts: { incidents: 0, doneActions: 1 },
        actions: [{ key: 'INC-11', url: 'https://demo.invalid/browse/INC-11', summary: 'Schema validation', nextStep: 'addEvidence', dueDate: '2026-12-15', dueStatus: 'upcoming' }],
      },
      {
        classId: 'webhook',
        name: 'Webhook signature failure',
        status: 'Not identified',
        wording: 'Recurring · No lesson recorded',
        topReason: '2 recurring incidents',
        needsAttention: true,
        dueStatus: 'not_applicable',
        dueActionKey: null,
        dueActionUrl: null,
        latestIncidentKey: 'INC-10',
        latestIncidentUrl: 'https://demo.invalid/browse/INC-10',
        counts: { incidents: 2, doneActions: 0 },
        actions: [],
      },
    ],
    unconfirmedIncidents: [],
  };
  const b25Renderer = await mountEntry('project-dashboard.jsx', { invoke: async () => bug25Dash });
  const b25Table = findAll(b25Renderer.toJSON(), (n) => n.type === 'ui-DynamicTable')[0];
  assert.deepEqual(
    b25Table.props.head.cells.map((c) => c.content),
    ['Failure class', 'Status', 'Action & Due', 'Next step', 'Latest incident'],
  );
  const b25Text = collectText(b25Renderer.toJSON());
  // Database: INC-8 paired with No due date in Action & Due; INC-12 in Latest incident
  assert.match(b25Text, /INC-8\s+↗ No due date/);
  assert.match(b25Text, /INC-12\s+↗/);
  // Cache: INC-11 paired with Due 2026-12-15 and `—` in Latest incident
  assert.match(b25Text, /INC-11\s+↗ Due 2026-12-15/);
  assert.match(b25Text, / —/);
  // Switch to All tab -> Stripe shows INC-3 paired with No due date and INC-6 in Latest incident
  await act(async () => {
    findAll(b25Renderer.toJSON(), (n) => n.type === 'ui-Tabs')[0].props.onChange(3);
    await flush();
  });
  assert.match(collectText(b25Renderer.toJSON()), /INC-3\s+↗ No due date/);
  assert.match(collectText(b25Renderer.toJSON()), /INC-6\s+↗/);

  // UX-11D: Next step stays crisp initially and toggles full topReason on click
  assert.doesNotMatch(collectText(b25Renderer.toJSON()), /INC-12 recurred/);
  await act(async () => {
    findButton(b25Renderer.toJSON(), 'Details').props.onClick();
    await flush();
  });
  assert.match(collectText(b25Renderer.toJSON()), /INC-12 recurred/);
  assert.ok(findButton(b25Renderer.toJSON(), 'Hide details'));
  b25Renderer.unmount();
});

test('UX-11A, UX-11B, UX-11C UI interactions: relation explanation, collapsible incident group, Current issue highlight even when collapsed', async () => {
  const stripeConfirmedPanel = {
    status: 'ok',
    issue: {
      key: 'INC-6',
      url: 'https://demo.invalid/browse/INC-6',
      kind: 'incident',
      components: ['payment-service'],
      failureClass: { classId: 'stripe-timeout', name: 'Stripe timeout after retry exhausted' },
    },
    confirmationState: 'confirmed',
    nextStep: 'viewEvidence',
    evidenceActions: [{ value: 'INC-3', label: 'INC-3 · Circuit breaker · stripe-circuit-breaker', controlId: 'stripe-circuit-breaker' }],
    evidenceHistory: [],
    ruleEvaluation: {
      status: 'Verified',
      wording: 'Verified · with evidence link',
      reasons: ['Verified on 2026-12-14 14:44 (Asia/Saigon, +07:00) via "Fault Injection #88"'],
      counts: { incidents: 4, doneActions: 1, postmortems: 1, runbooks: 1, requiredControls: 1, verifiedControls: 1 },
    },
    timeline: [
      { date: '2026-12-10', kind: 'incident', keyOrId: 'INC-6', title: 'Checkout retry exhaustion', url: 'https://demo.invalid/browse/INC-6', statusLabel: 'Open' },
      { date: '2026-07-13', kind: 'postmortem', keyOrId: 'PM-01', title: 'Postmortem: Stripe API timeout', statusLabel: 'Updated 2026-07-13' },
      { date: '2026-07-23', kind: 'corrective-action', keyOrId: 'INC-3', title: 'Add circuit breaker', statusLabel: 'Done' },
      { date: '2026-12-11', kind: 'incident', keyOrId: 'INC-13', title: 'Grouped repeat 1', statusLabel: 'Open' },
      { date: '2026-12-13', kind: 'incident', keyOrId: 'INC-16', title: 'Grouped repeat 2', statusLabel: 'Open' },
      { date: '2026-12-13', kind: 'incident', keyOrId: 'INC-17', title: 'Grouped repeat 3', statusLabel: 'Open' },
      { date: '2026-12-14 14:44 (Asia/Saigon, +07:00)', kind: 'evidence', keyOrId: 'INC-3 · Evidence', title: 'Fault Injection #88', statusLabel: 'PASS' },
    ],
  };

  const renderer = await mountEntry('issue-panel.jsx', { invoke: async () => stripeConfirmedPanel });
  const initialText = collectText(renderer.toJSON());

  // UX-11A context block
  assert.match(initialText, /Shared history for confirmed failure class "Stripe timeout after retry exhausted"/);
  // UX-11C Current issue INC-6 stays visible & labeled even though it's the earliest entry while earlier entries are collapsed!
  assert.match(initialText, /Current issue/);
  assert.match(initialText, /INC-6: Checkout retry exhaustion/);
  // UX-11B incident group collapsed by default with count and date range
  assert.match(initialText, /3 incidents \(2026-12-11 – 2026-12-13\)/);
  assert.doesNotMatch(initialText, /Grouped repeat 1/);

  // Expand the incident group individually
  await act(async () => {
    findButton(renderer.toJSON(), 'Expand').props.onClick();
    await flush();
  });
  const afterExpandGroup = collectText(renderer.toJSON());
  assert.match(afterExpandGroup, /Grouped repeat 1/);
  assert.match(afterExpandGroup, /Grouped repeat 3/);
  renderer.unmount();

  // Also test on corrective action INC-3 -> Current issue highlights INC-3
  const inc3Panel = {
    ...stripeConfirmedPanel,
    issue: { ...stripeConfirmedPanel.issue, key: 'INC-3', kind: 'corrective-action' },
  };
  const inc3Renderer = await mountEntry('issue-panel.jsx', { invoke: async () => inc3Panel });
  await act(async () => {
    findButton(inc3Renderer.toJSON(), 'Show').props.onClick();
    await flush();
  });
  const inc3Text = collectText(inc3Renderer.toJSON());
  assert.match(inc3Text, /Confirmed in class/);
  assert.match(inc3Text, /Current issue/);
  assert.match(inc3Text, /INC-3: Add circuit breaker/);
  inc3Renderer.unmount();
});
