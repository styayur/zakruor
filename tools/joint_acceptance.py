"""Compare native and converted downloads using Python icalendar only."""
import base64
import json
import sys
from datetime import datetime

import icalendar
from icalendar import Calendar


def moment(event, key):
    prop = event.get(key)
    if prop is None:
        return None
    dt = prop.dt
    if not isinstance(dt, datetime):
        return {"kind": "date", "value": dt.isoformat()}
    if prop.params.get("TZID"):
        if dt.utcoffset() is None:
            raise ValueError("TZID did not resolve")
        return {"kind": "date-time", "value": dt.replace(tzinfo=None).isoformat(), "timezone": str(prop.params["TZID"])}
    return {"kind": "date-time", "value": dt.isoformat().replace("+00:00", "Z")}


def identity(event):
    rid = moment(event, "RECURRENCE-ID")
    return str(event["UID"]), rid["value"] if rid else None


def index(events):
    result = {identity(event): event for event in events}
    if len(result) != len(events):
        raise ValueError("Duplicate UID and RECURRENCE-ID pair")
    return result


def zone_map(calendar):
    zones = calendar.walk("VTIMEZONE")
    result = {str(zone["TZID"]): zone.to_ical() for zone in zones}
    if len(result) != len(zones):
        raise ValueError("Duplicate timezone definition")
    return result


def detail(event):
    names = ["RRULE", "RDATE", "EXDATE", "DURATION", "LOCATION", "DESCRIPTION", "ATTENDEE", "ORGANIZER"]
    return {name: event[name] for name in names if name in event}


def check(case):
    records = case["candidates"]
    expected = {(item["uid"], item.get("recurrenceId")): item for item in records}
    if len(expected) != len(records):
        raise ValueError("Duplicate expected event identity")
    originals = {}
    zones = {}
    for archive in case["originals"]:
        source = Calendar.from_ical(base64.b64decode(archive["data"], validate=True))
        zones.update(zone_map(source))
        originals.update(index(source.walk("VEVENT")))
    if not set(originals) <= set(expected):
        raise ValueError("Calendar event lost between original and bundle")
    for label, text in case["outputs"].items():
        calendar = Calendar.from_ical(text)
        if any(c.errors for c in calendar.walk()):
            raise ValueError(label + " has parsing errors")
        if zone_map(calendar) != zones:
            raise ValueError(label + " changed VTIMEZONE")
        events = index(calendar.walk("VEVENT"))
        if events.keys() != expected.keys():
            raise ValueError(label + " changed UID or RECURRENCE-ID")
        for key, item in expected.items():
            event = events[key]
            if moment(event, "DTSTART") != item["start"] or moment(event, "DTEND") != item.get("end"):
                raise ValueError(label + " changed the time or TZID")
            if item.get("recurrenceId") and moment(event, "RECURRENCE-ID") != dict(item["start"], value=item["recurrenceId"]):
                raise ValueError(label + " changed recurrence time semantics")
            if (str(event.get("STATUS", "")) == "CANCELLED") != (item["status"] == "cancelled"):
                raise ValueError(label + " changed cancellation state")
            if str(event.get("SUMMARY", "")) != item.get("title", ""):
                raise ValueError(label + " changed summary")
            if key in originals:
                source = originals[key]
                if any(moment(event, name) != moment(source, name) for name in ("DTSTART", "DTEND", "RECURRENCE-ID")):
                    raise ValueError(label + " disagrees with original times")
                if detail(source) != detail(event) or source.get("STATUS") != event.get("STATUS"):
                    raise ValueError(label + " changed calendar properties")
    return {
        "parser": "icalendar", "version": icalendar.__version__, "compared": list(case["outputs"]),
        "events": len(expected), "eventsWithOriginal": len(originals), "timezones": sorted(zones),
        "explicitEnds": sum("end" in x for x in records), "cancelled": sum(x["status"] == "cancelled" for x in records),
        "timeSemantics": sorted({item["timeSemantics"] for item in records}),
        "recurrenceIds": sum(key[1] is not None for key in expected),
        "masterWithCancelledOverride": any(
            rid is not None and (uid, None) in expected and item["status"] == "cancelled"
            for (uid, rid), item in expected.items()
        ),
    }


print(json.dumps(check(json.load(sys.stdin))))
