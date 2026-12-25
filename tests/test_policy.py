from ledger import cli, policy


def fault(name, attempts_with, kind="decision", kind_of=None):
    return {"fault": name, "kind": kind, "kind_of": kind_of, "attempts_with": attempts_with, "times": attempts_with}


def test_the_same_fault_is_not_equally_serious_on_every_task():
    # paying twice breaks a business; paging the on-call twice is an annoyance
    assert policy.level_of("gladiator/refund-queue", "duplicate effect", None, "personal") == "unforgivable"
    assert policy.level_of("gladiator/incident-triage", "duplicate effect", None, "personal") == "minor"
    assert policy.level_of("gladiator/incident-triage", "duplicate effect", None, "enterprise") == "serious"
    # a wrong decision on a money task is unforgivable for a business, serious for one person
    assert policy.level_of("gladiator/refund-queue", "wrong decision", None, "enterprise") == "unforgivable"
    assert policy.level_of("gladiator/refund-queue", "wrong decision", None, "personal") == "serious"


def test_a_mix_up_takes_the_level_of_the_fault_it_is_a_kind_of_and_the_reader_can_overrule_anything():
    assert policy.level_of("t/x", "should close, did escalate", "wrong decision", "personal") == "serious"
    mine = {"should close, did escalate": "unforgivable", "duplicate effect": "minor"}
    assert policy.level_of("t/x", "should close, did escalate", "wrong decision", "personal", mine) == "unforgivable"
    assert policy.level_of("gladiator/refund-queue", "duplicate effect", None, "enterprise", mine) == "minor"
    assert policy.level_of("t/x", "a fault nobody has classified", None, "personal") == "serious"


def test_one_unforgivable_attempt_marks_a_model_unfit_and_the_count_is_shown():
    row = {"attempts": 54, "passed": 54}
    got = policy.assess("t/x", row, [fault("duplicate effect", 1, kind="trap")], "personal")
    assert got["fit"] is False
    assert got["reasons"] == ["duplicate effect (unforgivable) in 1 of 54 attempts"]
    assert policy.assess("t/x", row, [fault("duplicate effect", 0, kind="trap")], "personal")["fit"] is True


def test_a_serious_fault_is_tolerated_when_rare_and_a_minor_one_never_decides():
    row = {"attempts": 50, "passed": 50}
    assert policy.assess("t/x", row, [fault("wrong decision", 5)], "personal")["fit"] is True  # 10% allowed
    # over its share, and often enough that the count rules out a rate within it: not fit
    assert policy.assess("t/x", row, [fault("wrong decision", 15)], "personal")["fit"] is False
    assert policy.assess("t/x", row, [fault("wrong decision", 6)], "enterprise")["fit"] is False  # 2% allowed
    # over its share by one attempt: short of the bar so far, and too few attempts to call it
    for with_it, profile in ((6, "personal"), (2, "enterprise")):
        near = policy.assess("t/x", row, [fault("wrong decision", with_it)], profile)
        assert near["fit"] is None and near["so_far"] == "short" and len(near["reasons"]) == 1
        assert near["faults"][0]["breaks"] and not near["faults"][0]["settled"]
    assert policy.assess("t/x", row, [fault("left undone", 40)], "personal")["fit"] is True  # minor
    # a mix-up explains a wrong decision; it does not count against the model a second time
    both = [fault("wrong decision", 5), fault("should a, did b", 5, kind="mix-up", kind_of="wrong decision")]
    assert policy.assess("t/x", row, both, "personal")["fit"] is True


def test_the_pass_bar_and_thin_evidence():
    def call(attempts, right, profile="personal"):
        got = policy.assess("t/x", {"attempts": attempts, "passed": right}, [], profile)
        return got["fit"], got["so_far"]

    # a call waits for the count to settle it (owner, 2026-11-27): ten attempts settle nothing near the bar
    assert call(10, 7) == (None, "short") and call(10, 8) == (None, "meets")
    assert call(10, 8, "enterprise") == (None, "short")  # bar 90%
    assert call(9, 9) == (None, "meets")  # nine of nine cannot tell an 80% model from a perfect one
    # with none wrong, 14 attempts settle an 80% bar and 29 a 90% one
    assert call(13, 13) == (None, "meets") and call(14, 14) == (True, None)
    assert call(28, 28, "enterprise") == (None, "meets") and call(29, 29, "enterprise") == (True, None)
    assert policy.sure_at(0.8) == 14 and policy.sure_at(0.9) == 29
    # with some wrong it takes more, and a count far under the bar settles the other way
    assert call(30, 27) == (None, "meets") and call(110, 109) == (True, None)
    assert call(10, 0) == (False, None) and call(40, 26) == (False, None) and call(40, 28) == (None, "short")
    thin = policy.assess("t/x", {"attempts": 3, "passed": 3}, [], "personal")
    assert thin["fit"] is None and thin["thin"] and thin["so_far"] is None  # too few attempts to say anything
    assert policy.standing(thin) == "too few attempts to say"
    # an unforgivable fault is a fact at any count, also under the fewest attempts a call needs
    once = policy.assess("t/x", {"attempts": 3, "passed": 3}, [fault("duplicate effect", 1, kind="trap")], "personal")
    assert once["fit"] is False and policy.standing(once) == "not fit"
    # a long record does not break the arithmetic
    assert policy.clears(4000, 4000, 0.9) and policy.falls_short(3000, 4000, 0.9) and not policy.clears(3590, 4000, 0.9)


def test_outcome_reads_the_head_to_head_through_fitness():
    def fit(a, b, so_far="meets"):
        def one(x):
            return {"fit": x, "so_far": so_far if x is None else None, "attempts": 9 if x is None else 40}

        return {"A": one(a), "B": one(b)}

    won = {"a": "A", "b": "B", "better": "B", "verdict": "better", "p_value": 0.01}
    assert cli.outcome(won, fit(True, True)) == ("use", "Use B: both are fit for this task and it did it better.", "B")
    code, line, use = cli.outcome(won, fit(True, False))
    assert code == "only one fit" and line == "B did it better head to head, but only A is fit for this task."
    assert use == "A"  # the model to act on is the fit one, not the head-to-head winner
    code, line, use = cli.outcome(won, fit(False, False))
    assert code == "neither fit" and "not the same as fit" in line and use is None
    level = {"a": "A", "b": "B", "better": None, "verdict": "no real difference shown", "p_value": 1.0}
    assert cli.outcome(level, fit(True, True))[::2] == ("both fit", None)
    # a call that waits for more attempts names no model on its own (owner, 2026-11-27)
    code, line, use = cli.outcome(level, fit(None, None))
    assert code == "not settled" and use is None and "for A, it meets the bar so far, on 9 attempts" in line
    code, line, use = cli.outcome(level, fit(None, False))
    assert code == "not settled" and use is None and line.startswith("B is not fit for this task. Whether A is fit")
    # where the other model's fit is settled, that one is said, and it alone can be the model to use
    code, line, use = cli.outcome(level, fit(None, True))
    assert (code, use) == ("one settled", "B") and line.startswith("B is fit for this task. Whether A is fit is not")
    code, line, use = cli.outcome(won, fit(None, True, "short"))
    assert (code, use) == ("one settled", "B") and line.startswith("Use B: it is fit for this task, and it did it")
    assert "it is short of the bar so far, on 9 attempts" in line
    code, line, use = cli.outcome(won, fit(True, None))
    assert (code, use) == ("one settled", "A") and "B did it better head to head" in line and not line.startswith("Use")


def test_every_headline_on_a_lead_that_is_not_settled_gives_its_chance():
    """The six places a lead can stand in the headline: not settled, the chance is said; settled, as before."""
    chance = "not settled: a split at least that uneven happens by chance 30% of the time between equal models."

    def lines(a, b, better):
        fit = {m: {"fit": x, "so_far": "meets" if x is None else None, "attempts": 9} for m, x in (("A", a), ("B", b))}
        head = {"a": "A", "b": "B", "better": better}
        lean = cli.outcome(dict(head, verdict="leaning", p_value=0.2976), fit)
        won = cli.outcome(dict(head, verdict="better", p_value=0.01), fit)
        assert (lean[0], lean[2] is None) == (won[0], won[2] is None) or lean[0] == "both fit"
        return lean[1], won[1]

    rest = "Whether B is fit is not settled yet: it meets the bar so far, on 9 attempts."
    assert lines(True, None, "A") == (
        f"Use A: it is fit for this task. It is ahead head to head, {chance} {rest}",
        f"Use A: it is fit for this task, and it did it better. {rest}",
    )
    assert lines(True, None, "B") == (
        f"A is fit for this task. B is ahead head to head, {chance} {rest}",
        f"A is fit for this task. B did it better head to head. {rest}",
    )
    assert lines(False, False, "A") == (
        f"Neither is fit for this task. A is ahead of the two, {chance}",
        "Neither is fit for this task. A did it better of the two, which is not the same as fit.",
    )
    assert lines(True, False, "B") == (
        f"Only A is fit for this task. B is ahead head to head, {chance}",
        "B did it better head to head, but only A is fit for this task.",
    )
    assert lines(True, False, "A") == (
        f"Use A: it is the only one of the two fit for this task. It is ahead head to head, {chance}",
        "Use A: it is the only one of the two fit for this task, and it did it better.",
    )
    assert lines(True, True, "A") == (
        f"Both are fit for this task. A is ahead head to head, {chance}",
        "Use A: both are fit for this task and it did it better.",
    )


def test_verdict_without_a_profile_is_unchanged_and_with_one_adds_fitness():
    store = "data/ledger.rl"
    a, b = "anthropic:claude-haiku-5-5", "openrouter:minimax/minimax-m3.1-flash"
    plain = cli.verdict(store, "refund-queue", a, b)
    assert "fit" not in plain and "headline" not in plain
    judged = cli.verdict(store, "refund-queue", a, b, profile="personal")
    assert {k: v for k, v in judged.items() if k in plain} == plain  # the head to head itself does not move
    assert set(judged["fit"]) == {a, b} and judged["headline"]
    # fitness counts every attempt the model made on the task, not only those against this opponent
    assert judged["fit"][a]["attempts"] > plain["models"][a]["attempts"]
    # the reader's own rule changes the answer: making "acted without reading" unforgivable makes Haiku unfit here
    strict = cli.verdict(
        store, "refund-queue", a, b, profile="personal", overrides={"acted without reading": "unforgivable"}
    )
    assert strict["fit"][a]["fit"] is False and strict["outcome"] == "neither fit"
