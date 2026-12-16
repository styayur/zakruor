"""Compute reference schedules from a bounded corpus with Python icalendar and dateutil."""
import json
import sys
from datetime import timezone
from itertools import islice

import dateutil
import icalendar
from dateutil.rrule import rruleset, rrulestr


def reference(source):
    calendar = icalendar.Calendar.from_ical(source)
    event = calendar.walk("VEVENT")[0]
    start = event.decoded("DTSTART")
    schedule = rruleset()
    schedule.rrule(rrulestr(event["RRULE"].to_ical().decode("ascii"), dtstart=start))
    for name, add in (("RDATE", schedule.rdate), ("EXDATE", schedule.exdate)):
        for item in getattr(event.get(name), "dts", []):
            add(item.dt)
    if "DTEND" in event:
        duration = event.decoded("DTEND").astimezone(timezone.utc) - start.astimezone(timezone.utc)
        exact = True
    else:
        duration = event.decoded("DURATION")
        # datetime.timedelta normalizes PT24H and P1D to the same object.
        exact = "DURATION:PT24H" in source

    def stamp(value):
        return icalendar.vDatetime(value).to_ical().decode("ascii")

    occurrences = []
    for current in islice(schedule, 11):
        if exact:
            end = (current.astimezone(timezone.utc) + duration).astimezone(current.tzinfo)
        else:
            end = current + duration
        occurrences.append([stamp(current), stamp(end)])
    return occurrences


if __name__ == "__main__":
    print(json.dumps({
        "icalendar": icalendar.__version__,
        "dateutil": dateutil.__version__,
        "schedules": [reference(source) for source in json.load(sys.stdin)],
    }))
