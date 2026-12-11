#!/usr/bin/env python3
"""Independent iCalendar reading using the `icalendar` package.

This intentionally does not share code with the Zakruor parser. It prints a
normalized event skeleton as JSON so the Node cross-check can compare counts,
identities, summaries and wall-clock start values.
"""
import json
import sys
from datetime import date, datetime

from icalendar import Calendar


def wall_value(prop):
    dt = prop.dt
    if isinstance(dt, datetime):
        return "date-time", dt.strftime("%Y%m%dT%H%M%S")
    if isinstance(dt, date):
        return "date", dt.strftime("%Y%m%d")
    return "unknown", ""


def inspect(path):
    result = {"file": path, "parsed": False, "events": [], "error": None}
    try:
        with open(path, "rb") as handle:
            raw = handle.read()
        calendar = Calendar.from_ical(raw)
        result["parsed"] = True
    except Exception as error:  # noqa: BLE001 - report library failure as data
        result["error"] = f"{type(error).__name__}: {error}"
        return result

    for event in calendar.walk("VEVENT"):
        start = event.get("DTSTART")
        if start is None:
            kind, value = "missing", ""
        else:
            kind, value = wall_value(start)
        uid = event.get("UID")
        summary = event.get("SUMMARY")
        result["events"].append(
            {
                "uid": str(uid) if uid is not None else "",
                "summary": str(summary) if summary is not None else "",
                "startKind": kind,
                "start": value,
                "rrule": "RRULE" in event,
            }
        )
    return result


def main(argv):
    if len(argv) < 2:
        print(json.dumps({"error": "usage: crosscheck.py <file.ics> [...]"}))
        return 2
    payload = {"parser": "python-icalendar", "files": [inspect(path) for path in argv[1:]]}
    print(json.dumps(payload, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
