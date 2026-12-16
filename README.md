# Madhuban (AC 353) — Voter List Parts 1 to 454 (React + Vite)

Interactive React application displaying all **454 part-wise polling stations (Part 1 to Part 454)** for **Assembly Constituency 353 — Madhuban (मधुबन)**, District Mau (Uttar Pradesh), plus a client-side **Voter List PDF Parser & Viewer**.

## Features

- **Parts Directory (1–454)**: Browse all 454 parts in Table, Card Grid, or Grouped-by-Building view.
- **Search & Range Filters**: Search by polling station name, part number, comma-separated numbers (`1, 45, 454`), numeric ranges (`100-150`), quick range pills (`1–100` … `401–454`), or facility type.
- **Voter List (PDF Viewer)**: Drag & drop downloaded ECI / `voterlist.co.in` Part PDFs to parse individual voter records (Serial No., EPIC ID, Name, Relation, House No., Age, Gender, Status) locally in the browser using `pdfjs-dist`.
- **Facility Analytics & Constituency Metadata**: Breakdown by facility type, multi-room complexes, MLA/MP summary, and 2024–2026 roll types.
- **Exports & Bookmarks**: Star parts locally (`localStorage`) and export parts or parsed voters as **CSV**, **JSON**, or **Print / PDF**.

## Run Locally

```powershell
npm install
npm run dev
```

Or build for production:

```powershell
npm run build
npm run preview
```

## Refresh Part Data

```powershell
python scripts/build_data.py --fetch
```
