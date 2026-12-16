export function triggerDownload(filename, content, mime) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function csvCell(value) {
  return `"${String(value ?? "").replaceAll('"', '""')}"`;
}

export function exportPartsCsv(items) {
  const header = ["Part Number", "Polling Station Name", "Facility Type", "Base Location", "Room"];
  const rows = items.map((p) =>
    [p.partNumber, p.partName, p.facilityType, p.baseLocation, p.room || ""].map(csvCell).join(",")
  );
  triggerDownload("madhuban-parts.csv", [header.join(","), ...rows].join("\n"), "text/csv;charset=utf-8");
}

export function exportPartsJson(items) {
  triggerDownload("madhuban-parts.json", JSON.stringify(items, null, 2), "application/json;charset=utf-8");
}

export function exportVotersCsv(items) {
  const header = [
    "Serial No",
    "EPIC ID",
    "Name",
    "Relation Type",
    "Relation Name",
    "Location",
    "Anubhag",
    "House No",
    "Age",
    "Gender",
    "Mobile No",
    "Part Number",
    "Status",
  ];
  const rows = items.map((v) =>
    [
      v.serialNo ?? "",
      v.epicNo,
      v.name,
      v.relationType,
      v.relationName,
      v.location || "",
      v.anubhag || "",
      v.houseNo,
      v.age ?? "",
      v.gender,
      v.mobileNo || "",
      v.partNumber ?? "",
      v.status,
    ]
      .map(csvCell)
      .join(",")
  );
  triggerDownload("madhuban-voters.csv", [header.join(","), ...rows].join("\n"), "text/csv;charset=utf-8");
}

export function exportVotersJson(items) {
  triggerDownload("madhuban-voters.json", JSON.stringify(items, null, 2), "application/json;charset=utf-8");
}

