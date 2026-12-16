import argparse
import base64
import hashlib
import json
import sys
from datetime import date, datetime, timezone

from icalendar import Calendar

SECRET = "SECRET123"


def digest_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def event_map(path: str):
    calendar = Calendar.from_ical(open(path, "rb").read())
    events = {}
    for component in calendar.walk():
        if component.name != "VEVENT":
            continue
        uid = str(component.get("UID"))
        start = component.get("DTSTART")
        value = start.dt
        tzid = start.params.get("TZID")
        if isinstance(value, datetime):
            if tzid:
                normalized = ("zoned-wall", tzid, value.replace(tzinfo=None).isoformat())
            elif value.tzinfo is not None:
                normalized = ("instant", value.astimezone(timezone.utc).isoformat())
            else:
                normalized = ("floating", value.isoformat())
        elif isinstance(value, date):
            normalized = ("date", value.isoformat())
        else:
            normalized = ("unknown", str(value))
        rid = component.get("RECURRENCE-ID")
        key = uid if not rid else uid + "|" + rid.to_ical().decode()
        if key in events:
            raise ValueError("Duplicate UID and recurrence identity")
        events[key] = {
            "start": normalized,
            "status": str(component.get("STATUS")) if component.get("STATUS") else None,
        }
    return events


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--bundle", required=True)
    parser.add_argument("--purqiek-ics", required=True)
    parser.add_argument("--zakruor-ics", required=True)
    parser.add_argument("--feeds", required=True)
    parser.add_argument("--import-report", required=True)
    parser.add_argument("--original-reference", required=True)
    parser.add_argument("--output", required=True)
    args = parser.parse_args()

    bundle_bytes = open(args.bundle, "rb").read()
    bundle = json.loads(bundle_bytes)
    purqiek_text = open(args.purqiek_ics, encoding="utf-8").read()
    zakruor_text = open(args.zakruor_ics, encoding="utf-8").read()
    feeds_text = open(args.feeds, encoding="utf-8").read()
    report = json.load(open(args.import_report, encoding="utf-8"))
    reference_bytes = open(args.original_reference, "rb").read()

    checks = []

    def check(name, ok, detail):
        checks.append({"name": name, "status": "PASS" if ok else "FAIL", "detail": detail})

    originals = []
    fetched_ids = {
        resource["id"]
        for resource in bundle.get("resources", [])
        if str(resource.get("sourceUrl", "")).endswith("/site-feed.ics")
    }
    for original in bundle.get("originals", []):
        data = base64.b64decode(original["data"])
        actual = digest_bytes(data)
        originals.append({"resourceId": original["resourceId"], "sha256": actual, "bytes": len(data)})
        check(
            f"original-sha-{original['resourceId']}",
            actual == original["sha256"],
            f"{actual} / {original['sha256']}",
        )
        if original["resourceId"] in fetched_ids:
            check(
                f"original-matches-fixture-{original['resourceId']}",
                data == reference_bytes,
                f"{len(data)} bytes vs {len(reference_bytes)} bytes",
            )
    check("original-present", len(originals) >= 1, f"{len(originals)} original(s)")

    leaked = [name for name, text in (("bundle", bundle_bytes.decode()), ("feeds", feeds_text), ("purqiek-ics", purqiek_text), ("zakruor-ics", zakruor_text)) if SECRET in text]
    check("no-sensitive-token-leak", not leaked, ",".join(leaked) or "none")
    check("sensitive-url-redacted", "token=redacted" in bundle_bytes.decode() and "token=redacted" in feeds_text, "token=redacted present")
    check("cross-origin-not-fetched", not any(r.get("contentAccess") == "read" or r.get("contentAccess") == "parsed" for r in bundle["resources"] if r.get("sourceUrl", "").startswith("http://127.0.0.1:4181")), "remote resource remains unread")

    purqiek = event_map(args.purqiek_ics)
    zakruor = event_map(args.zakruor_ics)
    for name, path in (("purqiek", args.purqiek_ics), ("zakruor", args.zakruor_ics)):
        calendar = Calendar.from_ical(open(path, "rb").read())
        zones = [str(z["TZID"]) for z in calendar.walk("VTIMEZONE")]
        check(name + "-zone-definition", zones == ["Custom/Office"], str(zones))
    check("event-count", len(purqiek) == 8 and len(zakruor) == 8, f"{len(purqiek)} / {len(zakruor)}")
    check("uid-set-equal", set(purqiek) == set(zakruor), ",".join(sorted(set(purqiek) ^ set(zakruor))) or "equal")
    mismatches = [uid for uid in purqiek if uid in zakruor and purqiek[uid]["start"] != zakruor[uid]["start"]]
    check("start-kinds-equal", not mismatches, ",".join(mismatches) or "each start matches")
    status_mismatches = [uid for uid in purqiek if uid in zakruor and purqiek[uid]["status"] != zakruor[uid]["status"]]
    check("status-equal", not status_mismatches, ",".join(status_mismatches) or "each status matches")
    check("cancelled-preserved", purqiek.get("site-feed-3", {}).get("status") == "CANCELLED", str(purqiek.get("site-feed-3")))
    check("ambiguous-zone-not-invented", zakruor.get("site-feed-4", {}).get("start", ("",))[0] == "zoned-wall", str(zakruor.get("site-feed-4")))

    counts = report.get("counts", {})
    ics = report.get("ics", {})
    check("candidate-count", counts.get("eventCandidates") == 10, str(counts.get("eventCandidates")))
    check("included-plus-excluded", len(ics.get("included", [])) + len(ics.get("excluded", [])) == 10, f"{len(ics.get('included', []))}+{len(ics.get('excluded', []))}")
    check("exclusion-reasons", all(item.get("reason") for item in ics.get("excluded", [])), json.dumps(ics.get("excluded")))
    codes = {item.get("code") for item in report.get("diagnostics", [])}
    check("unread-resources-reported", "BUNDLE_UNREAD_RESOURCES" in codes, "BUNDLE_UNREAD_RESOURCES")
    check("sensitive-url-warning", "BUNDLE_SENSITIVE_URL" in codes, "BUNDLE_SENSITIVE_URL")

    output = {
        "bundle": {"file": args.bundle, "sha256": digest_bytes(bundle_bytes), "bytes": len(bundle_bytes), "schema": bundle.get("schema"), "eventCandidates": len(bundle.get("eventCandidates", []))},
        "ics": {
            "purqiek": {"file": args.purqiek_ics, "sha256": digest_bytes(open(args.purqiek_ics, "rb").read()), "events": len(purqiek)},
            "zakruor": {"file": args.zakruor_ics, "sha256": digest_bytes(open(args.zakruor_ics, "rb").read()), "events": len(zakruor)},
        },
        "originals": originals,
        "importStatus": report.get("status"),
        "excluded": ics.get("excluded", []),
        "checks": checks,
        "verdict": "PASS" if all(item["status"] == "PASS" for item in checks) else "FAIL",
    }
    open(args.output, "w", encoding="utf-8").write(json.dumps(output, indent=2) + "\n")
    for item in checks:
        print(f"{item['status']} {item['name']} — {item['detail']}")
    return 0 if output["verdict"] == "PASS" else 1


if __name__ == "__main__":
    sys.exit(main())
