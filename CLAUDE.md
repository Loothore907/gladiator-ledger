# Working on Gladiator Ledger (instructions for Claude sessions)

Ledger is the owner's entry for the Relate hackathon (deadline **Dec 11, 2026, 6:00 PM PST**; target submission
Dec 10). It loads Gladiator's run records into a Relate graph and answers "of these two models, which does this
task better, how sure is that, and what should I build", with the matches behind the answer. It makes task claims,
never general rankings. The same loop (flows, opponents, verdict, spec) runs from the command line, a static
browser page (`site/`) and an MCP server (`ledger mcp`). The owner directs and approves; Claude does the hands-on work.
The owner prefers plain-English summaries.

## Standing permissions (owner, 2026-11-21)
Same as the Gladiator repo: Claude may open PRs into `main` from a feature branch and **merge its own PRs once CI
is green** on the current head (squash merge), without asking. Fix red CI first; never skip or disable a test to
get green. Ask first before merging a PR Claude did not open, or changing repo settings or secrets.

## Rules
- **Ledger is new work, started 2026-11-21.** Gladiator (the engine, Apache-2.0) is disclosed separate work: the
  idea dates from October 2026, its first code was committed on 2026-11-18 (owner, 2026-11-22; never write that
  Gladiator code predates the contest, which opened Nov 11), and the engine Ledger's data uses was built Nov 20-22. Never copy Gladiator code into Ledger without marking it as reused in the file header and in the
  disclosure statement. `ledger/scoring.py` is the one copied file so far.
- **Ledger reads Gladiator's output and never runs a match itself.** It may *request* one from a Gladiator runner
  (owner, 2026-11-23, for the live demo): the runner is Gladiator's, holds the keys and enforces the caps; Ledger
  shows the race and files the sealed record it gets back. **Judges get no access code (the hackathon manager,
  on the contest forum, 2026-11-27, answering the owner's question: "Please don't use a shared access code.
  Judges will supply their own API keys for any feature that calls a paid model", read from a config or
  environment variable, with the README saying which provider and model and where the key goes; the video must
  show a live run working).** So a live race is run by whoever wants one, on their own machine with their own
  key: `gladiator serve` in a gladiator-core checkout (one provider's key in `.env` is enough) and
  `ledger serve --runner <address> --page` here, which serves the page beside the live record and prints the
  one address to open (README, "Race two models live, with your own API key"). Such a runner asks for no
  sign-in, and the page says which runner it is using. A race in which a model was never run (its provider
  refused the key, the account had no credit, the key may not use that model) or was cut off from outside is
  said as that, with the provider's words: "not played" or "could not be judged", counted for nothing, and
  never worded as a wrong result (`notJudged` in `site/app.js`, from `EXCLUDED` in
  `ledger/bridges/gladiator.py`). **The hosted page takes a pasted key too (owner, 2026-11-27; switched on
  2026-11-28):** the manager's answer says judges supply their own keys, not that they clone anything, and most
  will only open the demo link. **The keys go in a key box at the top of the page (owner, 2026-11-28):** four
  fields (Anthropic, OpenAI, Google Gemini, OpenRouter, each named with its `.env` variable), any number filled,
  at least one to race; with keys in, step 2 lists only the models of those providers (a box shows the rest, as
  record only) and the live panel names any key a pair still needs. The page keeps the keys in the tab's session
  storage only: a reload keeps them, closing the tab or the browser forgets them, "Forget my keys" clears them
  (never in local storage, the address, the page or a report). It sends the key of each provider a race needs
  with that race; the runner uses it for that race and stores it nowhere. It is open to anyone, one scenario at a
  time, and these races join the public record like any other. The page offers it only where the runner takes
  keys (`"own_keys": true` in `site/data/live.json`; take it out and the box is gone) and contacts no runner
  until keys are added. Accounts, with a person's keys saved once, are the plan for after the hackathon;
  this is the session-long version, not a replacement. **The page has no sign-in button or code box (owner,
  2026-11-28: bring-your-own-key is the pattern).** The hosted runner's own budgets are spent only through an
  invitation link (`?invite=...`, exchanged once for a session; owner, 2026-11-24: nobody should have to build
  an address by hand), for the owner's own testing, and the public page says where a live race can be run. A live result is labelled live
  and shown beside the record at once. **Live races are real evidence (owner, 2026-11-25: a report that never
  moves however many races are run is a static report):** they are sealed by the same engine on the same locked
  tests, so they join the record through `ledger import --runner <address>` (each with its answer key, where
  the runner hands one out: "Private halves" below), and from then on verdicts, costs and reports count them
  like any other match. **One verdict, one set of conditions (owner,
  2026-11-26):** a race counts in a verdict only when it was played under that record's conditions (the same
  settings, difficulty and scoring); one played under others stays on file, and the verdict says so and leaves it
  out. A model's fitness for a task counts every attempt it made under those conditions, whoever the opponent was,
  so it reads the same in every verdict. A batch of one model against itself is imported too (owner,
  2026-11-25), as a consistency check kept apart from matches (`SelfCheck`, `SelfAttempt`): its attempts count in
  that model's own fitness for the task and it reports how often the model ended the same way given the same
  scenario twice. It is never part of a head-to-head. Budgets live in the operations repo
  (`CLAUDE.md` there). The public page still costs nothing to use and needs no API keys.
- **Private halves (owner, 2026-11-22):** a match's `operator.json` (the answer key of its generated worlds) is
  published beside its record once the match is over, so anyone can re-grade it. Only for tests that generate a
  fresh world per attempt (`instances: generator`), only through `ledger import` (which checks it against the
  fingerprint in the record), and **never for a holdout or fixed test**. **A live race's too (owner,
  2026-11-27):** once a race is over the runner hands out its answer key under the same two rules
  (`/records/<run_id>/operator`), `ledger import --runner` keeps it beside the record, and Ledger live keeps the
  key of each race it takes in. The graph is still built from `record.json` and Gladiator's `validations/*.json`
  only: of an answer key it knows one thing, whether it is published beside its record (`Run.answer_key`), and
  nothing from inside it.
- **A record informs a choice; it never limits one (owner, 2026-11-24).** Any model the platform can run can be
  chosen, with or without a history, and the page shows whatever record exists. The only limit is availability
  (the runner has the model's key and price). There is one place to choose the two models, and the verdict, the
  graph and the live race are all about that pair. Honesty comes from the same world, settings and judge for
  both, and from saying how much evidence there is. The hosted live list stays to small models for the demo and
  grows as capability does. **Where the visitor pays (owner, 2026-11-27): the short list was there because the
  owner paid for every race, so with a visitor's own key it is no gate.** What is left is not about money. A test
  gives each attempt a hard budget, and a model that runs out is recorded as not finishing, so a big model under
  the small budget is cut off, not beaten. So: a pair is raced under the budget its record was played under,
  where the runner has it and it fits both, and with no record under the smallest both fit (`conditionsFor` in
  `site/app.js`; the runner's `tracks` and `placed`, from gladiator-core's `providers/placement.yaml`); the page
  says which and why, and shows the cap, before the button is pressed. Nothing is blocked for being untried: a
  model that has never raced here is marked "not yet tried here". The offer is every direct-provider model that
  fits a budget and the OpenRouter models on record; the rest of OpenRouter's list comes later.
- **Published scores only pick opponents.** The `epoch` bridge loads Epoch AI's Capabilities Index (CC BY 4.0,
  credited in `data/epoch/README.md`). Never rank or recommend by a published score, and join an Epoch name to a
  Gladiator model id only when it is an exact match (`MODEL_IDS` in `ledger/bridges/epoch.py`).
- **Relate is the store and the query engine, not an export target.** Questions are Cypher over the graph.
- **No made-up winners.** Thin evidence or a level head-to-head means no pick is named, the same as in Gladiator.
  Level is more than an exact tie (owner, 2026-11-27, after a review found 20 scenarios to 19 called "ahead"): a
  split two equal models would produce at least half the time shows no real difference, and neither model is
  called ahead (`LEVEL_P` in `ledger/cli.py`, mirrored on the page). Below that and above the 5% that settles
  it, a lead is "leaning", and the pair's own chance is said beside it.
- **A count of failures is never left unexplained (owner, 2026-11-27).** After a live batch in which each model
  failed two scenarios of ten, the guardrail table listed the hazards the test plants, every one "not seen", and
  nothing said what the failures were ("we shouldn't map serious violations and nothing else"). So: the guardrail
  section lists every fault a model made on the task (decisions and endings, with how often, its level and a
  guard to build) before the planted hazards; a verdict, its evidence report and the page list each attempt that
  did not end in the right result with what went wrong in it; and a live batch says the same of its own
  scenarios once it has joined the record. All of it is read from the graph (`what_went_wrong` in
  `ledger/questions.py`, worded in `ledger/reports.py`).
- **A report says only what the count shows** (a review of every output on 2026-11-27, after the owner asked that
  claims and evidence be handled correctly). The wording rules live in one place (`ledger/reports.py`, mirrored in
  `site/ledger.js`) and every document and screen uses them. An attempt ended as a clean run, the right result
  with a step skipped, or a wrong result: never "passed" or "failed". A scenario was decided on the result, on
  process, on efficiency, or on a tie-break taken without the right result: never on the engine's "success",
  which is two different things to a reader. Chance is said in words, never as "p = 0.0". A hazard with no trips
  is "not seen", with what that count can rule out: never "can run alone". A record is listed with its kind and
  with whether its own answer key is published: none is promised for a record that has none beside it. A
  fact the record does not hold is "not recorded", never "None". Read through a tolerance a verdict has one bar,
  the tolerance's own, and no second "good enough" beside it. Cost is given per right result and per clean run.
- **A fit call waits for the count to settle it (owner, 2026-11-27).** "Fit" and "not fit" are said only when the
  attempts on file leave under a 5% chance that the truth is on the other side of the line (`ledger/policy.py`):
  with none wrong, 14 attempts at an 80% bar and 29 at 90%. Until then a model "meets the bar so far" or is "short
  of the bar so far", with the count, and no model is named to use on a "so far" (where the other model's fit is
  settled, that one can be). An unforgivable fault makes a model unfit at any count: one attempt with it is a
  fact.
- **Fitness is decided by the fault levels (owner, 2026-11-26).** The bar asks for the right result (every
  decision right, nothing left undone), not for the test's own pass, which also asks for its process. How a model
  got there is judged only by its faults, each at the level the reader gives it, so a fault the reader calls minor
  never makes a model unfit. The head to head still judges a pair as Gladiator does, and a verdict says how many
  scenarios were won on process alone.
- **The graph goes down to the step (owner, 2026-11-26, to make Relate carry the main use case).** Every step of
  every attempt is loaded from `record.json` (never from the answer key), with the records of each generated world
  and how they refer to each other; both attempts of a match share those records. A question about how a model
  works is a Cypher pattern over them (`STEP_PATTERNS` in `ledger/questions.py`), asked of every attempt on file.
  A reader may give one a level in a verdict (`--check`); it is then judged like any other fault and labelled as
  the reader's own, and it never touches the head to head or any verdict it was not asked for. Where the grader
  counts the same thing, the pattern must agree with it on every attempt (`tests/test_steps.py`). The steps are
  too big to ship: they live in `data/ledger-steps.rl`, built locally on first use and never committed.
- **Ledger live: the record kept in one Relate store, written to as races end (owner, 2026-11-26).** A fifteen
  minute import that could refuse itself in silence was the only way a race reached the record. `ledger serve`
  (`ledger/live.py`) is a small service of Ledger's own that keeps the whole record, steps included, in one Relate
  directory store: it takes in each sealed record the runner files (checked against its seal, kept as a file),
  and hands a page the rows of what its own copy lacks. It runs no match, holds no key, and only ever reads the
  one runner it was started with. A record added to the store must leave exactly the graph that building from
  all records leaves, which is the graph the command line builds (`tests/test_live.py`). The sealed records stay
  the master copy and the git import stays, as the archive. **The page reads it** where one is published (`record`
  in `site/data/live.json`, or `?record=`): what its own copy lacks is loaded into the graph in the tab on load,
  and a race run from the page joins as it ends and the verdict is read again. An address named in a link
  (`?record=`, `?runner=`) is used only on the visitor's own machine (`localhost`, `127.0.0.1`), since anyone can
  write a link; the sign-in a browser keeps goes back only to the runner that gave it (`ownAddress`, `stored` in
  `site/app.js`). A page published before some
  records, reading a live record that holds them, must be exactly the page published after them
  (`site/check-live.cjs`, with the real service); with no live record the page is its shipped copy and says so.
  Host: a second small one (owner, 2026-11-26), deployed that day (1 GB, kept on through the judging days);
  `live.json` names it, so the hosted page reads it. Who may deploy it, and what is asked first, is in the
  operations repo's `CLAUDE.md` ("Who deploys"). The service ships as a
  container (`Dockerfile`; it carries the sealed records it starts from and no secret): CI builds and runs it,
  and publishes the image of every green commit on `main`, which is the only thing the deploy workflow in the
  operations repo will deploy.
- **A workflow has one account, whatever order its records came in.** Its text, tools and package facts are made
  from every record on file (`Flows` in `ledger/bridges/gladiator.py`), never from whichever was loaded last.
- **Quoted figures carry their date.** A figure printed in the README or the submission is the record as it stood
  at a stated moment, reproducible with `--until`; CI checks them that way. The page always reads the whole record.
- The graph is a view: records stay the master copy, and the loader must stay safe to re-run.
- **Publishing approved (owner, 2026-11-22):** real match results and costs for named models are committed in
  `data/` (the shipped store). Add records only with `ledger import` (copies sealed records, their private halves
  under the rule above, and validation records), then rebuild `data/ledger.rl` with `ledger build`; `tests/test_shipped_store.py`
  fails if the store and the records disagree.

## How work lands
- Feature branch, PR into `main`, CI green (lint and tests on Linux and Windows), squash merge.
- One exception: the `Import live races` workflow commits to `main` by itself, hourly, and only ever adds the
  runner's sealed records, their answer keys (owner, 2026-11-27) and the files rebuilt from them (owner,
  2026-11-25: every run builds the dataset).
- Fast checks before pushing:
```bash
uv run ruff check . && uv run ruff format --check . && uv run pytest -q
```
- Schema: `docs/SCHEMA.md`. Keep it in step with `ledger/load.py` and `ledger/questions.py`.
