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
  export const User = ({ accountId }) => React.createElement('ui-User', { accountId }, accountId);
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
