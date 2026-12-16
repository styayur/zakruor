import json, sys
from datetime import datetime, timezone
from itertools import islice

from dateutil.rrule import rrulestr

LIMIT = 64


def stamp(value):
    return value.strftime("%Y%m%dT%H%M%SZ") if value.tzinfo else value.strftime("%Y%m%dT%H%M%S")


def main():
    cases = json.load(sys.stdin)
    out = {}
    for case in cases:
        try:
            raw = case["dtstart"]
            if raw.endswith("Z"):
                dtstart = datetime.strptime(raw, "%Y%m%dT%H%M%SZ").replace(tzinfo=timezone.utc)
            else:
                dtstart = datetime.strptime(raw, "%Y%m%dT%H%M%S")
            rule = rrulestr("RRULE:" + case["rrule"], dtstart=dtstart)
            out[case["id"]] = {"instances": [stamp(value) for value in islice(iter(rule), LIMIT)]}
        except Exception as exc:
            out[case["id"]] = {"error": type(exc).__name__ + ": " + str(exc)}
    print(json.dumps({"dateutil": __import__("dateutil").__version__, "cases": out}))


main()
