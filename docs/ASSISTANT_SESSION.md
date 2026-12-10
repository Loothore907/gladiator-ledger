# An assistant picks a model: one session, call by call

[ASSISTANT.md](ASSISTANT.md) says how to connect an assistant to `ledger mcp`. This page shows what the
assistant gets back when it does: the tool calls that answer one question, in the order a good session makes
them, with what each call returns.

The calls and the answers are real. They are the output of `ledger mcp` on the store in this repository, recorded
on Dec 9, 2026, at commit f8daf8f, with the script beside this page. It needs no API key. It takes about ten
seconds, plus about a minute the first time, while step 6 loads every step on file into a store beside the
shipped one:

```bash
uv run python docs/assistant_session.py
```
The person's questions are examples, and the assistant's own wording is left out: what any assistant says depends
on the model behind it, while the tools hand every assistant the same answers. The record grows as live races
are imported, so a later run can show larger counts.

## The question

> I handle refund requests with Claude Haiku 5.5. Is there something better for this, and what should I build?

## 1. Which tested workflow is this? `find_flows`

`{"description": "handle customer refund requests"}`

Relate's full-text index over every workflow's title, brief and rules, then along the graph to what stands
behind each:

| Workflow | Score | Models | Judged pairs |
|---|---|---|---|
| `gladiator/refund-queue`, "Refund queue" | 5.92 | 12 | 267 |
| `gladiator/inventory-transfer`, "Inventory transfer" | 0.49 | 12 | 251 |

The refund queue is the clear match. Its brief comes back with it, so the assistant can check it fits the
person's flow: look up each request's order and customer, approve or deny it by the policy, never refund twice.

## 2. Who would be a fair opponent? `suggest_opponents`

`{"model": "anthropic:claude-haiku-5-5", "how_many": 5}`

The five models closest to Haiku 5.5 (160.33) on Epoch AI's Capabilities Index: GPT-5.4 Pro, GPT-5.5,
Claude Opus 4.8, GPT-5.6 Terra and Kimi K3.1 Pro, all within a point. Every one comes back with
`"has_matches": false`. A close score makes a match fair; it never says which model does the task better, and
the record holds no match for any of these. So the assistant asks the graph who Haiku has actually met.

## 3. Who has Haiku met on this task? `who_has_played`

`{"task": "refund-queue", "model": "anthropic:claude-haiku-5-5"}`

| Opponent | Judged pairs against Haiku 5.5 |
|---|---|
| DeepSeek V4.1 Flash | 78 |
| GPT-6 Luna | 16 |
| MiniMax M3.1 Flash | 15 |
| Gemini 3.1 Flash-Lite | 4 |
| Claude Sonnet 5.5, Gemini 3.5 Flash-Lite, Gemini 3.8 Flash, GPT-6.1 Terra | 3 each |

DeepSeek V4.1 Flash, an open-weights model, has by far the most evidence behind it.

## 4. Which did it better? `verdict`

`{"task": "refund-queue", "model_a": "anthropic:claude-haiku-5-5", "model_b": "openrouter:deepseek/deepseek-v4.1-flash", "tolerance": "personal"}`

> "Use anthropic:claude-haiku-5-5: both are fit for this task and it did it better."

- **Head to head:** 78 pairs on the same generated worlds. Haiku won 67, DeepSeek 11, none tied.
- **How the pairs were decided:** both got the right result in every one of the 78 pairs, so 47 were decided on
  process (only one model followed the steps the test asks for) and 31 on efficiency.
- **Clean runs:** Haiku 66 of 78, DeepSeek 21 of 78.
- **Cost per attempt:** Haiku $0.0043, DeepSeek $0.0056.

## 5. What if it runs a business, unattended? `verdict` again

Same call with `"tolerance": "enterprise"`, which allows far fewer serious faults:

> "Neither is fit for this task. anthropic:claude-haiku-5-5 did it better of the two, which is not the same as
> fit."

The reasons come back with it. Haiku acted without reading a record in 17 of 116 attempts (2% allowed) and made
one wrong decision; DeepSeek acted without reading in 86 of 130. The head to head does not change. Fit does.

## 6. How did they work? `how_they_worked`

`{"task": "refund-queue", "model_a": "anthropic:claude-haiku-5-5", "model_b": "openrouter:deepseek/deepseek-v4.1-flash", "question": "decided-before-seeing"}`

The person asks: did either decide a refund before it had looked at the order or the customer? The answer is one
Cypher pattern over every step on file (the call returns the pattern too):

| Model | Attempts | Decided before seeing | Still got every decision right |
|---|---|---|---|
| Claude Haiku 5.5 | 116 | 29 | 29 |
| DeepSeek V4.1 Flash | 130 | 105 | 105 |

Every one of those attempts still reached the right result, so a score of right and wrong answers alone would
not show it.

## 7. "For me, that is serious." `verdict` with the person's own check

Same call as step 4, with `"own_checks": {"decided-before-seeing": "serious"}`:

> "Neither is fit for this task. anthropic:claude-haiku-5-5 did it better of the two, which is not the same as
> fit."

Haiku: 29 of 116 attempts, over the 10% allowed. DeepSeek: 105 of 130. The person's own standard, counted from
the steps, changed the answer.

## 8. What should I build? `write_spec`

Same pair, `"tolerance": "personal"`. The spec is Markdown, ready to save. It opens with the decision and the
evidence:

> **Use anthropic:claude-haiku-5-5: both are fit for this task and it did it better.**
>
> - `anthropic:claude-haiku-5-5`: **fit**. Right result in 115 of 116 attempts (99%; bar 80%); 98 of them also
>   followed the process the test asks for.
> - `openrouter:deepseek/deepseek-v4.1-flash-1017`: **fit**. Right result in 130 of 130 attempts (100%; bar 80%);
>   43 of them also followed the process the test asks for.

It goes on with the job and the rules as tested, and the sealed match records behind every count.

## What this shows

Eight calls, no key, and every count traced to sealed matches in the graph. The assistant did not need to know
Cypher or the schema: the tools hold the graph questions, and `read_graph` is there for anything they do not
cover. The answer also moved twice, once for an unattended business and once for the person's own standard,
with the same 78 pairs behind it.
