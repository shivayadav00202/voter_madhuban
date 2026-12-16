#!/usr/bin/env python3
"""
Extract Part 1-454 polling station data and constituency metadata
from https://voterlist.co.in/madhuban/ HTML and output JSON + JS data files.
"""

import argparse
import html as htmllib
import json
import re
import urllib.request
from pathlib import Path

SOURCE_URL = "https://voterlist.co.in/madhuban/"


def normalize_spaces(text: str) -> str:
    return re.sub(r"\s+", " ", text).strip()


def classify_facility(name: str) -> str:
    low = name.lower()
    if re.search(r"\bcomposite\b|\bcomposit\b", low):
        return "Composite School"
    if re.search(r"\bjunior high\b|\bupper primary\b|\bpurv madhyamik\b|\bpurva madhyamik\b|\bmadhyamik\b", low):
        return "Junior High / Upper Primary"
    if re.search(r"\bprimary school\b|\bprimary pathshala\b|\bprathmik\b", low):
        return "Primary School"
    if re.search(r"\binter college\b|\bdegree college\b|\bhigh school\b|\bshiksha niketan\b|\bvidyalaya\b|\bvidyalay\b|\bcollege\b", low):
        return "College / High School"
    if re.search(r"\bmadrasa\b|\bmadrasha\b", low):
        return "Madrasa"
    if re.search(r"\bpanchayat bhawan\b|\banganwadi\b", low):
        return "Panchayat / Anganwadi"
    return "Other Institution"


def parse_room_and_base(name: str) -> tuple[str, str | None]:
    cleaned = normalize_spaces(name)
    m = re.search(r"\s*\bRoom\s+No\.?\s*([A-Za-z0-9-]+)\s*$", cleaned, re.I)
    if m:
        room = m.group(1)
        base = cleaned[: m.start()].strip(" ,-")
        return base, room
    m_wing = re.search(r"\s*\b(North|South|East|West)\s+Wing\s*$", cleaned, re.I)
    if m_wing:
        base = cleaned[: m_wing.start()].strip(" ,-")
        return base, f"{m_wing.group(1).title()} Wing"
    return cleaned, None


def extract_metadata(raw_html: str) -> dict:
    meta = {
        "sourceUrl": SOURCE_URL,
        "officialEciUrl": "https://voters.eci.gov.in/download-eroll",
        "assemblyNo": 353,
        "assemblyName": "Madhuban",
        "assemblyNameLocal": "मधुबन",
        "category": "GEN",
        "stateName": "Uttar Pradesh",
        "stateCode": "S24",
        "districtName": "Mau",
        "districtNameLocal": "मऊ",
        "districtCode": "S2448",
        "parliamentName": "घोसी",
        "parliamentNameEn": "Ghosi",
        "parliamentCategory": "सामान्य",
        "totalPartsExpected": 454,
        "electoralRolls": [
            {
                "year": 2026,
                "rolls": [
                    "Supplement-3 2026",
                    "Supplement-2 2026",
                    "SIR FinalRoll - 2026",
                    "SIR DraftRoll - 2026",
                ],
            },
            {
                "year": 2025,
                "rolls": [
                    "Supplement-4 2025",
                    "Bye Election Final Roll 2025",
                    "Draft Roll - 2025",
                    "Bye Election Draft Roll 2025",
                    "Final Roll 2025",
                ],
            },
            {
                "year": 2024,
                "rolls": ["General Election 2024"],
            },
        ],
        "representatives": {
            "mla": {
                "role": "Current MLA (Assembly Constituency 353)",
                "name": "Ram Bilash Chauhan",
                "party": "Bharatiya Janata Party",
                "criminalStatus": "No",
            },
            "mp": {
                "role": "Current MP (Ghosi Parliamentary Constituency)",
                "name": "Rajeev Rai",
                "party": "Samajwadi Party",
                "criminalStatus": "Yes",
            },
        },
    }

    # Verify key values from HTML where present
    ac_match = re.search(
        r'id="acmeta"[^>]*data-asmblyno="(\d+)"[^>]*data-districtcd="([^"]+)"[^>]*data-statecd="([^"]+)"',
        raw_html,
    )
    if ac_match:
        meta["assemblyNo"] = int(ac_match.group(1))
        meta["districtCode"] = ac_match.group(2)
        meta["stateCode"] = ac_match.group(3)

    return meta


def extract_parts(raw_html: str) -> list[dict]:
    pattern = re.compile(
        r'<li\s+data-partnumber="(\d+)"\s+data-partname="([^"]*)"[^>]*>.*?<strong>Part\s+\d+:</strong>\s*(.*?)</div>',
        re.S | re.I,
    )
    matches = pattern.findall(raw_html)
    parts_by_num: dict[int, dict] = {}

    for num_str, raw_attr, raw_disp in matches:
        num = int(num_str)
        display_name = normalize_spaces(htmllib.unescape(raw_disp))
        raw_name = normalize_spaces(htmllib.unescape(raw_attr))
        base_location, room = parse_room_and_base(display_name)
        facility_type = classify_facility(display_name)

        parts_by_num[num] = {
            "partNumber": num,
            "partName": display_name,
            "rawPartName": raw_name,
            "baseLocation": base_location,
            "room": room,
            "facilityType": facility_type,
        }

    parts = [parts_by_num[k] for k in sorted(parts_by_num.keys())]

    # Count sibling rooms per baseLocation (case-insensitive)
    location_counts: dict[str, list[int]] = {}
    for p in parts:
        key = p["baseLocation"].lower()
        location_counts.setdefault(key, []).append(p["partNumber"])

    for p in parts:
        siblings = location_counts[p["baseLocation"].lower()]
        p["locationGroupKey"] = p["baseLocation"].lower()
        p["siblingParts"] = siblings if len(siblings) > 1 else []
        p["isMultiRoom"] = len(siblings) > 1

    return parts


def main() -> None:
    parser = argparse.ArgumentParser(description="Build Madhuban Part 1-454 dataset.")
    parser.add_argument(
        "--input",
        type=Path,
        default=None,
        help="Path to local saved HTML of https://voterlist.co.in/madhuban/",
    )
    parser.add_argument(
        "--fetch",
        action="store_true",
        help="Fetch live HTML from https://voterlist.co.in/madhuban/",
    )
    parser.add_argument(
        "--out-dir",
        type=Path,
        default=Path(__file__).resolve().parent.parent / "src" / "data",
        help="Output directory for JSON file.",
    )
    args = parser.parse_args()

    if args.fetch:
        req = urllib.request.Request(
            SOURCE_URL,
            headers={"User-Agent": "Mozilla/5.0 (compatible; VoterPartsViewer/1.0)"},
        )
        with urllib.request.urlopen(req, timeout=20) as resp:
            raw_html = resp.read().decode("utf-8", errors="replace")
    elif args.input is not None:
        raw_html = args.input.read_text(encoding="utf-8", errors="replace")
    else:
        raise SystemExit("Provide either --input <html_file> or --fetch")

    metadata = extract_metadata(raw_html)
    parts = extract_parts(raw_html)

    if len(parts) != 454:
        raise SystemExit(f"Expected 454 parts, extracted {len(parts)}")

    missing = sorted(set(range(1, 455)) - {p["partNumber"] for p in parts})
    if missing:
        raise SystemExit(f"Missing part numbers: {missing}")

    payload = {
        "metadata": metadata,
        "partCount": len(parts),
        "parts": parts,
    }

    args.out_dir.mkdir(parents=True, exist_ok=True)
    json_path = args.out_dir / "madhuban-parts.json"

    json_text = json.dumps(payload, ensure_ascii=False, indent=2)
    json_path.write_text(json_text, encoding="utf-8")

    print(f"Wrote {len(parts)} parts to {json_path}")


if __name__ == "__main__":
    main()

