# Gladiator Ledger: the browser demo

One static page that answers Ledger's question in the visitor's browser: of these two AI models, is each fit for
*this* task, which did it better, and what should I build? There is no server and no API key, and it makes no
network request beyond the files in this folder unless a race runner is attached (below).

**The look** is Gladiator Bench's (gladiator-core `design/DESIGN.md`): `tokens.css` is a copy of that design's
tokens, and `fonts/` holds its three fonts (Archivo, Inter, JetBrains Mono, SIL Open Font License 1.1, licences
beside them). `styles.css` maps this page's own names onto the tokens. Like everything else here they are files in
this folder, so the page still loads nothing from anywhere else.

On load the page starts the Relate graph engine (WebAssembly) in a worker, builds the same graph the `ledger`
command line uses from `data/graph.json`, and then asks it the same Cypher questions. The visitor picks a
workflow and two models that have played each other on it, chooses whose tolerance for mistakes applies, and gets
the result as a fight card: the two models, the evidence as a graph (a row per sealed match record, a cell per
scenario, each cell saying how both models ended), the comparison, every fault with a level
they can change, one verdict, and the build spec (the same Markdown `ledger spec` writes). Any scenario replays
as a race, step by step, from `data/replays/`. On a window 1280 px wide or more the result stands in two panes:
the answer, the race and the reports on the left, and the graph on the right, where it stays in view. On a
narrower one it reads top to bottom.

**The steps, in the graph.** The graph the page builds on load stops at the attempt. When a question is about how
a model worked, the page fetches the steps of the scenarios it needs from `data/steps/` (one small file per match
record), expands them to the rows the command line loads, and writes them into the same graph with the same
statements. One scenario is enough for the picture in the evidence box and under a replay: that world's records
as nodes, linked as the world's answers link them, with a line for each model where it had read a record before
deciding (dashed: only afterwards; red and dotted: never). Under a replay it fills in as the race plays, and the
same thing is there item by item as a table. "How they got there" loads every scenario of the task (about ten
seconds) and asks each process question of them; the level a visitor gives one is judged in the verdict like
any other fault.

**Live races.** The data is every finished, sealed match on file. The page can also ask a Gladiator race runner
for one fresh scenario (or a batch of them) and show it as it happens: open it with `?runner=<address>` for a
runner on your own machine (`uv run ledger serve --page` serves this folder beside the live record and prints
that address), or set the address in `data/live.json`. An address in the page's own address (`?runner=`,
`?record=`) is used only when it is on the visitor's own machine (`localhost` or `127.0.0.1`), because anyone can
write a link: any other is left unused and the page says so at the top (`ownAddress` in `app.js`). A copy of the
page published elsewhere names its runner and live record in `data/live.json`. With no runner it says a live race runs on your own
machine with your own API key, and where the two commands are; a hosted runner is by invitation. A live result is shown with its sealed record at once, beside the recorded
evidence. It counts in the verdict once its record has been imported (`ledger import --runner`, which the
`Import live races` workflow runs) and this folder's data has been rebuilt from it.

**The budget a live race is played under.** A runner may hold more than one budget per attempt (`tracks` in its
`/options`, smallest first, each with the cap of one race) and says which each model is raced under (`placed`):
a model raced under a smaller budget than it can finish within is cut off, not beaten. The page picks for the
pair (`conditionsFor` in `app.js`): the budget their record was played under, where the runner has it and it is
large enough for both, so the race can join that record; with no record, the smallest that fits both. It says
which and why beside the button, with the cap of that race, and sends it with the race (`track`). A runner with
one set of conditions is sent none. A model on the runner's list that has no attempt anywhere in the record is
marked "not yet tried here" on its card; where the record cannot give an estimate the panel says so, and the cap.

**A race paid for with the visitor's own API keys.** A hosted runner may take them (`gladiator serve --own-keys`;
`own_keys` in its `/options`). The page then shows a key box at the top (`#keys`, `setUpKeys` in `app.js`): four
hidden fields, Anthropic, OpenAI, Google Gemini and OpenRouter, each named with its `.env` variable, any number
filled and at least one to race, with what happens to a key said in full beside them. With keys in, step 2 lists
the models of those providers only (a box shows the rest, as record only), the live panel names any key a pair
still needs, and its "Add my own API keys" button opens the same box. A key goes to the runner inside the request
that starts a race, for the providers that race needs. The page keeps your keys in that browser tab, and a reload
keeps them. Closing the tab normally clears them, and "Forget my keys" clears them in that tab. A restored or
duplicated tab can still hold a copy. They are never in local storage, the address, the page or a report. Such a
race is one scenario (no batches), needs no sign-in and touches none of the runner's budgets; the panel shows its cap
and how many one visitor may start in an hour. A key the provider refuses comes back as the runner's own sentence, with nothing run. For a published runner the
page learns that it takes keys from `"own_keys": true` in `data/live.json`, so it can show the box without
contacting the runner first; nothing is sent until keys are added. Without that entry, or with a runner named in
the address (`?runner=`, which pays with the key it holds), the box is not shown. The project's own runner has this
off since December 2026. The runner's word wins over the page's: when its `/options` has no `own_keys`, the box goes
and the keys kept in the tab are cleared, and the page asks again right before it sends a race with a key in it. A
page published without the box clears any keys the tab still holds as it loads.

**No sign-in button.** The page has no sign-in button or code box (owner, 2026-11-28). An invitation link
(`?invite=...`) still signs a browser in for the hosted runner's own budgets, for the project's own testing.
The sign-in a browser keeps goes back only to the runner that gave it: the published runner's is read only while
the page is using the published runner, and a runner named in the address keeps its own under its own name.

**Site navigation.** The top bar is the same on every Gladiator Bench address (gladiator-core
`design/DESIGN.md`, "Site navigation"): the brand and Home go to gladiatorbench.com, then Ledger (marked as the
page that is open) and the source; the foot repeats the way home.

**The live record.** Or at once, where the page reads a live record: Ledger's own small service (`ledger serve`,
`ledger/live.py`) that keeps the whole record in one Relate store and takes in each race as the runner files it.
Open the page with `?record=<address>` for one on your own machine, or set `record` in `data/live.json`. On load
the page asks it which records it holds and loads the ones this folder's data lacks into the graph in the tab
(`addRun` in `worker.js`); their steps and replays come from the service too. When a race started from the page
ends, the page asks again, loads the race and reads the verdict again, leaving the race on screen. These are plain
reads of public records, and every question is still answered in the tab. With no live record, or one that does
not answer, the page is this folder's copy, and it says which.

**What the page may load and contact.** `index.html` carries a Content-Security-Policy (a `<meta>` tag, the
first thing in the head after the character set, because GitHub Pages sends no headers of our choosing). It
starts from nothing and names what the page uses: its own scripts, styles, fonts and pictures, WebAssembly for
the graph database, and for live races and the live record the two addresses in `data/live.json` and a service
on the visitor's own machine (`localhost`, `127.0.0.1`). No script from another site or written into the page
runs, text is never run as code, and no form is sent anywhere. So the page's own code sets a style on the
element (`fill` in `app.js`), never as an attribute, and `index.html` holds no inline script, style or
`onclick=`. A copy published with another runner or live record adds its address to `connect-src`;
`tests/test_page_head.py` fails when `data/live.json` and the policy disagree, and `site/check.cjs` checks in a
real browser that the policy is enforced and refuses nothing the page does. A `<meta>` policy cannot say who
may frame the page (`frame-ancestors` is a header only).

## Files

| File | What it is |
|---|---|
| `index.html`, `styles.css`, `app.js` | the page and its three steps |
| `ledger.js` | the answers: a JavaScript mirror of `ledger/cli.py` and `ledger/spec.py` |
| `pyformat.js` | number and JSON formatting that matches Python's, so wording and the spec file are identical |
| `worker.js` | the engine worker: builds the graph once, then runs Cypher sent by the page |
| `data/` | generated: rows and Cypher (`graph.json`, `questions.json`), shared constants (`rules.json`), the answers the Python computed (`expected.json`), one replay file per match record (`replays/`), the same steps as rows for the graph (`steps/`), and the runner's address (`live.json`) |
| `vendor/relate-wasm/` | the engine, `@relate/relate-wasm` (see `VERSION.txt` there) |
| `check.cjs` | compares the page's answers with `data/expected.json` |
| `check-live.cjs` | starts the real `ledger serve` beside a stand-in runner, serves the page as it was before the last four records, plays them over again, and compares the page with one built from all the data and with `data/expected.json` (needs `uv`) |

## Rebuild the data

From the repository root, after the shipped store or the records change:

```bash
uv run ledger site
```

This rewrites `site/data/`. Do not edit those files by hand.

## Serve it locally

Any static file server works. The page must be served over http(s), not opened as a `file://` URL, because
browsers do not start module workers or WebAssembly from local files.

```bash
python3 -m http.server 8000 --directory site
# then open http://localhost:8000/
```

## Check it

Needs Node.js and Playwright with Chromium.

```bash
node site/check.cjs
```

It serves this folder on a free local port, opens the page in headless Chromium, waits for
`window.ledgerDemo.ready()`, and compares every verdict, spec (and the JSON inside its Markdown), flow search and
opponents answer with `data/expected.json`, numbers within 1e-9. It exits non-zero and prints what differed on any
mismatch, console error, failed request or request to another host.

The same answers are available in the browser console as plain data: `ledgerDemo.flows(text)`,
`ledgerDemo.opponents(model, openOnly)`, `ledgerDemo.verdict(task, a, b)`, `ledgerDemo.spec(task, a, b)` and
`ledgerDemo.specMarkdown(task, a, b)`. `ledgerDemo.cypher(query, params)` runs one Cypher statement on the graph
in the tab (a copy in memory: nothing there reaches the record), for example
`ledgerDemo.cypher('MATCH (m:Model) RETURN m.name')`.

## Host it

Copy this folder to any static host (GitHub Pages, Netlify, an S3 bucket, a plain web server). Every URL is
relative, so it works from any path. The host should send `.wasm` files as `application/wasm` (most do); the
engine file is about 7 MB, and smaller in transit if the host compresses it.

## Credits

Published model scores are used only to suggest a fair opponent, never to rank or recommend. They come from
Epoch AI, "Capabilities & benchmarking" (the Epoch Capabilities Index), epoch.ai/benchmarks, licensed CC BY 4.0;
see `data/epoch/README.md` in the repository root.
