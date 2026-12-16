import { parseVoterPdfFile } from "./pdfVoters";

function parsePartNum(val) {
  if (typeof val === "number" && Number.isFinite(val)) return val;
  const m = String(val ?? "").match(/(\d{1,3})/);
  return m ? Number(m[1]) : null;
}

function normalizeGender(val) {
  const s = String(val ?? "").trim();
  const low = s.toLowerCase();
  if (!s) return "";
  if (low === "f" || low.includes("female") || s.includes("महिला") || s.includes("स्त्री")) {
    return "Female";
  }
  if (low === "m" || (low.includes("male") && !low.includes("female")) || s.includes("पुरुष")) {
    return "Male";
  }
  if (low.includes("other") || low.includes("third") || s.includes("अन्य")) {
    return "Other";
  }
  return s;
}

function splitRelative(rawRel, relTypeRaw) {
  const rel = String(rawRel ?? "").trim();
  const relType = String(relTypeRaw ?? "").trim();
  if (relType) {
    return { relationType: relType, relationName: rel };
  }
  const m = rel.match(/^(पिता|पति|माता|अन्य|Father|Husband|Mother|Other)\s*[:\-]\s*(.+)$/i);
  if (m) {
    return { relationType: m[1], relationName: m[2].trim() };
  }
  return { relationType: "", relationName: rel };
}

export function normalizeVoterRecord(raw, idx, sourceFile) {
  const partNumber = parsePartNum(
    raw.partNumber ?? raw.part_no ?? raw.partNo ?? raw.part ?? raw.PART
  );
  const epicNo = String(
    raw.epicNo ?? raw.voterId ?? raw.voter_id ?? raw.epic ?? raw.epic_no ?? raw.VOTER_ID ?? ""
  ).trim();
  const name = String(raw.name ?? raw.voterName ?? raw.electorName ?? raw.NAME ?? "").trim();
  const { relationType, relationName } = splitRelative(
    raw.relationName ?? raw.relative ?? raw.relativeName ?? raw.fatherName ?? raw.RELATIVE ?? "",
    raw.relationType ?? raw.relType ?? raw.relation ?? ""
  );
  const location = String(raw.location ?? raw.village ?? raw.LOCATION ?? "").trim();
  const anubhag = String(raw.anubhag ?? raw.section ?? raw.ANUBHAG ?? "").trim();
  const houseNo = String(raw.houseNo ?? raw.house ?? raw.house_no ?? raw.HOUSE ?? "").trim();
  const ageNum = Number(raw.age ?? raw.AGE);
  const age = Number.isFinite(ageNum) && ageNum > 0 ? ageNum : null;
  const gender = normalizeGender(raw.gender ?? raw.sex ?? raw.GENDER ?? "");
  const mobileNo = String(
    raw.mobileNo ?? raw.mobile ?? raw.mobileNumber ?? raw.phone ?? raw.MOBILE ?? ""
  ).trim();
  const serialNum = Number(raw.serialNo ?? raw.slNo ?? raw.srNo ?? idx + 1);

  return {
    serialNo: Number.isFinite(serialNum) ? serialNum : idx + 1,
    partNumber,
    epicNo,
    name,
    relationType,
    relationName,
    location,
    anubhag,
    houseNo,
    age,
    gender,
    mobileNo,
    status: raw.status || "Active",
    edited: Boolean(raw.edited),
    sourceFile,
    rawText: raw.rawText || "",
  };
}

function extractBalancedArray(text, startIdx) {
  let depth = 0;
  let inStr = null;
  let escaped = false;
  for (let i = startIdx; i < text.length; i += 1) {
    const ch = text[i];
    if (inStr) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === inStr) {
        inStr = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      inStr = ch;
    } else if (ch === "[") {
      depth += 1;
    } else if (ch === "]") {
      depth -= 1;
      if (depth === 0) {
        return text.slice(startIdx, i + 1);
      }
    }
  }
  return null;
}

function tryParseJsonArrayFromScripts(doc) {
  const scripts = [...doc.querySelectorAll("script")].map((s) => s.textContent || "");
  for (const script of scripts) {
    // Look for array assignments like const voters = [...] or JSON.parse('...')
    const jsonParseMatches = [...script.matchAll(/JSON\.parse\(\s*(['"`])(\[[\s\S]*?\])\1\s*\)/g)];
    for (const m of jsonParseMatches) {
      try {
        const arr = JSON.parse(m[2].replace(/\\"/g, '"').replace(/\\\\/g, "\\"));
        if (Array.isArray(arr) && arr.length > 5 && typeof arr[0] === "object") {
          return arr;
        }
      } catch {
        // continue
      }
    }

    const assignRegex = /(?:voters|VOTERS|data|DATA|records|RECORDS|rows|ROWS)\s*=\s*\[/g;
    let match;
    while ((match = assignRegex.exec(script)) !== null) {
      const bracketStart = script.indexOf("[", match.index);
      const rawArr = extractBalancedArray(script, bracketStart);
      if (!rawArr) continue;
      try {
        const parsed = JSON.parse(rawArr);
        if (Array.isArray(parsed) && parsed.length > 0 && typeof parsed[0] === "object") {
          return parsed;
        }
      } catch {
        // Fallback: safe Function parse only on local user-uploaded file if valid JS object literal array
        try {
          const fn = new Function(`"use strict"; return (${rawArr});`);
          const evaluated = fn();
          if (Array.isArray(evaluated) && evaluated.length > 0 && typeof evaluated[0] === "object") {
            return evaluated;
          }
        } catch {
          // continue
        }
      }
    }
  }
  return null;
}

function extractFromHtmlTable(doc) {
  const tables = [...doc.querySelectorAll("table")];
  for (const table of tables) {
    const headers = [...table.querySelectorAll("thead th, tr:first-child th")].map((th) =>
      th.textContent.trim().toLowerCase()
    );
    const bodyRows = [...table.querySelectorAll("tbody tr")];
    if (bodyRows.length === 0) continue;

    const findCol = (keywords) =>
      headers.findIndex((h) => keywords.some((kw) => h.includes(kw)));

    const iPart = findCol(["part", "भाग"]);
    const iId = findCol(["voter id", "epic"]);
    const iName = findCol(["name", "नाम"]);
    const iRel = findCol(["relative", "father", "husband", "संबंध"]);
    const iLoc = findCol(["location"]);
    const iAnu = findCol(["anubhag", "अनुभाग", "section"]);
    const iHouse = findCol(["house", "मकान"]);
    const iAge = findCol(["age", "आयु"]);
    const iGender = findCol(["gender", "लिंग"]);

    if (iId === -1 && iName === -1) continue;

    return bodyRows.map((tr) => {
      const cells = [...tr.querySelectorAll("td")].map((td) => td.textContent.trim());
      return {
        part: iPart >= 0 ? cells[iPart] : "",
        voterId: iId >= 0 ? cells[iId] : "",
        name: iName >= 0 ? cells[iName] : "",
        relative: iRel >= 0 ? cells[iRel] : "",
        location: iLoc >= 0 ? cells[iLoc] : "",
        anubhag: iAnu >= 0 ? cells[iAnu] : "",
        house: iHouse >= 0 ? cells[iHouse] : "",
        age: iAge >= 0 ? cells[iAge] : "",
        gender: iGender >= 0 ? cells[iGender] : "",
      };
    });
  }
  return [];
}

export async function parseVoterFile(file, onProgress) {
  const lower = file.name.toLowerCase();

  if (lower.endsWith(".pdf")) {
    return parseVoterPdfFile(file, onProgress);
  }

  if (lower.endsWith(".json")) {
    const parsed = JSON.parse(await file.text());
    const arr = Array.isArray(parsed) ? parsed : Array.isArray(parsed.voters) ? parsed.voters : [];
    const voters = arr.map((r, i) => normalizeVoterRecord(r, i, file.name));
    return {
      fileName: file.name,
      totalPages: 1,
      detectedPart: voters[0]?.partNumber ?? null,
      voters,
      isLikelyScanned: false,
      samplePages: [],
    };
  }

  if (lower.endsWith(".html") || lower.endsWith(".htm")) {
    const html = await file.text();
    const doc = new DOMParser().parseFromString(html, "text/html");
    const rawArr = tryParseJsonArrayFromScripts(doc) || extractFromHtmlTable(doc);
    const voters = rawArr
      .map((r, i) => normalizeVoterRecord(r, i, file.name))
      .filter((v) => v.name || v.epicNo);

    return {
      fileName: file.name,
      totalPages: 1,
      detectedPart: voters[0]?.partNumber ?? null,
      voters,
      isLikelyScanned: false,
      samplePages: [],
    };
  }

  throw new Error("Unsupported file type. Upload .pdf, .html, or .json.");
}

