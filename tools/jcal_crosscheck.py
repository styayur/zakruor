"""Read supplied jCal and source/returned ICS with icalendar, independently of Zakruor."""
import json
import sys

import icalendar
from icalendar import Calendar


def differences(a, b):
    left, right = a.walk(), b.walk()
    if [c.name for c in left] != [c.name for c in right]:
        return ["components"]
    return [
        f"{i}.{key}"
        for i, (x, y) in enumerate(zip(left, right))
        for key in sorted(set(x) | set(y))
        if x.get(key) != y.get(key)
    ]


def compare(case):
    # Read jCal before ICS. Loading an ICS may register timezones and mask a reader difference.
    from_jcal = Calendar.from_jcal(case["jcal"])
    source = Calendar.from_ical(case["source"])
    rendered = Calendar.from_ical(case["rendered"])
    observations = []
    if case["fixture"] == "ics/timezone-custom.ics":
        for key, hour in [("DTSTART", "10"), ("DTEND", "11")]:
            wall = f"2024-06-01T{hour}:00:00"
            for calendar in (source, rendered):
                prop = calendar.walk("VEVENT")[0][key]
                if prop.dt.isoformat() != wall + "+09:00" or prop.params.get("TZID") != "Custom/Office":
                    raise ValueError("Missing custom TZID or changed wall time in ICS")
            value = from_jcal.walk("VEVENT")[0][key].dt.isoformat()
            if value == wall:
                observations.append(f"Python read {key} from jCal as floating despite explicit custom TZID.")
            elif value != wall + "+09:00":
                raise ValueError("Changed custom TZID wall time")
    if case["fixture"] == "jcal/typed.ics":
        a, b, c = (x.walk("VEVENT")[0] for x in [source, from_jcal, rendered])
        if str(a["DESCRIPTION"]) == "5L2g5aW9":
            observations.append("Python preserved base64 on source TEXT.")
        elif str(a["DESCRIPTION"]) != "你好":
            raise ValueError("Unexpected source TEXT")
        if not all(str(x["DESCRIPTION"]) == "你好" for x in (b, c)):
            raise ValueError("Incorrect TEXT after conversion")
        if not all(str(x["RESOURCES"]) == "Table,Chairs" for x in (a, c)):
            raise ValueError("Changed resources in rendered ICS")
        if str(b["RESOURCES"]) == "Table":
            observations.append("Python read only the first of two jCal RESOURCES values.")
        elif str(b["RESOURCES"]) != "Table,Chairs":
            raise ValueError("Unexpected jCal RESOURCES")
    return {
        "fixture": case["fixture"],
        "observations": observations,
        "sourceVsRendered": differences(source, rendered),
        "jcalVsRendered": differences(from_jcal, rendered),
        "jcalVsSource": differences(from_jcal, source),
    }


print(json.dumps({"version": icalendar.__version__, "results": [compare(x) for x in json.load(sys.stdin)]}))
