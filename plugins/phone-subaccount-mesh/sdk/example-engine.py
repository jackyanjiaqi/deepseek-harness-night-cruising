"""Minimal engine protocol example. No HTTP, WebRTC, account or device code."""
import json
import sys

state = None
for line in sys.stdin:
    request = json.loads(line)
    assert request["v"] == 1
    views = {}
    actions = []
    if request["op"] == "init":
        state = request["state"] or {"tick": 0, "positions": {}}
    else:
        assert request["op"] == "advance"
        for event in request["events"]:
            if event["type"] == "ready":
                state["positions"].setdefault(event["id"], 0)
        for control in request["inputs"]:
            sample = control["sample"]
            direction = sample.get("direction") if isinstance(sample, dict) else 0
            if type(direction) is int and direction in (-1, 1):
                state["positions"][control["id"]] += direction * request["steps"]
                if request["steps"]:
                    actions.append(control["id"])
        state["tick"] += request["steps"]
        for player in request["roster"]:
            if player["ready"] and player["online"]:
                views[player["id"]] = {"x": state["positions"][player["id"]]}
    assert state["tick"] == request["tick"]
    print(json.dumps({"v": 1, "seq": request["seq"], "tick": state["tick"],
                      "state": state, "views": views, "actions": actions}), flush=True)
