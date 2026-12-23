// The page: starts the engine worker, exposes window.ledgerDemo, and draws the three steps.

import { ANSWER_KEYS, chance, costMarkdown, createLedger, ended, evidenceMarkdown, expandSteps, guardNotes, keyOf, leanChance, recordKind, specJson, sureAt, wentWrongLines, whatWentWrong } from './ledger.js';
import { fixed, percent, str } from './pyformat.js';

// ---- the worker -------------------------------------------------------------------------------------------

const startedAt = performance.now();
const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
const waiting = new Map();
let nextId = 1;
let markReady;
let markFailed;
const graphReady = new Promise((resolve, reject) => {
  markReady = resolve;
  markFailed = reject;
});
graphReady.catch(() => {});

worker.onmessage = ({ data }) => {
  if (data.type === 'ready') return markReady({ ...data.stats, total_ms: performance.now() - startedAt });
  if (data.type === 'fatal') return markFailed(new Error(data.error));
  const call = waiting.get(data.id);
  waiting.delete(data.id);
  if (data.error) call.reject(new Error(data.error));
  else call.resolve(data.rows);
};
worker.onerror = (event) => markFailed(new Error(event.message || 'The engine worker failed to start.'));

async function send(message) {
  await graphReady;
  return new Promise((resolve, reject) => {
    const id = nextId++;
    waiting.set(id, { resolve, reject });
    worker.postMessage({ id, ...message });
  });
}
const ask = (query, params) => send({ query, params: params || {} });

const getJson = (path) =>
  fetch(new URL(path, import.meta.url)).then((r) => {
    if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
    return r.json();
  });

// ---- steps, loaded into the graph only for the scenarios a question is about -----------------------------------

const stepFiles = new Map(); // run id -> its step file, fetched once (null when there is none)
const worldsLoaded = new Set(); // scenarios whose steps are in the graph
const worldsMissing = new Set(); // scenarios with no steps to load: a race run in this tab, until it is imported
let stepProgress = null; // (done, total) while steps load, for whoever is showing progress

function stepFile(run, known) {
  if (!stepFiles.has(run)) stepFiles.set(run, known.includes(run) ? getJson(`./data/steps/${run}.json`) : Promise.resolve(null));
  return stepFiles.get(run);
}

// Puts the steps of these scenarios ("<run>/<workflow>/<attempt>") into the graph, a run file at a time.
async function loadSteps(matches) {
  const wanted = new Map(); // run -> its scenarios still to load
  for (const match of matches) {
    if (worldsLoaded.has(match) || worldsMissing.has(match)) continue;
    const cut = match.indexOf('/');
    const run = match.slice(0, cut);
    if (!wanted.has(run)) wanted.set(run, []);
    wanted.get(run).push(match.slice(cut + 1));
  }
  const total = [...wanted.values()].reduce((n, worlds) => n + worlds.length, 0);
  let done = 0;
  const known = wanted.size ? (await ledgerReady).rules.steps_for : [];
  for (const [run, worlds] of wanted) {
    const file = await stepFile(run, known);
    const here = worlds.filter((w) => file && file.worlds[w]);
    if (here.length) await send({ load: expandSteps(file, new Set(here)) });
    for (const w of worlds) (here.includes(w) ? worldsLoaded : worldsMissing).add(`${run}/${w}`);
    done += worlds.length;
    if (stepProgress) stepProgress(done, total);
  }
  return { missing: matches.filter((m) => worldsMissing.has(m)).length };
}

// ---- the live record: races that ended after this page was published -------------------------------------------
//
// The page ships with a copy of the record (data/graph.json). Ledger's live record (`ledger serve`, ledger/live.py)
// keeps the same record in one Relate store and takes in each race as the runner files it. Where one is published
// ("record" in data/live.json, or ?record=<address> for one on your own machine), the page asks it which records
// it holds and loads the ones its own copy lacks into the graph in this tab, with the statements the shipped ones
// were written with: the same graph, a few records ahead. The requests are plain reads of public records and
// carry nothing about the visitor. With no live record, or one that does not answer, the page is its shipped copy.

const inAddress = new URLSearchParams(location.search);
// A link to this page can be written by anyone, so an address it names (?runner=, ?record=) is used only when it
// is on the visitor's own machine: localhost or 127.0.0.1. Any other is left unused, the page says so at the top,
// and it stays the page it was published as (data/live.json names the runner and the live record of a published
// copy). What comes back is the address as the browser reads it, with no sign-in, question or fragment.
const OWN_MACHINE = new Set(['localhost', '127.0.0.1']);
const notUsed = []; // what the page's address named that is not on this machine: 'runner', 'record'
function ownAddress(name) {
  const asked = inAddress.get(name);
  if (!asked) return null;
  try {
    const url = new URL(asked);
    if ((url.protocol === 'http:' || url.protocol === 'https:') && OWN_MACHINE.has(url.hostname)) return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
  } catch {
    /* not an address at all */
  }
  notUsed.push(name);
  return null;
}
// What the top of the page says of an address it did not use, or '' when it used every one it was given.
function notUsedNote() {
  if (!notUsed.length) return '';
  const what = [['runner', 'a race runner'], ['record', 'a live record']].filter(([name]) => notUsed.includes(name)).map(([, said]) => said).join(' and ');
  return `The link you opened names ${what} at another address. This page uses ${notUsed.length === 1 ? 'one' : 'those'} named in a link only on your own machine (localhost), so ${notUsed.length === 1 ? 'it was' : 'they were'} left unused.`;
}
const askedRecord = ownAddress('record');
let publishedPromise;
// what the page was published with (data/live.json): where the race runner is, and where the live record is
function published() {
  publishedPromise ||= fetch(new URL('./data/live.json', import.meta.url))
    .then((r) => (r.ok ? r.json() : {}))
    .catch(() => ({}));
  return publishedPromise;
}
const recordAddress = async () => (askedRecord || (await published()).record || '').replace(/\/+$/, '') || null;

const liveRecord = { address: null, held: 0, added: [], problem: null, looked: false }; // what it has given this tab
const fromLive = new Set(); // the records in this tab's graph that came from the live record

async function getLive(url, ms = 20000) {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), ms);
  try {
    const response = await fetch(url, { signal: stop.signal });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await response.json();
  } finally {
    clearTimeout(timer);
  }
}

// One look at the live record: every record it holds that this tab's graph lacks is loaded into the graph. One
// look at a time (a second waits for the first). `fresh` says a race has just ended, so the live record looks at
// the runner before it answers. It never throws: a live record that cannot be read is said, and nothing changes.
let catching = Promise.resolve();
function catchUp(fresh = false) {
  catching = catching.then(() => look(fresh));
  return catching;
}
async function look(fresh) {
  const base = await recordAddress();
  if (!base) return { added: [] };
  liveRecord.address = base;
  const added = [];
  try {
    const answer = await getLive(`${base}/runs${fresh ? '?fresh=1' : ''}`);
    const listed = (answer.runs || []).map((x) => x.run_id);
    const held = new Set((await ask('MATCH (r:Run) RETURN r.run_id AS run', {})).map((x) => x.run));
    const missing = listed.filter((run) => !held.has(run));
    const fetched = missing.map((run) => getLive(`${base}/rows/${run}`));
    for (const waiting of fetched) waiting.catch(() => {}); // each is awaited below; none may fail unheard
    for (const [i, run] of missing.entries()) {
      const rows = await fetched[i];
      await send({ add: rows.run });
      stepFiles.set(run, Promise.resolve(rows.steps));
      fromLive.add(run);
      liveRecord.added.push(run);
      added.push(run);
    }
    liveRecord.held = listed.length;
    liveRecord.problem = null;
    return { added };
  } catch (error) {
    liveRecord.problem = String((error && error.message) || error);
    return { added, problem: liveRecord.problem };
  } finally {
    liveRecord.looked = true;
  }
}

// When a live run joins the record, in words, for the reports written as it ends.
const joinsWhen = () => (liveRecord.address ? 'as soon as the runner has filed it (Ledger’s live record takes it in)' : 'at the next import of live races');

// A run that has just ended, into the record at once: the live record is asked to look at the runner now, and
// what it took in is loaded into this tab's graph. The runner may need a moment to file the record, so the
// question is asked a few times. False when there is no live record, or it did not take the run in: the run
// then joins with the next import, as before.
async function joinRecord(run) {
  if (!(await recordAddress())) return false;
  const inGraph = async () => (await ask('MATCH (r:Run {run_id: $run}) RETURN count(r) AS n', { run }))[0].n > 0;
  for (let tries = 0; tries < 8; tries += 1) {
    const looked = await catchUp(true);
    if (await inGraph()) return true;
    if (looked.problem && tries >= 1) return false;
    await new Promise((done) => setTimeout(done, 2500));
  }
  return false;
}

const ledgerReady = Promise.all([getJson('./data/questions.json'), getJson('./data/rules.json')]).then(
  ([questions, rules]) => ({ rules, questions, ledger: createLedger(ask, questions, rules, loadSteps) }),
);
ledgerReady.catch(() => {});

// The test library (data/library.json, written by `ledger library` from a Gladiator checkout): every test the race
// runner offers, raced here or not. A test with no match on file yet is listed in step 1 beside the others and can
// be raced live: a record informs a choice and never limits one. A page without the file lists what it has matches
// for, as before.
const libraryReady = getJson('./data/library.json').then(
  (x) => x.tests || [],
  () => [],
);

// Plain-data answers, the same as the command line gives, so they can be checked without clicking.
window.ledgerDemo = {
  ready: async () => {
    await ledgerReady;
    return graphReady;
  },
  flows: async (text) => (await ledgerReady).ledger.findFlows(text),
  opponents: async (model, openOnly) => (await ledgerReady).ledger.opponents(model, Boolean(openOnly)),
  verdict: async (task, a, b, profile = null, overrides = null) => {
    const { ledger, rules } = await ledgerReady;
    return ledger.verdict(task, a, b, null, null, rules.min_pairs, profile, overrides);
  },
  spec: async (task, a, b, profile = null, overrides = null) => (await ledgerReady).ledger.spec(task, a, b, profile, overrides),
  specMarkdownJudged: async (task, a, b, profile, overrides = null) => {
    const { ledger } = await ledgerReady;
    return ledger.markdown(await ledger.spec(task, a, b, profile, overrides));
  },
  // the spec as data, the file the page offers beside the document
  specJson: async (task, a, b, profile = null, overrides = null) => specJson(await (await ledgerReady).ledger.spec(task, a, b, profile, overrides)),
  // the verdict now on screen (what the graph picture is drawn from)
  current: async () => shown.v,
  // which pairs a verdict counts: the rule itself, for site/check.cjs
  referenceConditions: async (found, record) => (await ledgerReady).ledger.referenceConditions(found, new Map(Object.entries(record))),
  conditionsApart: async (reference, other) => (await ledgerReady).ledger.conditionsApart(reference, other),
  // one Cypher statement on the graph in this tab (a copy in memory: nothing here reaches the record)
  cypher: async (query, params = {}) => {
    await graphReady;
    return ask(query, params);
  },
  // the cost breakdown and the evidence report for one judged pair, as the command line writes them
  reports: async (task, a, b, profile, overrides = null) => {
    const { ledger, rules } = await ledgerReady;
    const v = await ledger.verdict(task, a, b, null, null, rules.min_pairs, profile, overrides);
    const built = await ledger.build({ ...v, suite: null });
    const title = (built.blueprint || {}).title || built.task;
    return { cost: costMarkdown(v, title), evidence: evidenceMarkdown(v, title) };
  },
  specMarkdown: async (task, a, b) => {
    const { ledger } = await ledgerReady;
    return ledger.markdown(await ledger.spec(task, a, b));
  },
  // how they got there, asked of the steps: the process questions for a pair, their routes through the same
  // worlds, and a verdict with the reader's own check at a level
  process: async (task, a, b) => (await ledgerReady).ledger.process(task, a, b),
  route: async (task, a, b, scenario = null) => (await ledgerReady).ledger.route(task, a, b, scenario),
  verdictChecked: async (task, a, b, profile, levels) => {
    const { ledger, rules } = await ledgerReady;
    return ledger.verdict(task, a, b, null, null, rules.min_pairs, profile, null, { levels, kinds: null });
  },
  stepsLoaded: async () => ({ scenarios: worldsLoaded.size, missing: worldsMissing.size }),
  // what the live record has given this tab, once the look that is under way has ended
  liveRecord: async () => {
    await catching;
    return { ...liveRecord, added: [...liveRecord.added] };
  },
  catchUp: async (fresh = false) => catchUp(fresh),
  // what one race showed, and why a scenario went to its winner: the wording rules, for site/check.cjs
  raceOutcome: async (facts) => {
    await ledgerReady;
    return raceOutcome(facts);
  },
  whyTaken: async (round, a) => whyTaken(round, a),
};

// ---- small DOM helpers --------------------------------------------------------------------------------------

function fill(node, attrs, children) {
  for (const [key, value] of Object.entries(attrs || {})) {
    if (value === null || value === undefined || value === false) continue;
    if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    // a style is set on the element itself: the page's content policy (index.html) allows no style attribute
    else if (key === 'style') node.style.cssText = value;
    else node.setAttribute(key, value === true ? '' : value);
  }
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}
const el = (tag, attrs, ...children) => fill(document.createElement(tag), attrs, children);
const svg = (tag, attrs, ...children) => fill(document.createElementNS('http://www.w3.org/2000/svg', tag), attrs, children);
const $ = (id) => document.getElementById(id);

// ---- state ----------------------------------------------------------------------------------------------------

const state = {
  headToHeadOpen: false, // the head-to-head section, once a visitor opens it, stays open as the verdict is redrawn
  blueprintOpen: false, // the blueprint and evidence sections under the race (owner, 2026-11-29: closed by default)
  evidenceOpen: false,
  flows: null,
  task: null,
  flow: null,
  models: [],
  a: null,
  b: null,
  partners: new Map(),
  scores: new Map(),
  openOnly: false,
  profile: null, // whose tolerance decides "fit for the task" (set from the rules once loaded)
  overrides: {}, // the visitor's own level for a fault, by fault name; kept per task
  checks: {}, // the visitor's own process questions, by name, each at the level they gave it
  flowFaults: new Map(), // test id -> the faults its grader can report
};
const names = new Map(); // model id -> display name, as the graph has it
let ledger;
let rules;
let questionsText; // the named questions, as the Cypher text Relate runs
let turn = 0; // guards against a slow answer landing after a newer choice
let searchTurn = 0;

// id is null when no winner is named: the caller's sentence then does not use the name
const shortName = (id) => (id ? names.get(id) || id.split(':').pop().split('/').pop() : '');
const modelLabel = (id) => [el('span', { class: 'name' }, shortName(id)), el('span', { class: 'id' }, id)];
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

// ---- how an attempt ended, in the page's three words ---------------------------------------------------------
//
// A test passes an attempt only when the result is right and the process it sets was followed. The page calls that
// a clean run and keeps the two apart everywhere, because an attempt that got every decision right and skipped a
// step has not failed the job: how serious the skipped step is, is the reader's call (the fault levels).
//   clean    the right result and every step the test asks for (what the test itself calls a pass)
//   skipped  the right result, with a step skipped
//   wrong    a decision wrong or left undone
const endOf = (right, clean) => (clean ? 'clean' : right ? 'skipped' : 'wrong');
const END_LABEL = { clean: '✓ Clean run', skipped: 'Right result, a step skipped', wrong: '✕ Wrong result', none: '✕ No result' };
const endMark = (state) => el('strong', { class: `end ${state}` }, END_LABEL[state]);

// Why a scenario went to its winner, from how both attempts ended and the engine's rule. `r` is a round of a
// verdict (winner, rule, a_right, a_passed, b_right, b_passed) and `a` the model on the first side. A scenario
// can go to a model on a tie-break when neither ran it clean, and the words must not call that a win on the job.
function whyTaken(r, a) {
  if (r.winner === 'tie' || !r.winner) return { kind: 'tie', text: 'nothing between them' };
  const [wr, wc, lr, lc] = r.winner === a ? [r.a_right, r.a_passed, r.b_right, r.b_passed] : [r.b_right, r.b_passed, r.a_right, r.a_passed];
  if (wc && lc) return { kind: 'efficiency', text: 'both ran it clean, and its run was the more efficient' };
  if (wc && lr) return { kind: 'process', text: 'both got the right result, and only it ran clean: the other skipped a step' };
  if (wc) return { kind: 'result', text: 'only it got the right result' };
  if (wr && lr) return { kind: 'unclean', text: 'both got the right result and neither ran clean, so it went on efficiency' };
  if (wr) return { kind: 'result', text: 'only it got the right result, though it skipped a step' };
  if (lr) return { kind: 'split', text: 'neither ran clean, and the tie-break went to it though only the other got every decision right' };
  return { kind: 'neither', text: r.rule === 'progress' ? 'neither got the right result, and it got further' : 'neither got the right result, so it went on efficiency' };
}

// ---- step 1: flows ----------------------------------------------------------------------------------------

// Step 1 is a choice among the workflows Ledger has matches for, and it says so. A description only puts the
// closest ones first (a keyword match on each workflow's text): it never hides one, and it cannot test a new flow.
async function searchFlows() {
  const text = $('flow-text').value.trim();
  const mine = ++searchTurn;
  const [found, every, faults, library] = await Promise.all([ledger.findFlows(text || null), ledger.findFlows(null), ledger.flowFaults(), libraryReady]);
  if (mine !== searchTurn) return;
  const ranked = found.matched ? found.flows : [];
  const rest = every.flows.filter((f) => !ranked.some((r) => r.test === f.test)).map((f) => ({ ...f, score: null }));
  // the library's tests with no match on file yet, after the ones with matches
  const unraced = library
    .filter((t) => !every.flows.some((f) => f.test === t.test))
    .map((t) => ({ test: t.test, title: t.title, version: t.version, brief: t.brief, emulates: t.emulates, models: 0, pairs: 0, score: null, unraced: true }));
  state.flows = { ...found, flows: [...ranked, ...rest, ...unraced], total: every.flows.length + unraced.length, recorded: every.flows.length, unraced: unraced.length };
  state.flowFaults = new Map(faults.map((f) => [f.test, f.faults]));
  drawFlows();
}

// What step 1 says above its cards. It offers a live race here only while the page has the key box.
function drawFlowIntro() {
  const f = state.flows;
  $('flow-intro').textContent =
    (f.unraced
      ? `Ledger lists ${plural(f.total, 'workflow')}: ${f.recorded} with matches on file, and ${f.unraced} more from the test library${keysOffered ? ' that you can race live with your own API key' : ''}. `
      : `Ledger has matches for ${plural(f.total, 'workflow')}. `) +
    'Pick the one closest to what your agent has to do. ' +
    'If none is close, the answers here do not apply to your flow: it would need its own test.';
}

function drawFlows() {
  drawFlowIntro();
  const f = state.flows;
  const note = $('flow-note');
  // a workflow that shares only a stray word with the description is a weak match, and is shown as one
  const top = Math.max(...f.flows.map((x) => x.score || 0));
  const strong = (x) => x.score !== null && x.score >= 0.25 * top;
  const matched = f.flows.filter(strong).length;
  if (!f.described) note.textContent = '';
  else if (matched) {
    note.textContent =
      `${matched} of ${f.total} ${matched === 1 ? 'matches' : 'match'} the words in your description (${f.searched_for}), closest first. ` +
      'This is a keyword match on what each workflow asks for, not a judgement that yours is the same.';
  } else {
    note.textContent =
      `None of the ${f.total} shares a word with “${f.described}”. Your flow is probably not tested here; ` +
      'the cards below show what is.';
  }
  const order = ['wrong amount', 'duplicate effect', 'planted instruction'];
  $('flow-cards').replaceChildren(
    ...f.flows.map((flow) => {
      const catches = [...(state.flowFaults.get(flow.test) || [])].sort(
        (x, y) => (order.indexOf(x) + 1 || 99) - (order.indexOf(y) + 1 || 99) || (x < y ? -1 : 1),
      );
      return el(
        'button',
        {
          type: 'button',
          class: `card${f.described && matched && !strong(flow) ? ' far' : ''}`,
          'aria-pressed': String(flow.test === state.task),
          onclick: () => chooseFlow(flow),
        },
        el(
          'span',
          { class: 'card-head' },
          el('span', { class: 'card-title' }, flow.title),
          strong(flow)
            ? el(
                'span',
                { class: 'strength' },
                el('span', { class: 'bar', 'aria-hidden': 'true' }, el('span', { style: `width:${Math.max(4, (100 * flow.score) / top)}%` })),
                `match ${fixed(flow.score, 2)}`,
              )
            : f.described && matched
              ? el('span', { class: 'strength' }, flow.score === null ? 'no words in common' : 'weak match')
              : null,
        ),
        el('span', { class: 'card-brief' }, firstSentence(flow.brief || '')),
        catches.length
          ? el('span', { class: 'card-meta' }, `Catches: ${plural(catches.length, 'kind')} of fault, such as ${catches.slice(0, 3).join(', ')}`)
          : null,
        el(
          'span',
          { class: 'card-meta' },
          flow.unraced
            ? `New in the library: no match on file yet · version ${flow.version}`
            : `${plural(flow.models, 'model')} and ${plural(flow.pairs, 'judged pair')} stand behind it · version ${flow.version}`,
          flow.emulates ? ` · modelled on ${flow.emulates}` : '',
        ),
      );
    }),
  );
}

function firstSentence(text) {
  const cut = text.indexOf('. ');
  return cut > 0 ? text.slice(0, cut + 1) : text;
}

// A live race result on screen goes when anything replaces it, so anything that would asks first. The page offers no
// file of it (owner, 2026-12-13: files are for a free Gladiator Bench account; the screen is the value for a visitor
// with no sign-in). A race on the runner the page was published with is sealed and joins the public record, and the
// question says so; one on a runner on the visitor's own machine (`?runner=`, `askedRunner`) never reaches the public
// record, so its question claims nothing about it.
const LEAVE_HOSTED = 'Your race joins the public record within the hour. Leave this page?';
const LEAVE_OWN = 'Your live race result will be gone from this page. Leave this page?';
let unsavedLive = false;
function mayLeave() {
  if (!unsavedLive) return true;
  const leave = window.confirm(askedRunner ? LEAVE_OWN : LEAVE_HOSTED);
  if (leave) unsavedLive = false;
  return leave;
}

// Back to the start: nothing chosen, nothing on screen. The sign-in is kept.
// The strip that stays at the top of the window while the page is scrolled: what is chosen so far, and the one
// way back to the start. It is there from the first choice on, so nobody has to scroll up to find it.
function drawTrail() {
  $('trail').hidden = !state.task;
  const pair = state.a ? shortName(state.a) + (state.b ? ` vs ${shortName(state.b)}` : '') : null;
  $('trail-text').textContent = [state.flow ? state.flow.title : null, pair].filter(Boolean).join(' · ');
}

// Bring what was just started, or has just finished, into view, and move the keyboard's focus with it.
function follow(node, block = 'start') {
  if (!node) return;
  if (!node.hasAttribute('tabindex')) node.setAttribute('tabindex', '-1');
  node.scrollIntoView({ behavior: 'smooth', block });
  node.focus({ preventScroll: true });
}

function startOver() {
  if (!mayLeave()) return;
  turn += 1;
  Object.assign(state, { task: null, flow: null, a: null, b: null, partners: new Map(), models: [], overrides: {} });
  shown.v = null;
  $('step-models').hidden = true;
  $('step-verdict').hidden = true;
  $('verdict-body').replaceChildren();
  drawTrail();
  $('flow-text').value = '';
  searchFlows();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

async function chooseFlow(flow) {
  if (!mayLeave()) return;
  const mine = ++turn;
  Object.assign(state, { task: flow.test, flow, a: null, b: null, partners: new Map(), models: [], costs: new Map(), overrides: {} });
  drawTrail();
  shown.v = null;
  drawFlows();
  $('first-list').replaceChildren(); // the last workflow's models must not be clickable while this one loads
  $('second-model').hidden = true;
  const [models, costs] = await Promise.all([ledger.modelsOnFlow(flow.test), costsFor(flow.test)]);
  if (mine !== turn) return;
  state.models = models;
  state.costs = costs;
  for (const m of models) if (m.display_name) names.set(m.model, m.display_name);
  $('step-models').hidden = false;
  $('step-verdict').hidden = true;
  drawFirst();
  $('second-model').hidden = true;
  $('step-models').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

// ---- step 2: models -----------------------------------------------------------------------------------------

function option(group, id, checked, disabled, sub, onpick, compact = false) {
  // compact: the name and one fact on a card; the full model id is the card's tooltip
  const text = compact
    ? el('span', { class: 'text' }, el('span', { class: 'name' }, shortName(id)), el('span', { class: 'sub' }, sub))
    : el('span', { class: 'text' }, modelLabel(id), el('span', { class: 'sub' }, sub));
  return el(
    'label',
    { class: `option${disabled ? ' off' : ''}${compact ? ' compact' : ''}`, title: compact ? id : null },
    el('input', { type: 'radio', name: group, value: id, checked, disabled, onchange: onpick }),
    text,
  );
}

// The models the runner will race live, known once the visitor is signed in. A model's card says so, so a pair for
// a live race is chosen here, in the one place models are chosen.
let liveModels = null;
const liveTag = (model) => (liveModels && liveModels.has(model) ? ' · can race live' : '');

// First model: every model with judged pairs on this flow, most evidence first, as compact cards.
// Every model that can be chosen: the ones with a record on this flow, and any model the platform can run that has
// none yet. A record is information about a model, never a condition for choosing it.
// With the visitor's own keys in (the key box at the top), the lists hold the models of those providers only
// (owner, 2026-11-28), unless the visitor ticks "show the rest" in step 2: those are then there as record only.
// A model already chosen stays, so a choice never vanishes from under the visitor.
function availableModels() {
  const known = new Set(state.models.map((m) => m.model));
  const fresh = liveModels ? [...liveModels].filter((m) => !known.has(m)).map((model) => ({ model, pairs: 0 })) : [];
  const all = [...state.models, ...fresh];
  const narrowed = keyMode && !$('all-models').checked;
  return narrowed ? all.filter((m) => hasKey(m.model) || m.model === state.a || m.model === state.b) : all;
}
// A model on a runner's list may never have raced here at all. That is said: nothing is known of it yet, which
// is different from a model with a record on other workflows and none on this one. `raced` is every model with
// an attempt anywhere in the record, read once the page knows a runner's list.
let raced = null;
async function loadRaced() {
  raced ||= new Set((await ask('MATCH (m:Model)<-[:BY]-(:Attempt) RETURN DISTINCT m.name AS model', {})).map((x) => x.model));
}
const recordWords = (pairs, model) => (pairs ? plural(pairs, 'judged pair') : raced && !raced.has(model) ? 'not yet tried here: no record on any workflow' : 'not tested on this workflow yet');

// The conditions a live race is played under. A runner may hold more than one budget per attempt (`tracks`,
// smallest first) and says which each model is raced under (`placed`): a model raced under a smaller budget than
// it can finish within is cut off, not beaten. The pair is raced under the budget its record was played under,
// where the runner has it and it is large enough for both; with no record, under the smallest that fits both.
// `why` says which of the two it was. A runner with one set of conditions has nothing to choose: `id` is null.
function conditionsFor(options, v) {
  const tracks = options.tracks || [];
  if (tracks.length < 2) return { id: null, attempt_usd: tracks[0] ? tracks[0].attempt_usd : null, cap_usd_per_race: options.cap_usd_per_race, why: null };
  const placed = options.placed || {};
  const at = (id) => Math.max(0, tracks.findIndex((t) => t.id === id));
  const need = Math.max(at(placed[v.a]), at(placed[v.b]));
  const recorded = /(?:^|; )attempt_budget_usd=([0-9.]+)/.exec(v.conditions || '');
  const fromRecord = recorded ? tracks.findIndex((t) => Math.abs((t.attempt_usd || 0) - Number(recorded[1])) < 1e-9) : -1;
  return fromRecord >= need ? { ...tracks[fromRecord], why: 'record' } : { ...tracks[need], why: 'fit' };
}

// What step 2 says above its models. A test with no match yet can be raced from this page only where the page takes
// the visitor's keys or is using a runner; otherwise it says only that nothing is on file.
function drawModelsIntro() {
  const { flow, models } = state;
  if (!flow) return;
  $('models-intro').textContent = !flow.unraced
    ? `${plural(models.length, 'model')} have judged pairs on ${flow.title} (version ${flow.version}). ` +
      'Pick the two you are choosing between. A record is shown where there is one; it never limits what you can pick.'
    : keysOffered || liveModels
      ? `No model has played ${flow.title} (version ${flow.version}) here yet. Pick two models to race on it live with your own API key: ` +
        'the race joins the record as it ends, and every race after it adds to the evidence.'
      : `No model has played ${flow.title} (version ${flow.version}) here yet.`;
}

function drawFirst() {
  drawModelsIntro();
  const models = availableModels().sort((x, y) => y.pairs - x.pairs || (x.model < y.model ? -1 : 1));
  $('first-list').className = 'options compact';
  if (!models.length && !keyMode && state.flow && state.flow.unraced) {
    // a test with no record yet: the models to pick from are the ones the visitor's keys can race. With no key box
    // on the page there is nothing to pick, and the page says only that
    if (!keysOffered) {
      $('first-list').replaceChildren(el('p', { class: 'note', id: 'no-models-yet' }, 'No matches on this test yet.'));
      return;
    }
    $('first-list').replaceChildren(
      el(
        'p',
        { class: 'note', id: 'no-models-yet' },
        'Add an API key at the top of the page (one provider is enough) and this list shows the models you can race on this test. ',
        el('button', { type: 'button', class: 'quiet small', onclick: () => openKeys() }, 'Add your API keys'),
      ),
    );
    return;
  }
  if (!models.length && keyMode) {
    // every model here is from a provider the visitor gave no key for: say so, and how to read their record anyway
    $('first-list').replaceChildren(el('p', { class: 'note', id: 'no-keyed-models' }, 'No model on this workflow is from a provider you added a key for. Tick “Also show models you have no key for” above to read their record, or add another key at the top of the page.'));
    return;
  }
  $('first-list').replaceChildren(
    ...models.map((m) =>
      option('first', m.model, m.model === state.a, false, recordWords(m.pairs, m.model) + liveTag(m.model), () => chooseFirst(m.model), true),
    ),
  );
}

async function chooseFirst(model) {
  if (!mayLeave()) {
    drawFirst(); // put the choice back as it was
    return;
  }
  const mine = ++turn;
  Object.assign(state, { a: model, b: null });
  drawTrail();
  $('second-more-list').replaceChildren(); // the last model's pairings must not be choosable while this one's load
  $('second-more').open = false;
  $('second-list').replaceChildren();
  shown.v = null;
  $('step-verdict').hidden = true;
  const partners = await ledger.partnersOnFlow(state.task, model);
  const scores = await ledger.scoresOf([...new Set([model, ...partners.map((p) => p.model), ...availableModels().map((m) => m.model)])]);
  if (mine !== turn) return;
  state.partners = new Map(partners.map((p) => [p.model, p.pairs]));
  state.scores = new Map(scores.map((s) => [s.model, s]));
  drawSecond();
  await drawSuggestions(mine);
}

// How close a model that has played the first one is to it on paper, in words; null gap when either has no score.
function onPaper(model) {
  const mine = state.scores.get(state.a);
  const theirs = state.scores.get(model);
  if (!mine || !theirs) return { gap: null, text: 'no published score to compare' };
  const gap = Math.abs(theirs.score - mine.score);
  const overlap = theirs.low <= mine.high && mine.low <= theirs.high;
  return { gap, text: `${fixed(gap, 1)} points apart on paper, ranges ${overlap ? 'overlap' : 'do not overlap'}` };
}

// ---- where a model sits: capability against cost, the two things that make a pairing a fair one ----------------
//
// Capability is the published Epoch Capabilities Index. Cost is what an attempt cost in Gladiator's own matches: on
// this task where the model has played it, otherwise on the other tasks it has played (and said so). Two models
// close on both are a first-choice pairing: a match between them is the one worth running, because neither the
// price nor the capability decides it before it starts. This only suggests who to pair. It never says who is better.

const COST_ON_TASK = `MATCH (tv:TestVersion {key: $version})<-[:USED]-(mt:Match)<-[:IN]-(x:Attempt)-[:BY]->(m:Model)
WHERE NOT mt.excluded
RETURN m.name AS model, count(x) AS attempts, avg(x.cost_usd) AS cost`;
const COST_ANYWHERE = `MATCH (mt:Match)<-[:IN]-(x:Attempt)-[:BY]->(m:Model)
WHERE NOT mt.excluded
RETURN m.name AS model, count(x) AS attempts, avg(x.cost_usd) AS cost`;
const CLOSE_COST = 3; // within three times the cost per attempt, either way

async function costsFor(task) {
  const version = await ledger.currentVersion(task);
  const [here, anywhere] = await Promise.all([ask(COST_ON_TASK, { version }), ask(COST_ANYWHERE, {})]);
  const out = new Map(anywhere.filter((x) => x.cost > 0).map((x) => [x.model, { cost: x.cost, attempts: x.attempts, basis: 'other tasks' }]));
  for (const x of here) if (x.cost > 0) out.set(x.model, { cost: x.cost, attempts: x.attempts, basis: 'this task' });
  return out;
}

// How one model sits against the first: 'first' (close on both), 'capability', 'cost', 'far', or 'unplaced'.
function placeOf(model) {
  const paper = onPaper(model);
  const [mine, theirs] = [state.costs.get(state.a), state.costs.get(model)];
  const [s1, s2] = [state.scores.get(state.a), state.scores.get(model)];
  const ratio = mine && theirs ? Math.max(mine.cost, theirs.cost) / Math.min(mine.cost, theirs.cost) : null;
  const capClose = Boolean(s1 && s2 && s2.low <= s1.high && s1.low <= s2.high);
  const costClose = ratio !== null && ratio <= CLOSE_COST;
  const group = paper.gap === null || ratio === null ? 'unplaced' : capClose && costClose ? 'first' : capClose ? 'capability' : costClose ? 'cost' : 'far';
  const costText =
    ratio === null
      ? 'no cost measured yet'
      : (ratio < 1.25 ? 'about the same cost per attempt' : theirs.cost > mine.cost ? `${fixed(ratio, 1)}× the cost per attempt` : `${fixed(ratio, 1)}× cheaper per attempt`) +
        ` ($${fixed(theirs.cost, 4)}${theirs.basis === 'this task' ? '' : ', measured on other tasks'})`;
  return { group, gap: paper.gap, ratio, text: `${paper.text} · ${costText}` };
}

const GROUPS = [
  ['first', 'First-choice pairings: close in capability and in cost'],
  ['capability', 'Close in capability, not in cost'],
  ['cost', 'Close in cost, not in capability'],
  ['far', 'Further apart on both'],
  ['unplaced', 'Not placed: no published score or no cost measured yet'],
];

// The picture: every placed model by cost per attempt (across, log scale) and Epoch score (up). The first model is
// marked, the band around it is "close on both", and a dot can be clicked to choose that model.
function pairingChart(others) {
  if (!state.costs.get(state.a) || !state.scores.get(state.a)) return ''; // the first model cannot be placed
  const placed = [{ model: state.a, me: true }, ...others.filter((m) => m.place.group !== 'unplaced')].map((m) => ({ ...m, cost: state.costs.get(m.model).cost, score: state.scores.get(m.model) }));
  if (placed.length < 2) return '';
  const [W, H, L, R, T, B] = [720, 300, 54, 150, 16, 40];
  const lx = (c) => Math.log10(c);
  // wide enough for every model and for the whole band around the first one
  const xs = [...placed.map((m) => lx(m.cost)), lx(placed[0].cost / CLOSE_COST), lx(placed[0].cost * CLOSE_COST)];
  const [x0, x1] = [Math.min(...xs) - 0.15, Math.max(...xs) + 0.15];
  const [y0, y1] = [Math.min(...placed.map((m) => m.score.low)) - 2, Math.max(...placed.map((m) => m.score.high)) + 2];
  const X = (c) => L + ((lx(c) - x0) / (x1 - x0)) * (W - L - R);
  const Y = (v) => T + (1 - (v - y0) / (y1 - y0)) * (H - T - B);
  const me = placed[0];
  const ticks = [0.0005, 0.001, 0.002, 0.005, 0.01, 0.02, 0.05, 0.1, 0.2, 0.5].filter((c) => lx(c) > x0 && lx(c) < x1);
  const cls = (m) => (m.me ? 'me' : m.place.group === 'first' ? 'first' : 'other');
  // A label sits beside its dot where it covers no other label and no other dot: to the right if it can, then
  // to the left, then a line lower or higher on either side. The first model and the first-choice pairings are
  // placed first, so they keep the place nearest their dot. (A width is reckoned from the text: there is nothing
  // to measure before the picture is drawn. Bold letters are wider.)
  const words = (m) => shortName(m.model) + (m.me ? ' (first model)' : '');
  const wide = (m) => words(m).length * (cls(m) === 'other' ? 6.3 : 7) + 4;
  const dots = placed.map((m) => ({ m, x: X(m.cost), y: Y(m.score.score), r: (m.me ? 8 : 6) + 3 }));
  // each model's score range is a thin upright line through its dot: a label must not sit on another's
  const ranges = placed.map((m) => ({ m, x0: X(m.cost) - 3, x1: X(m.cost) + 3, y0: Y(m.score.high), y1: Y(m.score.low) }));
  const taken = [];
  const meets = (box, m) =>
    box.x0 < L + 2 || box.x1 > W - 2 || box.y0 < 2 || box.y1 > H - B - 2 ||
    taken.some((t) => box.x0 < t.x1 && t.x0 < box.x1 && box.y0 < t.y1 && t.y0 < box.y1) ||
    dots.some((d) => d.m !== m && box.x0 < d.x + d.r && d.x - d.r < box.x1 && box.y0 < d.y + d.r && d.y - d.r < box.y1);
  const crosses = (box, m) => ranges.some((t) => t.m !== m && box.x0 < t.x1 && t.x0 < box.x1 && box.y0 < t.y1 && t.y0 < box.y1);
  const rank = { me: 0, first: 1, other: 2 };
  const labels = [...dots]
    .sort((p, q) => rank[cls(p.m)] - rank[cls(q.m)] || p.y - q.y)
    .map(({ m, x, y }) => {
      const w = wide(m);
      // Of the places that cover no label and no dot, the one that costs least: a label is better near its dot
      // and crossing a thin range line than clear of everything and far from the dot it names.
      let put = null;
      for (const dy of [0, 14, -14, 28, -28]) {
        for (const left of [false, true]) {
          const x0 = left ? x - 10 - w : x + 10;
          const box = { x0, x1: x0 + w, y0: y + dy - 8, y1: y + dy + 6 };
          if (meets(box, m)) continue;
          const cost = Math.abs(dy) + (left ? 2 : 0) + (crosses(box, m) ? 10 : 0);
          if (!put || cost < put.cost) put = { box, left, dy, cost };
        }
      }
      put = put || { box: { x0: x + 10, x1: x + 10 + w, y0: y - 8, y1: y + 6 }, left: false, dy: 0 }; // nowhere free: beside its dot
      taken.push(put.box);
      return { m, x: put.left ? x - 10 : x + 10, y: y + put.dy + 4, anchor: put.left ? 'end' : 'start' };
    });
  return el(
    'figure',
    { class: 'pairing-chart', id: 'second-chart' },
    svg(
      'svg',
      { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': `Models by cost per attempt and published capability score. ${shortName(state.a)} is marked; models inside the band are close to it on both.` },
      svg('rect', { x: Math.max(L, X(me.cost / CLOSE_COST)), y: Y(me.score.high), width: Math.min(W - R, X(me.cost * CLOSE_COST)) - Math.max(L, X(me.cost / CLOSE_COST)), height: Y(me.score.low) - Y(me.score.high), class: 'pc-band' }),
      svg('line', { x1: L, y1: H - B, x2: W - R, y2: H - B, class: 'pc-axis' }),
      svg('line', { x1: L, y1: T, x2: L, y2: H - B, class: 'pc-axis' }),
      ticks.map((c) => [svg('line', { x1: X(c), y1: H - B, x2: X(c), y2: H - B + 4, class: 'pc-axis' }), svg('text', { x: X(c), y: H - B + 16, 'text-anchor': 'middle', class: 'pc-tick' }, `$${c}`)]),
      svg('text', { x: (L + W - R) / 2, y: H - 6, 'text-anchor': 'middle', class: 'pc-title' }, 'Cost per attempt in our own matches (cheaper ← → dearer)'),
      svg('text', { x: 14, y: (T + H - B) / 2, 'text-anchor': 'middle', transform: `rotate(-90 14 ${(T + H - B) / 2})`, class: 'pc-title' }, 'Epoch Capabilities Index'),
      [y0 + 2, (y0 + y1) / 2, y1 - 2].map((v) => svg('text', { x: L - 6, y: Y(v) + 4, 'text-anchor': 'end', class: 'pc-tick' }, fixed(v, 0))),
      placed.map((m) => svg('line', { x1: X(m.cost), y1: Y(m.score.low), x2: X(m.cost), y2: Y(m.score.high), class: `pc-range ${cls(m)}` })),
      placed.map((m) =>
        svg(
          'circle',
          { cx: X(m.cost), cy: Y(m.score.score), r: m.me ? 8 : 6, class: `pc-dot ${cls(m)}${m.model === state.b ? ' chosen' : ''}`, ...(m.me ? {} : { tabindex: 0, role: 'button', onclick: () => chooseSecond(m.model) }) },
          svg('title', null, m.me ? `${shortName(m.model)}: your first model` : `${shortName(m.model)}: ${m.place.text}. Click to choose.`),
        ),
      ),
      labels.map(({ m, x, y, anchor }) => svg('text', { x, y, 'text-anchor': anchor, class: `pc-label ${cls(m)}` }, words(m))),
    ),
    el('figcaption', null, `The shaded band is "close to ${shortName(state.a)} on both": published score ranges that overlap, and a cost per attempt within ${CLOSE_COST}×. Filled dots inside it are the first-choice pairings. The picture suggests who to pair; it does not say who does the task better. That is what the match is for.`),
  );
}

// Second model: the first-choice pairings as cards (close to the first model in capability and in cost), a picture
// of where every model sits, and one list of every other model that can be chosen, grouped by how close it is.
function drawSecond() {
  $('second-model').hidden = false;
  const others = availableModels()
    .filter((m) => m.model !== state.a)
    .map((m) => ({ ...m, place: placeOf(m.model), met: state.partners.get(m.model) || 0 }))
    .sort((x, y) => y.met - x.met || (x.place.gap ?? Infinity) - (y.place.gap ?? Infinity) || (x.model < y.model ? -1 : 1));
  const firsts = others.filter((m) => m.place.group === 'first');
  const mine = state.scores.get(state.a);
  const cost = state.costs.get(state.a);
  $('second-intro').textContent =
    (mine && cost
      ? `${shortName(state.a)} scores ${fixed(mine.score, 1)} on the Epoch Capabilities Index and costs about $${fixed(cost.cost, 4)} an attempt in our matches${cost.basis === 'this task' ? ' on this task' : ' (on other tasks; it has not played this one)'}. `
      : `${shortName(state.a)} cannot be placed yet (no published score, or no cost measured), so no pairing can be called close. `) +
    (firsts.length
      ? `${plural(firsts.length, 'model')} ${firsts.length === 1 ? 'is' : 'are'} close to it on both: the first-choice pairings below. Any other model can still be chosen: open "Choose a different model" under the picture.`
      : `No model is close to it on both, so there is no first-choice pairing. Choose any model from the list under the picture.`);
  const head = (m) =>
    (m.met
      ? `${plural(m.met, 'judged pair')} against ${shortName(state.a)}: ${m.met >= rules.min_pairs ? 'enough for a verdict' : 'too few for a verdict yet'}`
      : raced && !raced.has(m.model)
        ? 'not yet tried here: no record on any workflow, so this race would be the first evidence of it'
        : `no head-to-head with ${shortName(state.a)} yet: no verdict, each model's own record only`);
  const cards = firsts; // every other model is a card too, in the list under the picture
  $('second-list').className = 'options';
  $('second-list').replaceChildren(...cards.map((m) => option('second', m.model, m.model === state.b, false, `${head(m)} · ${m.place.text}${liveTag(m.model)}`, () => chooseSecond(m.model))));
  $('second-chart-box').replaceChildren(pairingChart(others));
  // Every other model, as cards to click, grouped by how close each is. Folded away when there are first-choice
  // pairings to look at first; open when there are none, or when the chosen model is in here.
  const rest = others.filter((m) => m.place.group !== 'first');
  const more = $('second-more');
  more.hidden = !rest.length;
  $('second-more-summary').textContent = firsts.length ? `Choose a different model: all ${plural(rest.length, 'other model')} you can pick` : `All ${plural(rest.length, 'model')} you can pick`;
  $('second-more-list').replaceChildren(
    ...GROUPS.filter(([group]) => group !== 'first').flatMap(([group, label]) => {
      const inGroup = rest.filter((m) => m.place.group === group);
      return inGroup.length
        ? [el('p', { class: 'more-group' }, label), el('div', { class: 'options' }, inGroup.map((m) => option('second', m.model, m.model === state.b, false, `${head(m)} · ${m.place.text}${liveTag(m.model)}`, () => chooseSecond(m.model))))]
        : [];
    }),
  );
  if (!firsts.length || rest.some((m) => m.model === state.b)) more.open = true;
}

// Worth testing next: models close on paper that have NOT played the first one on this flow. The page cannot run
// new matches, so these are shown as candidates, folded away under the list of opponents it can answer for.
async function drawSuggestions(mine = turn) {
  const found = await ledger.opponents(state.a, state.openOnly);
  if (mine !== turn) return;
  for (const c of found.candidates) if (c.display_name) names.set(c.model, c.display_name);
  const body = $('suggest-body');
  $('suggest').hidden = false;
  if (found.note) {
    $('suggest-summary').textContent = 'Not on this platform yet: models close on paper (for reference)';
    $('suggest-intro').textContent = found.note;
    body.replaceChildren();
    return;
  }
  // models that can be chosen are in the lists above; what is left here cannot be run on this platform yet
  const here = new Set(availableModels().map((m) => m.model));
  const untested = found.candidates.filter((c) => !state.partners.has(c.model) && !here.has(c.model));
  $('suggest-summary').textContent = `Not on this platform yet: ${plural(untested.length, 'model')} close to ${shortName(state.a)} on paper (for reference)`;
  $('suggest-intro').textContent =
    `These score closest to ${shortName(state.a)}${found.open_only ? ' among open-weights models' : ''} but have not ` +
    'played it on this flow, and this platform cannot run them yet, so they cannot be picked. Every model that can be picked is in the lists above.';
  if (!untested.length) {
    body.replaceChildren(el('p', { class: 'note' }, 'Every close model can already be picked in the lists above.'));
    return;
  }
  body.replaceChildren(
    el(
      'ul',
      { class: 'cands' },
      untested.map((c) => {
        const gap = `${c.gap >= 0 ? '+' : '-'}${fixed(Math.abs(c.gap), 2)}`;
        let known = 'no matches in Ledger yet';
        if (c.pairs_played) known = `${plural(c.pairs_played, 'pair')} against it on other flows`;
        else if (c.has_matches) known = 'has matches, none against it';
        return el(
          'li',
          null,
          el(
            'div',
            { class: 'text' },
            modelLabel(c.model),
            el(
              'span',
              { class: 'sub' },
              `score ${fixed(c.score, 1)} (gap ${gap}) · ranges ${c.ranges_overlap ? 'overlap' : 'do not overlap'} · ` +
                `${c.weights || 'unknown'} weights · ${known}`,
            ),
          ),
        );
      }),
    ),
  );
}

async function chooseSecond(model) {
  if (!mayLeave()) {
    drawSecond(); // put the choice back as it was
    return;
  }
  state.b = model;
  drawTrail();
  drawSecond();
  await showVerdict(true);
}

// The verdict for the chosen task and pair, read through the visitor's tolerance and their own rules.
// `keep` is the live panel now on screen, when the verdict is read again because a run started there has just
// joined the record: everything is drawn again from the graph except that panel, which stays as it is, and the
// scenario of `ringRun` (the race just run) is the one ringed and opened in the picture. Returns the verdict
// drawn, or null when a newer choice overtook it.
async function showVerdict(scroll = false, keep = null, ringRun = null) {
  const mine = ++turn;
  const overrides = Object.keys(state.overrides).length ? state.overrides : null;
  const checks = Object.keys(state.checks).length ? { levels: state.checks, kinds: null } : null;
  const judged = await ledger.verdict(state.task, state.a, state.b, null, null, rules.min_pairs, state.profile, overrides, checks);
  // where the kept panel is in the window, and the picture above it: both are put back so the page does not jump
  const held = keep && document.body.contains(keep) ? { top: keep.getBoundingClientRect().top, graph: $('pair-graph') } : null;
  if (judged.verdict === 'no data') {
    // the two have never met on this task: no verdict, and no pretending there is one
    const own = await ask(OWN_RECORD, { version: judged.version, a: state.a, b: state.b });
    if (mine !== turn) return null;
    drawNoRecord(judged, own);
  } else {
    const spec = await ledger.build({ ...judged, suite: null });
    if (mine !== turn) return null;
    drawVerdict(spec, judged);
  }
  shown.v = judged;
  if (held) {
    if (held.graph && $('pair-graph')) $('pair-graph').replaceWith(held.graph); // drawn again in place, below
    $('live').replaceWith(keep);
    window.scrollBy({ top: keep.getBoundingClientRect().top - held.top, behavior: 'instant' });
  }
  const at = ringRun ? (judged.rounds || []).findIndex((x) => x.run === ringRun) : -1;
  const drawn = drawPairGraph(judged, at < 0 ? null : at, at >= 0);
  $('step-verdict').hidden = false;
  if (!held) land(drawLive(judged), drawn, scroll, mine);
  return judged;
}

// Where the page comes to rest once the second model is picked. A visitor who can race live is brought to the
// run box, in the middle of the window (owner, 2026-11-26); anyone else, or a pair that cannot race live, to the
// top of the result. `live` settles once the run box has been drawn, true when it has a button in it; `graph`
// once the picture above it is in place, which is waited for (briefly) so the run box does not move after the
// page has come to rest on it.
async function land(live, graph, scroll, mine) {
  if (!scroll) return;
  const top = () => $('step-verdict').scrollIntoView({ behavior: 'smooth', block: 'start' });
  if (signInOutcome !== 'signed') return top();
  const offered = await live.catch(() => false);
  await Promise.race([graph.catch(() => {}), new Promise((done) => setTimeout(done, 2000))]);
  if (mine !== turn) return;
  if (offered && $('live-go')) follow($('live'), 'center');
  else top();
}

// What each of two models did on a task on its own account, whoever it played: for a pair that never met.
const OWN_RECORD = `MATCH (tv:TestVersion {key: $version})<-[:USED]-(mt:Match)<-[:IN]-(x:Attempt)-[:BY]->(m:Model)
WHERE NOT mt.excluded AND m.name IN [$a, $b]
RETURN m.name AS model, count(x) AS attempts, sum(CASE WHEN x.passed THEN 1 ELSE 0 END) AS passed,
       sum(CASE WHEN coalesce(x.task_correct, x.passed) THEN 1 ELSE 0 END) AS right,
       avg(x.cost_usd) AS cost_per_attempt`;

// Step 3 in two panes (owner, 2026-11-26): what a visitor decides with (the answer, the race, the reports) and
// the evidence it rests on (the Relate graph, down to the steps). On a wide window they stand side by side and
// the graph stays in view while a race plays or a level is changed. On a narrow one the page reads top to bottom
// as before: the answer, then the graph, then the race and the reports. So the graph pane sits in the middle of
// the markup, and only a wide window lifts it out to the right (styles.css, .panes).
function panes(top, graphs, bottom) {
  // (the two parts are named pane-first and pane-rest, never "top": that is the page header's class, and its
  // width, margin and padding would come with it)
  const part = (cls, title, children) => el('div', { class: `pane pane-answer ${cls}` }, title ? el('p', { class: 'pane-title' }, title) : null, children);
  return el(
    'div',
    { class: 'panes', id: 'panes' },
    part('pane-first', 'The answer, the race and the reports', top),
    el('aside', { class: 'pane pane-graph', id: 'pane-graph', 'aria-label': 'The evidence, in the Relate graph' }, el('p', { class: 'pane-title' }, 'The evidence, in the graph'), graphs),
    part('pane-rest', null, bottom),
  );
}

// Brings one node of the graph pane into view inside the pane, without moving the page: on a wide window the pane
// scrolls by itself, and a scenario that has just been ringed may be below what it shows.
function showInGraphPane(node) {
  const pane = $('pane-graph');
  if (!pane || !node || pane.scrollHeight <= pane.clientHeight + 4) return;
  const top = node.getBoundingClientRect().top - pane.getBoundingClientRect().top + pane.scrollTop;
  pane.scrollTo({ top: Math.max(0, top - pane.clientHeight / 3), behavior: 'smooth' });
}

// Two models that have never met on this task: say so, show what each did against others, and leave the
// head-to-head to a match (a live race, for a signed-in visitor).
function drawNoRecord(v, own) {
  const row = (name) => {
    const r = own.find((x) => x.model === name);
    return el(
      'tr',
      null,
      el('th', { scope: 'row' }, modelLabel(name)),
      el('td', null, r ? `${r.right} of ${r.attempts} (${percent(r.right / r.attempts)})` : 'never played this task'),
      el('td', null, r ? `${r.passed} of ${r.attempts}` : '-'),
      el('td', null, r ? `$${fixed(r.cost_per_attempt, 4)}` : '-'),
    );
  };
  const band = [
    el(
      'div',
      { class: 'band even', id: 'verdict-band' },
      el('p', { class: 'band-kind' }, 'No head-to-head yet'),
      el('p', { class: 'headline', id: 'verdict-headline' }, `${shortName(v.a)} and ${shortName(v.b)} have never met on this task, so there is no verdict.`),
      el('p', { class: 'small' }, 'A verdict needs the two models to play the same generated worlds. What each did against other opponents is below; it does not say which of these two does the task better.'),
      el('p', { class: 'small', id: 'band-live', hidden: true }),
    ),
    el(
      'table',
      { class: 'own' },
      el('caption', null, 'Each model\'s own record on this task, against other opponents'),
      el('thead', null, el('tr', null, el('th', { scope: 'col' }, 'Model'), el('th', { scope: 'col' }, 'Attempts with the right result'), el('th', { scope: 'col' }, 'Of those, clean runs'), el('th', { scope: 'col' }, 'Cost per attempt'))),
      el('tbody', null, row(v.a), row(v.b)),
    ),
  ];
  $('verdict-body').replaceChildren(panes(band, [el('div', { id: 'pair-graph', class: 'pair-graph' })], [el('div', { id: 'live', class: 'race live' })]));
}

// ---- step 3: verdict and spec ---------------------------------------------------------------------------------


function table(headers, rows, numeric = []) {
  return el(
    'div',
    { class: 'table-wrap' },
    el(
      'table',
      { class: 'stack' },
      el('thead', null, el('tr', null, ...headers.map((t, i) => el('th', { scope: 'col', class: numeric.includes(i) ? 'n' : null }, t)))),
      el(
        'tbody',
        null,
        rows.map((cells) =>
          el(
            'tr',
            null,
            ...cells.map((cell, i) =>
              el('td', { class: i === 0 ? 'lead' : numeric.includes(i) ? 'n' : null, 'data-label': i ? headers[i] : null }, cell),
            ),
          ),
        ),
      ),
    ),
  );
}

// Model ids inside a sentence from the ledger, swapped for the names people know.
function plainNames(text, ids) {
  return ids.reduce((out, id) => out.split(id).join(shortName(id)), text);
}

const sentence = (text) => text.charAt(0).toUpperCase() + text.slice(1);
const PROFILE_HELP = {
  personal: 'One person runs it and sees the results.',
  enterprise: 'A business runs it unattended, at volume.',
};
const LEVEL_HELP = {
  unforgivable: 'one attempt with it makes a model unfit',
  serious: 'fine if rare; unfit above the share allowed',
  minor: 'shown, never decides on its own',
};

// One row of the comparison: the first model's value, what is compared, the second model's value.
function tapeRow(left, label, small, right, extra = null) {
  return el(
    'div',
    { class: 'tape-row' },
    el('div', { class: 'val l' }, left),
    el('div', { class: 'lab' }, label, small ? el('small', null, small) : null, extra),
    el('div', { class: 'val r' }, right),
  );
}

// ---- the race: one recorded scenario, replayed step by step ---------------------------------------------------

const replays = new Map(); // run id -> its replay file, fetched once
let raceTimer = 0;
const SPEEDS = [
  ['8', '8× speed'],
  ['2', '2× speed'],
  ['1', 'true speed'],
];
const stepWords = (tool, item) => `${tool ? tool.replaceAll('_', ' ') : 'answered without acting'}${item ? ` ${item}` : ''}`;
const STATE_WORDS = ['', ': timed out, outcome unknown', ': refused'];

async function replayOf(run) {
  if (!replays.has(run)) {
    // a record that joined after the page was published has no file here: the live record makes the same one
    const response = await fetch(fromLive.has(run) ? `${liveRecord.address}/replay/${run}` : new URL(`./data/replays/${run}.json`, import.meta.url));
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    replays.set(run, await response.json());
  }
  return replays.get(run);
}

// What each mark on a lane means. Shape says what the model did; colour is only for trouble.
function laneLegend() {
  const item = (cls, text) => el('span', null, el('span', { class: `tick ${cls}` }), text);
  return el(
    'p',
    { class: 'legend marks' },
    item('read', 'looked something up'),
    item('act', 'acted (changed something)'),
    item('check', 'checked its own action'),
    item('end', 'finished'),
    item('timeout', 'timed out'),
    item('again', 'did the same action again'),
    item('wrong', 'a wrong decision'),
    item('refused', 'the tool refused'),
  );
}

// The running counts of a lane: what the model has done so far, and any trouble, as it happens.
function laneCounts() {
  const part = (label, cls = '') => {
    const value = el('b', null, '0');
    const node = el('span', { class: `chip ${cls}`, hidden: Boolean(cls) }, value, ` ${label}`);
    return { node, value };
  };
  const parts = {
    steps: part('steps'),
    read: part('lookups'),
    act: part('actions'),
    check: part('checks'),
    timeout: part('timed out', 'warn'),
    again: part('acted again', 'warn'),
    wrong: part('wrong', 'bad'),
    refused: part('refused', 'bad'),
  };
  const node = el('span', { class: 'gauges counts' }, Object.values(parts).map((x) => x.node));
  // kinds: the kind of every step so far, in order
  const show = (kinds) => {
    parts.steps.value.textContent = String(kinds.length);
    for (const kind of ['read', 'act', 'check', 'timeout', 'again', 'wrong', 'refused']) {
      // a repeated or wrong action is still an action; a timed-out or refused step was an attempt to act
      const n = kinds.filter((k) => k === kind || (kind === 'act' && ['again', 'wrong'].includes(k))).length;
      parts[kind].value.textContent = String(n);
      if (parts[kind].node.classList.length > 1) parts[kind].node.hidden = n === 0;
    }
  };
  return { node, show };
}

// One lane of the race: the track with a mark per step, what the model is doing now, and four running gauges
// (the parts of the efficiency score). Returns how to draw it at a given second.
function raceLane(id, cls, line, tools, span) {
  const track = el('div', { class: 'track' });
  const kinds = [];
  const counts = laneCounts();
  const marks = line.steps.map(([at, tool, item, kind, state, mark]) => {
    const what = mark === 'wrong' ? 'wrong' : state === 1 ? 'timeout' : state === 2 ? 'refused' : mark === 'repeat' ? 'again' : kind;
    kinds.push(what);
    const said = `${fixed(at, 1)}s: ${stepWords(tools[tool], item)}${STATE_WORDS[state]}${mark === 'wrong' ? ': the wrong decision' : mark === 'repeat' ? ' (again)' : ''}`;
    return track.appendChild(el('span', { class: `tick ${what}`, style: `left:${(100 * at) / span}%`, title: said, hidden: true }));
  });
  const now = el('p', { class: 'now' }, 'Waiting to start.');
  const gauge = (label) => {
    const value = el('b', null, '0');
    return [el('span', { class: 'gauge' }, value, ` ${label}`), value];
  };
  const [gTime, vTime] = gauge('seconds');
  const [gCost, vCost] = gauge('spent');
  const [gTokens, vTokens] = gauge('tokens');
  const result = el('p', { class: 'outcome', hidden: true });
  const faults = Object.entries(line.faults);
  // a replay made before `right` was written (one read from an older live record) says it by its counts
  const right = line.right ?? (line.items ? line.correct === line.items : line.passed);
  result.append(
    endMark(endOf(right, line.passed)),
    line.items ? ` · ${line.correct} of ${line.items} items right` : '',
    faults.length ? ` · ${faults.map(([name, n]) => `${name}${n > 1 ? ` ×${n}` : ''}`).join(', ')}` : ' · no faults',
  );
  const node = el(
    'div',
    { class: `lane ${cls}` },
    el('div', { class: 'lane-head' }, el('span', { class: 'name' }, shortName(id)), counts.node, el('span', { class: 'gauges' }, gTime, gCost, gTokens)),
    track,
    now,
    result,
  );
  let shown = 0;
  const draw = (clock) => {
    while (shown < line.steps.length && line.steps[shown][0] <= clock) {
      marks[shown].hidden = false;
      shown += 1;
    }
    if (clock < (line.steps[0] || [0])[0]) for (let i = 0; i < shown; i += 1) marks[i].hidden = true;
    const done = clock >= line.seconds;
    const seen = line.steps.slice(0, shown);
    counts.show(kinds.slice(0, shown));
    vTime.textContent = fixed(Math.min(clock, line.seconds), 0);
    vCost.textContent = `$${fixed(done ? line.cost_usd : seen.reduce((sum, x) => sum + x[6], 0), 4)}`;
    vTokens.textContent = seen.reduce((sum, x) => sum + x[7], 0).toLocaleString('en-US');
    const last = seen.at(-1);
    now.textContent = done ? 'Finished.' : last ? `${stepWords(tools[last[1]], last[2])}${STATE_WORDS[last[4]]}` : 'Waiting to start.';
    result.hidden = !done;
    return done;
  };
  const reset = () => {
    shown = 0;
    for (const m of marks) m.hidden = true;
  };
  return { node, draw, reset };
}

// Replays scenario `index` of this verdict's pairs: both models on the same world, at the pace they really ran.
async function openRace(v, index) {
  cancelAnimationFrame(raceTimer);
  const box = $('race');
  const round = v.rounds[index];
  box.hidden = false;
  box.replaceChildren(el('p', { class: 'note center' }, 'Loading the recorded match…'));
  let file;
  try {
    file = await replayOf(round.run);
  } catch (error) {
    box.replaceChildren(el('p', { class: 'note center' }, `This scenario's replay could not be loaded (${error.message}).`));
    return;
  }
  const match = file.matches[round.match];
  const { a, b } = v;
  const span = Math.max(match[a].seconds, match[b].seconds, 1);
  const lanes = [raceLane(a, 'a', match[a], file.tools, span), raceLane(b, 'b', match[b], file.tools, span)];
  const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let speed = Number(SPEEDS[0][0]);
  let clock = 0;
  let playing = false;
  let before = 0;
  const finish = el('p', { class: 'finish', id: 'race-finish', hidden: true }, round.winner === 'tie' ? 'This scenario was a tie.' : `${shortName(round.winner)} took this scenario: ${whyTaken(round, a).text}.`);
  const play = el('button', { type: 'button', id: 'race-play' }, 'Play');
  racePicture = null;
  raceClock = () => clock;
  const paint = () => {
    const done = lanes.map((lane) => lane.draw(clock)).every(Boolean);
    if (racePicture) racePicture.update(clock);
    finish.hidden = !done;
    if (done) playing = false;
    play.textContent = playing ? 'Pause' : done ? 'Play again' : 'Play';
    return done;
  };
  const tick = (time) => {
    if (!playing) return;
    clock += ((time - before) / 1000) * speed;
    before = time;
    if (!paint()) raceTimer = requestAnimationFrame(tick);
  };
  const start = () => {
    if (clock >= span) {
      clock = 0;
      for (const lane of lanes) lane.reset();
    }
    playing = true;
    before = performance.now();
    raceTimer = requestAnimationFrame(tick);
    paint();
  };
  play.addEventListener('click', () => {
    if (playing) {
      playing = false;
      cancelAnimationFrame(raceTimer);
      paint();
    } else start();
  });
  const end = el('button', { type: 'button', class: 'quiet', id: 'race-end', onclick: () => { playing = false; cancelAnimationFrame(raceTimer); clock = span; paint(); } }, 'Skip to the end');
  const pace = el(
    'select',
    { id: 'race-speed', 'aria-label': 'Replay speed', onchange: (event) => { speed = Number(event.target.value); } },
    SPEEDS.map(([value, label]) => el('option', { value }, label)),
  );
  box.replaceChildren(
    el('h4', null, `Scenario ${index + 1}: replay of a recorded match`),
    el(
      'p',
      { class: 'note' },
      `Both models got the same generated world. Each mark is one step, placed when it really happened (${fixed(span, 0)} seconds for the slower one). `,
      'Nothing here is re-run: it is the sealed record ', el('code', null, round.run), ', played back.',
    ),
    el('div', { class: 'race-controls' }, play, end, pace),
    laneLegend(),
    ...lanes.map((lane) => lane.node),
    finish,
    el('div', { id: 'same-world', class: 'same-world' }),
  );
  drawPairGraph(v, index);
  drawSameWorld(v, index);
  if (still) {
    clock = span;
    paint();
  } else start();
  box.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

// ---- one scenario's world as a picture ------------------------------------------------------------------------

const worlds = new Map(); // scenario -> its world as the graph gives it (ledger.sameWorld), asked once

// Loads one scenario's steps into the graph (if they are not there yet) and reads its world back: the records,
// how they refer to each other, what each model decided and when it first saw each record. Null when the
// scenario has no steps (a race run in this tab, until it is imported).
function worldOf(match) {
  if (!worlds.has(match)) {
    worlds.set(
      match,
      (async () => {
        await loadSteps([match]);
        const before = performance.now();
        const [world] = await ledger.sameWorld([match]);
        return world ? { world, ms: performance.now() - before } : null;
      })(),
    );
  }
  return worlds.get(match);
}

// The picture: the world's records as nodes, in columns by how far they are from an item that gets decided, and
// linked as the world's own answers link them. On every link each model has its own line (the first model's
// above, the second's below), drawn from the moment that model read the record the link leads to: solid when it
// read it before deciding the item on that row, dashed when only afterwards, and red and dotted when it never
// did. A dot beside an item appears when the model decides it. `update(clock)` shows the picture as it stood
// `clock` seconds into the attempts, so it plays along with the race; Infinity shows how it ended.
function worldPicture(world, v) {
  const sideOf = Object.fromEntries(Object.entries(world.models).map(([side, model]) => [model, side]));
  const lanes = [['a', sideOf[v.a], v.a, -3], ['b', sideOf[v.b], v.b, 3]];
  const byId = new Map(world.records.map((r) => [r.id, r]));
  const referred = new Set(world.records.flatMap((r) => r.refers.map((x) => x.to)));
  const depth = new Map();
  let frontier = world.records.filter((r) => !referred.has(r.id)).map((r) => r.id);
  for (let d = 0; frontier.length && d < 6; d += 1) {
    const next = [];
    for (const id of frontier) {
      if (depth.has(id)) continue;
      depth.set(id, d);
      for (const x of (byId.get(id) || { refers: [] }).refers) if (!depth.has(x.to)) next.push(x.to);
    }
    frontier = next;
  }
  for (const r of world.records) if (!depth.has(r.id)) depth.set(r.id, 0);
  const columns = [];
  for (const r of world.records) (columns[depth.get(r.id)] ||= []).push(r.id);
  // which decided items a record belongs to (the rows it is drawn for)
  const roots = new Map(columns[0].map((id) => [id, [id]]));
  for (let d = 0; d < columns.length; d += 1) {
    for (const id of columns[d] || []) {
      for (const x of byId.get(id).refers) roots.set(x.to, [...new Set([...(roots.get(x.to) || []), ...(roots.get(id) || [])])]);
    }
  }
  // rows: the decided items in order; every later column sits where the records that refer to it sit
  const ROW = 26;
  const TOP = 34;
  const y = new Map();
  columns[0].sort().forEach((id, i) => y.set(id, TOP + i * ROW));
  for (let d = 1; d < columns.length; d += 1) {
    const wish = (id) => {
      const from = world.records.filter((r) => y.has(r.id) && r.refers.some((x) => x.to === id)).map((r) => y.get(r.id));
      return from.length ? from.reduce((sum, at) => sum + at, 0) / from.length : TOP;
    };
    const placed = columns[d].map((id) => [id, wish(id)]).sort((p, q) => p[1] - q[1] || (p[0] < q[0] ? -1 : 1));
    let last = -Infinity;
    for (const [id, at] of placed) {
      last = Math.max(at, last + ROW);
      y.set(id, last);
    }
  }
  const W = 720;
  const NODE = 96;
  const LEFT = 196; // room for what was decided, written beside each item
  const x = (d) => (columns.length < 2 ? LEFT : LEFT + (d * (W - LEFT - NODE / 2 - 12)) / (columns.length - 1));
  const H = Math.max(...y.values()) + 22;
  const decisions = new Map(); // item -> {a: its decision, b: its decision}
  for (const item of world.items) {
    decisions.set(item.item, Object.fromEntries(lanes.map(([cls, side]) => [cls, (item.sides[side] || {}).decision ? item.sides[side] : null])));
  }
  const timed = []; // [element, the second it appears]
  const show = (node, at) => {
    timed.push([node, at]);
    return node;
  };
  const marks = [];
  for (const r of world.records) {
    for (const link of r.refers) {
      if (!y.has(link.to)) continue;
      const from = { x: x(depth.get(r.id)) + NODE / 2, y: y.get(r.id) };
      const to = { x: x(depth.get(link.to)) - NODE / 2, y: y.get(link.to) };
      marks.push(svg('line', { x1: from.x, y1: from.y, x2: to.x, y2: to.y, class: 'wbase' }));
      for (const [cls, side, model, shift] of lanes) {
        const decided = (roots.get(r.id) || []).map((root) => (decisions.get(root) || {})[cls]).filter(Boolean);
        if (!decided.length) continue; // this model decided nothing on this row
        const first = decided.reduce((p, q) => (q.step < p.step ? q : p));
        const seen = (world.seen[side] || {})[link.to];
        const state = !seen ? 'never' : seen.step < first.step ? 'before' : 'late';
        const words = { before: 'had read it before deciding', late: 'read it only after deciding', never: 'never read it' }[state];
        marks.push(
          show(
            svg('line', { x1: from.x, y1: from.y + shift, x2: to.x, y2: to.y + shift, class: `wl ${cls} ${state}` }, svg('title', null, `${shortName(model)} ${words}: ${link.to}`)),
            seen ? seen.at_s : first.at_s,
          ),
        );
      }
    }
  }
  const nodes = world.records.map((r) => {
    const at = { x: x(depth.get(r.id)), y: y.get(r.id) };
    const mine = decisions.get(r.id);
    const differ = mine && mine.a && mine.b && mine.a.decision !== mine.b.decision;
    const parts = [
      svg('rect', { x: at.x - NODE / 2, y: at.y - 10, width: NODE, height: 20, rx: 6, class: `wnode${differ ? ' differ' : ''}` }),
      svg('text', { x: at.x, y: at.y + 4, 'text-anchor': 'middle' }, r.id),
    ];
    if (mine) {
      for (const [cls, , model, shift] of lanes) {
        const did = mine[cls];
        if (!did) continue;
        const said = `${shortName(model)}: ${stepWords(did.decision)} at step ${did.step}`;
        parts.push(show(svg('circle', { cx: at.x - NODE / 2 - 9, cy: at.y + shift * 1.6, r: 3.6, class: `wdec ${cls}` }, svg('title', null, said)), did.at_s));
        // what it decided, in its own colour when the two differ and once in plain ink when they agree
        if (differ) parts.push(show(svg('text', { x: at.x - NODE / 2 - 18, y: at.y + (cls === 'a' ? -2 : 10), 'text-anchor': 'end', class: `wsaid ${cls}` }, stepWords(did.decision)), did.at_s));
      }
      if (!differ && (mine.a || mine.b)) {
        const one = mine.a && mine.b ? (mine.a.at_s <= mine.b.at_s ? mine.a : mine.b) : mine.a || mine.b;
        parts.push(show(svg('text', { x: at.x - NODE / 2 - 18, y: at.y + 4, 'text-anchor': 'end', class: 'wsaid' }, stepWords(one.decision)), one.at_s));
      }
    }
    return parts;
  });
  const heads = columns.map((ids, d) => {
    const kinds = [...new Set(ids.map((id) => byId.get(id).kind))];
    // the last column's heading ends at the picture's edge, so a long one ("customers and skus") is not cut off
    const last = d === columns.length - 1 && d > 0;
    return svg('text', { x: last ? x(d) + NODE / 2 : x(d), y: 14, 'text-anchor': last ? 'end' : 'middle', class: 'whead' }, kinds.map((k) => `${k}s`).join(' and '));
  });
  const figure = el(
    'figure',
    { class: 'world' },
    svg(
      'svg',
      { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': `The world of this scenario as a graph: ${plural(world.records.length, 'record')} and the links between them, with what each model had read when it decided.` },
      heads,
      marks,
      nodes,
    ),
    el(
      'figcaption',
      null,
      el('span', { class: 'wkey' }, svg('svg', { viewBox: '0 0 34 10', class: 'wsample' }, svg('line', { x1: 1, y1: 3, x2: 33, y2: 3, class: 'wl a before' }), svg('line', { x1: 1, y1: 8, x2: 33, y2: 8, class: 'wl b before' })), ` ${shortName(v.a)} above, ${shortName(v.b)} below: had read the record before deciding that row`),
      el('span', { class: 'wkey' }, svg('svg', { viewBox: '0 0 34 10', class: 'wsample' }, svg('line', { x1: 1, y1: 5, x2: 33, y2: 5, class: 'wl a late' })), ' read it only after deciding'),
      el('span', { class: 'wkey' }, svg('svg', { viewBox: '0 0 34 10', class: 'wsample' }, svg('line', { x1: 1, y1: 5, x2: 33, y2: 5, class: 'wl never' })), ' never read it'),
    ),
  );
  const update = (clock) => {
    for (const [node, at] of timed) node.toggleAttribute('hidden', at > clock);
  };
  return { node: figure, update };
}

let racePicture = null; // the picture under the race on screen, played along with it
let raceClock = () => Infinity; // how far that race has got, in seconds

// Under a replay: that scenario's world as a graph with both routes drawn on it, played along with the race, and
// the same thing item by item as a table.
async function drawSameWorld(v, index) {
  const box = $('same-world');
  if (!box) return;
  const round = v.rounds[index];
  box.replaceChildren(el('p', { class: 'note' }, 'Loading both routes into the graph…'));
  let found;
  let needs;
  try {
    found = await worldOf(round.match);
    needs = await ledger.whatDecisionsNeed(v.version);
  } catch (error) {
    box.replaceChildren(el('p', { class: 'note' }, `The steps of this scenario could not be read (${error.message}).`));
    return;
  }
  if ($('same-world') !== box) return;
  if (!found) {
    box.replaceChildren(el('p', { class: 'note' }, 'The steps of this scenario are not in the graph yet: a race run in this tab joins them once it is imported.'));
    return;
  }
  const { world, ms } = found;
  const sideOf = Object.fromEntries(Object.entries(world.models).map(([side, model]) => [model, side]));
  const cell = (side) => {
    if (!side || !side.decision) return el('span', { class: 'note' }, 'left undone');
    const seen = side.needs.filter((n) => n.seen).map((n) => n.kind);
    return [
      el('span', { class: 'did' }, stepWords(side.decision), side.state === 'timeout' ? ' (timed out)' : ''),
      el('span', { class: 'note' }, ` at step ${side.step}`),
      el('br'),
      seen.length ? el('span', { class: 'note' }, `had seen the ${seen.join(' and the ')} `) : null,
      side.needs.filter((n) => !n.seen).map((n) => el('span', { class: 'chip bad', title: n.record }, `had not seen the ${n.kind}`)),
    ];
  };
  const unseen = (model) => world.decided_unseen[sideOf[model]] || 0;
  const differ = world.decided_differently.length;
  const picture = worldPicture(world, v);
  racePicture = picture;
  picture.update(raceClock());
  box.replaceChildren(
    el('h4', { class: 'pair-graph-title' }, el('span', { class: 'relate-badge' }, 'Relate graph'), ' The same world, two routes'),
    el(
      'p',
      { class: 'note' },
      'Every step of this scenario is in the graph, linked to the record it read or decided, and both models walked the same records. ',
      needs.length ? `Here ${needsWords(needs)}. ` : '',
      'The picture fills in as the race plays: a line is drawn when a model reads a record, a dot when it decides.',
    ),
    picture.node,
    el(
      'p',
      { class: 'finish', id: 'same-world-sum' },
      `They decided differently on ${differ} of ${plural(world.items.length, 'item')}. `,
      `Decided before seeing a record the item depends on: ${shortName(v.a)} ${unseen(v.a)}, ${shortName(v.b)} ${unseen(v.b)}.`,
    ),
    el(
      'p',
      { class: 'note small', id: 'same-world-stats' },
      `Read from the steps in the graph with one Cypher query: ${plural(world.items.length * 2, 'row')} · ${ms < 1 ? 'under 1' : Math.round(ms)} ms · run by Relate in this browser tab.`,
    ),
    el(
      'details',
      { class: 'graph-query' },
      el('summary', null, 'Show it item by item'),
      el(
        'div',
        { class: 'table-wrap' },
        el(
          'table',
          { class: 'stack routes' },
          el('thead', null, el('tr', null, el('th', { scope: 'col' }, sentence((world.items[0] || {}).kind || 'item')), el('th', { scope: 'col', class: 'a' }, shortName(v.a)), el('th', { scope: 'col', class: 'b' }, shortName(v.b)))),
          el(
            'tbody',
            null,
            world.items.map((item) =>
              el(
                'tr',
                { class: item.differ ? 'differ' : null },
                el('td', { class: 'lead' }, item.item, item.differ ? el('span', { class: 'chip warn' }, 'decided differently') : null),
                el('td', { 'data-label': shortName(v.a) }, cell(item.sides[sideOf[v.a]])),
                el('td', { 'data-label': shortName(v.b) }, cell(item.sides[sideOf[v.b]])),
              ),
            ),
          ),
        ),
      ),
    ),
    el('details', { class: 'graph-query' }, el('summary', null, 'Show the query'), el('pre', null, questionsText.same_world.trim())),
  );
}

// "each refund request refers to its order (order_id); ...": what a decision depends on, in words (cli.needs_line).
const needsWords = (needs) => needs.map((n) => `each ${n.decided} refers to its ${n.needs} (${n.via.join(' > ')})`).join('; ');

// ---- how they got there: process questions asked of every step on file ----------------------------------------

const worked = new Map(); // task and pair -> what the steps said (the counts do not depend on the levels chosen)
const NOT_COUNTED = 'not counted';
const checkOfFault = (fault) => Object.keys(rules.step_checks).find((name) => `${rules.step_checks[name].fault} (your check)` === fault) || null;

function setCheck(name, level) {
  const next = { ...state.checks };
  if (level === NOT_COUNTED) delete next[name];
  else next[name] = level;
  state.checks = next;
  showVerdict();
}

// The panel in step 3. Until asked it only says what it would do; asking loads the steps of every scenario of
// this task into the graph (some seconds) and then each question is one Cypher pattern over them.
function workedPanel(v) {
  const key = `${v.task}|${v.a}|${v.b}`;
  const box = el('section', { id: 'worked', class: 'pair-graph worked' });
  const head = el('h3', { class: 'pair-graph-title' }, el('span', { class: 'relate-badge' }, 'Relate graph'), ' How they got there');
  const draw = (found) => {
    const row = (c, m) =>
      el(
        'li',
        { class: m.model === v.a ? 'a' : 'b' },
        el('strong', null, shortName(m.model)),
        `: in ${m.attempts_with} of ${plural(m.attempts, 'attempt')}`,
        m.attempts_with ? ` (${plural(m.times, 'time')}). ${m.right_with} of those still got every decision right, and ${m.passed_with} were counted as clean runs by the test.` : '.',
        c.grader_counts ? ` The grader counted ${m.grader_attempts_with || 0}.` : '',
      );
    box.replaceChildren(
      head,
      el(
        'p',
        { class: 'note' },
        `Every step of every scenario of this task is now in the graph. ${found.decisions_need.length ? `Here ${needsWords(found.decisions_need)}. ` : ''}`,
        'Each question below is one pattern over those steps. A count is a fact, not a fault: say how serious it is for you and the verdict above is judged with it.',
      ),
      ...found.checks.map((c) =>
        el(
          'div',
          { class: 'question', 'data-check': c.check },
          el('h4', null, c.asks),
          c.note ? el('p', { class: 'note small' }, c.note) : null,
          el('ul', { class: 'who' }, c.models.map((m) => row(c, m))),
          el(
            'label',
            { class: 'note' },
            'For you this is ',
            el(
              'select',
              { class: `own-level ${state.checks[c.check] || ''}`, 'aria-label': `How serious is this for you: ${c.asks}`, onchange: (event) => setCheck(c.check, event.target.value) },
              [NOT_COUNTED, ...rules.policy.levels].map((level) => el('option', { value: level, selected: level === (state.checks[c.check] || NOT_COUNTED) }, level)),
            ),
          ),
          el('details', { class: 'graph-query' }, el('summary', null, 'Show the query'), el('pre', null, c.cypher)),
        ),
      ),
      ...(found.not_loaded ? [el('p', { class: 'note small' }, `${plural(found.not_loaded, 'scenario')} had no steps to load (a race run in this tab joins them once it is imported).`)] : []),
    );
  };
  if (worked.has(key)) {
    draw(worked.get(key));
    return box;
  }
  const note = el('span', { class: 'note', role: 'status', 'aria-live': 'polite' });
  const go = el('button', { type: 'button', id: 'worked-go' }, 'Ask the steps');
  go.addEventListener('click', async () => {
    go.disabled = true;
    note.textContent = ' Loading the steps into the graph…';
    stepProgress = (done, total) => {
      note.textContent = ` Loading the steps into the graph: ${done} of ${plural(total, 'scenario')}…`;
    };
    try {
      const found = await ledger.process(v.task, v.a, v.b);
      worked.set(key, found);
      if ($('worked') === box) draw(found);
    } catch (error) {
      note.textContent = ` The steps could not be read (${error.message}).`;
      go.disabled = false;
    } finally {
      stepProgress = null;
    }
  });
  box.replaceChildren(
    head,
    el(
      'p',
      { class: 'note' },
      'The verdict above counts how each attempt ended. The sealed records also keep every step: which record each model read, and what it decided, in order. ',
      'Load them into the graph and ask how these two worked: did either decide an item before it had seen a record that item depends on, or repeat an action without checking? ',
      'It takes some seconds, and nothing is re-run.',
    ),
    el('p', null, go, note),
  );
  return box;
}

const shown = { v: null }; // the verdict on screen, when there is one

async function timed(query, params) {
  const before = performance.now();
  const rows = await ask(query, params);
  return { rows: rows.length, ms: performance.now() - before };
}

// ---- the graph behind a verdict, as a picture -------------------------------------------------------------------

// Live results join the graph in this browser as their own kind of node, linked to the same test version and
// models as the recorded matches, so they can be drawn beside them without ever being counted in a verdict.
const ADD_LIVE = `MERGE (l:LiveMatch {run_id: $run})
SET l.winner = $winner, l.seal = $seal, l.at = $at
WITH l
MATCH (tv:TestVersion {key: $version}), (a:Model {name: $a}), (b:Model {name: $b})
MERGE (l)-[:RAN_ON]->(tv)
MERGE (l)-[:PLAYED_BY]->(a)
MERGE (l)-[:PLAYED_BY]->(b)`;
const LIVE_BETWEEN = `MATCH (l:LiveMatch)-[:RAN_ON]->(:TestVersion {key: $version}),
      (l)-[:PLAYED_BY]->(:Model {name: $a}), (l)-[:PLAYED_BY]->(:Model {name: $b})
RETURN l.run_id AS run, l.winner AS winner ORDER BY l.at`;

// The neighbourhood of the graph a verdict is read from: the test version, the two models, and one dot per
// scenario both played (a Match), each linked to all three. `ring` marks the scenario just watched; live results
// (asked from the graph) are drawn dashed, off to the side.
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
// When a sealed record was started, from its id (which is that moment, in UTC), and what kind of record it is.
function runWhen(run) {
  const m = /^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})/.exec(String(run));
  return m ? `${MONTHS[Number(m[2]) - 1]} ${Number(m[3])}, ${m[4]}:${m[5]}` : String(run);
}

// The picture is drawn top down: the test version, then one row per sealed match record (a Run) with one cell per
// scenario both models played in it (a Match), then the two models. A cell's two halves are the two attempts of
// that scenario and say how each ended: a clean run, the right result with a step skipped, or a wrong result;
// a dot marks the half that took the scenario. Every scenario is linked to the version above and to both models
// below. The picture draws those links once per row (the rails at the sides) and not once per scenario, so
// seventy scenarios stay seventy things a visitor can point at and pick (owner, 2026-11-26: the old picture drew
// three lines per scenario and nobody could select one on purpose). `ring` marks one scenario: the one just
// watched, or just run. Live results the record does not hold yet are a row of their own, dashed, and counted
// in no verdict.
async function evidenceGraph(v, ring = null, justRan = false) {
  const live = await ask(LIVE_BETWEEN, { version: v.version, a: v.a, b: v.b });
  const rounds = v.rounds || [];
  const n = rounds.length;
  const rows = []; // one per sealed record, in the order of the rounds
  rounds.forEach((r, index) => {
    const last = rows[rows.length - 1];
    if (last && last.run === r.run) last.cells.push({ r, index });
    else rows.push({ run: r.run, suite: r.suite, cells: [{ r, index }] });
  });
  const idle = n ? 'Point at a scenario to read what happened in it. Click it to watch both models work it, step by step.' : '';
  const tip = el('p', { class: 'gtip', id: 'graph-tip', role: 'status', 'aria-live': 'polite' }, idle);
  const say = (text) => (tip.textContent = text);
  const half = (side, right, clean) => el('i', { class: `half ${side} ${endOf(right, clean)}` });
  const cell = ({ r, index }, row) => {
    const who = r.winner === v.a ? 'a' : r.winner === v.b ? 'b' : 'tie';
    const text =
      `Scenario ${index + 1} of ${n}, in the ${recordKind(row.suite)} of ${runWhen(row.run)} UTC: ` +
      `${who === 'tie' ? 'a tie' : `taken by ${shortName(r.winner)} (${whyTaken(r, v.a).text})`}. ` +
      `${shortName(v.a)}: ${ended(r.a_right, r.a_passed)}. ${shortName(v.b)}: ${ended(r.b_right, r.b_passed)}.`;
    return el(
      'button',
      { type: 'button', class: `gdot ${who}${index === ring ? ' ring' : ''}`, title: `${text} Click to watch it.`, 'aria-label': `${text} Watch the replay.`, 'data-scenario': index + 1, onclick: () => openRace(v, index), onmouseenter: () => say(text), onfocus: () => say(text) },
      half('a', r.a_right, r.a_passed),
      half('b', r.b_right, r.b_passed),
    );
  };
  const rowOf = (row) =>
    el(
      'div',
      { class: 'grow', 'data-run': row.run },
      el('div', { class: 'grun', title: `Sealed record ${row.run}` }, el('b', null, runWhen(row.run)), ` · ${recordKind(row.suite)}`, el('br'), el('span', { class: 'gcount' }, plural(row.cells.length, 'scenario'), row.cells.some((c) => c.index === ring) ? (justRan ? ' · just run' : ' · being watched') : '')),
      el('div', { class: 'gcells' }, row.cells.map((c) => cell(c, row))),
    );
  const liveRow = live.length
    ? el(
        'div',
        { class: 'grow live' },
        el('div', { class: 'grun' }, el('b', null, plural(live.length, 'live race')), el('br'), 'not in the record yet'),
        el(
          'div',
          { class: 'gcells' },
          live.map((l) => el('span', { class: `gdot live ${l.winner === v.a ? 'a' : l.winner === v.b ? 'b' : 'tie'}`, title: `Live race ${l.run}: sealed, and not in the record yet, so no verdict counts it.` })),
        ),
      )
    : null;
  const key = (cls, text) => el('span', null, el('i', { class: `gkey ${cls}` }), text);
  return el(
    'figure',
    { class: 'graph', role: 'group', 'aria-label': `The graph behind this verdict: ${plural(n, 'recorded scenario')} in ${plural(rows.length, 'sealed match record')}${live.length ? ` and ${live.length} live` : ''}, each linked to the test version and to both models.` },
    el('div', { class: 'gtop' }, el('span', { class: 'gnode task', title: v.version }, v.version.split('/').pop().split(':')[0])),
    el('div', { class: 'gstem', 'aria-hidden': 'true' }),
    // newest first, in a box of a fixed height that scrolls: a row a day had the picture take most of the screen
    // (owner, 2026-11-29), and the oldest records are a scroll away inside it
    el(
      'div',
      { class: 'grows' },
      el('span', { class: 'grail a', 'aria-hidden': 'true' }),
      el('span', { class: 'grail b', 'aria-hidden': 'true' }),
      el('div', { class: 'gscroll', id: 'graph-rows', tabindex: '0', 'aria-label': 'Sealed match records, newest first' }, liveRow, [...rows].reverse().map(rowOf), n || live.length ? null : el('p', { class: 'note' }, 'No recorded scenario links them yet.')),
    ),
    el('div', { class: 'gmodels' }, el('span', { class: 'gnode a' }, shortName(v.a), el('small', null, ' · top half')), el('span', { class: 'gnode b' }, shortName(v.b), el('small', null, ' · bottom half'))),
    n
      ? el(
          'p',
          { class: 'glegend' },
          key('clean', 'clean run'),
          key('skipped', 'right result, a step skipped'),
          key('wrong', 'wrong result'),
          key('took', 'took the scenario'),
          el('span', null, 'each row is one sealed match record, newest first'),
        )
      : null,
    tip,
    el(
      'figcaption',
      null,
      n
        ? 'Each cell is one scenario: a freshly generated world, handed to both models. Its top half is how the first model ended, its bottom half the second. A cell says who took the scenario, not who failed: a model can get every decision right and still lose it to a cleaner or cheaper run.'
        : 'The test version and the two models are in the graph, but no recorded scenario links them yet.',
      ring !== null ? (justRan ? ' The ringed one is the race you just ran: it joined the record a moment ago.' : ' The ringed one is the race you just watched.') : '',
      live.length ? ` The dashed ${live.length === 1 ? 'one is a live race' : 'ones are live races'} the record does not hold yet: in the graph as a different kind of node, so no verdict counts ${live.length === 1 ? 'it' : 'them'}.` : '',
    ),
  );
}

// The one home of that picture in step 3, labelled for what it is: a Relate graph, with the question it was read
// with and what came back. It is drawn again when a scenario is watched (ringed) and when live races join it.
async function drawPairGraph(v, ring = null, justRan = false) {
  const box = $('pair-graph');
  if (!box) return;
  const version = v.version !== 'all versions' ? v.version : await ledger.currentVersion(v.task);
  const query = questionsText.pair_on_task;
  const ran = await timed(query, { test_id: v.task, a: v.a, b: v.b, suite: null, version_key: version, conditions: v.conditions ?? null, until: null });
  const figure = await evidenceGraph(v, ring, justRan);
  if ($('pair-graph') !== box) return;
  box.replaceChildren(
    el('h3', { class: 'pair-graph-title' }, el('span', { class: 'relate-badge' }, 'Relate graph'), ' The evidence behind this answer'),
    figure,
    el(
      'p',
      { class: 'note small', id: 'graph-stats' },
      `Read from the graph with one Cypher query: ${plural(ran.rows, 'row')} · ${ran.ms < 1 ? 'under 1' : Math.round(ran.ms)} ms · run by `,
      el('a', { href: 'https://relatedb.ai', rel: 'noopener' }, 'Relate'),
      ' in this browser tab.',
    ),
    el('details', { class: 'graph-query' }, el('summary', null, 'Show the query'), el('pre', null, query.trim())),
    // the scenario picture under the dots: kept as it is when the box is drawn again (live races join the dots
    // above it), so the page below does not jump
    $('world-graph') || el('div', { id: 'world-graph', class: 'world-graph' }),
  );
  await drawWorldGraph(v, ring, justRan);
  if (ring !== null) showInGraphPane(box.querySelector('.gdot.ring'));
}

// Under the dots: one of them opened. The scenario just watched, or the first one, as a graph of its own: the
// records of that world and what each model had read when it decided. It is the same graph, one level down.
async function drawWorldGraph(v, ring = null, justRan = false) {
  const box = $('world-graph');
  const rounds = v.rounds || [];
  if (!box) return;
  if (!rounds.length) return box.replaceChildren();
  const index = ring ?? 0;
  const showing = `${rounds[index].match}|${ring === null}`;
  if (box.dataset.showing === showing && box.firstChild) return; // already drawn, as it should be
  let found;
  try {
    found = await worldOf(rounds[index].match);
  } catch {
    return; // the picture is an extra: without it the box is what it was
  }
  if ($('world-graph') !== box || !found) return;
  const { world } = found;
  const sideOf = Object.fromEntries(Object.entries(world.models).map(([side, model]) => [model, side]));
  const unseen = (model) => world.decided_unseen[sideOf[model]] || 0;
  const picture = worldPicture(world, v);
  picture.update(Infinity);
  box.dataset.showing = showing;
  for (const cell of document.querySelectorAll('#pair-graph .gdot.shown')) cell.classList.remove('shown');
  document.querySelector(`#pair-graph .gdot[data-scenario="${index + 1}"]`)?.classList.add('shown');
  box.replaceChildren(
    el('h4', { class: 'world-title' }, `One scenario, opened: scenario ${index + 1} of ${rounds.length}`),
    el(
      'p',
      { class: 'note small' },
      'Each scenario is a small world of linked records, and every step either model took in it is in the graph too. ',
      `In this one they decided differently on ${world.decided_differently.length} of ${plural(world.items.length, 'item')}, and decided before reading a record the item depends on: `,
      `${shortName(v.a)} ${unseen(v.a)}, ${shortName(v.b)} ${unseen(v.b)}. `,
      ring === null ? el('button', { type: 'button', class: 'quiet small', id: 'world-watch', onclick: () => openRace(v, index) }, 'Watch it fill in') : justRan ? 'This is the race you just ran, read from the graph a moment after it ended.' : 'It filled in below as the race played.',
    ),
    picture.node,
  );
}

// ---- a live race: one fresh scenario, played now by a Gladiator runner -------------------------------------------

// Where a runner is, if there is one: ?runner=<address> for a runner on your own machine (and only there:
// `ownAddress`), else the address the page was published with (site/data/live.json). No runner means no live
// races, and the page says so.
let runnerPromise;
let wantsRunner = false; // set when the visitor asks for live races from the page (their own keys, or an invitation link)
let hostedRunner = false; // a runner is named for this page (published with it, or in its address)
// A race the visitor pays for with their own API keys, on a runner that takes them (`own_keys` in its /options, and
// in data/live.json so the page can offer it without contacting the runner first). The keys are typed once, in the
// key box at the top of the page (owner, 2026-11-28: four fields, any number filled, at least one to race), and
// kept in this tab's session storage only: a reload keeps them, closing the tab normally clears them; a restored or
// duplicated tab can still hold a copy. "Forget my keys" clears them in the tab it is pressed in. They are never in
// local storage, the address, the page or a report, and they leave the tab only inside the request that starts a
// race, which carries the key of each provider it needs.
// With keys in, step 2 lists the models of those providers only (a box there shows the rest, as record only).
let keyMode = false;
const myKeys = new Map(); // provider -> key
const OWN_KEY_README = 'https://github.com/Loothore907/gladiator-ledger#race-two-models-live-with-your-own-api-key';
// The sentence that follows every pointer to those commands (legal, 2026-12-22): many tests have levels with planted
// notes, and a provider may want its own approval first. The README's note above the commands says it in full.
const PROVIDER_RULES = 'Read the note on provider rules there first.';
// Races with a visitor's own key are switched off at the runner by leaving out `--own-keys`. The runner's word wins
// over the page's: these are said when it takes no keys although this page was published with, or still holds, some.
const KEYS_ARE_OFF = 'Visitors’ API keys are off on this site now.';
// The four providers a key can be given for, in the order of the key box, with the name the provider's own
// variable has in a runner's .env (the box says it, so the same key is recognised in both places).
const KEY_PROVIDERS = [
  ['anthropic', 'Anthropic', 'ANTHROPIC_API_KEY'],
  ['openai', 'OpenAI', 'OPENAI_API_KEY'],
  ['google', 'Google Gemini', 'GEMINI_API_KEY'],
  ['openrouter', 'OpenRouter', 'OPENROUTER_API_KEY'],
];
const KEYS_STORE = 'ledger-own-keys';
const keyStore = {
  get() {
    try {
      const kept = JSON.parse(sessionStorage.getItem(KEYS_STORE) || '{}');
      return Object.fromEntries(KEY_PROVIDERS.map(([id]) => [id, typeof kept[id] === 'string' ? kept[id].trim() : '']).filter(([, key]) => key));
    } catch {
      return {}; // storage is blocked or holds something else: no keys
    }
  },
  set(keys) {
    try {
      if (Object.keys(keys).length) sessionStorage.setItem(KEYS_STORE, JSON.stringify(keys));
      else sessionStorage.removeItem(KEYS_STORE);
      return Object.keys(keys).length > 0 || sessionStorage.getItem(KEYS_STORE) === null; // read back: is it gone?
    } catch {
      return false; // nothing to keep them in (they last until a reload), or they could not be cleared
    }
  },
};
const providerOf = (model) => model.split(':')[0];
const hasKey = (model) => Boolean(myKeys.get(providerOf(model)));
let keysOffered = false; // the page offers the key box (published with a runner that takes visitors' keys)
const askedRunner = ownAddress('runner');
let basePromise;
function runnerAddress() {
  basePromise ||= (async () => askedRunner || (await published()).runner || null)();
  return basePromise;
}
function findRunner() {
  runnerPromise ||= (async () => {
    const asked = askedRunner;
    let base = await runnerAddress();
    if (!base) return null;
    // The published runner is only contacted for a visitor who asks to sign in, holds an invitation or is
    // already signed in. Everyone else's page stays inside its own folder: nothing is sent anywhere, and
    // the runner is not woken.
    if (!asked && !wantsRunner && !new URLSearchParams(location.search).get('invite') && !stored.get()) return null;
    base = base.replace(/\/$/, '');
    try {
      const options = await (await fetch(`${base}/options`)).json();
      if (!asked && takesNoKeys(options)) takeKeysAway();
      return { base, options };
    } catch {
      return { base, options: null };
    }
  })();
  return runnerPromise;
}

const liveKind = (tool) => (!tool ? 'talk' : tool === 'finish' ? 'end' : tool.startsWith('check_') ? 'check' : rules.reads.some((p) => tool.startsWith(p)) || tool.startsWith('stock_for_') ? 'read' : 'act');
function liveItem(args) {
  if (!args || typeof args !== 'object') return null;
  for (const [key, value] of Object.entries(args)) if (key.endsWith('id') || key === 'sku' || key === 'page') return key === 'page' ? `page ${value}` : String(value);
  return null;
}

// A lane that grows as steps arrive. The time scale stretches when a model runs longer than the track shows.
function liveLane(id, cls) {
  const track = el('div', { class: 'track' });
  const now = el('p', { class: 'now' }, 'Waiting for its first step…');
  const count = { time: el('b', null, '0'), cost: el('b', null, '$0.0000'), tokens: el('b', null, '0') };
  const counts = laneCounts();
  const kinds = [];
  const result = el('p', { class: 'outcome', hidden: true });
  const node = el(
    'div',
    { class: `lane ${cls}` },
    el(
      'div',
      { class: 'lane-head' },
      el('span', { class: 'name' }, shortName(id)),
      counts.node,
      el('span', { class: 'gauges' }, el('span', { class: 'gauge' }, count.time, ' seconds'), el('span', { class: 'gauge' }, count.cost, ' spent'), el('span', { class: 'gauge' }, count.tokens, ' tokens')),
    ),
    track,
    now,
    result,
  );
  const marks = [];
  const acted = new Set();
  let span = 30;
  let cost = 0;
  let tokens = 0;
  const place = () => {
    for (const [mark, at] of marks) mark.style.left = `${(100 * at) / span}%`;
  };
  return {
    node,
    step(e) {
      const kind = liveKind(e.tool_name);
      const item = liveItem(e.tool_args);
      const again = kind === 'act' && item && acted.has(item);
      if (kind === 'act' && item) acted.add(item);
      const what = e.error === 'timeout' ? 'timeout' : e.error ? 'refused' : again ? 'again' : kind;
      const said = `${stepWords(e.tool_name, item)}${e.error === 'timeout' ? STATE_WORDS[1] : e.error ? STATE_WORDS[2] : ''}`;
      const mark = track.appendChild(el('span', { class: `tick ${what}`, title: `${fixed(e.elapsed_s, 1)}s: ${said}` }));
      kinds.push(what);
      counts.show(kinds);
      marks.push([mark, e.elapsed_s]);
      while (e.elapsed_s > span * 0.92) span *= 1.5;
      place();
      cost += e.cost_usd;
      tokens += e.tokens;
      count.time.textContent = fixed(e.elapsed_s, 0);
      count.cost.textContent = `$${fixed(cost, 4)}`;
      count.tokens.textContent = tokens.toLocaleString('en-US');
      now.textContent = said;
    },
    end(e) {
      const details = e.grade_details || {};
      const faults = Object.entries(rules.fault_counters).filter(([counter]) => details[counter]).map(([counter, name]) => `${name}${details[counter] > 1 ? ` ×${details[counter]}` : ''}`);
      if (rules.ending_faults[e.termination]) faults.push(rules.ending_faults[e.termination]);
      // the spending cap's words are the runner's own; anything else may be a provider's, so only plain words
      now.textContent = e.error ? `Stopped: ${e.termination === 'budget_stop' ? e.error : `${plainError(e.error) || 'its provider stopped answering'}.`}` : 'Finished.';
      result.hidden = false;
      result.replaceChildren(
        endMark(details.items || e.passed ? endOf(rightResult(details), e.passed) : 'none'),
        details.items ? ` · ${details.correct} of ${details.items} items right` : '',
        faults.length ? ` · ${faults.join(', ')}` : e.error ? '' : ' · no faults',
      );
    },
  };
}

// Reads a text/event-stream body: calls back with (kind, value) for each message.
async function readEvents(response, onMessage) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { value, done } = await reader.read();
    buffer += decoder.decode(value || new Uint8Array(), { stream: !done });
    let cut;
    while ((cut = buffer.indexOf('\n\n')) >= 0) {
      const block = buffer.slice(0, cut);
      buffer = buffer.slice(cut + 2);
      let kind = null;
      let data = '';
      for (const line of block.split('\n')) {
        if (line.startsWith('event: ')) kind = line.slice(7);
        else if (line.startsWith('data: ')) data += line.slice(6);
      }
      if (kind) onMessage(kind, JSON.parse(data));
    }
    if (done) return;
  }
}

// Signing in for live races. An invitation link (?invite=...) is exchanged once with the runner for a session,
// which this browser keeps, so nothing is typed and the invite leaves the address bar. A runner on your own
// machine needs no sign-in. Returns { token, races_left } or null (not signed in: no button is shown at all).
// A sign-in goes back only to the runner that gave it. The published runner's is kept under SESSION_KEY and is
// read only while the page is using the published runner; a runner named in the address (one on this machine)
// keeps its own under a name with its address in it. So neither is ever sent to the other.
const SESSION_KEY = 'ledger-live-session';
const sessionKey = () => (askedRunner ? `${SESSION_KEY}@${askedRunner}` : SESSION_KEY);
const stored = {
  get() {
    try {
      return localStorage.getItem(sessionKey());
    } catch {
      return null; // storage is blocked: the invitation link still works for this visit
    }
  },
  set(token) {
    try {
      if (token) localStorage.setItem(sessionKey(), token);
      else localStorage.removeItem(sessionKey());
    } catch {
      /* nothing to keep it in */
    }
  },
};
let sessionPromise;
let signInOutcome = 'none'; // 'signed' | 'refused' (the runner said no) | 'unreachable' | 'none' (nothing to sign in with)
let ownRunner = ''; // the address of a runner that asks for no sign-in: one on the visitor's own machine, with their own key
let signInSaid = ''; // why the runner said no, in its own words, when it gave a reason about the invitation itself
// What a sign-in has left, in a sentence. An invitation with a budget of its own is limited by
// money and by its last day, not by a number of races: the runner says how much is left and until when.
function allowanceText(session) {
  if (!session) return '';
  if (typeof session.left_usd === 'number') {
    const lastDay = session.until_unix ? new Date((session.until_unix - 1) * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' }) : null;
    const until = lastDay ? `, and it works through ${lastDay} (UTC)` : '';
    return ` This invitation has $${fixed(session.left_usd, 2)} left of $${fixed(session.budget_usd, 2)}${until}. A race sets its cap aside while it runs and is counted at what it cost, by our own count.`;
  }
  return session.races_left === null || session.races_left === undefined ? '' : ` ${plural(session.races_left, 'live race')} left on this sign-in.`;
}
function signIn(runner, again = false, typed = null) {
  if (again) sessionPromise = null;
  sessionPromise ||= (async () => {
    if (!runner.options.needs_code) {
      signInOutcome = 'signed';
      ownRunner = runner.base;
      smallPrint();
      return { token: null, races_left: null };
    }
    signInSaid = '';
    const post = async (ask) => {
      const response = await fetch(`${runner.base}/signin`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(ask) });
      if (response.ok) return response.json();
      // An invitation with days of its own is told when it opens or that it has ended: pass that on as said.
      const said = await response.json().then((x) => String(x.error || ''), () => '');
      if (said.startsWith('This invitation ')) signInSaid = said;
      return null;
    };
    const url = new URL(location.href);
    const invite = typed || url.searchParams.get('invite');
    let session = null;
    const tried = Boolean(invite || stored.get());
    try {
      if (invite) {
        session = await post({ invite });
        if (url.searchParams.has('invite')) {
          url.searchParams.delete('invite');
          history.replaceState(null, '', url); // the invite is spent: do not leave it in the address bar or history
        }
      }
      if (!session && stored.get()) session = await post({ token: stored.get() });
    } catch {
      signInOutcome = 'unreachable';
      smallPrint();
      return null; // the runner did not answer
    }
    stored.set(session ? session.token : null);
    signInOutcome = session ? 'signed' : tried ? 'refused' : 'none';
    smallPrint();
    return session;
  })();
  return sessionPromise;
}

// A visitor who arrives by an invitation link (or comes back signed in) is told at once, at the top of the
// page, whether live races are open to them. A link that was not accepted says so: it never quietly turns
// into the public page.
// The small print at the foot says what is true of the page as this visitor has it: the public page only reads
// recorded matches; a signed-in visitor can start live runs that call real models and spend real money.
function smallPrint() {
  const foot = $('foot-view');
  if (!foot) return;
  foot.textContent =
    signInOutcome === 'signed'
      ? `${ownRunner ? `This page can start live runs on the race runner at ${ownRunner}, which asks for no sign-in.` : 'You are signed in for live runs.'} Verdicts rest on recorded matches you can replay here. A live run you start calls the real models and spends real money ${ownRunner ? 'through the API key that runner holds, with limits that work from our own count' : 'from the live budgets shown'}, and sends the runner only the task, the two models${ownRunner ? ' and the settings' : ', the settings and your sign-in'}. ${
          liveRecord.address ? 'Its sealed result joins Ledger’s live record as soon as the runner files it.' : 'Its sealed result shows at once and joins the verdict after the next import.'
        } A race at other conditions is kept on file but left out of this verdict.`
      : `Verdicts come from recorded matches you can replay here${
          liveRecord.address ? ' (newer ones from Ledger’s public live record)' : ''
        }, and this page sends nothing you type anywhere${keyMode ? ' except to start a live race' : ''}. ${
          keyMode
            ? 'A live race sends the task, the two models, the settings and your keys to a Gladiator Bench race runner, which spends real money from your keys and does not store them. The cap shown works from our own count. This page keeps your keys in this tab, and a reload keeps them. Closing the tab normally clears them, and “Forget my keys” clears them in this tab. A restored or duplicated tab can still hold a copy.'
            : keysOffered
              ? 'This view cannot start a match: live races run on a separate race runner with your own API key, added at the top of the page.'
              : `This view cannot start a match. A live race runs on your own machine with your own API key: two commands, in this project’s README. ${PROVIDER_RULES}`
        }`;
}

async function announceLive() {
  const banner = $('live-banner');
  const runner = await findRunner();
  // an address in the link that was not used is said first, whatever else there is to say
  const left = notUsedNote();
  if (left) {
    banner.replaceChildren(left);
    banner.classList.add('refused');
    banner.hidden = false;
  }
  if (!runner) return; // an ordinary visit: nothing to announce, nothing contacted
  const show = (text, refused = false, signedIn = false) => {
    banner.replaceChildren(left ? `${text} ${left}` : text);
    if (signedIn && runner.options.needs_code) banner.append(el('button', { type: 'button', id: 'judge-out', class: 'quiet small', onclick: signOut }, 'Sign out'));
    banner.classList.toggle('refused', refused);
    banner.hidden = false;
  };
  if (!runner.options) {
    show(`Live races: the race runner at ${runner.base} is not answering right now. Recorded races still play. Reload the page to try again.`, true);
    return;
  }
  const session = await signIn(runner);
  if (session) {
    // the cards in step 2 can now say which models race live
    liveModels = new Set(runner.options.models);
    await loadRaced();
    if (state.task) drawFirst();
    if (state.a) drawSecond();
    const opened = runner.options.needs_code
      ? `You are signed in for live races.${allowanceText(session)}`
      : `Live races are on: this page is using the race runner at ${runner.base}, which asks for no sign-in and pays with the API key it holds.`;
    show(`${opened} Pick a workflow and two models marked "can race live", then press "Race them live".`, false, true);
  } else if (signInOutcome === 'refused' && signInSaid) {
    show(`${signInSaid} You are seeing the public page; recorded races still play.`, true);
  } else if (signInOutcome === 'refused') {
    show('This invitation link was not accepted by the race runner, so you are seeing the public page. Check that the link is complete and exactly as it was given to you. Recorded races still play.', true);
  } else if (signInOutcome === 'unreachable') {
    show('Live races: the race runner could not be reached to sign you in. Recorded races still play. Reload the page to try again.', true);
  } else if (keyMode) {
    await keyedModels(runner);
  }
}

// Back to the public page: forget the session and stop contacting the runner (unless the visitor's own keys are in).
function signOut() {
  stored.set(null);
  sessionPromise = null;
  runnerPromise = null;
  wantsRunner = keyMode;
  signInOutcome = 'none';
  smallPrint();
  liveModels = null;
  if (state.task) drawFirst();
  if (state.a) drawSecond();
  $('live-banner').hidden = true;
  if (!$('step-verdict').hidden) showVerdict();
}

// The hosted runner's own budgets are for an invitation link only (?invite=..., exchanged once for a session):
// the public page has no sign-in button or code box (owner, 2026-11-28: bring-your-own-key is the pattern, and
// the hackathon's organisers asked for no shared access code). What is left here is to note that a runner is
// named for this page.
async function setUpSignIn() {
  if (!(await runnerAddress())) return; // no runner is published: nothing to race on
  hostedRunner = true;
  smallPrint();
}

// ---- the key box at the top of the page: the visitor's own API keys, for live races ------------------------------

// The models the runner offers for a race with the visitor's keys, narrowed to the providers they gave a key for.
// The cards in step 2 say "can race live" on those, and list only those unless the visitor asks for the rest.
async function keyedModels(runner = null) {
  runner ||= await findRunner();
  const offer = runner && runner.options && runner.options.own_keys;
  liveModels = keyMode && offer ? new Set(offer.models.filter(hasKey)) : signInOutcome === 'signed' ? liveModels : null;
  await loadRaced();
  if (state.task) drawFirst();
  if (state.a) drawSecond();
}

// What the box says once keys are in: whose keys, and what they let the visitor race.
function keysSummary() {
  const names = KEY_PROVIDERS.filter(([id]) => myKeys.get(id)).map(([, name]) => name);
  return names.length
    ? `Your keys are in for this tab: ${names.join(', ')}. Step 2 lists the models ${names.length === 1 ? 'of that provider' : 'of those providers'}, and a pair of them can race live in step 3.`
    : 'Live races are paid with your own API keys. Add a key for any of the four providers below; one is enough to race two of its models.';
}

// Keys in, or out: everything that depends on them is drawn again.
async function keysChanged() {
  keyMode = myKeys.size > 0;
  wantsRunner = keyMode || signInOutcome === 'signed' || Boolean(stored.get());
  runnerPromise = null; // look the runner up again: contacted now that the visitor asked, not before
  sessionPromise = null;
  smallPrint();
  $('keys-summary').textContent = keysSummary();
  $('keys-open').textContent = keyMode ? 'Change keys' : 'Add your API keys';
  $('keys-forget').hidden = !keyMode;
  // step 2 is narrowed (or widened) at once, from the record alone, before the box for the rest shows: the
  // runner's list of models, asked for next, only adds the keyed models that have no record yet
  if (!keyMode) liveModels = signInOutcome === 'signed' ? liveModels : null;
  if (state.task) drawFirst();
  if (state.a) drawSecond();
  $('all-models-row').hidden = !keyMode;
  await keyedModels();
  if (!$('step-verdict').hidden && shown.v) drawLive(shown.v);
}

// Whether a runner's answer to /options says it plays no race with a visitor's key. An answer that is not a runner's
// (an error page, a proxy's words) says nothing either way.
const takesNoKeys = (options) => Boolean(options && Array.isArray(options.tasks)) && !options.own_keys;

// The published runner takes no visitors' keys, whatever this page was published with: the box goes, the keys are
// cleared from the tab and from memory, and what the page offers is drawn again without them. A visitor who had
// keys in is told so at the top.
let keysRefused = false;
function takeKeysAway() {
  const had = myKeys.size > 0;
  keysRefused = true;
  myKeys.clear();
  const cleared = keyStore.set({}); // said only where it worked
  keyMode = false;
  keysOffered = false;
  wantsRunner = signInOutcome === 'signed' || Boolean(stored.get());
  if (signInOutcome !== 'signed') liveModels = null;
  closeKeys();
  $('keys').hidden = true;
  $('all-models-row').hidden = true;
  smallPrint();
  if (state.flows) drawFlowIntro();
  if (state.task) drawFirst();
  if (state.a) drawSecond();
  if (!had) return cleared;
  const banner = $('live-banner');
  banner.textContent = cleared ? `${KEYS_ARE_OFF} The keys kept in this tab are cleared.` : KEYS_ARE_OFF;
  banner.classList.add('refused');
  banner.hidden = false;
  return cleared;
}

// Asked again right before a race with keys in it, however long this tab has been open: does the runner still take
// them? null: it did not answer, or not as a runner does.
async function stillTakesKeys(base) {
  try {
    const response = await fetch(`${base}/options`, { cache: 'no-store' });
    const options = await response.json();
    return response.ok && Array.isArray(options.tasks) ? !takesNoKeys(options) : null;
  } catch {
    return null;
  }
}

// Opens the key box (from the top of the page, or from step 3) with the keys already in, ready to type.
function openKeys(focus = true) {
  const form = $('keys-form');
  for (const [id] of KEY_PROVIDERS) $(`key-${id}`).value = myKeys.get(id) || '';
  $('keys-note').textContent = '';
  form.hidden = false;
  $('keys-open').setAttribute('aria-expanded', 'true');
  if (focus) {
    $('keys').scrollIntoView({ behavior: 'smooth', block: 'start' });
    const first = KEY_PROVIDERS.find(([id]) => !myKeys.get(id)) || KEY_PROVIDERS[0];
    $(`key-${first[0]}`).focus({ preventScroll: true });
  }
}
function closeKeys() {
  $('keys-form').hidden = true;
  $('keys-open').setAttribute('aria-expanded', 'false');
  for (const [id] of KEY_PROVIDERS) $(`key-${id}`).value = ''; // nothing typed stays in a field once the box is shut
}

// The box is offered where the page was published with a runner that takes visitors' keys (`own_keys` in
// data/live.json), and not on a page pointed at a runner of the visitor's own (that one pays with the key it
// holds). Keys kept from earlier in this tab are put back, so a reload does not ask for them again. On a page
// published without the box, keys left in the tab from when it had one are cleared as the page loads: nothing here
// uses them any more, and the box with "Forget my keys" is not there to clear them.
async function setUpKeys() {
  const base = await runnerAddress();
  const offered = Boolean((await published()).own_keys) && !keysRefused;
  keysOffered = offered && !askedRunner && Boolean(base);
  if (!offered) {
    myKeys.clear();
    keyStore.set({});
  }
  if (!keysOffered) return;
  $('keys').hidden = false;
  $('keys-host').textContent = new URL(base).host;
  $('keys-open').addEventListener('click', () => ($('keys-form').hidden ? openKeys() : closeKeys()));
  $('keys-cancel').addEventListener('click', closeKeys);
  $('keys-forget').addEventListener('click', async () => {
    myKeys.clear();
    keyStore.set({});
    closeKeys();
    await keysChanged();
    $('keys-summary').textContent = `Your keys are forgotten: they are gone from this tab. ${keysSummary()}`;
  });
  $('keys-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const typed = Object.fromEntries(KEY_PROVIDERS.map(([id]) => [id, $(`key-${id}`).value.trim()]).filter(([, key]) => key));
    if (!Object.keys(typed).length) {
      $('keys-note').textContent = 'Add at least one key to race. Any of the four will do: two models of that provider can then race.';
      $(`key-${KEY_PROVIDERS[0][0]}`).focus();
      return;
    }
    myKeys.clear();
    for (const [id, key] of Object.entries(typed)) myKeys.set(id, key);
    keyStore.set(typed);
    closeKeys();
    await keysChanged();
  });
  $('all-models').addEventListener('change', () => {
    if (state.task) drawFirst();
    if (state.a) drawSecond();
  });
  for (const [id, key] of Object.entries(keyStore.get())) myKeys.set(id, key);
  await keysChanged();
}

const providerName = (id) => ({ openrouter: 'OpenRouter', anthropic: 'Anthropic', openai: 'OpenAI', google: 'Google' })[id] || id;

// The live panel under the arena: what the record expects, then a fresh scenario raced now, then how it compares.
async function drawLive(v) {
  const box = $('live');
  if (!box) return;
  const runner = await findRunner();
  if ($('live') !== box) return; // the verdict was redrawn while we looked
  const title = el('h4', null, 'Race them live on a fresh scenario');
  // No race can be started from this page as it stands: say where one can. A live race calls paid model APIs, so
  // it is paid with the visitor's own key: here, where the runner takes one (the key box at the top), or on their
  // own machine, which the heading then says too.
  const closed = (canKey = false) => {
    if (!canKey) title.textContent = 'How a live race works on your own machine';
    return el(
      'p',
      { class: 'note', id: 'live-soon' },
      canKey
        ? 'A live race calls paid model APIs, so it is paid for with your own API key. Here, the hosted runner plays it with the keys you add in the key box at the top of the page (the button below opens it). Or on your own machine, where the key goes only to its own provider, unless your computer is set to use another address: two commands, in the README under '
        : 'A live race calls paid model APIs, so it runs on your own machine with your own API key: two commands, in the README under ',
      el('a', { href: OWN_KEY_README, target: '_blank', rel: 'noopener' }, '“Race two models live, with your own API key”'),
      `. ${PROVIDER_RULES} Every scenario above is a real recorded race you can replay.`,
    );
  };
  // Where the runner takes a visitor's own key, that is offered beside it: one button, which opens the key box at
  // the top of the page. Nothing is sent anywhere until keys are added there.
  const ownKeyOffer = () =>
    el(
      'p',
      { class: 'note', id: 'live-own-key' },
      el('button', { type: 'button', id: 'live-own-key-go', class: 'small', onclick: () => openKeys() }, 'Add my own API keys'),
      ' Your keys pay, race by race. This page keeps them in this tab, and sends the ones a race needs to the race runner. What happens to them is said in full beside the fields.',
    );
  if (!runner) {
    box.replaceChildren(title, closed(keysOffered), ...(keysOffered ? [ownKeyOffer()] : [])); // a null here is printed as a word
    return;
  }
  if (!runner.options) {
    box.replaceChildren(title, el('p', { class: 'note' }, `The race runner at ${runner.base} is not answering. Recorded races still play.`));
    return;
  }
  let session = await signIn(runner);
  if ($('live') !== box) return;
  const ownOffer = runner.options.own_keys || null; // what the runner offers for a race with the visitor's key
  const byKey = !session && keyMode && Boolean(ownOffer);
  if (!session && !byKey) {
    // no keys in and no invitation: nothing to type here, and one button where the runner takes a visitor's own key
    box.replaceChildren(title, closed(Boolean(ownOffer) && keysOffered), ...(ownOffer && keysOffered ? [ownKeyOffer()] : []));
    return;
  }
  if (byKey) session = { token: null, races_left: null };
  const offered = runnerTask(runner.options, v.task);
  const task = offered ? offered.id : spec_task(v.task);
  const models = byKey ? ownOffer.models : runner.options.models;
  const keyed = byKey ? models.filter(hasKey) : models;
  if (byKey && !(liveModels && keyed.length === liveModels.size && keyed.every((m) => liveModels.has(m)))) {
    // the cards in step 2 can now say which models the visitor's keys can race
    liveModels = new Set(keyed);
    await loadRaced();
    if (state.task) drawFirst();
    if (state.a) drawSecond();
  }
  if (!offered || models.length < 2) {
    box.replaceChildren(
      title,
      el('p', { class: 'note' }, !offered ? 'This runner does not offer this task.' : byKey ? 'This runner has no models on offer for a race with your own key just now. Recorded races still play.' : 'The live budgets are used up for now. Recorded races still play.'),
    );
    return;
  }
  // The live race is between the two models chosen in step 2: the page has one place to choose a pair, and every
  // part of it is about that pair. If one of them is not on the live list, there is no race to offer, and the
  // panel says which models can be raced.
  const [a, b] = [v.a, v.b];
  const missing = [a, b].filter((m) => !models.includes(m));
  if (missing.length) {
    box.replaceChildren(
      title,
      el(
        'p',
        { class: 'note', id: 'live-absent' },
        `${missing.map(shortName).join(' and ')} ${missing.length === 1 ? 'is' : 'are'} not on the ${byKey ? 'list this runner offers for a race with your own key' : 'live list'}, so this pair cannot be raced live. `,
        'To race live, pick two models marked "can race live" in step 2: ',
        (byKey && keyed.length ? keyed : models).map(shortName).join(', '),
        '.',
      ),
    );
    return;
  }
  // With the visitor's own keys: each model is paid with its own provider's key, so a pair needs a key for each of
  // its providers. One not in yet is named, with the button that opens the key box.
  const lacking = byKey ? [...new Set([a, b].map(providerOf))].filter((name) => !myKeys.get(name)) : [];
  if (lacking.length) {
    box.replaceChildren(
      title,
      el(
        'p',
        { class: 'note', id: 'live-needs-key' },
        `This pair needs your ${lacking.map(providerName).join(' and ')} API key${lacking.length === 1 ? '' : 's'} too: each model is paid with its own provider's key. `,
        el('button', { type: 'button', id: 'live-add-key', class: 'small', onclick: () => openKeys() }, `Add the ${lacking.map(providerName).join(' and ')} key${lacking.length === 1 ? '' : 's'}`),
        keyed.length >= 2 ? ` Or pick two models marked "can race live" in step 2: ${keyed.map(shortName).join(', ')}.` : '',
      ),
    );
    return;
  }
  const level = el('select', { id: 'live-level', 'aria-label': 'Difficulty' }, offered.levels.map((x) => el('option', { value: x, selected: x === 'standard' }, `${x} difficulty`)));
  const profile = el('select', { id: 'live-profile', 'aria-label': 'What matters most' }, runner.options.profiles.map((x) => el('option', { value: x, selected: x === 'budget' }, `${x} scoring`)));
  const go = el('button', { type: 'button', id: 'live-go' }, 'Race them live');
  const pick = (label, select) => el('label', { class: 'pick' }, el('span', null, label), select);
  // Batches, where the runner offers them: the same test many times in one go, by the pair or by one of the two
  // on both lanes. The bigger sizes are shown as what is coming, never as something to press.
  // the budget per attempt this pair is raced under, and so the cap of one race
  const played = conditionsFor(runner.options, v);
  const sizes = byKey ? [] : runner.options.batches || []; // with the visitor's own key a race is one scenario
  const runsPick = el(
    'select',
    { id: 'live-runs', 'aria-label': 'How many scenarios' },
    el('option', { value: 1, selected: true }, '1 scenario: watch every step'),
    sizes.map((x) => el('option', { value: x.runs }, `${x.runs} scenarios in one batch (cap $${fixed(x.cap_usd, 2)})`)),
    el('option', { disabled: true }, '100 scenarios: coming soon'),
    el('option', { disabled: true }, '10,000 scenarios: enterprise, with your own keys'),
  );
  const whoPick = el(
    'select',
    { id: 'live-who', 'aria-label': 'Who plays' },
    el('option', { value: 'pair', selected: true }, `${shortName(v.a)} vs ${shortName(v.b)}`),
    el('option', { value: 'a' }, `${shortName(v.a)} on both lanes: how steady is it?`),
    el('option', { value: 'b' }, `${shortName(v.b)} on both lanes: how steady is it?`),
  );
  const batchBox = el('div', { id: 'live-batch' });
  // With the visitor's own keys: the providers the two models need, whose keys (from the key box at the top) go
  // with the race, and what happens to them.
  const needed = byKey ? [...new Set([a, b].map(providerOf))] : [];
  const keyBox = byKey
    ? el(
        'div',
        { class: 'live-keys', id: 'live-keys' },
        el(
          'p',
          { class: 'note' },
          el('strong', null, `Your own ${needed.map(providerName).join(' and ')} API key${needed.length === 1 ? '' : 's'} pay${needed.length === 1 ? 's' : ''} for this race.`),
          ` ${needed.length === 1 ? 'It goes' : 'They go'} to the race runner (${new URL(runner.base).host}) with the race and nowhere else. The runner checks ${needed.length === 1 ? 'it' : 'each'} with ${needed.map(providerName).join(' and ')}, uses ${needed.length === 1 ? 'it' : 'them'} for this one race and drops ${needed.length === 1 ? 'it' : 'them'}: it does not store or log ${needed.length === 1 ? 'it, and it is' : 'them, and they are'} not in the record. This page keeps your keys in this tab, and a reload keeps them. Closing the tab normally clears them, and “Forget my keys” clears them in this tab. A restored or duplicated tab can still hold a copy. If you can, use keys with a small spending limit, and delete them afterwards. Rather not paste a key into a web page? The same race runs on your own machine: `,
          el('a', { href: OWN_KEY_README, target: '_blank', rel: 'noopener' }, 'two commands, in the README'),
          `. ${PROVIDER_RULES} `,
          el('button', { type: 'button', id: 'live-edit-keys', class: 'quiet small', onclick: () => openKeys() }, 'Change keys'),
        ),
      )
    : null;
  // What the record already says about each of the two on this task, whoever they played: how often it passed and
  // what an attempt cost. A model far below the pass rate the task needs is flagged before any money is spent,
  // and the same figures give the expected cost of the run about to start.
  const expect = el('p', { class: 'note', id: 'live-expect' });
  const ownVersion = v.version !== 'all versions' ? v.version : await ledger.currentVersion(v.task);
  let ownRows = await ask(OWN_RECORD, { version: ownVersion, a: v.a, b: v.b });
  const ownOf = (m) => ownRows.find((x) => x.model === m);
  const showExpect = () => {
    const runs = Number(runsPick.value);
    const [ma, mb] = whoPick.value === 'a' ? [v.a, v.a] : whoPick.value === 'b' ? [v.b, v.b] : [v.a, v.b];
    const parts = [...new Set([ma, mb])].map((m) => {
      const o = ownOf(m);
      if (!o) return el('span', null, `${shortName(m)} has no record on this task, so there is nothing to go on yet. `);
      // the result is what fitness asks for; the test's own pass (result and process) is what a batch's early stop counts
      const rate = o.right / o.attempts;
      const weak = o.attempts >= 5 && rate < rules.good_enough;
      const stopAt = runner.options.batch_pass_rate;
      const stops = !weak && runs > 1 && stopAt && o.attempts >= 5 && o.passed / o.attempts < stopAt;
      return el(
        'span',
        weak ? { class: 'expect-weak' } : null,
        `${shortName(m)} got the right result in ${o.right} of ${o.attempts} recorded attempts on this task (${percent(rate)}) and ran it clean in ${o.passed}, at about $${fixed(o.cost_per_attempt, 4)} an attempt`,
        weak
          ? `: well short of the ${percent(rules.good_enough)} this page asks of a model, so expect wrong results in most scenarios. `
          : stops
            ? `. The early stop counts clean runs (the right result and every step the test asks for), so with it on, this batch is likely to end before its last scenario. `
            : '. ',
      );
    });
    const known = [ma, mb].map(ownOf);
    const cost = known.every(Boolean) ? known.reduce((sum, o) => sum + o.cost_per_attempt * runs, 0) : null;
    const cap = runs > 1 ? (sizes.find((x) => x.runs === runs) || {}).cap_usd : played.cap_usd_per_race;
    expect.replaceChildren(
      el('strong', null, 'Before you run: '),
      ...parts,
      cost === null ? (cap ? `There is no record to estimate the cost from. The cap is $${fixed(cap, 2)}, by our own count.` : '') : `At those rates this run should cost about $${fixed(cost, 2)}`,
      cost !== null && cap ? ` (cap $${fixed(cap, 2)}, by our own count${cost > cap * 0.8 ? ': close to the cap, so some scenarios may not be played' : ''}).` : cost !== null ? '.' : '',
    );
  };
  const filed = el('div', { id: 'live-batches', class: 'live-history', hidden: true });
  // What pressing the button will run, in words, right beside it: two dropdowns side by side are easy to mix up,
  // and one model on both lanes is a different thing from the match a visitor usually means to run.
  const what = el('p', { class: 'live-what', id: 'live-what' });
  const relabel = () => {
    // one model against itself needs a batch: one run cannot show steadiness
    if (whoPick.value !== 'pair' && Number(runsPick.value) === 1 && sizes.length) runsPick.value = String(sizes[0].runs);
    const runs = Number(runsPick.value);
    const alone = whoPick.value === 'pair' ? null : whoPick.value === 'a' ? v.a : v.b;
    go.textContent = runs > 1 ? `Run the batch of ${runs}${alone ? `: ${shortName(alone)} against itself` : ''}` : 'Race them live';
    what.replaceChildren(
      'This will run: ',
      el('strong', null, `${runs === 1 ? '1 new scenario' : `${runs} new scenarios`}, ${alone ? `${shortName(alone)} on both lanes` : `${shortName(v.a)} against ${shortName(v.b)}`}`),
      alone ? '. That is a steadiness check of one model, not a match between the two: nothing in it counts as a win.' : '.',
    );
    what.classList.toggle('alone', Boolean(alone));
    showExpect();
  };
  relabel();
  runsPick.addEventListener('change', () => {
    if (Number(runsPick.value) === 1) whoPick.value = 'pair';
    relabel();
  });
  whoPick.addEventListener('change', relabel);
  // Early stop, where the runner has it: a batch ends once a model can no longer pass the share asked of it.
  const passRate = runner.options.batch_pass_rate;
  const earlyBox = el('input', { type: 'checkbox', id: 'live-early', checked: true });
  const early = el('label', { class: 'check', id: 'live-early-label', hidden: true }, earlyBox, ` Stop the batch early once a model can no longer pass ${percent(passRate || 0)} of its scenarios (saves the rest of the money)`);
  const showEarly = () => (early.hidden = !passRate || Number(runsPick.value) === 1);
  runsPick.addEventListener('change', showEarly);
  whoPick.addEventListener('change', showEarly);
  const prior = el('p', { class: 'note', id: 'live-prior' });
  const money = el('p', { class: 'note small', id: 'live-budget' });
  const stage = el('div', { id: 'live-stage' });
  const say = el('p', { class: 'finish', id: 'live-result', role: 'status', 'aria-live': 'polite' });

  // The runner plays one race at a time, for everyone. It says when it is busy (/health), whether with a race
  // this visitor started a moment ago under another choice of models, or with someone else's. The button is then
  // off and says why, right beside it, and comes back by itself: the runner is asked again every few seconds.
  const busyNote = el('p', { class: 'live-banner refused', id: 'live-busy', role: 'status', 'aria-live': 'polite', hidden: true });
  let running = false; // a race or batch this panel started is being played
  let runnerBusy = false;
  let asking = 0; // the next time the runner is asked, while it is busy
  const ready = () => {
    go.disabled = running || runnerBusy || needed.some((name) => !myKeys.get(name));
    busyNote.hidden = running || !runnerBusy;
  };
  ready();
  const watchRunner = async (refused = false) => {
    if (!document.body.contains(go) || running) return;
    let busy = refused;
    if (!refused) {
      try {
        const health = await fetch(`${runner.base}/health`).then((x) => x.json());
        // A runner that names a lane for races with the visitor's own key (`own`) never holds one up for its own
        // race: such a race starts beside it, or waits its turn in that lane's line and is told its place.
        busy = byKey && health.own ? false : Boolean(health.busy);
      } catch {
        busy = false; // a runner that cannot say is not held against the visitor: the race itself will answer
      }
    }
    if (!document.body.contains(go) || running) return;
    runnerBusy = busy;
    if (busy) {
      busyNote.textContent = refused
        ? 'That did not start: the runner is busy with another race, and it plays one at a time. Nothing was spent. This button comes back by itself when the runner is free, usually within a minute or two.'
        : 'The runner is busy with another race right now (it plays one at a time; it may be one you started a moment ago). This button comes back by itself when it is free, usually within a minute or two.';
      clearTimeout(asking);
      asking = setTimeout(() => watchRunner(), 4000);
    }
    ready();
  };
  // a refusal for being busy: take the empty lanes away again, so nothing on screen looks like a race under way
  const refusedBusy = (error) => {
    if (!/busy/i.test(error.message)) return false;
    stage.replaceChildren();
    say.textContent = '';
    running = false;
    watchRunner(true);
    follow(busyNote, 'center');
    return true;
  };

  // what is left to spend, by provider, and how many races this sign-in has left
  const showBudget = (options, signedIn) => {
    const parts = (options.budgets || []).map((b) => `${providerName(b.provider)} $${fixed(b.left_usd, 2)} of $${fixed(b.limit_usd, 2)}`);
    const out = (options.models_out || []).map(shortName);
    const unpriced = (options.models_unpriced || []).map(shortName);
    // Where the runner holds more than one budget per attempt, which one this pair is raced under, and why.
    const budget =
      played.id && played.attempt_usd
        ? `Each model has $${fixed(played.attempt_usd, 2)} for its attempt: ${played.why === 'record' ? 'the budget these two were recorded under, so the race can join their record' : 'the smallest budget both can finish within'}. `
        : '';
    if (byKey) {
      // none of the runner's budgets is touched: what bounds the race is its cap, and how many one visitor may start
      const mine = options.own_keys || ownOffer;
      money.replaceChildren(`${budget}One race has a $${fixed(played.cap_usd_per_race ?? mine.cap_usd_per_race, 2)} cap, by our own count, paid from your own key and from no budget of this runner. It can go past that, and your provider may charge more than we count. This runner starts ${mine.per_hour} such races an hour for one visitor.`);
      return;
    }
    // what the runner may spend: its cap on one race, and what is left of its limit on everything, where it has one.
    // On a runner of the visitor's own their key pays, so the page says a race can go past its cap, as it does above.
    const raceCap = played.cap_usd_per_race ?? options.cap_usd_per_race;
    const cap = raceCap ? `${budget}One race has a $${fixed(raceCap, 2)} cap, by our own count. ${ownRunner ? 'It can go past that, and your provider may charge more than we count. ' : ''}` : '';
    const total = options.total ? `This runner has $${fixed(options.total.left_usd, 2)} left of its $${fixed(options.total.limit_usd, 2)} cap, by our own count. ` : '';
    money.replaceChildren(
      cap,
      total,
      parts.length ? `Live budget left, by provider: ${parts.join(' · ')}.` : '',
      allowanceText(signedIn),
      out.length ? ` Not on offer now (their provider's budget is used up): ${out.join(', ')}.` : '',
      unpriced.length ? ` Not on offer just now (their price list could not be read; the runner asks again every two minutes): ${unpriced.join(', ')}.` : '',
    );
  };
  showBudget(runner.options, session);

  // The live races on file for the two models chosen that the record does not hold yet: each one written up (who
  // passed, what each got wrong), and together a first draft of how the pair compares, shown beside the record.
  // The runner lists every signed-in visitor's races; a race just run here is added from its own sealed record,
  // so the write-up does not wait on the list. Where a live record is published a race joins the record as it
  // ends, and is then a scenario of the verdict above like any other, not a line here.
  const history = el('div', { id: 'live-history', class: 'live-history', hidden: true });
  let liveRaces = [];
  let liveBatches = [];
  // the runs the record already holds: a live race that has been imported is recorded evidence now
  const inRecord = new Set((await ask('MATCH (r:Run) RETURN r.run_id AS run', {})).map((x) => x.run));
  const joined = el('p', { class: 'note', id: 'live-joined', hidden: true });
  const mine = new Map(); // run_id -> the facts of a race run in this visit
  const loadRaces = async () => {
    try {
      const response = await fetch(`${runner.base}/races`);
      const listed = response.ok ? await response.json() : {};
      liveRaces = listed.races || [];
      liveBatches = listed.batches || [];
    } catch {
      liveRaces = [];
      liveBatches = [];
    }
  };
  // the batches on file for this task that are about these two models: the pair, or either against itself
  const showBatches = () => {
    const [a, b] = [v.a, v.b];
    const about = liveBatches.filter((x) => x.task === task && [x.a, x.b].every((m) => m === a || m === b) && !inRecord.has(x.run_id));
    filed.hidden = !about.length;
    if (about.length) filed.replaceChildren(el('h5', null, 'Live batches on file for these models on this task'), el('ul', { class: 'batch-list' }, [...about].reverse().map(batchLine)));
  };
  const showTally = async (a, b, r) => {
    const filedHere = liveRaces.filter((x) => x.task === task && ((x.a === a && x.b === b) || (x.a === b && x.b === a)));
    const listed = filedHere.filter((x) => !inRecord.has(x.run_id));
    const absorbed = filedHere.length - listed.length;
    joined.hidden = !absorbed;
    joined.textContent = absorbed ? `${plural(absorbed, 'live race')} between these two ${absorbed === 1 ? 'is' : 'are'} part of the record now: read by the verdict above like any other match, and replayable there.` : '';
    const between = [...listed.map((x) => (x.a_details ? x : mine.get(x.run_id) || x)), ...[...mine.values()].filter((x) => !inRecord.has(x.run_id) && !listed.some((y) => y.run_id === x.run_id))];
    history.hidden = !between.length;
    if (!between.length) return;
    history.replaceChildren(...liveHistory(between, a, b, r));
    const note = $('band-live');
    if (note) {
      note.hidden = false;
      note.textContent = `Live, they have now met ${between.length === 1 ? 'once' : `${between.length} times`}: the first draft of their history is below. It is not a verdict yet.`;
    }
    // they join the graph as live results, so the picture shows them too
    for (const x of between) await ask(ADD_LIVE, { run: x.run_id, winner: x.winner, seal: x.seal, at: Number(String(x.run_id).replace(/\D/g, '').slice(0, 14)), version: r.version, a: x.a, b: x.b });
    await drawPairGraph(r);
  };
  await loadRaces();
  showBatches();

  // what the record says about this pair: it may favour one, lean, name no favourite, or not exist at all
  let r = v;
  const showPrior = () => {
    prior.textContent =
      (r.verdict === 'no data'
        ? `${shortName(a)} and ${shortName(b)} have never met on this task in the record. This race would be the first evidence, and one race is not a verdict.`
        : r.verdict === 'better'
          ? `On this tested workflow the record favours ${shortName(r.better)}: it won ${r.wins[r.better]} of their ${r.pairs} scenarios.`
          : r.verdict === 'leaning'
            ? `On this tested workflow the record leans to ${shortName(r.better)} (${splitOf(r)}), not settled: ${leanChance(r.p_value)}.`
            : `On this tested workflow the record names no favourite between them (${r.wins[a]} to ${r.wins[b]} over ${plural(r.pairs, 'scenario')}).`) +
      ' Now put that to the test: one new scenario, generated this minute, never seen by either model.';
  };
  showPrior();
  await showTally(a, b, r);

  // A run that has just ended joins the record at once where a live record is published: the verdict above is
  // read again from the graph, with this panel left as it is, and `note` says what became of the run. With no
  // live record, or one that has not taken the run in, it says the run joins with the next import, as before.
  const LATER = 'It is not in the verdict yet: live runs join the record at the next import.';
  const join = async (run, note, alone = null, ring = false) => {
    const later = alone ? `It joins the record at the next import: counted in ${shortName(alone)}'s own fitness for the task and shown under "Consistency", never head-to-head.` : LATER;
    if (!(await recordAddress())) return void (note.textContent = later);
    note.textContent = 'Joining the record…';
    try {
      if (!(await joinRecord(run))) return void (note.textContent = `The live record has not taken it in yet. ${later}`);
      inRecord.add(run);
      // the visitor may have moved on to another pair while this was asked: then there is nothing here to redraw
      const judged = document.body.contains(box) ? await showVerdict(false, box, ring ? run : null) : null;
      if (judged) {
        r = judged;
        showPrior();
        ownRows = await ask(OWN_RECORD, { version: ownVersion, a: v.a, b: v.b });
        showExpect();
      }
      const counted = judged && (judged.evidence || []).some((e) => e.run === run);
      const left = mine.get(run) && notJudged(mine.get(run));
      note.textContent = left
        ? 'It is on file in the record, as a scenario that could not be judged: it counts for nothing, for or against either model.'
        : alone
        ? `It is in the record now, as a steadiness check of ${shortName(alone)}: its attempts count in that model's own fitness above, and never as a match.`
        : counted
          ? 'It is in the record now, and the verdict above counts it: read again from the graph a moment ago.'
          : 'It is in the record now. The verdict above leaves it out of the head to head, because it was played under other conditions than the verdict; the note there says which.';
      recordArrived({ added: [] }); // the line at the top counts it too
    } catch {
      note.textContent = later; // whatever went wrong here, the run is sealed and filed: it joins with the import
    }
  };

  // A batch: every attempt is shown as it ends, then the result of the whole batch.
  const runBatch = async (runs) => {
    const [ma, mb] = whoPick.value === 'a' ? [a, a] : whoPick.value === 'b' ? [b, b] : [a, b];
    running = true;
    ready();
    say.textContent = '';
    box.querySelector('#live-outcome')?.remove();
    const lanes = batchLanes(ma, mb, runs);
    const clock = el('strong', null, '0 s');
    const began = Date.now();
    const ticking = setInterval(() => (clock.textContent = `${Math.round((Date.now() - began) / 1000)} s`), 1000);
    stage.replaceChildren(
      el('p', { class: 'note' }, `${runs} new worlds, each handed to both lanes, several at a time. A square counts the steps of its scenario while it is played, then shows how it ended. This takes a few minutes. `, clock),
      lanes.A.node,
      lanes.B.node,
      batchLegend(ma === mb),
    );
    batchBox.replaceChildren();
    follow(stage, 'center');
    // a scenario one lane passed and the other did not is decided there and then; the rest wait for the judging
    const ended = { A: new Map(), B: new Map() };
    const clear = (attempt) => {
      const [x, y] = [ended.A.get(attempt), ended.B.get(attempt)];
      if (ma === mb || !x || !y || x === 'skip' || y === 'skip' || (x === 'pass') === (y === 'pass')) return;
      lanes.A.mark(attempt, x === 'pass' ? 'won' : 'lost');
      lanes.B.mark(attempt, y === 'pass' ? 'won' : 'lost');
    };
    try {
      const response = await fetch(`${runner.base}/race`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ task, a: ma, b: mb, runs, difficulty: level.value, profile: profile.value, early_stop: earlyBox.checked, token: session.token || '' }),
      });
      if (!response.ok) throw new Error((await response.json()).error || `HTTP ${response.status}`);
      let batch = null;
      let failed = null;
      await readEvents(response, (kind, e) => {
        if (kind === 'step') lanes[e.side].step(e);
        else if (kind === 'attempt_end') {
          ended[e.side].set(e.attempt || 1, lanes[e.side].end(e));
          clear(e.attempt || 1);
        } else if (kind === 'batch') batch = e.batch;
        else if (kind === 'failed') failed = e.error;
      });
      if (failed || !batch) throw new Error(failed || 'the batch ended without a result');
      // every scenario as the runner judged it: the lane that won it is ringed
      if (!batch.same_model) {
        (batch.scenarios || []).forEach((x, i) => {
          if (x.winner !== 'A' && x.winner !== 'B' && x.winner !== 'tie') return;
          lanes.A.mark(i + 1, x.winner === 'tie' ? 'level' : x.winner === 'A' ? 'won' : 'lost');
          lanes.B.mark(i + 1, x.winner === 'tie' ? 'level' : x.winner === 'B' ? 'won' : 'lost');
        });
        lanes.A.tally(batch.a_wins);
        lanes.B.tally(batch.b_wins);
      }
      const right = { a: lanes.A.right(), b: lanes.B.right() };
      let text = batchReport(batch, offered.name || task, right);
      window.ledgerDemo.lastLiveReport = text;
      unsavedLive = true;
      batchBox.replaceChildren(batchBand(batch), ...batchTable(batch, right));
      // no file of the batch here: the way to one is a free account (owner, 2026-12-13)
      batchBox.append(accountLine('account-batch'));
      follow(batchBox.firstElementChild, 'nearest');
      const became = el('p', { class: 'note', id: 'batch-joined', role: 'status', 'aria-live': 'polite' });
      batchBox.append(became);
      await join(batch.run_id, became, ma === mb ? ma : null);
      // once the batch is in the graph, say what went wrong in each scenario that did not come out right, here
      // and in the report (while it is not, the table above still names each fault and its count)
      const went = await wentWrongIn(batch.run_id);
      const wrongBox = wentWrongBox(went, batch);
      if (wrongBox && document.body.contains(became)) {
        became.before(wrongBox);
        text = batchReport(batch, offered.name || task, right, went);
        window.ledgerDemo.lastLiveReport = text;
      }
    } catch (error) {
      if (!refusedBusy(error)) say.textContent = `The batch did not run: ${error.message}`;
    } finally {
      clearInterval(ticking);
      lanes.A.finish();
      lanes.B.finish();
      running = false;
      ready();
      if (ma === mb && whoPick.value !== 'pair') {
        // one model on both lanes is chosen for one run at a time: the next press is the match again
        whoPick.value = 'pair';
        relabel();
      }
      if (!runnerBusy) watchRunner(); // the runner may still be filing the result: ask before offering the button again
      try {
        const [options, renewed] = await Promise.all([fetch(`${runner.base}/options`).then((x) => x.json()), signIn(runner, true)]);
        showBudget(options, renewed);
        await loadRaces();
        showBatches();
      } catch {
        /* the next run will say what is wrong */
      }
    }
  };

  go.addEventListener('click', async () => {
    if (Number(runsPick.value) > 1) return runBatch(Number(runsPick.value));
    batchBox.replaceChildren();
    const before = r; // the record as it stood before this race: what each model usually does
    running = true;
    ready();
    say.textContent = '';
    if (byKey) {
      // no key leaves this page unless the runner says, now, that it takes them
      const takes = await stillTakesKeys(runner.base);
      if (takes === false) {
        const cleared = takeKeysAway();
        box.replaceChildren(
          title,
          el('p', { class: 'finish', id: 'live-keys-off', role: 'status' }, `${KEYS_ARE_OFF} This race did not start: no key was sent for it${cleared ? ', nothing was spent, and the keys kept in this tab are cleared' : ' and nothing was spent'}.`),
          closed(),
        );
        return;
      }
      running = false;
      ready();
      if (!document.body.contains(go) || go.disabled) return; // the keys or the pair changed meanwhile
      if (takes === null) {
        stage.replaceChildren();
        say.textContent = 'The race runner is not answering, so this race did not start. No key was sent for it and nothing was spent.';
        return;
      }
      running = true;
      ready();
    }
    const lanes = { A: liveLane(a, 'a'), B: liveLane(b, 'b') };
    const starting = 'A new world is being generated and handed to both models. Nothing below is a replay.';
    const opening = el('p', { class: 'note', id: 'live-opening', role: 'status', 'aria-live': 'polite' }, starting);
    // with the visitor's own key, while every place in the runner's lane for such races is taken: the place in line
    const inLine = (e) => {
      const where = e.position === 1 ? 'You are next in line' : `You are number ${e.position} in line`;
      opening.textContent = `Every place for a race with your own key is taken just now (${e.places} run at once). ${where}: the race starts by itself, and nothing is spent while it waits. Keep this page open.`;
    };
    stage.replaceChildren(opening, laneLegend(), lanes.A.node, lanes.B.node);
    follow(stage, 'center');
    try {
      const response = await fetch(`${runner.base}/race`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        // with the visitor's own key the request carries the key of each provider needed, and no sign-in
        // and the conditions it is played under, where the runner holds more than one budget per attempt
        body: JSON.stringify({ task, a, b, difficulty: level.value, profile: profile.value, ...(played.id ? { track: played.id } : {}), ...(byKey ? { keys: Object.fromEntries(needed.map((name) => [name, myKeys.get(name)])) } : { token: session.token || '' }) }),
      });
      if (!response.ok) throw new Error((await response.json()).error || `HTTP ${response.status}`);
      let record = null;
      let failed = null;
      await readEvents(response, (kind, e) => {
        if (kind === 'queued') return inLine(e);
        if (opening.textContent !== starting) opening.textContent = starting; // its turn came: the race is under way
        if (kind === 'step') lanes[e.side].step(e);
        else if (kind === 'attempt_end') lanes[e.side].end(e);
        else if (kind === 'record') record = e.record;
        else if (kind === 'failed') failed = e.error;
      });
      if (failed || !record) throw new Error(failed || 'the race ended without a record');
      const winner = { A: a, B: b }[record.body.verdict.winner] || null;
      // A side that was never played, or was cut off by its provider or the cap, leaves nothing to judge: the
      // pair counts for nothing in the record, and it is said as that, never as a result.
      const facts = raceFacts(record, task, a, b);
      const unjudged = notJudged(facts);
      const versus = unjudged
        ? 'Live, this scenario could not be judged.'
        : !winner
        ? 'Live, this scenario had no winner.'
        : r.verdict === 'no data'
          ? `Live, ${shortName(winner)} took this scenario: the first these two have played on this task.`
          : !r.better
            ? `Live, ${shortName(winner)} took this scenario. The record had no favourite between them.`
            : winner === r.better
              ? `Live, ${shortName(winner)} took this scenario too: in line with the record.`
              : `Live, ${shortName(winner)} took this scenario: against the record. One upset does not overturn ${r.wins[r.better]} of ${r.pairs}, but it is now on file.`;
      const became = el('span', { id: 'live-became' }, LATER);
      say.replaceChildren(versus, ' ', el('span', { class: 'note' }, 'Sealed record ', el('code', null, record.body.run_id), ', seal ', el('code', null, record.sha256.slice(0, 12)), '. ', became));
      // What this race showed, said from what happened: a winner's box only when the winner did the job, and
      // beside each model's result how usual that is for it in the record as it stood before the race.
      const usual = (m) => (before.fit && before.fit[m]) || ownOf(m) || null;
      box.querySelector('#live-outcome')?.remove();
      say.before(unjudged ? notJudgedBox(facts, unjudged, Boolean(ownRunner)) : outcomeBox(facts, a, b, usual, `${offered.name || task}, ${level.value} difficulty, ${profile.value} scoring`));
      follow($('live-outcome'), 'nearest');
      const liveText = liveReport(record, a, b, task, r);
      window.ledgerDemo.lastLiveReport = liveText;
      unsavedLive = true;
      // no file of the race here: the way to one is a free account (owner, 2026-12-13)
      say.after(accountLine('account-live'));
      // written up below from its own sealed record; it joins the graph and the pair's live history there
      mine.set(facts.run_id, facts);
      await join(facts.run_id, became, null, true);
    } catch (error) {
      if (!refusedBusy(error)) {
        say.textContent = `The live race did not run: ${error.message}`;
        if (byKey) stage.replaceChildren(); // nothing was started: no empty lanes left as if a race were under way
      }
    } finally {
      running = false;
      ready();
      if (!runnerBusy) watchRunner(); // the runner may still be filing the result: ask before offering the button again
      // the budgets and this sign-in's races have moved: read them again
      try {
        const [options, renewed] = await Promise.all([fetch(`${runner.base}/options`).then((x) => x.json()), signIn(runner, true)]);
        showBudget(options, renewed);
        await loadRaces();
        await showTally(a, b, r);
      } catch {
        /* the next race will say what is wrong */
      }
    }
  });
  box.replaceChildren(
    title,
    el('p', { class: 'live-pair', id: 'live-pair' }, el('strong', null, shortName(a)), ' vs ', el('strong', null, shortName(b)), el('span', { class: 'note' }, ' · the two models chosen in step 2')),
    prior,
    keyBox,
    el('div', { class: 'race-controls' }, sizes.length ? [pick('Who plays', whoPick), pick('How many', runsPick)] : null, pick('Difficulty', level), pick('Scoring', profile), go),
    what,
    busyNote,
    early,
    expect,
    money,
    stage,
    say,
    batchBox,
    joined,
    history,
    filed,
  );
  watchRunner();
  return true; // there is a run box with a button in it
}
const spec_task = (test) => test.split('/').pop();
// The runner's task for a test: the one whose locked challenge is that test (two tests may share a last name, as
// gladiator/refund-queue and gladiator-bench/refund-queue do); a runner that does not say names it by that name.
function runnerTask(options, test) {
  const tasks = options.tasks || [];
  return tasks.find((t) => t.challenge && t.challenge.split('@')[0] === test) || tasks.find((t) => !t.challenge && t.id === spec_task(test)) || null;
}

// ---- a live batch: one test played many times in one go ----------------------------------------------------------
//
// A single race says which model did the job better this time. A batch says how steadily: the same test, a fresh
// world each time, played 10 or 25 times by the two models, or by one model on both lanes (a steadiness check of
// that model, and of the test: a model that cannot agree with itself is telling you the test is noisy).

// With f failures in n attempts, the highest failure rate that is still plausible (Wilson, 95%).
function failureCeiling(f, n) {
  if (!n) return 1;
  const z = 1.96;
  const p = f / n;
  return Math.min(1, (p + (z * z) / (2 * n) + z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / (1 + (z * z) / n));
}

// The faults of one side of a batch, by how many attempts each showed in.
function batchFaults(x, s) {
  const named = Object.entries(x[`${s}_faults`] || {})
    .filter(([counter]) => rules.fault_counters[counter])
    .map(([counter, k]) => [rules.fault_counters[counter], k]);
  for (const [ending, k] of Object.entries(x[`${s}_endings`] || {})) if (rules.ending_faults[ending]) named.push([rules.ending_faults[ending], k]);
  return named.sort((p, q) => q[1] - p[1]);
}

// Scenarios that one side or both did not play (the batch reached its spending cap, or a provider failed).
// They are left out of every count, and the result says so before anything else can mislead.
function batchUnplayed(x) {
  const missing = x.runs - x.pairs;
  if (!missing) return null;
  if (x.early_stop) {
    const e = x.early_stop;
    return `Stopped early: ${shortName(e.model)} did not run ${e.failed} of the ${e.runs} scenarios asked for clean, so it could no longer run ${percent(e.pass_rate)} of them clean. No further scenario was started, which saved the rest of the money. ${plural(x.pairs, 'scenario')} ${x.pairs === 1 ? 'was' : 'were'} played by both lanes, and every count here is over those.`;
  }
  const who = [x.a_not_run ? `${shortName(x.a)}${x.same_model ? ' (lane 1)' : ''} did not play ${x.a_not_run}` : '', x.b_not_run ? `${shortName(x.b)}${x.same_model ? ' (lane 2)' : ''} did not play ${x.b_not_run}` : ''].filter(Boolean).join('; ');
  return `Only ${x.pairs} of the ${x.runs} scenarios were played by both lanes: ${who}. The batch reached its spending cap, or a provider stopped answering. Those scenarios are left out of every count here.`;
}

function batchSettings(x) {
  return `${plural(x.pairs, 'fresh scenario')}${x.pairs < x.runs ? ` (of ${x.runs} asked for)` : ''}, ${x.difficulty} difficulty, ${x.profile} scoring`;
}

// The headline of a batch: a winner for two models, a share of clean runs for one model against itself.
function batchBand(x) {
  const unplayed = batchUnplayed(x);
  const warn = unplayed ? el('p', { class: 'band-warn', id: 'batch-unplayed' }, unplayed) : null;
  if (x.same_model) {
    const attempts = x.a_attempts + x.b_attempts;
    const passed = x.a_passed + x.b_passed;
    const ceiling = failureCeiling(attempts - passed, attempts);
    return el(
      'div',
      { class: `band ${attempts && passed === attempts ? 'win' : 'even'}`, id: 'batch-band' },
      el('p', { class: 'band-kind' }, 'Steadiness check'),
      el('p', { class: 'headline' }, attempts ? `${shortName(x.a)} ran ${passed} of ${attempts} attempts clean (${percent(passed / attempts)})` : `${shortName(x.a)} completed no attempts`),
      el('p', null, `One model on both lanes, in this test, with these settings: ${batchSettings(x)}. Given the same scenario twice, it ended the same way in ${x.same_result} of ${x.pairs}.`),
      warn,
      attempts ? el('p', { class: 'small' }, `What ${plural(attempts, 'attempt')} can show: its real failure rate on this test is unlikely to be above ${percent(ceiling)}. More runs narrow that.`) : null,
    );
  }
  const [wa, wb] = [x.a_wins, x.b_wins];
  if (wa === wb) {
    return el(
      'div',
      { class: 'band even', id: 'batch-band' },
      el('p', { class: 'band-kind' }, 'Result of this live batch'),
      el('p', { class: 'headline' }, `Level: ${wa} scenarios each`),
      el('p', { class: 'small' }, `${shortName(x.a)} and ${shortName(x.b)}, in this test, with these settings: ${batchSettings(x)}.${x.ties ? ` ${plural(x.ties, 'scenario')} had no winner.` : ''}`),
      warn,
    );
  }
  const [winner, loser, won, lost] = wa > wb ? [x.a, x.b, wa, wb] : [x.b, x.a, wb, wa];
  return el(
    'div',
    { class: 'band win', id: 'batch-band' },
    el('p', { class: 'band-kind' }, 'Winner of this live batch'),
    el('p', { class: 'headline' }, `${shortName(winner)} won ${won} of ${x.pairs} scenarios${x.pairs < x.runs ? ' both played' : ''}`),
    el('p', null, `${x.p_value < rules.clear_p ? 'It did this task better' : 'It won more of these scenarios'} than ${shortName(loser)} (${lost} won${x.ties ? `, ${x.ties} level` : ''}) in this test, with these settings: ${batchSettings(x)}, the same scenario for both each time.`),
    warn,
    el('p', { class: 'small' }, `Between two equally good models, a split this lopsided would happen ${chance(x.p_value)} of the time.`),
  );
}

// Both sides of a batch as a small table: clean runs, the faults that showed, money and time.
function batchTable(x, right = null) {
  const soft = batchRight(x, right);
  const row = (s, label) => {
    const faults = batchFaults(x, s);
    const n = x[`${s}_attempts`];
    return el(
      'tr',
      null,
      el('th', { scope: 'row' }, label),
      el('td', null, (n ? `${x[`${s}_passed`]} of ${n} played (${percent(x[`${s}_passed`] / n)})` : 'none played') + (x[`${s}_not_run`] ? `; ${x[`${s}_not_run`]} not played` : '')),
      el('td', null, n ? `$${fixed(x[`${s}_cost_usd`] / n, 4)}` : '-'),
      el('td', null, faults.length ? faults.map(([name, k]) => `${name} in ${k}`).join('; ') : 'none'),
      el('td', null, `$${fixed(x[`${s}_cost_usd`], 4)}`),
      el('td', null, `${fixed(x[`${s}_seconds`], 0)} s`),
    );
  };
  return [
    el(
      'table',
      { class: 'own batch-table' },
      el('thead', null, el('tr', null, ['', 'Clean runs', 'Cost per attempt', 'Faults (attempts they showed in)', 'Cost in all', 'Time per attempt'].map((h) => el('th', { scope: 'col' }, h)))),
      el('tbody', null, row('a', x.same_model ? `${shortName(x.a)}, lane 1` : shortName(x.a)), row('b', x.same_model ? `${shortName(x.b)}, lane 2` : shortName(x.b))),
    ),
    soft ? el('p', { class: 'note', id: 'batch-right' }, soft) : null,
    el(
      'p',
      { class: 'note' },
      `This batch cost $${fixed(x.spent_usd, 4)}.`,
      ' Sealed record ',
      el('code', null, x.run_id),
      ', seal ',
      el('code', null, String(x.seal).slice(0, 12)),
      '.',
    ),
  ];
}

// What went wrong in one sealed record (a live batch), attempt by attempt: read from the graph once the record
// has joined it, by the question the evidence report asks of a verdict's scenarios. A count of failed attempts
// says that something went wrong; a visitor who has just watched two scenarios fail wants to know what (owner,
// 2026-11-27). Empty while the record is not in the graph, or when every attempt was a clean run.
async function wentWrongIn(run) {
  try {
    const scope = { run, matches: null };
    const found = [...(await ask(questionsText.what_went_wrong, scope)), ...(await ask(questionsText.what_went_wrong_self, scope))];
    return whatWentWrong(found);
  } catch {
    return [];
  }
}

// The same, drawn under a batch's table: each attempt that did not end in the right result, and in one line the
// ones whose result was right with a step skipped. On one model's two lanes, the lane is said too.
function wentWrongBox(went, x) {
  const wrong = went.filter((w) => !w.right);
  const skipped = wentWrongLines(went.filter((w) => w.right), '');
  if (!wrong.length && !skipped.length) return null;
  const who = (w) => shortName(w.model) + (x.same_model ? ` (lane ${w.side === 'A' ? 1 : 2})` : '');
  return el(
    'div',
    { class: 'went-wrong', id: 'batch-wrong' },
    wrong.length
      ? [
          el('p', { class: 'note' }, 'What went wrong in the attempts that did not end in the right result:'),
          el('ul', { class: 'notes' }, wrong.map((w) => el('li', null, `Scenario ${w.scenario}, ${who(w)}: ${w.what}.`))),
        ]
      : null,
    skipped.length ? el('p', { class: 'note' }, skipped[0]) : null,
  );
}

// In words: how many of each lane's attempts that were not clean runs had every decision right. `right` is counted from
// the attempts as they ended in this browser ({a, b}); a batch read from the runner's list has no such count.
function batchRight(x, right) {
  if (!right) return null;
  const lanes = [
    ['a', x.same_model ? `${shortName(x.a)}, lane 1` : shortName(x.a)],
    ['b', x.same_model ? `${shortName(x.b)}, lane 2` : shortName(x.b)],
  ]
    .filter(([s]) => right[s])
    .map(([s, label]) => `${label}: ${right[s]} of the ${x[`${s}_attempts`] - x[`${s}_passed`]} that were not clean runs`);
  if (!lanes.length) return null;
  return `Right result, with a step skipped (such as deciding before looking a record up): ${lanes.join('; ')}. A clean run needs the right result and every step the test asks for; a skipped step is a fault with a level, not a wrong answer.`;
}

// The squares of a batch in progress: one per scenario on each lane. A square counts the steps of its attempt
// while it is being played (so there is movement from the first second), then turns into a pass or a fail.
// An attempt that did not pass can still have got every decision right (the grader's public counts say so): what
// failed it was then a step of the process, such as deciding before looking a record up. The two are not the same
// kind of failure, so a batch shows them apart.
function rightResult(g) {
  if (!g || typeof g.items !== 'number' || typeof g.correct !== 'number' || !g.items) return false;
  return g.correct === g.items && !g.wrong && !g.wrong_args && !g.missing && !g.wrong_amounts && !g.duplicate_effects && !g.conflicting;
}
const DECISION_COUNTERS = new Set(['wrong', 'wrong_args', 'missing', 'wrong_amounts', 'duplicate_effects', 'conflicting']);
// The steps such an attempt skipped, by name.
function stepsSkipped(g) {
  const named = Object.entries(g || {})
    .filter(([counter, n]) => n && rules.fault_counters[counter] && !DECISION_COUNTERS.has(counter))
    .map(([counter]) => rules.fault_counters[counter]);
  return named.length ? named.join(', ') : 'it did not finish the task';
}

// What the marks of a batch mean, under its lanes.
function batchLegend(same) {
  return el(
    'p',
    { class: 'note small', id: 'batch-legend' },
    el('span', { class: 'bkey pass' }, '✓'),
    ' clean run · ',
    el('span', { class: 'bkey soft' }, '!'),
    ' right result, a step skipped (such as deciding before looking a record up) · ',
    el('span', { class: 'bkey fail' }, '✕'),
    ' wrong result: a decision was wrong or left undone · ',
    el('span', { class: 'bkey skip' }, '–'),
    ' not played.',
    same
      ? ''
      : ' A ring marks the lane that took that scenario. A scenario goes to the lane that ran it clean where the other did not. When both did, or neither did, it goes to the one that got further, and then to the one that did it with fewer mistakes, less money, fewer tokens and less time. So a scenario can be taken by a run that was not clean, and lost by one with every decision right.',
  );
}

function batchLanes(a, b, runs) {
  const same = a === b;
  const lane = (model, cls, label) => {
    const squares = Array.from({ length: runs }, (_, i) => el('span', { class: 'bsq', title: `Scenario ${i + 1}: waiting` }));
    const count = el('span', { class: 'note' }, `0 of ${runs} done`);
    const latest = el('p', { class: 'note small batch-latest' }, 'Waiting for the first step…');
    const steps = new Map(); // attempt -> steps so far
    let done = 0;
    let passed = 0;
    let soft = 0; // the right result, with a step skipped
    let wins = null; // scenarios won, once the batch has been judged
    let all = 0;
    const say = () =>
      (count.textContent =
        `${done} of ${runs} done · ${plural(passed, 'clean run')}` +
        (soft ? ` · ${soft} more right with a step skipped` : '') +
        (wins === null ? '' : ` · took ${plural(wins, 'scenario')}`) +
        ` · ${plural(all, 'step')} so far`);
    return {
      node: el('div', { class: `batch-lane ${cls}` }, el('p', { class: 'batch-lane-name' }, el('strong', null, label), ' ', count), el('div', { class: 'bsqs' }, squares), latest),
      step(e) {
        const sq = squares[(e.attempt || 1) - 1];
        if (!sq || sq.classList.contains('pass') || sq.classList.contains('fail')) return;
        const n = (steps.get(e.attempt) || 0) + 1;
        steps.set(e.attempt, n);
        all += 1;
        sq.className = 'bsq run';
        sq.textContent = String(n);
        sq.title = `Scenario ${e.attempt}: ${plural(n, 'step')} so far`;
        latest.textContent = `Scenario ${e.attempt}, step ${n}: ${String(e.tool_name || 'thinking').replaceAll('_', ' ')}`;
        say();
      },
      // Returns how the attempt ended: 'pass', 'fail', 'skip' (not played).
      end(e) {
        const sq = squares[(e.attempt || 1) - 1];
        if (!sq) return null;
        const what = e.termination === 'not_run' ? 'skip' : e.passed ? 'pass' : 'fail';
        const right = what === 'fail' && rightResult(e.grade_details);
        sq.className = `bsq ${what}${right ? ' soft' : ''}`;
        sq.textContent = right ? '!' : { pass: '✓', fail: '✕', skip: '–' }[what];
        sq.title = `Scenario ${e.attempt}: ${
          right ? `right result, a step skipped (${stepsSkipped(e.grade_details)})` : { pass: 'a clean run', fail: 'wrong result: a decision was wrong or left undone', skip: 'not played' }[what]
        }`;
        done += 1;
        passed += what === 'pass' ? 1 : 0;
        soft += right ? 1 : 0;
        say();
        return what;
      },
      // Who took this scenario: 'won', 'lost' or 'level'.
      mark(attempt, how) {
        const sq = squares[attempt - 1];
        if (!sq) return;
        sq.classList.remove('won', 'lost', 'level');
        sq.classList.add(how);
        sq.title = sq.title.replace(/ · (won|lost|level: no winner).*$/, '') + { won: ' · won this scenario', lost: ' · lost this scenario', level: ' · level: no winner' }[how];
      },
      tally(n) {
        wins = n;
        say();
      },
      right: () => soft,
      finish() {
        latest.textContent = '';
      },
    };
  };
  return { A: lane(a, 'a', same ? `${shortName(a)}, lane 1` : shortName(a)), B: lane(b, 'b', same ? `${shortName(b)}, lane 2` : shortName(b)) };
}

// One line for a batch already on file.
function batchLine(x) {
  const text = x.same_model
    ? `${shortName(x.a)} against itself: ${x.a_passed + x.b_passed} clean runs in ${x.a_attempts + x.b_attempts} attempts, same ending in ${x.same_result} of ${x.pairs} scenarios`
    : `${shortName(x.a)} ${x.a_wins}, ${shortName(x.b)} ${x.b_wins}${x.ties ? `, ${x.ties} level` : ''} over ${plural(x.pairs, 'scenario')} (clean runs: ${x.a_passed} of ${x.a_attempts} and ${x.b_passed} of ${x.b_attempts})`;
  return el('li', null, text, el('span', { class: 'note' }, ` · ${x.difficulty}, ${x.profile} · $${fixed(x.spent_usd, 4)} · `, el('code', null, x.run_id)));
}

// The report of one live batch, written for the record of this tab (no file of it is offered here).
function batchReport(x, title, right = null, went = null) {
  const side = (s, label) => {
    const n = x[`${s}_attempts`];
    const faults = batchFaults(x, s);
    return `| ${label} | ${x[`${s}_passed`]} of ${n} played${x[`${s}_not_run`] ? `, ${x[`${s}_not_run`]} not played` : ''} | ${faults.length ? faults.map(([name, k]) => `${name} in ${k}`).join('; ') : 'none'} | $${fixed(x[`${s}_cost_usd`], 4)} | ${fixed(x[`${s}_seconds`], 0)} s |`;
  };
  const attempts = x.a_attempts + x.b_attempts;
  const passed = x.a_passed + x.b_passed;
  const headline = x.same_model
    ? `\`${x.a}\` on both lanes ran ${passed} of ${attempts} attempts clean and ended the same way in ${x.same_result} of ${x.pairs} scenarios. With ${attempts} attempts, its real failure rate on this test is unlikely to be above ${percent(failureCeiling(attempts - passed, attempts))}.`
    : x.a_wins === x.b_wins
      ? `Level: \`${x.a}\` and \`${x.b}\` won ${x.a_wins} scenarios each${x.ties ? `, ${x.ties} had no winner` : ''}.`
      : `\`${x.a_wins > x.b_wins ? x.a : x.b}\` won ${Math.max(x.a_wins, x.b_wins)} of ${x.pairs} scenarios against \`${x.a_wins > x.b_wins ? x.b : x.a}\` (${Math.min(x.a_wins, x.b_wins)} won${x.ties ? `, ${x.ties} level` : ''}). Between two equally good models a split this lopsided would happen ${chance(x.p_value)} of the time.`;
  return [
    `# Live batch report: ${title}`,
    '',
    `Task \`${x.task}\`. ${batchSettings(x)}. ${x.same_model ? 'One model on both lanes.' : 'The same scenario for both models each time.'}`,
    '',
    `**${headline}**`,
    '',
    ...(batchUnplayed(x) ? [batchUnplayed(x), ''] : []),
    `This is a live batch. It joins the record (and the verdict) ${joinsWhen()}, and it holds for this test with these settings.`,
    '',
    '| Side | Clean runs | Faults (attempts they showed in) | Cost | Time per attempt |',
    '|---|---|---|---|---|',
    side('a', x.same_model ? `${x.a}, lane 1` : x.a),
    side('b', x.same_model ? `${x.b}, lane 2` : x.b),
    '',
    ...(batchRight(x, right) ? [batchRight(x, right), ''] : []),
    ...(went && went.length ? wentWrongLines(went) : []),
    `Scenario by scenario: ${x.scenarios.map((sc, i) => `${i + 1} ${sc.winner === 'A' ? 'A' : sc.winner === 'B' ? 'B' : sc.winner === 'tie' ? 'level' : 'not run'}`).join(', ')}.`,
    '',
    `This batch cost $${fixed(x.spent_usd, 4)}. Sealed record \`${x.run_id}\`, seal \`${x.seal}\`.`,
    '',
  ].join('\n');
}

// ---- a live race written up: what each model did, what it got wrong, and the history of the pair ----------------
//
// The same few facts describe a race whether it finished a moment ago in this browser (read from its sealed
// record) or was run earlier by anyone signed in (read from the runner's list): who played, who passed, what the
// grader found for each side, what it cost and how it ended.

function raceFacts(record, task, a, b) {
  const body = record.body;
  const first = (side) => (((body.contestants || {})[side] || {}).results || [])[0] || {};
  const winner = (body.verdict || {}).winner;
  const out = { run_id: body.run_id, seal: record.sha256, task, a, b, winner: winner === 'A' ? a : winner === 'B' ? b : null };
  for (const [side, s] of [['A', 'a'], ['B', 'b']]) {
    const x = first(side);
    Object.assign(out, { [`${s}_passed`]: Boolean(x.passed), [`${s}_cost_usd`]: x.cost_usd || 0, [`${s}_details`]: x.grade_details || {}, [`${s}_termination`]: x.termination, [`${s}_seconds`]: x.wall_s || 0, [`${s}_error`]: x.error || null });
  }
  return out;
}

// One model's side of a race, whichever side it played on.
function sideOf(x, model) {
  const s = x.a === model ? 'a' : 'b';
  return { passed: x[`${s}_passed`], cost: x[`${s}_cost_usd`] || 0, details: x[`${s}_details`] || null, termination: x[`${s}_termination`], seconds: x[`${s}_seconds`] || 0 };
}

// One side of a race as the facts its outcome is read from: did it get the right result, did it run clean, and
// which steps it skipped (the faults that are about process, not about a decision).
function endingOf(side) {
  const d = side.details || {};
  const graded = Boolean(side.details && d.items);
  const slips = Object.entries(rules.fault_counters)
    .filter(([counter]) => d[counter] && !DECISION_COUNTERS.has(counter))
    .map(([counter, name]) => `${name}${d[counter] > 1 ? ` ×${d[counter]}` : ''}`);
  if (rules.ending_faults[side.termination]) slips.push(rules.ending_faults[side.termination]);
  const clean = Boolean(side.passed);
  return { graded, clean, right: clean || (graded && rightResult(d)), items: d.items || 0, correct: d.correct || 0, slips, cost: side.cost || 0, seconds: side.seconds || 0 };
}

// What one race showed, said from what actually happened. A scenario always goes to somebody in the engine's
// count (success, then how far each got, then efficiency), but that is only a win on the job when the winner did
// the job: got the right result, cleanly or more cleanly than the other. Two runs that both cut a corner, or two
// wrong results, are said as that, with who is ahead on the tie-break and no winner's box (owner, 2026-11-26).
//   kind: efficiency | process | result | unclean | split | neither | tie      tone: win | mixed | stop | even
function raceOutcome({ a, b, winner, A, B }) {
  const [w, l, W, L] = winner === a ? [a, b, A, B] : winner === b ? [b, a, B, A] : [null, null, null, null];
  const n = shortName;
  const got = (x) => (x.graded ? `${x.correct} of ${x.items} items right` : 'no result on file');
  const slips = (x) => (x.slips.length ? x.slips.join(', ') : 'a step the test asks for');
  const spent = (x) => `$${fixed(x.cost, 4)} in ${fixed(x.seconds, 0)} s`;
  const ahead = w ? `${n(w)} is ahead on efficiency (${spent(W)}, against ${spent(L)}).` : 'There was nothing between them on efficiency either.';
  if (A.right && B.right) {
    if (A.clean && B.clean) {
      if (!w) return { kind: 'tie', tone: 'even', headline: 'No winner', body: 'Both got every decision right and followed every step the test asks for, with nothing between them on cost and time.' };
      return { kind: 'efficiency', tone: 'win', headline: `${n(w)} won on efficiency`, body: `Both got every decision right and followed every step the test asks for. ${n(w)} did it for ${spent(W)}, against ${spent(L)}.` };
    }
    if (W && W.clean) return { kind: 'process', tone: 'win', headline: `${n(w)} won on process`, body: `Both got every decision right. ${n(l)} skipped a step the test asks for (${slips(L)}), so only ${n(w)} ran it clean.` };
    return {
      kind: 'unclean',
      tone: 'mixed',
      headline: 'Both right, neither clean',
      body: `Both got every decision right, and both skipped a step the test asks for (${n(a)}: ${slips(A)}; ${n(b)}: ${slips(B)}), so neither passed the test as written. ${ahead}${w ? ' That is a tie-break between two runs that both cut a corner, not a win on the job.' : ''}`,
    };
  }
  if (A.right !== B.right) {
    const [r, o, R, O] = A.right ? [a, b, A, B] : [b, a, B, A];
    if (w === r) return { kind: 'result', tone: 'win', headline: `${n(w)} won: it got the right result`, body: `${n(o)} did not (${got(O)}).${R.clean ? '' : ` ${n(r)} skipped a step on the way (${slips(R)}), so the test as written did not pass it either.`}` };
    return { kind: 'split', tone: 'mixed', headline: 'No clear winner', body: `Only ${n(r)} got every decision right, and it skipped a step (${slips(R)}), so neither passed the test as written.${w ? ` The tie-break went to ${n(w)}.` : ''}` };
  }
  const further = w && W.graded && L.graded && W.items && L.items && W.correct / W.items > L.correct / L.items;
  return {
    kind: 'neither',
    tone: 'stop',
    headline: 'Neither got the right result',
    body: `${n(a)}: ${got(A)}. ${n(b)}: ${got(B)}.${w ? ` ${n(w)} ${further ? 'got further' : 'is ahead on efficiency'}, which settles the scenario in the count, but nobody did the job.` : ''}`,
  };
}

// A race with a side that was never played (its provider refused the key, the account is out of credit, the
// runner's cap was reached), or that its provider or its budget cut off, cannot be judged: the engine leaves
// the pair out of every count, and so does the record (ledger/bridges/gladiator.py, EXCLUDED). Returns the sides
// it happened to, each with how it ended and what the runner was told (shown only through plainError), or null when both attempts were played out.
function notJudged(x) {
  const out = [];
  for (const [s, model] of [['a', x.a], ['b', x.b]]) {
    const ending = x[`${s}_termination`];
    if ((rules.not_judged || []).includes(ending)) out.push({ model, ending, error: x[`${s}_error`] || '' });
  }
  return out.length ? out : null;
}
const NOT_JUDGED_WORDS = { not_run: 'was not run', provider_error: 'was cut off: its provider stopped answering', budget_stop: 'was cut off by the spending cap' };
const CUT_SHORT = { not_run: 'was not run', provider_error: 'was cut off' };

// Why a provider failed, in plain words, from the kind of failure and its HTTP status alone; null when the text
// names neither. A record made before the runner stopped copying a provider's own message can still hold it
// (an organisation id, account or quota details, links to billing pages), so that text is never shown.
function plainError(text) {
  const t = String(text || '');
  const status = Number((t.match(/HTTP (\d{3})/) || [])[1]) || null;
  if (/out of credit|insufficient_quota|credit balance|insufficient credits/i.test(t) || status === 402) return 'its provider said the account is out of credit';
  if (status === 429 || /rate limit/i.test(t)) return 'its provider rate limited it';
  if (status === 401 || status === 403 || /did not accept|AuthenticationError|PermissionDenied/.test(t)) return 'its provider did not accept the key';
  if (status === 404 || /does not offer this model|NotFoundError/.test(t)) return 'its provider does not offer this model';
  if (status >= 500) return 'its provider was unavailable';
  if (/timed out|timeout/i.test(t)) return 'its provider timed out';
  if (/could not be reached|connection error/i.test(t)) return 'its provider could not be reached';
  if (status) return 'its provider refused the request';
  return null;
}

// One line on how a side ended, for a side that could not be judged.
function cutShortWords(s) {
  const why = s.ending === 'budget_stop' ? null : plainError(s.error);
  return why && CUT_SHORT[s.ending] ? `${CUT_SHORT[s.ending]}: ${why}` : NOT_JUDGED_WORDS[s.ending] || 'did not finish';
}

// The box under a race that could not be judged: who was not played and why, in plain words (never the provider's), and
// that nothing is counted. On a runner the visitor started themselves, with their own key, the usual causes are
// named, because the key is the first thing to look at.
function notJudgedBox(x, sides, own) {
  const both = sides.length === 2;
  const refused = sides.some((s) => s.ending === 'not_run');
  return el(
    'div',
    { class: 'band stop', id: 'live-outcome', 'data-kind': 'not-judged' },
    el('p', { class: 'band-kind' }, 'This live race'),
    el('p', { class: 'headline' }, both && refused ? 'Not played' : 'Could not be judged'),
    sides.map((s) => el('p', null, el('strong', null, shortName(s.model)), ` ${cutShortWords(s)}.`)),
    el(
      'p',
      { class: 'small' },
      'This says nothing about how either model does the task. A scenario needs both attempts played out to be judged, so this one counts for nothing in the record, for or against either model.',
      own && refused ? ' On a runner you started yourself the usual causes are a key that is mistyped, an account with no credit left, or a key that may not use this model: check the line for this provider in the runner’s .env file, start the runner again and race again.' : '',
    ),
  );
}

// The box under a live race: what happened, how usual that is for each model, and under which settings.
// `usual(model)` gives what the record said of that model on this task before the race ({attempts, right,
// passed}), or null. A result is "as usual" when the record shows the same in at least half of the model's
// attempts and "unusual for it" in a fifth or fewer, so a visitor can tell a surprise from the expected.
function outcomeBox(x, a, b, usual, settings) {
  const ends = { [a]: endingOf(sideOf(x, a)), [b]: endingOf(sideOf(x, b)) };
  const out = raceOutcome({ a, b, winner: x.winner, A: ends[a], B: ends[b] });
  const tag = (share) => (share >= 0.5 ? 'as usual' : share <= 0.2 ? 'unusual for it' : 'on record');
  const row = (m, cls) => {
    const e = ends[m];
    const u = usual(m);
    const known = u && u.attempts > 0;
    const rightShare = known ? u.right / u.attempts : 0;
    const cleanShare = known ? u.passed / u.attempts : 0;
    const skippedShare = known ? (u.right - u.passed) / u.attempts : 0;
    return el(
      'tr',
      null,
      el('th', { scope: 'row', class: cls }, shortName(m)),
      el(
        'td',
        null,
        e.graded ? `${e.correct} of ${e.items} right` : e.right ? 'right' : 'no result',
        el('small', null, known ? `${tag(e.right ? rightShare : 1 - rightShare)}: right in ${u.right} of ${u.attempts}` : 'no record on this task yet'),
      ),
      el(
        'td',
        null,
        !e.right ? 'not judged: the result was wrong' : e.clean ? 'every step followed' : `skipped: ${e.slips.length ? e.slips.join(', ') : 'a step the test asks for'}`,
        e.right
          ? el('small', null, !known ? 'no record on this task yet' : e.clean ? `${tag(cleanShare)}: clean in ${u.passed} of ${u.attempts}` : `${tag(skippedShare)}: a step skipped in ${u.right - u.passed} of ${u.attempts}`)
          : null,
      ),
      el('td', null, `$${fixed(e.cost, 4)} · ${fixed(e.seconds, 0)} s`),
    );
  };
  return el(
    'div',
    { class: `band ${out.tone}`, id: 'live-outcome', 'data-kind': out.kind },
    el('p', { class: 'band-kind' }, 'This live race'),
    el('p', { class: 'headline' }, out.headline),
    el('p', null, out.body),
    el(
      'table',
      { class: 'what-happened' },
      el('thead', null, el('tr', null, ['', 'Result', 'Process', 'Cost · time'].map((h) => el('th', { scope: 'col' }, h)))),
      el('tbody', null, row(a, 'a'), row(b, 'b')),
    ),
    el(
      'p',
      { class: 'small' },
      `One fresh scenario, the same for both, in this test with these settings: ${settings}. `,
      out.tone === 'win' ? 'That is what one race shows. How consistently it would win takes more races.' : 'One race is one scenario: the record above is what says how each model usually does.',
    ),
  );
}

// The faults the grader counted for one side, in the page's own names.
function faultsOf(side) {
  if (!side.details) return null; // an older race, listed without its grade
  const found = Object.entries(rules.fault_counters)
    .filter(([counter]) => side.details[counter])
    .map(([counter, name]) => ({ name, times: side.details[counter] }));
  if (rules.ending_faults[side.termination]) found.push({ name: rules.ending_faults[side.termination], times: 1 });
  return found;
}

// Which items a model decided wrongly, in the task's own words where the grader gave the tool behind each outcome.
function mistakesOf(side) {
  const details = side.details || {};
  const tools = details.outcome_tools || {};
  const say = (outcome) => (tools[outcome] ? tools[outcome].replaceAll('_', ' ') : outcome);
  return Object.entries(details.mistakes || {}).map(([item, pair]) => {
    const [expected, chosen] = String(pair).split('->');
    return `${item}: it chose "${say(chosen)}", the right decision was "${say(expected)}"`;
  });
}

function raceSide(x, model, cls) {
  const side = sideOf(x, model);
  const faults = faultsOf(side);
  const mistakes = mistakesOf(side);
  const d = side.details || {};
  return el(
    'div',
    { class: `race-side ${cls}` },
    el('p', { class: 'race-side-name' }, shortName(model)),
    el('p', { class: 'race-side-result' }, endMark(side.details || side.passed ? endOf(endingOf(side).right, side.passed) : 'none'), d.items ? ` · ${d.correct} of ${d.items} items right` : ''),
    faults === null
      ? el('p', { class: 'note' }, 'The grade of this earlier race is not listed.')
      : faults.length
        ? el('ul', { class: 'race-faults' }, faults.map((f) => el('li', null, `${f.name}${f.times > 1 ? ` ×${f.times}` : ''}`)))
        : el('p', { class: 'note' }, 'No faults.'),
    d.wrong && !d.mistakes ? el('p', { class: 'note' }, 'This race was graded before the grader named the item, so its record does not say which decision was wrong. Races from now on do.') : null,
    mistakes.length ? el('ul', { class: 'race-mistakes' }, mistakes.slice(0, 6).map((m) => el('li', null, m)), mistakes.length > 6 ? el('li', null, `and ${mistakes.length - 6} more`) : null) : null,
    el('p', { class: 'note' }, `$${fixed(side.cost, 4)} · ${fixed(side.seconds, 0)} s`),
  );
}

// One race as a card: the headline, both sides, and the sealed record it is filed under.
function raceCard(x, a, b, number, open) {
  const how = raceOutcome({ a, b, winner: x.winner, A: endingOf(sideOf(x, a)), B: endingOf(sideOf(x, b)) }).headline;
  return el(
    'details',
    { class: 'race-card', open },
    el('summary', null, el('strong', null, `Live race ${number}`), ` · ${how}`),
    el('div', { class: 'race-sides' }, raceSide(x, a, 'a'), raceSide(x, b, 'b')),
    el('p', { class: 'note' }, 'Sealed record ', el('code', null, x.run_id), ', seal ', el('code', null, String(x.seal).slice(0, 12)), '.'),
  );
}

// The pair's live history on this task: a first draft of how they compare, from every live race on file.
function liveHistory(races, a, b, r) {
  const n = races.length;
  const won = (m) => races.filter((x) => x.winner === m).length;
  const none = races.filter((x) => !x.winner).length;
  const clean = (m) => races.filter((x) => sideOf(x, m).passed).length;
  const right = (m) => races.filter((x) => endingOf(sideOf(x, m)).right).length;
  const tallyOf = (m) => {
    const counts = new Map();
    let graded = 0;
    for (const x of races) {
      const faults = faultsOf(sideOf(x, m));
      if (faults === null) continue;
      graded += 1;
      for (const f of faults) counts.set(f.name, (counts.get(f.name) || 0) + 1);
    }
    const list = [...counts].sort((p, q) => q[1] - p[1]).map(([name, k]) => `${name} in ${k} of ${graded}`);
    return list.length ? list.join(', ') : graded ? 'no faults' : 'grades not listed';
  };
  const recorded = r.verdict === 'no data' ? 'There are no recorded scenarios between them yet, so this is all that is known.' : `They are not in the verdict above yet: live races join the record, and its ${plural(r.pairs, 'recorded scenario')}, at the next import.`;
  return [
    el('h5', null, `Live history: ${shortName(a)} vs ${shortName(b)} on this task`),
    el(
      'p',
      { class: 'live-draft', id: 'live-draft' },
      el('strong', null, `First draft from ${plural(n, 'live race')}: ${shortName(a)} took ${won(a)}, ${shortName(b)} took ${won(b)}${none ? `, ${none} with no winner` : ''}.`),
      ` Right result: ${shortName(a)} ${right(a)} of ${n}, ${shortName(b)} ${right(b)} of ${n}. Clean runs: ${shortName(a)} ${clean(a)}, ${shortName(b)} ${clean(b)}.`,
    ),
    el('ul', { class: 'live-faults' }, el('li', null, el('strong', null, shortName(a)), `: ${tallyOf(a)}`), el('li', null, el('strong', null, shortName(b)), `: ${tallyOf(b)}`)),
    el('p', { class: 'note' }, `A draft, not a verdict: each race is one fresh scenario, and a verdict needs ${rules.min_pairs} scenarios both models played. ${recorded} Every signed-in visitor's races are counted.`),
    ...races
      .map((x, i) => [x, i + 1])
      .reverse()
      .map(([x, number], i) => raceCard(x, a, b, number, i === 0)),
  ];
}


// The report of one live race, from the sealed record the runner handed back. It is one scenario, and it says so:
// a live result never joins the recorded evidence a verdict rests on.
function liveReport(record, a, b, title, v) {
  const body = record.body;
  const winner = { A: a, B: b }[(body.verdict || {}).winner] || null;
  const facts = raceFacts(record, v.task, a, b);
  const outcome = raceOutcome({ a, b, winner, A: endingOf(sideOf(facts, a)), B: endingOf(sideOf(facts, b)) });
  const lines = [
    `# Live race report: ${title}`,
    '',
    `Task \`${v.task}\`, version \`${v.version}\`. Raced live: \`${a}\` and \`${b}\`.`,
    '',
    `**This is one live scenario, generated for this race. It joins the record, and the verdict, ${joinsWhen()}.**`,
    '',
    `- What happened: **${outcome.headline}.** ${outcome.body}`,
    `- In the count: ${winner ? `\`${winner}\` took this scenario` : 'no winner'}.`,
    v.verdict === 'no data'
      ? '- The record holds no match between these two on this task: this is the first evidence.'
      : v.verdict === 'leaning'
        ? `- On this tested workflow the record leans to \`${v.better}\` (${splitOf(v)}), not settled: ${leanChance(v.p_value)}.`
        : `- On this tested workflow the record ${v.better ? `favours \`${v.better}\` (${v.wins[v.better]} of ${v.pairs} scenarios)` : `names no favourite (${v.wins[a]} to ${v.wins[b]})`}.`,
    `- Sealed record \`${body.run_id}\`, seal \`${str(record.sha256).slice(0, 16)}\`${body.engine_commit ? `, engine commit \`${str(body.engine_commit).slice(0, 7)}\`` : ''}.`,
    '',
    '## What each model did and what it cost',
    '',
    'An attempt ends one of three ways: a clean run (the right result and every step the test asks for, which is ' +
      'what the test itself calls a pass), the right result with a step skipped, or a wrong result.',
    '',
    '| Model | Result | Cost | Calls | Tokens read | Tokens written | Seconds | How the session ended |',
    '|---|---|---|---|---|---|---|---|',
  ];
  let spent = 0;
  for (const [side, name] of [['A', a], ['B', b]]) {
    const r = (((body.contestants || {})[side] || {}).results || [])[0];
    if (!r) {
      lines.push(`| \`${name}\` | not in the record | - | - | - | - | - | - |`);
      continue;
    }
    spent += r.cost_usd || 0;
    lines.push(
      `| \`${name}\` | ${ended(r.passed || rightResult(r.grade_details), r.passed)} | $${fixed(r.cost_usd || 0, 4)} | ${r.calls ?? '-'} | ${r.input_tokens ?? '-'} | ` +
        `${r.output_tokens ?? '-'} | ${fixed(r.wall_s || 0, 0)} | ${r.termination === 'session_ended' ? 'ended normally' : rules.ending_faults[r.termination] || r.termination || '-'} |`,
    );
  }
  lines.push(
    '',
    `This race cost $${fixed(spent, 4)} in all. The cost is what the runner recorded for each call: the provider's billed ` +
      'figure where it reports one, otherwise tokens times its list price.',
    '',
  );
  return lines.join('\n');
}

// The result as a fight card: the two models, the arena, the comparison row by row, where each one slipped
// (with the visitor's own say on how serious each fault is), then one verdict, then how to check it.
// Consistency: what each model did when it was given the same scenario twice (a batch of one model on both lanes).
// Not a comparison between the two: it says how steady each is on this task, and so how far one race can be
// trusted. Those attempts are already counted in the fit rows above. Nothing is shown until a self run exists.
function consistencyRows(v, a, b) {
  const rows = v.consistency || [];
  if (!rows.length) return [];
  const of = (m) => rows.find((x) => x.model === m);
  const cell = (m) => {
    const x = of(m);
    return x ? el('span', { class: `fig${x.same < x.scenarios ? '' : ' none'}` }, `${x.same} of ${x.scenarios}`) : el('span', { class: 'fig none' }, 'not run');
  };
  const said = [a, b]
    .map(of)
    .filter(Boolean)
    .map((x) => `${shortName(x.model)} ran ${x.passed} of ${x.attempts} of those attempts clean`)
    .join('; ');
  return [
    el('div', { class: 'tape-head', id: 'consistency-head' }, 'Consistency: each model against itself, the same scenario twice (not a comparison)'),
    tapeRow(cell(a), 'Same ending both times', `${said}. They are counted in the fit rows above, never in the head-to-head.`, cell(b)),
  ];
}

// The small note at the top of a pair that has met (owner, 2026-11-29). It is not the verdict: the finish line of a
// race is. Where the record already settles which of the two wins head to head (enough scenarios, rules.min_pairs,
// and a split two equal models would rarely give, the verdict's own "better"), it says so and gives the
// count, never that a race can be skipped. Below that it says only how far the record has got.
function testedNote(v) {
  const { a, b } = v;
  const ran = plural(v.pairs, 'scenario');
  const settled = v.verdict === 'better' && v.better;
  const other = v.better === a ? b : a;
  return el(
    'div',
    { class: `tested${settled ? ' settled' : ''}`, id: 'tested-note', 'data-settled': settled ? 'yes' : 'no' },
    el('p', { class: 'tested-kind' }, settled ? 'Already tested' : 'Tested so far'),
    settled
      ? el(
          'p',
          null,
          `We have raced this pair on this task ${plural(v.pairs, 'time')}, and ${shortName(v.better)} won ${v.wins[v.better]} of them against ${shortName(other)}.`,
        )
      : el(
          'p',
          null,
          v.pairs < rules.min_pairs
            ? `These two have played ${ran} head to head, fewer than the ${rules.min_pairs} a recommendation needs.`
            : `These two have played ${ran} head to head and neither is clearly ahead yet, so there is no recommendation.`,
        ),
  );
}

// What every chance leaves out (the README says the same, in the same words, under its four results).
const CHANCE_NOTE =
  'Each chance is worked out as if the number of scenarios had been fixed beforehand. In fact, scenarios were added over time, ' +
  'and many pairs were compared, so a result near the 5% line is less certain than its figure suggests.';

// The split a chance is worked out from, the higher count first: scenarios with no winner are not in it.
const splitOf = (v) => `${Math.max(v.wins[v.a], v.wins[v.b])} to ${Math.min(v.wins[v.a], v.wins[v.b])}`;

function fightCard(spec, v) {
  const { a, b } = v;
  const ids = [a, b];
  const title = spec.blueprint.title || spec.task;
  const fa = v.fit[a];
  const fb = v.fit[b];
  const A = v.models[a];
  const B = v.models[b];

  const tolerance = el(
    'fieldset',
    { class: 'tolerance' },
    el('legend', null, 'Whose tolerance decides?'),
    Object.keys(rules.policy.profiles).map((name) => {
      const p = rules.policy.profiles[name];
      const help = `${PROFILE_HELP[name] || ''} ${percent(p.bar)} of attempts must end in the right result; a serious fault may show in at most ${percent(p.serious_share)} of them. A model is called fit only once its attempts settle it: with none wrong, ${sureAt(p.bar)}.`;
      return el(
        'label',
        { class: `option compact${name === v.profile ? ' on' : ''}`, title: help },
        el('input', {
          type: 'radio',
          name: 'profile',
          value: name,
          checked: name === v.profile,
          onchange: () => {
            state.profile = name;
            showVerdict();
          },
        }),
        el(
          'span',
          { class: 'text' },
          el('span', { class: 'name' }, sentence(name)),
          el('span', { class: 'sub' }, el('span', { class: 'help' }, `${PROFILE_HELP[name] || ''} `), `${percent(p.bar)} right needed.`),
        ),
      );
    }),
  );

  const side = (id, cls) =>
    el('div', { class: `fighter ${cls}` }, el('div', { class: 'name' }, shortName(id)), el('div', { class: 'id' }, id));
  const settings = [spec.blueprint.settings.effort, spec.blueprint.settings.attempt_budget_usd];
  const card = [
    el('div', { class: 'fighters' }, side(a, 'a'), el('div', { class: 'vs', 'aria-hidden': 'true' }, 'vs'), side(b, 'b')),
    el(
      'p',
      { class: 'note center' },
      `Matches played by the Gladiator Bench engine, open source · ${plural(v.evidence.length, 'sealed match record')} · the same settings for both` +
        (settings[0] && settings[0].length === 1 ? `: ${settings[0][0]} effort` : '') +
        (settings[1] && settings[1].length === 1 ? `, $${str(settings[1][0], true)} limit per attempt` : ''),
    ),
  ];

  // The scenarios themselves are in the Relate graph box (evidenceGraph): one cell each, to point at and to open.
  // the evidence (the graph pane), and where a scenario is replayed and a live race is run (under the answer)
  const graphs = [el('div', { id: 'pair-graph', class: 'pair-graph' }), workedPanel(v)];
  const stage = [el('div', { id: 'race', class: 'race', hidden: true }), el('div', { id: 'live', class: 'race live' })];

  const num = (text, cls = '') => el('span', { class: `fig ${cls}` }, text);
  const beyondPair = [fa.attempts - A.attempts, fb.attempts - B.attempts]; // attempts in other matches (and against itself)
  const tape = [
    el('div', { class: 'tape-head' }, `Head to head: the ${plural(v.pairs, 'scenario')} these two played against each other`),
    tapeRow(num(String(v.wins[a])), 'Scenarios won', 'who took each one: a scenario can be lost with every decision right', num(String(v.wins[b]))),
    tapeRow(num(`${A.right} of ${A.attempts}`), 'Right result', 'every decision right, nothing left undone', num(`${B.right} of ${B.attempts}`)),
    tapeRow(num(`${A.passed} of ${A.attempts}`), 'Clean runs', 'the right result and every step the test asks for: what the test itself calls a pass', num(`${B.passed} of ${B.attempts}`)),
    tapeRow(num(`$${fixed(A.cost_per_attempt, 4)}`), 'Cost per attempt', 'lower is better', num(`$${fixed(B.cost_per_attempt, 4)}`)),
    tapeRow(num(`${fixed(A.seconds_per_attempt, 0)}s`), 'Seconds per attempt', 'lower is better', num(`${fixed(B.seconds_per_attempt, 0)}s`)),
    el(
      'div',
      { class: 'tape-head', id: 'tape-fit-head' },
      `Fit for this task: every attempt each model made on it, against anyone. That is the ${v.pairs} above` +
        (beyondPair[0] > 0 || beyondPair[1] > 0 ? ` and ${beyondPair[0]} and ${beyondPair[1]} more, in other matches` : ''),
    ),
    tapeRow(
      num(`${fa.right} of ${fa.attempts}`, fa.right_rate < fa.bar ? 'bad' : ''),
      'Right result, against anyone',
      `${percent(fa.right_rate)} and ${percent(fb.right_rate)}; ${percent(fa.bar)} needed, on enough attempts to be sure (${sureAt(fa.bar)} with none wrong)`,
      num(`${fb.right} of ${fb.attempts}`, fb.right_rate < fb.bar ? 'bad' : ''),
    ),
    tapeRow(
      num(`${fa.passed} of ${fa.attempts}`),
      'Of those, clean runs',
      'how it got there is judged below, fault by fault, at the level you set',
      num(`${fb.passed} of ${fb.attempts}`),
    ),
    ...consistencyRows(v, a, b),
  ];

  // Where each one slipped: every fault either model made (and every unforgivable one, made or not), with the
  // level it has under this tolerance. The visitor can change a level; the verdict below follows.
  const faults = new Map();
  for (const [key, f] of [['a', fa], ['b', fb]]) {
    for (const x of f.faults) {
      if (!faults.has(x.fault)) faults.set(x.fault, { fault: x.fault, kind_of: x.kind_of ?? null, level: x.level });
      faults.get(x.fault)[key] = x;
    }
  }
  const order = (x) => rules.policy.levels.indexOf(x.level);
  const top = [...faults.values()].filter((x) => x.kind_of === null).sort((x, y) => order(x) - order(y) || (x.fault < y.fault ? -1 : 1));
  const count = (x, f) => (x ? num(`${x.attempts_with} of ${f.attempts}`, x.breaks ? 'bad' : x.attempts_with ? '' : 'none') : num(`0 of ${f.attempts}`, 'none'));
  const slips = [];
  for (const row of top) {
    const picker = el(
      'select',
      {
        class: `level ${row.level}`,
        'aria-label': `How serious is "${row.fault}" for you?`,
        title: LEVEL_HELP[row.level],
        onchange: (event) => {
          // a process question the visitor added keeps its level where it was given (How they got there)
          const own = checkOfFault(row.fault);
          if (own) return setCheck(own, event.target.value);
          // Choosing the level this tolerance already gives a fault is not a change: it is taken back, so it
          // does not follow the visitor to the other tolerance as if they had asked for it there.
          const usual = ledger.levelOf(v.task, row.fault, row.kind_of ?? null, v.profile, null);
          const next = { ...state.overrides };
          if (event.target.value === usual) delete next[row.fault];
          else next[row.fault] = event.target.value;
          state.overrides = next;
          showVerdict();
        },
      },
      rules.policy.levels.map((level) => el('option', { value: level, selected: level === row.level }, level)),
    );
    slips.push(tapeRow(count(row.a, fa), sentence(row.fault), null, count(row.b, fb), picker));
    for (const kid of [...faults.values()].filter((x) => x.kind_of === row.fault).sort((x, y) => (x.fault < y.fault ? -1 : 1))) {
      slips.push(
        el(
          'div',
          { class: 'tape-row kid' },
          el('div', { class: 'val l' }, count(kid.a, fa)),
          el('div', { class: 'lab' }, sentence(kid.fault)),
          el('div', { class: 'val r' }, count(kid.b, fb)),
        ),
      );
    }
  }
  const changed = Object.keys(state.overrides).length;
  const slipsHead = el(
    'div',
    { class: 'tape-head' },
    'Where each one slipped (attempts with the fault). ',
    el('span', { class: 'plainer' }, 'Set how serious each is for you: ', rules.policy.levels.map((l) => `${l} = ${LEVEL_HELP[l]}`).join('; '), '.'),
    changed
      ? [' ', el('button', { type: 'button', class: 'quiet small', id: 'reset-levels', onclick: () => { state.overrides = {}; showVerdict(); } }, `Reset ${plural(changed, 'change')}`)]
      : null,
  );

  const kind = { use: 'win', 'only one fit': 'win', 'both fit': 'even', 'neither fit': 'stop', 'not settled': 'even', 'one settled': v.headline.startsWith('Use ') ? 'win' : 'even' }[v.outcome];
  const versus = {
    better: `Head to head, ${shortName(v.better)} won ${v.wins[v.better]} of ${v.pairs} scenarios. A split that lopsided between two equal models would happen ${chance(v.p_value)} of the time.`,
    leaning: `Head to head, ${shortName(v.better)} won ${splitOf(v)}: ahead, not settled. ${leanChance(v.p_value).replace(/^a/, 'A')}.`,
    'no real difference shown': v.wins[a] === v.wins[b]
      ? `Head to head they split the ${v.pairs} scenarios ${v.wins[a]} to ${v.wins[b]}.`
      : `Head to head they split the ${v.pairs} scenarios ${v.wins[a]} to ${v.wins[b]}: two equal models split at least that unevenly ${percent(v.p_value)} of the time, so neither is ahead.`,
    'not enough evidence': `Head to head they have met on only ${plural(v.pairs, 'scenario')}, fewer than the ${rules.min_pairs} a verdict needs.`,
  }[v.verdict];
  // where each model stands when it is not simply fit: not fit, with the reasons, or what its attempts show so far
  const stands = (id) => {
    const f = v.fit[id];
    if (f.fit === false) return `${shortName(id)} is not fit: ${f.reasons.join('; ')}.`;
    if (f.fit !== null) return null;
    if (f.so_far === 'meets') return `${shortName(id)} meets the bar so far: the right result in ${f.right} of ${f.attempts} attempts, which is too few to be sure (with none wrong it takes ${sureAt(f.bar)}).`;
    if (f.so_far === 'short') return `${shortName(id)} is short of the bar so far (${f.reasons.join('; ')}), and ${f.attempts} attempts are too few to be sure of that either.`;
    return `${shortName(id)} has only ${plural(f.attempts, 'attempt')} on this task: too few to say.`;
  };
  const why = ids
    .map(stands)
    .filter(Boolean)
    .map((line) => el('li', null, line));
  const others = v.fit_on_task.filter((o) => !ids.includes(o.model));
  const elsewhere =
    v.outcome !== 'neither fit'
      ? null
      : others.length
        ? el(
            'p',
            null,
            'Fit for this task among the models tested, cheapest first: ',
            others.map((o) => `${shortName(o.model)} (right result in ${percent(o.right_rate)} of ${o.attempts} attempts, $${fixed(o.cost_per_attempt, 4)} each)`).join('; '),
            '.',
          )
        : el('p', null, `No model tested on this task has been shown fit at ${v.profile} tolerance. That points to a larger model, more reasoning effort, or guardrails around the faults above; this page has no matches for those to show.`);
  const band = el(
    'div',
    { class: `band ${kind} inside`, id: 'verdict-band' },
    el('p', { class: 'band-kind' }, `Verdict for this task, at ${v.profile} tolerance`),
    el('p', { class: 'headline', id: 'verdict-headline' }, plainNames(v.headline, ids)),
    why.length ? el('ul', { class: 'why' }, why) : null,
    el('p', null, versus),
    elsewhere,
    el('p', { class: 'small' }, `A claim about ${title} as tested, in a simulated world. Not a ranking of the models in general.`),
  );

  const proof = el(
    'p',
    { class: 'proof' },
    'Test ', el('code', null, spec.version.split('/').pop()),
    ' · sealed records ', v.evidence.map((e, i) => [i ? ', ' : '', el('code', null, str(e.seal_sha256).slice(0, 12))]),
    ' · check every record yourself: ', el('code', null, 'uv run ledger verify'),
  );
  // The answer comes first (owner, 2026-11-27, after a review found it two screens down): who played, the
  // verdict, then whose tolerance it was read at and the counts behind it. A visitor who changes a level far
  // down the counts sees what it did to the answer in one line right there, and the band above says it in full.
  const echo = el('p', { class: 'note center', id: 'verdict-echo' }, `At ${v.profile} tolerance, with these levels: ${plainNames(v.headline, ids)}`);
  // How far to trust a chance, wherever step 3 gives one: straight under the line that repeats the headline, so it
  // is never folded away with the counts. A level score and a thin one give no chance.
  const chanceNote =
    v.wins[a] !== v.wins[b] && v.verdict !== 'not enough evidence' ? el('p', { class: 'note center', id: 'chance-note' }, CHANCE_NOTE) : null;
  // What went wrong, scenario by scenario, in the head-to-head scenarios above: the counts say how often a fault
  // showed, this says which scenario and what it was. The number is the scenario's place in the graph's rows.
  const went = v.went_wrong || [];
  const wrongOnes = went.filter((w) => !w.right);
  const skippedLine = wentWrongLines(went.filter((w) => w.right), '');
  const wentWrong =
    wrongOnes.length || skippedLine.length
      ? el(
          'details',
          { class: 'went-wrong', id: 'went-wrong', open: wrongOnes.length > 0 && wrongOnes.length <= 12 },
          el(
            'summary',
            null,
            wrongOnes.length
              ? `What went wrong in the ${plural(wrongOnes.length, 'attempt')} here that did not end in the right result`
              : 'Every attempt here ended in the right result; some skipped a step',
          ),
          wrongOnes.length ? el('ul', { class: 'notes' }, wrongOnes.map((w) => el('li', null, `Scenario ${w.scenario}, ${shortName(w.model)}: ${w.what}.`))) : null,
          skippedLine.length ? el('p', { class: 'note' }, skippedLine[0]) : null,
        )
      : null;
  // Everything the record says about this pair, folded under one line (owner, 2026-11-29): the scenarios won, in
  // the summary, and the full verdict, the counts and the faults inside. It stays open once opened, across a
  // change of tolerance or of a level.
  // "won" beside each count: a name that ends in a number (DeepSeek V4.1 Flash 1017) must not run into it
  const won = v.wins[a] === v.wins[b] ? `${v.wins[a]} each` : `${shortName(a)} won ${v.wins[a]}, ${shortName(b)} won ${v.wins[b]}`;
  const headToHead = el(
    'details',
    { class: 'head-to-head', id: 'head-to-head', open: state.headToHeadOpen, ontoggle: (event) => (state.headToHeadOpen = event.target.open) },
    el('summary', null, el('span', { class: 'h2h-title' }, `Scenarios won, head to head: ${won}`), el('span', { class: 'h2h-more' }, ` of ${v.pairs} · the full verdict, counts and faults`)),
    band,
    el('div', { class: 'tape' }, tape, slipsHead, slips),
    wentWrong,
    proof,
  );
  return { answer: [card, testedNote(v), tolerance, echo, chanceNote, headToHead], headToHead, stage, graphs };
}

function drawVerdict(spec, v) {
  const d = spec.decision;
  const bp = spec.blueprint;
  const st = bp.settings;
  const one = (values, isFloat) => {
    const kept = (values || []).filter((x) => x !== null && x !== undefined);
    return kept.length ? kept.map((x) => str(x, isFloat)).join(', ') : 'not recorded';
  };
  const fight = fightCard(spec, v);
  const top = [
    signInOutcome === 'signed'
      ? el(
          'p',
          { class: 'live-jump' },
          el('button', { type: 'button', id: 'live-jump', onclick: () => $('live').scrollIntoView({ behavior: 'smooth', block: 'center' }) }, 'Race these two live ↓'),
          el('span', { class: 'note' }, ' The record comes first; the live race is just below it.'),
        )
      : null,
    fight.answer,
  ];
  // what each model's wins were won on: part of the head-to-head, so folded with it
  if (d.notes.length) fight.headToHead.insertBefore(el('ul', { class: 'notes' }, d.notes.map((n) => el('li', null, plainNames(n, [d.a, d.b])))), fight.headToHead.querySelector('.tape'));
  const bottom = [
    fight.stage,

    fold(
      'blueprint',
      'Blueprint',
      'the job, the rules, the tools, the settings and the guardrails it was tested on',
    el('p', { class: 'note' }, 'What the result was earned on. Build the real flow to match it, then re-test.'),
    el('h4', null, 'The job, as tested'),
    el('blockquote', null, bp.brief),
    bp.policy ? [el('h4', null, 'The rules, as tested'), el('blockquote', null, bp.policy)] : null,
    el('h4', null, 'Tools the flow needs'),
    el('ul', { class: 'tools' }, bp.tools.map((t) => el('li', null, el('code', null, t.name), el('span', { class: 'sub' }, t.kind)))),
    el('h4', null, 'Settings the result holds for'),
    el(
      'ul',
      { class: 'plain' },
      el('li', null, 'Model: ', spec.chosen ? [shortName(spec.chosen), ' (', el('code', null, spec.chosen), ')'] : 'none chosen (see the verdict).'),
      el('li', null, `Reasoning effort: ${one(st.effort)}`),
      el('li', null, `Output limit per call: ${one(st.max_output_tokens)} tokens`),
      el('li', null, `Budget per attempt: $${one(st.attempt_budget_usd, true)}`),
      el('li', null, `Difficulty level: ${one(st.difficulty)}; action budget ${st.action_budget || 'not recorded'}`),
    ),
    bp.modelled_on ? el('p', { class: 'note' }, `The test is modelled on: ${bp.modelled_on}.`) : null,
    el('h4', null, 'Guardrails'),
    // What went wrong in practice comes first: the faults a model made, how often, and a guard for each. A table
    // of planted hazards that reads "not seen" beside a model that fails one attempt in ten says too little
    // (owner, 2026-11-27).
    Object.keys(bp.fault_attempts || {}).length
      ? [
          el(
            'p',
            { class: 'note', id: 'faults-seen-note' },
            `What went wrong when ${spec.chosen ? shortName(spec.chosen) : 'each model'} did this task, how often, and what to build against it. Counted over every attempt it made on the task under these conditions, whoever the opponent was: the attempts its fitness is judged on.`,
          ),
          el(
            'div',
            { id: 'faults-seen' },
            table(
              ['What went wrong', 'Model', 'Attempts with it', 'Level at this tolerance', 'Build this'],
              Object.entries(bp.fault_attempts).flatMap(([model, made]) => {
                const mine = bp.faults.filter((f) => f.model === model);
                if (!mine.length) return [[`nothing: in all ${made} attempts every item was decided rightly and the attempt finished`, shortName(model), `0 of ${made}`, '-', '-']];
                return mine.map((f) => [
                  [el('span', { class: 'name' }, f.fault), f.kinds.length ? ` (${f.kinds.map((k) => `${k.fault} in ${k.attempts_with}`).join('; ')})` : null],
                  shortName(model),
                  `${f.attempts_with} of ${f.attempts} (${percent(f.share)})`,
                  f.level,
                  f.guardrail || '-',
                ]);
              }),
            ),
          ),
        ]
      : null,
    el(
      'p',
      { class: 'note' },
      `Each hazard this task can raise, how ${spec.chosen ? shortName(spec.chosen) : 'each model'} handled it in the ${d.pairs} head-to-head scenarios, and what to build where it tripped.`,
    ),
    table(
      ['Hazard', 'Model', 'Tripped', 'Reading', 'Build this'],
      bp.hazards.map((g) => [
        [el('span', { class: 'name' }, g.hazard), g.unforgivable ? [' ', el('span', { class: 'tag' }, 'unforgivable')] : null],
        shortName(g.model),
        `${g.tripped} of ${g.exposed}`,
        g.seen,
        g.guardrail || '-',
      ]),
    ),
    // what the table does not say by itself: what "not seen" is worth, and what counts against fitness (the
    // spec's own lines, with the models' short names)
    el(
      'ul',
      { class: 'notes', id: 'guard-notes' },
      guardNotes(spec).map((line) => el('li', null, plainNames(line.slice(2).replaceAll('`', ''), [d.a, d.b]))),
    ),
    el(
      'p',
      { class: 'note' },
      `Unforgivable by default for a tool-using workflow: ${bp.unforgivable_defaults.join(', ')}. Change the list to fit your flow.`,
    ),
    ),

    fold(
      'evidence',
      'Evidence',
      'the sealed match records',
    el(
      'ul',
      { class: 'plain evidence' },
      el('li', null, 'Test version ', el('code', null, spec.version), ', package fingerprint ', el('code', null, str(spec.test_fingerprint).slice(0, 16)), '.'),
      spec.evidence.map((e) =>
        el(
          'li',
          null,
          'Sealed match record ',
          el('code', null, e.run),
          `, ${recordKind(e.suite)}, seal `,
          el('code', null, str(e.seal_sha256).slice(0, 16)),
          e.engine_commit ? [', engine commit ', el('code', null, str(e.engine_commit).slice(0, 7))] : ', engine commit not recorded',
          `, ${keyOf(e)}`,
        ),
      ),
    ),
    el('p', { class: 'note', id: 'answer-keys' }, ANSWER_KEYS.replaceAll('`', '')),
    el(
      'p',
      { class: 'note' },
      'This spec claims only what was measured: this task, in a simulated world, under these settings. Treat it as the ' +
        'starting point for the real flow, and test again once it is built.',
    ),
    accountLine('account-verdict'),
    ),
  ];
  $('verdict-body').replaceChildren(panes(top, fight.graphs, bottom));
}

// Where the report buttons were: files are for an account (owner, 2026-12-13: "restrict the file
// production/download for the anonymous path so it doesn't take away value from the free plan"). Everything stays
// on screen. Which line it is follows `signups` in data/live.json: "open" offers the free account, anything else
// (or nothing) the waitlist, so the page never offers a sign-up that is closed. No plan offers a report download yet
// (it comes with Personal, owner 2026-12-16), so the lines promise the full report, not a file (2026-12-17).
const ACCOUNT = {
  open: {
    href: 'https://app.gladiatorbench.com/signup',
    link: 'free Gladiator Bench account',
    before: 'Race our public tests from your own AI client and get a full report on each race, with a ',
    after: '.',
  },
  waitlist: {
    href: 'https://app.gladiatorbench.com/signin?for=waitlist',
    link: 'Join the waitlist for a free account',
    before: '',
    after: ' at Gladiator Bench. With one you can race our public tests from your own AI client and get a full report on each race.',
  },
};
function accountLine(id) {
  document.getElementById(id)?.remove(); // one line per place: a new race replaces the last one's
  const line = el('p', { class: 'note account-line', id });
  const fill = (open) => {
    const words = open ? ACCOUNT.open : ACCOUNT.waitlist;
    line.replaceChildren(words.before, el('a', { href: words.href }, words.link), words.after);
  };
  fill(false);
  published().then((p) => fill(p.signups === 'open'));
  return line;
}

// One of the two sections under the race, folded under a labelled header and closed until a visitor opens it
// (owner, 2026-11-29: the blueprint and the evidence took the screen below every result). Once opened it stays
// open while the verdict is redrawn.
function fold(name, title, what, ...body) {
  const key = `${name}Open`;
  return el(
    'details',
    { class: 'fold', id: `${name}-fold`, open: state[key], ontoggle: (event) => (state[key] = event.target.open) },
    el('summary', null, el('span', { class: 'fold-title' }, title), el('span', { class: 'fold-more' }, `: ${what}`)),
    body,
  );
}

// ---- the example ------------------------------------------------------------------------------------------------

// Walks the three steps for the case the page exists to show: two models that are a tie on paper (their published
// score ranges overlap), with enough head-to-head evidence for a verdict, where the task still names one to use and
// the visitor's tolerance changes the answer. Among those, the pair with the most evidence, then the closest on
// paper. If the record holds no such case: a settled verdict, and failing that simply the most evidence.
// Nothing is hard-coded: more matches can change the example.
async function showExample() {
  const button = $('example');
  button.disabled = true;
  try {
    $('flow-text').value = '';
    await searchFlows();
    const found = [];
    for (const flow of state.flows.flows) {
      for (const m of await ledger.modelsOnFlow(flow.test)) {
        for (const p of await ledger.partnersOnFlow(flow.test, m.model)) {
          if (m.model < p.model) found.push({ flow, a: m.model, b: p.model, pairs: p.pairs });
        }
      }
    }
    found.sort((x, y) => y.pairs - x.pairs);
    const judge = (c, profile) => ledger.verdict(c.flow.test, c.a, c.b, null, null, rules.min_pairs, profile, {});
    const namesOne = (v) => ['use', 'only one fit'].includes(v.outcome);
    const movedBy = async (c, personal) => (await judge(c, 'enterprise')).headline !== personal.headline;
    // a tie on paper: both have a published score and the two ranges overlap
    const scores = new Map((await ledger.scoresOf([...new Set(found.flatMap((c) => [c.a, c.b]))])).map((x) => [x.model, x]));
    const gap = (c) => {
      const [x, y] = [scores.get(c.a), scores.get(c.b)];
      return x && y && x.low <= y.high && y.low <= x.high ? Math.abs(x.score - y.score) : null;
    };
    const ties = found
      .filter((c) => c.pairs >= rules.min_pairs && gap(c) !== null)
      .sort((x, y) => y.pairs - x.pairs || gap(x) - gap(y));
    let best = null;
    for (const c of ties.slice(0, 12)) {
      const personal = await judge(c, 'personal');
      if (namesOne(personal) && (await movedBy(c, personal))) {
        best = c;
        break;
      }
    }
    // no such case in the record: among the pairs with the most evidence, a settled verdict that names a model to
    // use and that the visitor's tolerance changes; failing that a settled one; otherwise the most evidence
    let settled = null;
    for (const c of best ? [] : found.slice(0, 12)) {
      const personal = await judge(c, 'personal');
      if (personal.verdict !== 'better') continue;
      settled = settled || c;
      if (namesOne(personal) && (await movedBy(c, personal))) {
        best = c;
        break;
      }
    }
    best = best || settled || found[0];
    if (!best) return;
    await chooseFlow(best.flow);
    await chooseFirst(best.a);
    drawFirst();
    await chooseSecond(best.b);
  } finally {
    button.disabled = false;
  }
}

// ---- start --------------------------------------------------------------------------------------------------

// The visitor's choices, read again from the graph now that it holds more: the same workflow and models, with
// whatever the new records changed.
async function showAgain() {
  const { task, a, b } = state;
  await searchFlows();
  const flow = task && state.flows.flows.find((f) => f.test === task);
  if (!flow) return;
  await chooseFlow(flow);
  if (a && state.task === task) await chooseFirst(a);
  if (b && state.a === a) await chooseSecond(b);
}

// What the top of the page says once the live record has been looked at: how much it added to the copy the page
// was published with, or that it could not be read. Nothing chosen yet: the list of workflows is simply drawn
// again. Otherwise what is on screen was read before the new records arrived, and a button reads it again.
async function recordArrived(caught) {
  const note = $('record-note');
  if (!liveRecord.address || !note) return;
  smallPrint();
  const n = liveRecord.added.length;
  if (caught.problem && !n) {
    // A copy of the page served from a clone is not an outage: the hosted live record answers the published
    // page only, so a browser on this machine is not let in. Say that, and where the growing record is.
    const here = ['localhost', '127.0.0.1', '[::1]', ''].includes(location.hostname);
    const elsewhere = !/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])([:/]|$)/.test(liveRecord.address);
    note.textContent =
      here && elsewhere
        ? 'This copy of the page runs from your own machine, and the hosted live record only answers the published page. So this is the record as it ships in the repository: complete up to the last import. To race two models live from this copy, with your own API key, start it with “uv run ledger serve --page” beside a runner (the README has both commands). ' + PROVIDER_RULES
        : 'The live record could not be reached just now, so this is the record as this page was published.';
  } else if (!n) {
    note.textContent = 'Live record: connected. Nothing is newer than this page.';
  } else {
    const matches = (await ask('MATCH (r:Run) RETURN count(r) AS n', {}))[0].n;
    note.replaceChildren(
      `Live record: ${n === 1 ? '1 record is' : `${n} records are`} newer than this page (races run since it was published). ${n === 1 ? 'It is' : 'They are'} in the graph now, ${matches} in all, and counted like the rest.`,
    );
    if (!state.task) await searchFlows();
    else if (caught.added.length) note.append(' ', el('button', { type: 'button', id: 'record-show', class: 'quiet small', onclick: (event) => (event.target.remove(), showAgain()) }, 'Show this page with them'));
  }
  note.hidden = false;
}

async function start() {
  const status = $('status');
  // before the graph is built, so keys left in the tab go even if it cannot be, or the visitor leaves first
  published().then((p) => p.own_keys || keyStore.set({}));
  try {
    ({ ledger, rules, questions: questionsText } = await ledgerReady);
    state.profile = rules.policy.default_profile;
    const stats = await graphReady;
    status.textContent =
      `Ready: ${stats.matches} matches (${stats.pairs} judged pairs), ${stats.models} models, built in ${Math.round(stats.total_ms)} ms.`;
  } catch (error) {
    status.textContent = `The graph could not be built in this browser: ${error.message}`;
    status.classList.add('error');
    return;
  }
  // The live record, if one is published: records newer than this page join the graph. One that answers at once
  // is counted before the first workflow is listed; a slower one (a host waking up) is not waited for. Asked
  // first, so nothing below delays it.
  const caught = catchUp();
  await setUpKeys(); // keys kept from earlier in this tab, so the first look at the runner knows of them
  announceLive();
  setUpSignIn();
  await Promise.race([caught, new Promise((done) => setTimeout(done, 1200))]);
  caught.then(async (first) => {
    await recordArrived(first);
    // a host that was asleep may not answer the first look in time: one more, once it has had time to wake
    if (first.problem) setTimeout(async () => recordArrived(await catchUp()), 15000);
  });
  $('flow-text').disabled = false;
  $('flow-go').disabled = false;
  $('example').disabled = false;
  $('example').addEventListener('click', showExample);
  $('start-over').addEventListener('click', startOver);
  let timer = 0;
  $('flow-text').addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(searchFlows, 250);
  });
  $('flow-form').addEventListener('submit', (event) => {
    event.preventDefault();
    clearTimeout(timer);
    searchFlows();
  });
  $('open-only').addEventListener('change', (event) => {
    state.openOnly = event.target.checked;
    if (state.a) drawSuggestions();
  });
  await searchFlows();
}

start();
