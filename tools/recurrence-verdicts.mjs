// Verdicts for tools/recurrence-crosscheck.mjs. Every entry names a case and a reader; there is no catch-all
// verdict, so a new difference in a covered case must be adjudicated instead of being absorbed.
export const CATEGORIES = [
  "ZAKRUOR_RFC_VIOLATION",
  "RFC_EQUIVALENT",
  "THIRD_PARTY_NONCONFORMING",
  "THIRD_PARTY_INCOMPLETE",
  "UNDETERMINED",
];

export const VERDICTS = [
  {
    id: "INVALID-DATE-CLAMPED-BY-READER",
    case: "yearly-leap-day",
    reader: "icalJs",
    category: "THIRD_PARTY_NONCONFORMING",
    rfc: "RFC 5545 3.3.10",
    reason: "ical.js expand_year_days pushes DTSTART's day-of-year into every year, and _nextByYearDay only guards day 366. A 29 February start therefore normalizes to 1 March in a non-leap year instead of being ignored. Python dateutil produces the same set as Zakruor.",
  },
  {
    id: "BYWEEKNO-ALONE-DROPPED-BY-READER",
    case: "yearly-byweekno-first-week",
    reader: "icalJs",
    category: "THIRD_PARTY_INCOMPLETE",
    rfc: "RFC 5545 3.3.10",
    reason: "ical.js expand_year_days has an empty branch for a rule whose only BY part is BYWEEKNO (`partCount == 1 && \"BYWEEKNO\" in parts) ;`), so the interval yields no day and the whole series is empty.",
  },
  {
    id: "BYWEEKNO-INDEXOF-TRUTHINESS-BY-READER",
    case: /^yearly-byweekno-(byday|last-week|wkst-sunday)$/,
    reader: "icalJs",
    category: "THIRD_PARTY_NONCONFORMING",
    rfc: "RFC 5545 3.3.10",
    reason: "ical.js filters with `this.by_data.BYWEEKNO.indexOf(weekno)` used as a boolean. The first listed week number sits at index 0 and is dropped, while every other week number returns -1 and is kept, which inverts the rule.",
  },
  {
    id: "BYSETPOS-YEAR-SCOPE-IGNORED-BY-READER",
    case: "yearly-bysetpos-last-weekday",
    reader: "icalJs",
    category: "THIRD_PARTY_NONCONFORMING",
    rfc: "RFC 5545 3.3.10",
    reason: "ical.js applies BYSETPOS only inside its BYDAY+BYMONTH branch and in next_month(). A YEARLY rule with BYDAY alone expands every matching weekday of the year and never selects a position, so it emits the whole weekday set.",
  },
];
