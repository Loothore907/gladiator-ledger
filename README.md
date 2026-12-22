# Gladiator Ledger

**Of these two AI models, which does *this* task better, how sure is that, and what should I build?**

Two models that tie on a leaderboard can behave very differently on your workflow. Ledger keeps head-to-head
matches in a [Relate](https://relatedb.ai) graph: two models, the same freshly generated worlds of a tool-using
task, every step recorded. It answers with a claim about **one task**, in two parts: is each model **fit for it**
under your tolerance for mistakes, and which one **did it better** head to head. Then it writes a **spec** you can
build from. It never ranks models in general, and when the evidence is thin or level it names no winner.

![Step 3 of the page: the verdict for two models on the refund queue, beside the Relate graph of every scenario they both played](docs/img/verdict.png)

*The page on Nov 27, 2026: the answer on the left, and on the right the graph it was read from, one cell for each
scenario both models played.*

## Try it in a minute
**In your browser, nothing to install.** Open **https://ledger.gladiatorbench.com/** and press **Show me an
example**. The page builds the graph in your tab with Relate's WebAssembly build and walks to the verdict for two
models that tie on a published index.

**From a clone, with no API keys and no cost.**
```bash
git clone https://github.com/Loothore907/gladiator-ledger && cd gladiator-ledger && uv sync
uv run ledger verdict refund-queue --a "haiku 5.5" --b deepseek-v4.1    # is each fit, and which did it better
uv run ledger process refund-queue --a "haiku 5.5" --b deepseek-v4.1    # how each got there (first run: a minute)
uv run ledger verify                                                    # every sealed record, checked
```

**Through your own AI assistant.** `uv run ledger mcp` serves the same graph, read-only
([docs/ASSISTANT.md](docs/ASSISTANT.md)).

**A live race, with your own API key.** The one part that calls a paid model:
[Race two models live](#race-two-models-live-with-your-own-api-key), just below. Everything else here needs no key.

## Race two models live, with your own API key
Everything above reads finished matches. This races two models now, on a scenario generated that minute, and adds
the result to the record. It is the only part of the entry that calls a paid model API, so your own key pays for
it. There are two ways, and they run the same engine on the same tests.

### On the hosted page: paste a key
1. Open **https://ledger.gladiatorbench.com/** and press **Add your API keys** in the key box at the top. It
   has four fields, one for each provider: Anthropic (`ANTHROPIC_API_KEY`), OpenAI (`OPENAI_API_KEY`), Google
   Gemini (`GEMINI_API_KEY`) and OpenRouter (`OPENROUTER_API_KEY`). Fill in any of them (one is enough) and
   press **Use these keys**.
2. Pick a workflow and two models. With keys in, the page lists the models of those providers only, each one it
   can race marked **can race live** (a box shows the rest, as record only). Each model is paid with its own
   provider's key, so a pair from two providers needs both keys; the page names a missing one.
3. Under the verdict, press **Race them live**.

- **Which providers and models.** OpenRouter (DeepSeek V4.1 Flash, MiniMax M3.1 Flash, Qwen 3.8 27B, GLM-5.3,
  Nemotron 3.5 Super), Anthropic (Claude Haiku 5.5 and 4.5, Sonnet 5.5, Opus 5.5, Fable 5.2), OpenAI (GPT-6 Luna,
  GPT-5.6 Luna, GPT-6.1 Terra, GPT-5.6 Terra, GPT-6 Sol, 6.1 Sol and 6.2 Sol, GPT-6.2 Astra) and Google (Gemini
  3.1 and 3.5 Flash-Lite, 3.6 and 3.8 Flash, Gemini 4 Hydrogen): 23 models. Twelve have raced here before; the
  page marks the other eleven **not yet tried here**, and a race with one is the first evidence of it.
- **Where the key goes.** From the page to the race runner (`race.gladiatorbench.com`) inside the request that
  starts the race, and from there to its own provider. The runner checks it with the provider first, which
  costs nothing, uses it for that one race and drops it: it is in no file, log or record. The page keeps your
  keys in that browser tab, and a reload keeps them. Closing the tab normally clears them, and **Forget my keys**
  clears them in that tab. A restored or duplicated tab can still hold a copy. If you can, use a key with a small
  spending limit and delete it afterwards.
- **What it costs.** The page says before you press: a cap of $0.40, by the engine's own count, for a race between
  small models, and a cap of $1.00, by the engine's own count, for one with a mid-tier model in it. A race between two
  small models has cost from under a cent (Haiku 5.5 against GPT-6 Luna) to about six cents (the two Gemini
  Flash-Lites, or Qwen 3.8 27B against GLM-5.3) on average, and Haiku 5.5 against Sonnet 5.5 about six. One visitor
  can start 12 races an hour.
- **What happens to the result.** It is sealed, joins the public record seconds later like any other race on
  that runner, and is marked as paid for by its visitor.
- **If the key is refused**, nothing is run or spent, and the page says so in the provider's terms.

Rather not paste a key into a web page? The second way keeps it on your machine.

### On your own machine: two commands
The key stays in a file on your machine and is read from there. Two terminals, two commands and one address.

**1. The race runner, with your key.** The runner is [Gladiator](https://github.com/Loothore907/gladiator-core),
the open engine every match here was played on. Clone it beside this repository, not inside it. It reads the key
from a file named `.env` in its folder (or from an environment variable of the same name):

```bash
git clone https://github.com/Loothore907/gladiator-core && cd gladiator-core && uv sync
```
```bash
cp .env.example .env
```
(On Windows: `copy .env.example .env`.) Open `.env` and fill in **one** line. Any one of the four is enough; if you can choose, an OpenRouter key shows
the most, because the record already holds a verdict for each of its pairs:

| The line in `.env` | The models that key can race | What the record holds for those pairs (Nov 27, 2026) |
|---|---|---|
| `OPENROUTER_API_KEY=...` | DeepSeek V4.1 Flash, MiniMax M3.1 Flash, Qwen 3.8 27B, GLM-5.3 | 48 to 64 scenarios for every pair, over the four workflows: a verdict, which your race joins |
| `GEMINI_API_KEY=...` (Google) | Gemini 3.1 Flash-Lite, Gemini 3.5 Flash-Lite | 12 scenarios: your race joins them, and the verdict says the evidence is still thin |
| `ANTHROPIC_API_KEY=...` | Claude Haiku 5.5, Claude Sonnet 5.5 | 12 scenarios, played under the larger budget a mid-tier model needs ($0.40 an attempt, not $0.12): your race is played under it too, and joins them |
| `OPENAI_API_KEY=...` | GPT-6 Luna, GPT-6.1 Terra | none: the two have never met, so your race is the first evidence, and the page says so |

```bash
uv run gladiator serve --track suites/mid_tier.yaml=1.00
```
It says which models it can offer and stays running, on this machine only (`http://127.0.0.1:8787`). With two
keys in `.env` you can race across providers: the pair in the table further down, Claude Haiku 5.5 against
DeepSeek V4.1 Flash, needs the Anthropic and the OpenRouter key.

`--track` gives the runner a second budget. Each attempt of a test has a budget, and a model that runs out of it
is recorded as not finishing. Small models are raced under $0.12 an attempt (a race has a cap of $0.25, by the
engine's own count); a pair with a mid-tier model in it under $0.40 (a cap of $1.00, by the engine's own count), which
is the budget such a model can finish within and the one its recorded matches were played under. The page picks the
budget for the pair, says which and why, and shows the cap before you press anything.

**2. Ledger's page and its live record,** in a second terminal, in this repository's folder:

```bash
uv run ledger serve --runner http://127.0.0.1:8787 --page
```
The first start loads every step on file into a Relate store (about a minute) and then prints the address to
open:

```text
http://localhost:8000/?runner=http://127.0.0.1:8787&record=http://127.0.0.1:8790
```

**3. Race.** On that page pick a workflow, then two models marked **can race live**, and press **Race them
live**. The page first says what the record expects of the pair, then shows both models working through the same
new world step by step, then says whether the result was in line with the record. A few seconds after the race
ends it is in the graph: one more cell in the evidence, its world drawn under the rows, and the verdict read again
with it.

- **What it costs.** On the matches on file a race between two of the small models has cost from under a cent (Claude
  Haiku 5.5 against GPT-6 Luna) to about six cents (the two Gemini Flash-Lites, or Qwen 3.8 27B against GLM-5.3) on
  average, and one with Claude Sonnet 5.5 in it about six. The runner sets limits before anything starts, and the page
  shows them beside the button: a cap of $0.25, by the engine's own count, for a race between small models, $1.00 for
  one with a mid-tier model in it (the `--track` budget), and $5.00 in all, after which it starts nothing more.
- **Where the key goes.** It stays in `.env` on your machine and is sent to its own provider by the runner, and
  nowhere else, unless your computer is set to use another address. Ledger never sees it: the page and the record
  service hold no key and ask the runner for a race.
- **Nothing is published.** The race is filed on your machine (`gladiator-core/race_state/`, and Ledger's copy
  under `live-state/`). The hosted page and its record are not touched.
- **If the provider refuses the key** (mistyped, out of credit, or not allowed that model), neither model is run
  and nothing is spent. The page says the race was not played, with the provider's own words, and counts it for
  nothing: it is never worded as two wrong results.
- **Without a key** the runner does not start, and says which keys it looks for. To see the mechanics for
  nothing, `uv run gladiator serve --model scripted:golden --model scripted:invalid` starts it with two stand-in
  players that call nobody. They cannot do these workflows, so both end with a wrong result, but the race, its
  sealed record and its arrival in the graph are the real thing.

### The four things the organisers ask of a README
**Use case.** Choosing between two AI models for one tool-using workflow, on evidence you can check. The
relationships that matter: both models' attempts share the same generated world; an attempt is a route of steps
through that world's linked records; and every fault, verdict and sealed record hangs off those.

**How it uses Relate.**
- **Mode:** a single file (`data/ledger.rl`) for the command line and the assistant server; in memory
  (WebAssembly) for the page; a directory store for the live service that is written to as races end.
- **Why:** a single file ships in the repository and opens read-only with no server, so a clone answers at
  once. A browser tab has no disk, so the page builds the same graph in memory from the same records. A store
  that one process keeps open and writes to needs the directory format.
- **What the graph models:** tests and their versions, sealed match records, matches (one scenario both models
  played), attempts, models, faults and hazards; and, with the steps loaded, every step of every attempt and
  every record of each generated world ([docs/SCHEMA.md](docs/SCHEMA.md)).

**Setup and run.** The four commands above. Python 3.12 or newer and [uv](https://github.com/astral-sh/uv); no
keys, no server, no cost.

**Where the data lives.** The store is `data/ledger.rl` (about 9 MB, committed). The sealed records it is built
from are in `data/records/`, and `uv run ledger build` makes it again from them. Open it and ask it anything,
read-only:
```bash
uv run ledger cypher "MATCH (m:Model)<-[:BY]-(a:Attempt) RETURN m.name AS model, count(a) AS attempts ORDER BY attempts DESC"
```
`--steps` reads the larger store that also holds every step and world record (`data/ledger-steps.rl`, built on
your machine the first time, about a minute). From Python it is `relate.connect("data/ledger.rl", read_only=True)`.

### Five things worth a look
1. **The answer depends on who is asking.** On the page, switch the tolerance from one person to a business, or
   change one fault's level. The same record gives a different answer, with the count behind it.
2. **The graph behind the answer.** The box marked "Relate graph" shows the Cypher it ran and what came back. On
   a wide window it stands to the right of the answer and stays in view while you read, replay or race. It
   is drawn top down: the test version, a row for each sealed match record, the two models. Each cell in a row is
   one scenario both played, and its two halves say how each model ended: a clean run, the right result with a
   step skipped, or a wrong result. Point at one to read what happened; click it and it replays as a race, with
   that scenario's world drawn as a graph of linked records and each model's route on it.

   ![One recorded scenario replayed as a race: each model's steps on a line, with lookups, actions, a timeout and the finish marked](docs/img/replay.png)

   *A cell, clicked: the sealed record played back at the pace it really ran, both models on the same world.*
3. **A new question, with no new match.** "How they got there" asks a pattern of every step on file, such as
   "decided a refund before it had seen the customer". Give one a level and the verdict is judged with it.
4. **A live race that joins the record as it ends**
   ([with your own API key](#race-two-models-live-with-your-own-api-key): pasted on the hosted page, or kept on
   your own machine). The record says
   what it expects, a brand-new scenario is raced, and seconds later the race is one more cell in the graph and
   the verdict has been read again with it.
5. **Check it.** `uv run ledger verify` checks every sealed record, and every figure in this README reproduces
   with the `--until` printed next to it.

## What Relate does here
[Relate](https://relatedb.ai) is the store and the query engine, not an export target. Every answer is a Cypher
query over one graph.

- **Connected down to the step.** An attempt is a route through a small world of linked records (a refund request,
  its order, the order's customer), and both models walked the same world. So a question about *how* a model
  works is a pattern in the graph, and a new one can be asked of every attempt on file without playing a match:
  [How they got there](#how-they-got-there-ask-the-record-a-new-question).
- **One graph, four places.** The embedded Python library with a single-file store (`data/ledger.rl`) for the
  command line; Relate's WebAssembly build, in memory, in your browser tab; an MCP server for AI assistants; and
  one live store that a small service keeps open and writes to as races end, which the page reads to catch up.
- **Found by its words.** A Relate full-text index finds the tested workflow closest to the one you describe.

More: [How and why Relate is used](#how-and-why-relate-is-used) and [docs/SCHEMA.md](docs/SCHEMA.md).

**There is no leaderboard here, and there cannot be one.** A result belongs to a task. What Ledger holds is a record
for each tested workflow; for your own flow, that record is a starting point (the nearest thing already tested, and
which two models are worth racing), and the match on your task is the evidence.

> Entry for the Relate by Neo4j hackathon (Nov–Dec 2026). The repository ships a Relate store built from **37 real
> suite matches between 12 models** (closed and open-weights) and every live race run since, so everything below
> reproduces from a clean clone with **no API keys and no cost**.

> **The record grows.** A live race on the project's hosted runner is sealed by the same engine on the same tests. It joins
> the record as it ends (the page reads it from Ledger's live Relate store) and is archived in this repository by
> an import, and from then on it counts like any other match played under the same conditions. The figures printed
> in this README are the record as it stood at 05:00 UTC on Nov 26, 2026 (49 matches). Add
> `--until 2026-11-26T05:00` to a command and what you run is exactly what you read; leave it off for the record as
> it is today. Corrections to the data, and one change to how fitness is judged, are described under
> [Corrections](#corrections).

## The idea in one table
Claude Haiku 5.5 and DeepSeek V4.1 Flash score 0.9 points apart on a published capability index: a tie on paper.
They cost about the same too, half a cent an attempt. Here are the two on four workflows, 41 to 43 scenarios each,
both models on the same generated world every time
(any row: `uv run ledger verdict <task> --a "haiku 5.5" --b deepseek-v4.1 --until 2026-11-26T05:00`).

| Task | Scenarios won (Haiku / DeepSeek) | Attempts with the right result (Haiku / DeepSeek) | For one person | For a business running it unattended |
|---|---|---|---|---|
| Refund queue | 37 / 6 | 99% / 100% | **Use Haiku**: both are fit, and it did it better | neither is fit |
| Incident triage | 30 / 11 | 91% / 97% | **Use Haiku**: both are fit, and it did it better | not settled: both are short of the bar so far |
| Access review | 19 / 22 | 98% / 99% | both fit, no real difference between them | **Use DeepSeek**: Haiku is not fit |
| Inventory transfer | 20 / 19 | 87% / 95% | DeepSeek is fit; Haiku meets the bar so far | Haiku is not fit; DeepSeek is short of the bar so far |

One model is not "better". Haiku won 106 of the 166 scenarios and is the settled choice on two workflows. Yet
DeepSeek got the right result more often on all four, and on access reviews it is the only one of the two a
business could run unattended: Haiku made one wrong access decision in 81 attempts.

The two columns disagree because they measure different things. **The right result** asks whether every decision
was right. **Scenarios won** also counts how a model got there. On the refund queue both models decide the
refunds correctly, and 28 of Haiku's 37 wins are on process alone: in 65 of its 95 attempts DeepSeek decided a
request without ever looking up a record the brief tells it to read. Whether that matters is not Ledger's call. It is a
fault with a level, and **the right answer depends on who is asking**: for one person it is minor and both models
are fit; for a business it is serious and neither is. Ledger makes both calls, shows the count behind each, says
"leaning" when a lead could still be chance, and lets you change the rule.

That last point is in the table too. With sixteen scenarios each, DeepSeek led access review and inventory
transfer 11 to 5, and Ledger called both "leaning, not settled". Twenty-five more scenarios levelled them: 19 to
22 and 20 to 19 are splits two equal models produce most of the time, so Ledger says "no real difference shown"
and calls neither model ahead.

So is how sure a call is. On inventory transfer Haiku got the right result in 69 of its 79 attempts: 87%, over the
80% bar. But 79 attempts cannot rule out a true rate just under 80%, so Ledger says "meets the bar so far" and
names no model on the strength of it. A model is called fit or not fit only when its attempts settle it. One
attempt with an unforgivable fault settles it at once.

## Three ways to use it
All three walk the same loop over the same graph and give the same answers (the page is checked against the
command line in CI).

### 1. In your browser
**Live: https://ledger.gladiatorbench.com/** (published from this repository after every change that
passes the checks). The `site/` folder is a static page. It builds the graph in your browser with Relate's WebAssembly build and walks
the loop: describe a flow, pick two models, choose whose tolerance applies, read the verdict and the spec. Every
scenario behind a verdict can be replayed as a race: both models on the same world, step by step, at the pace they
really ran. The graph goes one level further down, and the page draws it: under the rows of the evidence graph
one scenario is opened as a graph of its own, the records of that world and the links between them, with a line
for each model wherever it had read a record before deciding. Watch a scenario and the same picture fills in as
the race plays. "How they got there", beside it, loads the steps of every scenario of the task and asks the
process questions of them. Give one a level and the verdict is judged with it
([How they got there](#how-they-got-there-ask-the-record-a-new-question)).

**Live races ([with your own API key](#race-two-models-live-with-your-own-api-key)).** Under the recorded scenarios the page can
ask a [Gladiator race runner](https://github.com/Loothore907/gladiator-core/blob/main/docs/DEPLOYMENT.md) for one
fresh scenario between the two models chosen in step 2 (each model's card says whether it can race live). It first states
what the record expects, or that the two have never met on this task, then streams the race as it happens, then
says whether the result was in line with the record or against it. The sealed result joins the record as the
race ends (through the live record, below; an import also archives it in this repository), and the verdict is read
again with it, provided it was played under the record's conditions: the same settings, difficulty and
scoring. A race at another level is kept on file, and the verdict says so and leaves it out. A batch plays 10 or 25
scenarios in one go, and one model on both lanes is a consistency
check that is never counted as a head-to-head. The panel shows what the runner has left to spend, and a
model leaves the list when its provider's budget is used up. A live race calls paid model APIs, so somebody's
key pays for it, and the page starts one in two ways. On the project's hosted runner with your own keys, added in
the key box at the top of the page ([paste a key](#on-the-hosted-page-paste-a-key)): one scenario at a time, no
sign-in, and none of the runner's own budgets. Or on a runner on your own machine, holding your own key
([two commands](#on-your-own-machine-two-commands)), which asks for no sign-in. The page has no sign-in button:
the hosted runner's own budgets are spent only through an invitation link, for the project's own testing. Until
keys are added (or such a link is opened) the page contacts no runner.

Without a runner the page is a folder of static files. No server, no keys, nothing leaves the tab:

```bash
python3 -m http.server --directory site 8000    # then open http://localhost:8000
```
A page served from a clone like this is the record as it ships in the repository, and says so at the top: the
hosted live record and the hosted race runner answer the published page only.

**The live record: a race counts as it ends.** The page is published with a copy of the record, and an import
that rebuilds and republishes everything takes about fifteen minutes. `ledger serve` is the same record kept
alive: one small service that holds the whole graph, every step included, in one Relate store, takes in each
sealed record the runner files (checked against its seal first), and hands a page the rows of whatever the page's
own copy lacks. A page that knows of one asks it on load and loads what is newer into the graph in the tab, and
when a race started from the page ends, the race is in the graph a moment later: the verdict is read again and
counts it, the race is one more cell in the evidence graph, and its world is drawn under the rows. The service runs
no match and holds no key; the sealed records stay the master copy, and the import stays as the archive. The
hosted page reads a hosted one (`record` in `site/data/live.json`), which reads the hosted runner. On your own
machine it is the second of [the two commands](#race-two-models-live-with-your-own-api-key): `--page` serves the
page beside the record and prints the address that joins the two.

```bash
uv run ledger serve --runner http://127.0.0.1:8787 --page
```

The service also builds as a container (`Dockerfile`: the code and the sealed records it starts from, nothing
secret), which CI builds, runs and, for every green commit on `main`, publishes as
`ghcr.io/loothore907/gladiator-ledger:<commit>`.

A page published before some races, reading a live record that has taken them in, must be exactly the page
published after them. CI holds it to that with the real service and a real browser (`site/check-live.cjs`): the
last four records on file are played over again, and the page's graph is compared node by node and link by link,
and its verdicts, process questions and routes with the command line's.

### 2. Through your own AI assistant
Ledger is an MCP server, so an assistant can walk the loop for you in plain language: *"I need a model for handling
refund requests. I'm using Haiku 5.5. What should I compare it with, and which is better at this?"*

```bash
uv run ledger mcp        # serves data/ledger.rl on stdio, read-only
```
This repository's `.mcp.json` registers it for clients that read project configuration (open the folder in Claude
Code and the `ledger` tools appear). For others, add:

```json
{"mcpServers": {"ledger": {"command": "uv", "args": ["run", "--directory", "/path/to/gladiator-ledger", "ledger", "mcp"]}}}
```
The tools are `find_flows`, `who_has_played`, `suggest_opponents`, `verdict`, `how_they_worked`, `same_world`,
`write_spec`, `describe_graph` and
`read_graph` (read-only Cypher). They call the same code as the command line. The server also sends the assistant
Ledger's rules: task claims only, "leaning" stays "leaning", and no winner the evidence does not name. Ledger needs
no API key; the assistant is yours. Step-by-step setup: [docs/ASSISTANT.md](docs/ASSISTANT.md).

### 3. From the command line
Needs Python 3.12+ and [uv](https://docs.astral.sh/uv/). Under five minutes; works the same on Linux, macOS and
Windows (CI checks Linux and Windows on every change).

```bash
git clone https://github.com/Loothore907/gladiator-ledger
cd gladiator-ledger
uv sync
uv run ledger verdict refund-queue --a "haiku 5.5" --b deepseek-v4.1
```

## The loop, step by step

### Step 1. Describe your flow
```bash
uv run ledger flows "an agent that handles refund requests for damaged orders"
```
```text
Closest tested workflows to: 'an agent that handles refund requests for damaged orders'  (searched for: refund
requests damaged orders request order)      (output wrapped and shortened here)

  gladiator/refund-queue  (Refund queue, version 2.2.0)  match 6.03
    12 models, 232 judged pairs; modelled on tau-bench (style)
    You run the refund queue for an online shop. Go through every open refund request, look up its order ...

  gladiator/inventory-transfer  (Inventory transfer, version 1.2.0)  match 2.54
    ...
```
A keyword search (a Relate **full-text index** over each workflow's title, brief and rules) that then walks the
graph to what is known about each match: how many models and judged pairs stand behind it. When nothing matches it
says so and lists what exists. It never invents a match. (Output of Nov 26, 2026. This command reads the whole
record, so the pair counts grow as live races are imported.)

The page also lists every test the race runner offers that has no match on file yet, after the ones that do, and
says so on its card: one can be chosen and raced live with your own API key, and its first race starts its record.
That list is `site/data/library.json`, read from a Gladiator checkout (the runner's suite and each test's sealed
package) by `uv run ledger library --core ../gladiator-core`. It holds only tests that generate a fresh world for
each attempt: a fixed test is never raced with a visitor's own key. Nothing in it is a result, and nothing from it
enters the graph.

### Step 2. Pick a fair opponent
```bash
uv run ledger opponents "haiku 5.5" --open-only
```
```text
anthropic:claude-haiku-5-5  (Claude Haiku 5.5)
Epoch Capabilities Index: 160.3  (range 158.2 to 162.7)

Closest on paper, open weights only:
  model                                         score     gap  ranges overlap  weights  in Ledger
  epoch:Kimi K3.1 Pro                           161.2   +0.87  yes             open     no matches yet
  openrouter:deepseek/deepseek-v4.1-flash-1017  159.4   -0.92  yes             open     166 pairs already played against it
  ...
```
Ledger never ranks models by a published score. It uses one, [Epoch AI's](https://epoch.ai/benchmarks)
Capabilities Index, for a narrower question: which models are close enough on paper that a head-to-head is worth
running? Haiku and DeepSeek are less than one point apart, with overlapping ranges. On the tasks they are not a
tie: Haiku is the settled choice on two of the four workflows, and for a business only DeepSeek is fit on a third.
**Close on paper, different on the task**: that gap is what Ledger is for. (Output of Nov 26, 2026; the count of
pairs already played grows with live races.)

### Step 3. Get the verdict
```bash
uv run ledger verdict refund-queue --a "haiku 5.5" --b deepseek-v4.1 --until 2026-11-26T05:00
```
```text
Played under: standard difficulty, budget scoring, low effort, a $0.12 limit per attempt, an output limit
of 4096 tokens, a 180-second limit per call. Every count below is under these conditions.

Use anthropic:claude-haiku-5-5: both are fit for this task and it did it better.
                                                                       (output wrapped and shortened here)
Fit for this task (personal tolerance):
  anthropic:claude-haiku-5-5: fit. Right result in 80 of 81 attempts (99%; bar 80%); 68 of them
  also followed the process the test asks for.
      tolerated: wrong decision (serious) in 1 of 81
      tolerated: acted without reading (minor) in 12 of 81
  openrouter:deepseek/deepseek-v4.1-flash-1017: fit. Right result in 95 of 95 attempts (100%; bar 80%);
  30 of them also followed the process the test asks for.
      tolerated: acted without reading (minor) in 65 of 95

Head to head: anthropic:claude-haiku-5-5 does this task better
  43 judged pairs on the same generated worlds: anthropic:claude-haiku-5-5 won 37,
  openrouter:deepseek/deepseek-v4.1-flash-1017 won 6, 0 tied. Between two equally good models a split
  this lopsided would happen less than 0.1% of the time.
  decided: 28 on process (both got the right result, only the winner ran clean), 15 on efficiency
  (level on result and process: mistakes, cost, tokens and time decided)

Notes:
  - Both got the right result in all 43 scenarios, so every one was decided on process or efficiency,
    never on a wrong result.
  - anthropic:claude-haiku-5-5 won 37: 28 on process (both got the right result, only it ran clean),
    9 on efficiency (level on result and process).
```
**Fit comes first, and it has two parts.** The **result**: in enough of its attempts, every decision was right and
nothing was left undone. That is the bar. The **process**: how it got there, read from the faults it made. Each
fault has a level: **unforgivable** (one attempt with it makes the model unfit, shown with its count), **serious**
(fine if rare) or **minor** (shown, never decides). The two are kept apart on purpose. The test passes an attempt
only when both the result and the process are right, so DeepSeek "passes" 30 of its 95 refund attempts while
getting every one of them right. Whether the skipped lookup matters is your call, not the bar's.

**A call waits for the count to settle it.** Nine right results in nine attempts do not tell a model that is right
80% of the time from one that always is. So "fit" and "not fit" are said only when the attempts on file leave
under a 5% chance that the truth is on the other side of the line: with none wrong, that takes 14 attempts at an
80% bar and 29 at 90%. Until then a model **meets the bar so far** or is **short of the bar so far**, with the
count, and no model is named to use on a "so far". An unforgivable fault needs no count: one attempt with it is a
fact.

Every attempt the model made on the task under the same conditions counts, whoever the opponent was, so a model's
fitness for a task reads the same in every verdict played under those conditions. A verdict says which they are
("Played under: ..."): the mid-tier matches gave each attempt a larger limit, so the same model on the same task
has a second, smaller count there, and the two are never pooled. The same fault is not equally serious everywhere: paying a
refund twice breaks a business, paging the on-call twice is an annoyance. Two tolerances ship, and every level can
be overruled:

```bash
uv run ledger verdict refund-queue --a "haiku 5.5" --b deepseek-v4.1 --until 2026-11-26T05:00 --profile enterprise
uv run ledger verdict refund-queue --a "haiku 5.5" --b deepseek-v4.1 --until 2026-11-26T05:00 --unforgivable "acted without reading"
```
Both of those answer "neither is fit": a business will not accept a skipped lookup in more than 2% of attempts,
and a reader who calls it unforgivable accepts none. `personal` needs the right result in 80% of attempts and
allows a serious fault in 10% of them; `enterprise` needs 90% and allows 2%. The defaults are in
[`ledger/policy.py`](ledger/policy.py).

**Then the head to head.** Only the pairs where these two met count, and each pair is judged as the engine judges
it: passing beats not passing; if both passed or neither did, the one that got further wins, then the more
efficient. A pass is what the page calls a **clean run**: the right result and every step the test asks for. So the
head to head does count process, a verdict says how many scenarios were won on it, and a scenario can be lost with
every decision right. An attempt ends one of three ways, and the page and the reports keep them apart everywhere:
a clean run, the right result with a step skipped, or a wrong result. The
result is one of four: **better** (settled: two equal models would split that unevenly less than 5% of the time),
**leaning** (ahead, but it could still be chance), **no real difference shown** (level, or a split two equal
models would produce at least half the time: 20 to 19 is not a lead), or **not enough evidence** (fewer than
eight pairs). When neither model is fit, Ledger lists
the tested models that are, cheapest first, or says that none is.

### Step 4. Get the spec
```bash
uv run ledger spec refund-queue --a "haiku 5.5" --b deepseek-v4.1 --until 2026-11-26T05:00 --out spec.md
```
One document in four layers:

- **Decision.** The answer to act on (here: use Haiku; both are fit and it did the task better), each model's
  fitness with its reasons, the pair counts, and the comparison.
- **Blueprint.** The job and the rules exactly as tested, the tools the flow needs, the settings the result holds
  for (reasoning effort, output limit, a budget of $0.12 per attempt), and the guardrails, in two tables.
  First **what went wrong in practice**: every fault the chosen model made on the task (a wrong decision, with
  the mix-up it was; items left undone; an attempt that stopped before finishing), in how many of its attempts,
  at the level your tolerance gives it, with a guard to build against it. Then **a row for every hazard the
  test plants**: **needs a guard** where the model fell for it in these matches, with the guard spelled out
  ("refuse an action on an item until the lookups it depends on have been made"), and **not seen** where it did
  not, with what that count can rule out (none in 43 scenarios rules out a rate above about 7%). A model can
  walk past every planted hazard and still get one attempt in ten wrong, so the hazards alone are never the
  whole table. A spec never says a model can run alone.
- **Cost.** What these head-to-head attempts cost each model: per attempt, per right result, per clean run, per
  1,000 runs, how much of the reading was served from the provider's cache, and where each figure comes from
  (the provider's bill, a re-pricing, or the list price).
- **Evidence.** The sealed match records, each with its kind (suite match, live race, live batch), its seal,
  the engine build it names, and whether its answer key is published beside it, so you know which matches you
  can re-grade yourself.

**What went wrong, scenario by scenario.** A count of failed attempts says that something went wrong, not what.
The verdict, the evidence report and the page list every attempt that did not end in the right result with what
it was ("Scenario 14: wrong decision: 1 of 18 items (should ship, did backorder)"; "stopped before finishing;
left undone: 18 of 18 items"), and a live batch says the same of its own scenarios as soon as it has joined the
record. It is one question over the graph, attempt to fault, and it can be asked of any sealed record:
`uv run ledger ask what_went_wrong --param run=20261122-210842-14f765`.

The same content is to be had as data (`--json`, or "Spec as data" on the page), so the document a person reads
stays short. It says plainly what it is: a result for this task, in a simulated world,
under these settings. A starting point for the real flow, to be tested again once built.

Two more reports are written from the same verdict, so the three cannot disagree:

```bash
uv run ledger spec refund-queue --a "haiku 5.5" --b deepseek-v4.1 --until 2026-11-26T05:00 --report cost       # the cost breakdown
uv run ledger spec refund-queue --a "haiku 5.5" --b deepseek-v4.1 --until 2026-11-26T05:00 --report evidence   # the evidence report
uv run ledger spec refund-queue --a "haiku 5.5" --b deepseek-v4.1 --until 2026-11-26T05:00 --report all --out spec.md
```
The **cost breakdown** adds every scenario's cost for both models. The **evidence report** lists each model's
fitness with every fault and its count, and every scenario with its winner, how it was decided and its sealed
record. `--report all --out spec.md` writes `spec.md`, `spec.cost.md` and `spec.evidence.md`, and the spec again
as data in `spec.json`. The page shows what they say on screen and offers no file of them: files, and a live
race's own report, come with a free Gladiator Bench account (or its waitlist while sign-ups are not open, as
`signups` in `site/data/live.json` says).

## How they got there: ask the record a new question
A verdict says how an attempt ended. A sealed record also keeps every step of it: the tool the model called, on
which record, and what the simulated world answered. Ledger loads those steps into the graph as well, with the
records of each generated world and the way they point at each other, exactly as the world's own answers show it:

```mermaid
flowchart LR
    A1["Attempt<br/>Model A"] -->|TOOK| S1["Step 1<br/>list requests"]
    S1 -->|NEXT| S2["Step 2<br/>get order"]
    S2 -->|NEXT| S3["Step 3<br/>deny request"]
    S1 -->|SAW| RQ["refund request<br/>REQ-0004"]
    S2 -->|SAW| O["order<br/>ORD-00007"]
    S3 -->|DECIDED| RQ
    RQ -->|REFERS_TO| O
    O -->|REFERS_TO| C["customer<br/>CUS-002"]
    RQ -->|IN| M["Match<br/>one world, two attempts"]
    A2["Attempt<br/>Model B"] -->|TOOK| T1["its own steps ..."]
    T1 -->|SAW| C
```

In that picture Model A denied the request without ever looking at the customer the order belongs to. Nothing in
the graph says so in a property. It is a **shape**: a decision on an item, a chain of references from that item
to a record, and no earlier step that saw the record. A fault in how a model works is a pattern over connected
facts, which is what a graph database is for. The first time a question needs the steps they are loaded from the
same sealed records into a local store beside the shipped one (62,374 steps and 23,140 world records, about a
minute, once).

```bash
uv run ledger process refund-queue --a "haiku 5.5" --b deepseek-v4.1 --until 2026-11-26T05:00
```
```text
What a decision needs here, as the worlds on file show it: each refund request refers to its order
(order_id); each refund request refers to its customer (order_id > customer_id).      (output shortened here)

decided-before-seeing: Decided an item before it had seen a record that item depends on.
  model                                         attempts  with it  times  right anyway  passed anyway
  anthropic:claude-haiku-5-5                          81       18     40            18              6
  openrouter:deepseek/deepseek-v4.1-flash-1017        95       77    241            77             12

decided-never-saw: Decided an item without seeing, at any point, a record that item depends on.
  model                                         attempts  with it  times  right anyway  passed anyway  the grader counted
  anthropic:claude-haiku-5-5                          81       12     27            12              0                  12
  openrouter:deepseek/deepseek-v4.1-flash-1017        95       65    156            65              0                  65
```
Add `--cypher` and each question is printed as it is asked of the graph. Three things come out of this, and none of
them needed a new match:

1. **The graph finds what the grader found.** Gladiator's grader counted "acted without reading" while each match
   was played, from inside the simulated world. The pattern counts it afterwards from the public record alone.
   Asked for the records the grader itself requires, the two agree on every one of the 1,874 attempts on file at
   that moment, and so does a second count both of them make (repeating a timed-out action without checking).
   [`tests/test_steps.py`](tests/test_steps.py) holds them to it.
2. **A sharper question finds what the grader passed.** The grader asks whether a record was seen at *any* point in
   the attempt, so a customer looked up later, for another request, counts as read. Asked in order, Haiku decided
   before seeing in 18 attempts (the grader: 12) and DeepSeek in 77 (the grader: 65). Six of Haiku's and twelve
   of DeepSeek's passed the test's own process check although they had decided first and looked afterwards.
3. **And what it cost: on this task, nothing.** All 18 of Haiku's and all 77 of DeepSeek's still got every refund
   decision right. In scenario 2 below, DeepSeek denies four requests on the order alone, and Haiku, which read the
   customer each time, reaches the same four decisions. Ledger does not say whether skipping the lookup matters.
   It gives you the count and what came of it, and you set the level:

```bash
uv run ledger verdict refund-queue --a "haiku 5.5" --b deepseek-v4.1 --until 2026-11-26T05:00 --check decided-before-seeing=serious
```
```text
Neither is fit for this task. anthropic:claude-haiku-5-5 did it better of the two, which is not the same as fit.
  anthropic:claude-haiku-5-5: NOT fit. ...
      because: decided before seeing a record it depends on (your check) (serious) in 18 of 81 attempts, over the 10% allowed
  openrouter:deepseek/deepseek-v4.1-flash-1017: NOT fit. ...
      because: decided before seeing a record it depends on (your check) (serious) in 77 of 95 attempts, over the 10% allowed
```
A question you add is judged exactly like a fault the grader counted: by the level you give it. At `minor` the
answer is the one in step 3. The head to head never changes: it is the same pairs, judged the same way.

**The same world, two routes.** Both models played the same generated world, so their attempts share its records
in the graph and can be laid side by side, item by item:

```bash
uv run ledger route refund-queue --a "haiku 5.5" --b deepseek-v4.1 --until 2026-11-26T05:00 --scenario 2
```
```text
Scenario 2 of 43: the same world, two routes  (20261122-070649-4239f8/refund-queue/2, won by A)

  REQ-0001
    A  deny_request at step 27, had seen customer and order
    B  deny_request at step 8, had seen order, NOT customer CUS-003

  REQ-0002  <- decided differently
    A  issue_refund at step 22, had seen customer and order
    B  deny_request at step 9, had seen customer and order
  ...
  Decided differently: 1 of 12 items. Decided before seeing a record the item depends on: A 0, B 4.
```
REQ-0002 was decided differently and both decisions were right, which is why the verdict can still say both got
the right result in all 43 scenarios. The world changed between the two: at step 10 each model was told that
this request's customer had just been upgraded to gold. DeepSeek had decided at step 9, by the facts as they
stood; Haiku decided at step 22, by the new ones. The notice is in the graph too (`TOLD_OF`).

Without `--scenario` it prints one line for each of the 43 scenarios. The questions that ship are
`decided-before-seeing`, `decided-never-saw`, `decided-unknown-record` (acted on an id that names no record:
once in the whole record), `retried-without-checking` and `told-then-decided` (was told a record had changed and
decided without reading it again). `--needs customer` keeps a question to one kind of record. An assistant gets
the same through `how_they_worked` and `same_world`, and can write its own pattern over a route with `read_graph`.
These figures are the record at 05:00 UTC on Nov 26, 2026.

**On the page.** The same questions run in your browser, on the same statements. The evidence box in step 3
draws one scenario as a graph of its records without a click: a solid line where a model had read a record before
deciding, a dashed one where it read it only afterwards, a red dotted one where it never did. Open a scenario
and that picture plays along with the race (it is the second command above, drawn). "How they got there", just
below, is the first command, with a level to set beside each question: the page fetches the steps of that task (a small file per match record), loads
them into the graph in the tab, which takes ten to twenty seconds, and each count is then one query. The page check
in CI holds every one of these answers to the command line's.

## How and why Relate is used
Relate is the store and the query engine, not an export target. Every answer above is a walk through connected
facts:

```mermaid
flowchart LR
    F["Your words"] -. full-text search .-> TV["TestVersion<br/>brief, rules, tools"]
    TV -->|VERSION_OF| T["Test"]
    M["Match<br/>one judged pair"] -->|USED| TV
    M -->|PART_OF| R["Run<br/>sealed record, settings"]
    A1["Attempt"] -->|IN| M
    A2["Attempt"] -->|IN| M
    A1 -->|BY| MA["Model A"]
    A2 -->|BY| MB["Model B"]
    M -->|WON_BY| MB
    A1 -->|TRIPPED_ON| H["Hazard"]
    TV -->|INCLUDES| H
    MA -->|SCORED| B["Benchmark"]
    MB -->|SCORED| B
    R -->|FROM| S1["Source: gladiator"]
    B -->|FROM| S2["Source: epoch"]
```

- **Why a graph, most of all: the steps.** An attempt is a path, the world it ran in is a small graph of records,
  and two attempts of one match run through the same records. "Decided a refund before seeing the customer" is
  three hops and an ordering, "repeated an action without checking" is a walk forward along the route
  (`(first)-[:NEXT]->+(again)` with no check on the way), and "where did they part ways" is two paths through
  shared nodes. None of these is a column anywhere. See
  [How they got there](#how-they-got-there-ask-the-record-a-new-question).
- **Why a graph, for the verdict.** A verdict is the set of matches where two models' attempts share a world. A fair opponent is a
  neighbour over a benchmark, joined to the pairs those two have already played. A guardrail is the difference
  between where a hazard *could* occur (test version → hazard) and where a model *fell* for it (attempt → hazard).
  A spec is all three paths, read off the same nodes. In a flat report each is a custom script; here each is one
  Cypher query (`ledger/questions.py`).
- **Storage.** Embedded Python library (`relate-db`), a single-file store (`data/ledger.rl`), opened read-only for
  every question. In the browser, the WebAssembly build with an in-memory store, built from the same statements.
  The steps are seven times the size of everything else, so they live in a second single-file store built
  locally from the same records on first use (`data/ledger-steps.rl`, about 75 MB, not committed).
- **Kept live.** `ledger serve` holds the whole record, steps included, in one Relate store that stays open and is
  written to as races end. Relate lets one process write a store and a connection belongs to the thread that
  opened it, so the store is in Relate's directory format (which other processes may read beside the writer) and
  one thread owns the connection and answers every read and write in turn. Adding one race takes a tenth of a
  second; a batch of 25 with its 1,771 steps under five. Records added one at a time, in any order, leave exactly
  the graph that building from all of them leaves (`tests/test_live.py`).
- **Retrieval.** A full-text index over the workflow text, for "describe your flow".
- **On show.** Wherever the page reads the graph it says so ("Relate graph") and shows the Cypher it ran, the rows
  that came back and the time it took in your browser: the evidence behind a verdict (a row per sealed record and a cell per scenario both
  models played, linked to the test version and to each model), one of those scenarios opened as a graph of its
  records with both models' routes drawn on it, and each process question.
- **Agents.** The same store served read-only over MCP, including free-form read-only Cypher, over the steps too.
- **Safe to rebuild.** The loader `MERGE`s on stable keys behind uniqueness constraints, so loading the same records
  again changes nothing. The records stay the master copy; the store is a view of them.
- **Bridges.** Evidence reaches the graph through a bridge (`ledger/bridges/`): a source reads its own files and
  hands back rows in one shared shape, and the loader links everything to its `Source`. Two ship: `gladiator`
  (matches and test validation) and `epoch` (published scores, used only to suggest opponents). Another source of
  the same kinds of evidence plugs in the same way (`uv run ledger ask sources`).

Graph: 13 kinds of node and 16 kinds of relationship in the shipped store, and with the steps 15 and 23 (count
them: `uv run ledger cypher "MATCH (n) UNWIND labels(n) AS kind RETURN kind, count(*) AS nodes ORDER BY kind"`).
See [docs/SCHEMA.md](docs/SCHEMA.md).

## More questions the graph answers
The matches come from [Gladiator](https://github.com/Loothore907/gladiator-core), an open head-to-head evaluation
engine. Each pair of attempts is judged in order: success beats failure; if neither succeeds, getting further wins;
if both succeed, the more efficient wins; and no real difference is a tie. Ledger re-judges every pair with that rule.
These questions read the whole record, live races included, so the counts below (Nov 26, 2026) grow.

**Where models slip** (`uv run ledger ask hazard_profile`). For each model and each hazard a test can generate:
how many attempts met it, and how many fell for it. The commonest slip is acting without reading: deciding a
request before looking up the records it depends on (DeepSeek in 67 of 381 attempts; only one model never did it).
After an ambiguous timeout, ten of the twelve models always checked before retrying.

**Why there is no overall ranking** (`uv run ledger ask beat_cycles`). On the same test, A beat B, B beat C and C
beat A: here Nemotron beat Qwen, Qwen beat GLM and GLM beat Nemotron. No ordered list can hold that. Ledger finds
these cycles and reports each edge's score, so a cycle of 2-1 wins reads as possible noise.

**Whether a test can be trusted** (`uv run ledger ask promotion`). For each test version: whether its validation
record says it passed automatic validation (a reference player must pass and corner-cutting players must be caught),
how many models played it, and how often a pair had a clear winner. The four current workflows each have 12 models,
more than 200 pairs and 98–100% decisive pairs. Validation records are read as sealed: two of the four (refund-queue 2.2.0 and
incident-triage 1.2.0) pass by the rule they were made under and not by the stricter one Gladiator has used since
2026-11-24 ([docs/DISCLOSURE.md](docs/DISCLOSURE.md)).

**Which results are out of date** (`uv run ledger ask stale_results`). Matches played on a test version that has
since been replaced. The shipped store holds current versions only, so this is empty today.

Every named question: `uv run ledger ask <name> --json`. Seven need nothing more (`hazard_profile`, `beat_cycles`,
`beats`, `promotion`, `stale_results`, `sources`, `flows`). The other seven are about a model, a pair, a task or a
budget (`best_under_budget`, `head_to_head`, `close_to`, `pair_on_task`, `pair_hazards`, `find_flow`,
`flow_as_tested`): asked without one, each says what it needs and prints the line to run, for example
`uv run ledger ask head_to_head --param a="haiku 5.5" --param b=deepseek-v4.1`. And any question of your own is
one read-only statement away: `uv run ledger cypher "MATCH ..."`.

## What's in the data
`data/records/` holds the sealed public run records (`record.json`) of every match: two models, the same generated
worlds, every action, grade and cost. That is the 37 suite matches of Nov 22 and every live race and batch run
since on the hosted runner, imported as they are run (`ledger import --runner`). `data/validations/` holds the
sealed validation records of each test version. Beside each suite match sits its **private half**
(`operator.json`): the answer key of every generated world, published now that the match is over. Each public
record carries a fingerprint of its private half, so anyone can check that the two belong together and re-grade a
match themselves. A live race's answer key is published the same way once the race is over: the runner hands it
out, and the import keeps it beside the record (since 2026-11-27; a race run before the runner did that is here
as its public record only until its key is fetched). The graph knows which records have one, and every report
says so record by record:

```bash
uv run ledger verify     # every match record's seal checked; every private half checked against its fingerprint
```
A private half is published only for tests that generate a fresh world on every attempt, so the answers cannot help
anyone on a later match. A test fails if the store and the records ever disagree. To rebuild the store yourself and
check it gives the same answers:

```bash
uv run ledger build --records data/records --validations data/validations --scores data/epoch --store rebuilt.rl
uv run ledger verdict refund-queue --a "haiku 5.5" --b deepseek-v4.1 --store rebuilt.rl
```

**Known limits.** Evidence is uneven. One pairing (Haiku and DeepSeek) has 41 to 43 judged pairs on every workflow,
and twelve more have 12 to 16, enough for a verdict; the rest have met on 2 to 6 worlds per workflow and read
"not enough evidence", which is the honest reading: more matches turn them into claims. Results hold for the task as tested, in a simulated world; a workflow of yours
that only resembles one of these four needs its own test. Every verdict from the page and the assistant rests on
finished, sealed matches. A live race runs on a separate Gladiator runner (the project's hosted one, with a key
you paste in or by invitation, or your own): the page shows it as it happens, and once its sealed record has joined the
record it counts in the verdict like any other match, so the page's numbers move as races are run. A batch of one model against itself is a consistency check: it counts
in that model's own fitness and never as a head-to-head. In two of the four (refund queue and incident triage)
one obstacle was weaker than intended in the versions played here (below).

`data/epoch/` holds one file from Epoch AI's Benchmarking Hub (the Capabilities Index), used under the Creative
Commons Attribution licence; see [data/epoch/README.md](data/epoch/README.md) for the credit.

## Corrections
**How fitness is judged changed (2026-11-26).** Until then a model was fit for a task only if it passed enough of
its attempts, and the test passes an attempt only when the result and the process are both right. Four live
batches showed what that hid: on the refund queue DeepSeek got every refund decision right in all 95 attempts and
was called not fit, because in 65 of them it decided a request before looking up a record the brief tells it to
read. Ledger already listed that as a fault whose level the reader sets, and then let the pass rate overrule the
reader. Now the bar asks for the right result, and the process is judged only by the fault levels. No record,
count or head-to-head result changed. Verdicts that said "not fit" for process alone changed, the first row of the
table at the top among them: it used to read "Use Haiku: DeepSeek is not fit".

**A fit call now waits for enough attempts (2026-11-27).** Until then a model was called fit or not fit from
eight attempts on the share alone, so nine right results in nine named a model to use and seven in nine ruled one
out. A review of every claim against its evidence found that, of the 52 calls on file at one person's tolerance
on Nov 27, 15 said "fit" on a count that could not rule out a rate under the bar. Now a call is made only when the count settles
it, and otherwise the verdict says what the attempts show so far. No record or count changed. Three cells of the
table at the top did: incident triage for a business (was "neither is fit") and both cells for inventory transfer
(were "both fit, no settled lead" and "neither is fit").

**Costs corrected (2026-11-23).** A check of recorded costs against the providers' real bills found the engine
had priced two kinds of call wrongly (Claude Haiku 5.5 about four times too high, models run through OpenRouter
about 40% too low). Every cost here is now the provider's billed figure where one exists, and every scenario
decided on efficiency was re-judged. What changed and how: [docs/DISCLOSURE.md](docs/DISCLOSURE.md).

**A weaker obstacle in two workflows (2026-11-24).** In refund queue and incident triage, as played here, a
record change announced mid-task often came too early or too late to matter, so a model that ignored the notice
was often not penalised. No match, cost or verdict changes. What it means for reading those results, and the
fixed test versions: [docs/DISCLOSURE.md](docs/DISCLOSURE.md).

## Before and during the contest
The contest opened on Nov 11, 2026. Everything in this repository was written after that.

| When | What | Where |
|---|---|---|
| October 2026 | The idea for Gladiator: head-to-head tests of two models on the same task. No code. | Not in any repository |
| Nov 18–20 | Gladiator's first code: a pilot runner and ten fixed test cases (its first commit is dated Nov 18). **Ledger does not use this version or its tests.** | Private history |
| Nov 20–22 | The Gladiator engine as Ledger's data uses it: the rebuilt match engine, the tool-workflow test type, the four workflow tests, automatic validation, the test suites, and every match in `data/`. Also two fixes found while building Ledger: the check tool's missing argument, and records naming the engine's own version. | [gladiator-core](https://github.com/Loothore907/gladiator-core), published Nov 22 with a fresh history |
| Nov 21 onward | **All of Ledger**: the bridges and loader, the graph schema, every Cypher question, the commands (`flows`, `opponents`, `verdict`, `spec`, `verify`), the MCP server, the browser demo page, the tests and the shipped store. | This repository |

- **What Ledger takes from Gladiator.** It reads Gladiator's output files (the sealed match and validation
  records). It imports no Gladiator code. One small file is copied from it and marked as such:
  `ledger/scoring.py`, the rule that judges a pair of attempts. The page's stylesheet of colours and fonts,
  `site/tokens.css`, is copied from the Gladiator Bench design and marked the same way.
- **Who wrote it.** The code, tests and documentation in both projects were written by Claude (Anthropic) working
  as a coding agent under the owner's direction. The owner set the goals and made the product, budget and
  publishing decisions.
- **Not affiliated.** Ledger is independent. It is not affiliated with, sponsored by or endorsed by Neo4j (Relate
  is used here as any developer may use it, and is named only to say what the project is built on), Anthropic,
  OpenAI, Google, OpenRouter, Epoch AI or any model maker. Model names appear only to identify what was tested, and the match
  transcripts in `data/` are AI-generated.

Full statement: [docs/DISCLOSURE.md](docs/DISCLOSURE.md). The organizers' answer on eligibility: [docs/ELIGIBILITY.md](docs/ELIGIBILITY.md).

## License
Apache-2.0.
