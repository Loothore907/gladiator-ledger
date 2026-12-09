"""Re-record the session in docs/ASSISTANT_SESSION.md: the tool calls an assistant makes to pick a model.

Starts `ledger mcp` the way an assistant does (a subprocess on stdio), makes the calls in the order the
walkthrough shows and prints what each one hands back. No API key; it reads the store in this repository.

    uv run python docs/assistant_session.py
"""

import asyncio
import json
from pathlib import Path

from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client

REPO = Path(__file__).resolve().parent.parent
HAIKU = "anthropic:claude-haiku-5-5"
DEEPSEEK = "openrouter:deepseek/deepseek-v4.1-flash"
PAIR = {"task": "refund-queue", "model_a": HAIKU, "model_b": DEEPSEEK}

CALLS = [
    ("find_flows", {"description": "handle customer refund requests"}),
    ("suggest_opponents", {"model": HAIKU, "how_many": 5}),
    ("who_has_played", {"task": "refund-queue", "model": HAIKU}),
    ("verdict", {**PAIR, "tolerance": "personal"}),
    ("verdict", {**PAIR, "tolerance": "enterprise"}),
    ("how_they_worked", {**PAIR, "question": "decided-before-seeing"}),
    ("verdict", {**PAIR, "tolerance": "personal", "own_checks": {"decided-before-seeing": "serious"}}),
    ("write_spec", {**PAIR, "tolerance": "personal"}),
]


def short(tool: str, body):
    """The part of each answer the walkthrough quotes."""
    if tool == "find_flows":
        return [{k: f[k] for k in ("test", "title", "models", "pairs", "score")} for f in body["flows"]]
    if tool == "suggest_opponents":
        return [{k: c[k] for k in ("display_name", "score", "has_matches")} for c in body["candidates"]]
    if tool == "who_has_played":
        return [(m["model"], m["pairs_against_it"]) for m in body["has_met"]]
    if tool == "verdict":
        out = {k: body[k] for k in ("headline", "pairs", "wins", "ties", "decided_on")}
        out["fit"] = {m: (f["fit"], f["reasons"]) for m, f in body["fit"].items()}
        out["clean runs"] = {m: f"{v['passed']} of {v['attempts']}" for m, v in body["models"].items()}
        out["cost per attempt"] = {m: round(v["cost_per_attempt"], 4) for m, v in body["models"].items()}
        return out
    if tool == "how_they_worked":
        return [
            {k: m[k] for k in ("model", "attempts", "attempts_with", "right_with")} for m in body["checks"][0]["models"]
        ]
    return body.split("## 2.")[0]


async def main() -> None:
    server = StdioServerParameters(command="uv", args=["run", "--directory", str(REPO), "ledger", "mcp"])
    async with stdio_client(server) as (read, write), ClientSession(read, write) as session:
        await session.initialize()
        print("tools:", [t.name for t in (await session.list_tools()).tools])
        for tool, args in CALLS:
            result = await session.call_tool(tool, args)
            text = "".join(c.text for c in result.content if getattr(c, "text", None))
            try:
                body = json.loads(text)
            except ValueError:
                body = text
            print(f"\n## {tool} {json.dumps(args)}")
            shown = short(tool, body) if not result.is_error else text
            print(shown if isinstance(shown, str) else json.dumps(shown, indent=1))


if __name__ == "__main__":
    asyncio.run(main())
