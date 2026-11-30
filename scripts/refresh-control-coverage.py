"""Rebuild the screenshot coverage index from the checked-in audit tables."""

import csv
from collections import Counter, defaultdict
from pathlib import Path


docs = Path(__file__).resolve().parents[1] / "docs"
statuses = ("credential", "external", "implemented", "missing", "partial", "supported", "unverified", "excluded")

with (docs / "navigation-review.tsv").open(encoding="utf-8-sig", newline="") as file:
    reader = csv.reader(file, delimiter="\t")
    next(reader)
    screenshots = list(reader)

catalog = {int(row[0]) for row in screenshots}
if len(catalog) != len(screenshots):
    raise ValueError("The screenshot catalog contains duplicate IDs.")

index = defaultdict(lambda: defaultdict(Counter))
for path in sorted(docs.glob("controls-*.tsv")):
    with path.open(encoding="utf-8-sig", newline="") as file:
        reader = csv.DictReader(file, delimiter="\t")
        id_column = reader.fieldnames[0]
        for row in reader:
            status = row["status"].strip()
            if status not in statuses:
                raise ValueError(f"{path.name}: unknown status {status!r}")
            for identifier in row[id_column].split(","):
                number = int(identifier)
                if number not in catalog:
                    raise ValueError(f"{path.name}: no screenshot {identifier!r}")
                index[number][path.name][status] += 1

missing = sorted(catalog.difference(index))
if missing:
    raise ValueError(f"Screenshots without audit references: {missing}")

totals = Counter()
with (docs / "control-coverage.tsv").open("w", encoding="utf-8", newline="") as file:
    writer = csv.writer(file, delimiter="\t", lineterminator="\n")
    writer.writerow(["screenshot_id", "filename", "navigation", "audit_row_references", *statuses,
                     "source_files", "source_status_counts"])
    for screenshot in screenshots:
        identifier, filename, _, navigation, *_ = screenshot
        sources = index[int(identifier)]
        counts = sum(sources.values(), Counter())
        totals.update(counts)
        details = [
            f"{source}: " + ", ".join(f"{status}={sources[source][status]}" for status in statuses if sources[source][status])
            for source in sorted(sources)
        ]
        writer.writerow([identifier, filename, navigation, sum(counts.values()), *[counts[status] for status in statuses],
                         "; ".join(sorted(sources)), "; ".join(details)])

print(f"{len(screenshots)} screenshots, {sum(totals.values())} audit references")
for status in statuses:
    print(f"{status}\t{totals[status]}")
