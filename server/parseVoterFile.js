import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
globalThis.pdfjsWorker = require("pdfjs-dist/build/pdf.worker.js");
const pdfjsLib = require("pdfjs-dist/build/pdf.js");

const EPIC_PATTERN =
  "[A-Z]{2,4}\\/?[0-9]{6,12}|[A-Z]{2,4}(?:[\\/\\\\]\\d{1,8}){2,4}|[A-Z]{2}\\d{1,3}(?:[\\/\\\\]\\d{1,8}){2,4}";
const EPIC_REGEX = new RegExp(`\\b(${EPIC_PATTERN})\\b`);
const TWO_NUM_EPIC_REGEX = new RegExp(`(?:^|\\b)(\\d{1,4})\\s+(\\d{1,3})\\s+(?=${EPIC_PATTERN})`);
const SERIAL_LOOKAHEAD_REGEX = new RegExp(`(?:^|\\b)(\\d{1,4})(?=\\s+(?:${EPIC_PATTERN})|\\s*$)`);
const DEVANAGARI_DIGITS = {
  "०": "0",
  "१": "1",
  "२": "2",
  "३": "3",
  "४": "4",
  "५": "5",
  "६": "6",
  "७": "7",
  "८": "8",
  "९": "9",
};

function normalizeDigits(str) {
  return String(str ?? "").replace(/[०-९]/g, (ch) => DEVANAGARI_DIGITS[ch] || ch);
}

function fixDevanagariVisualOrder(str) {
  let out = String(str ?? "");
  // Remove stray spaces right after virama (halant) or before vowel signs/anusvara
  out = out.replace(/\u094D\s+/g, "\u094D");
  out = out.replace(/\s+([\u093E-\u094C\u0901-\u0903\u093C])/g, "$1");
  // Move visual choti-ee matra (U+093F) after the consonant/conjunct cluster it modifies
  out = out.replace(
    /\u093F([\u0915-\u0939\u0958-\u095F](?:\u094D[\u0915-\u0939\u0958-\u095F])*)/g,
    "$1\u093F"
  );
  // Common ECI PDF label spacing cleanups
  out = out
    .replace(/संख्\s*या/g, "संख्या")
    .replace(/प्र\s*देश/g, "प्रदेश")
    .replace(/प्र\s*काशन/g, "प्रकाशन")
    .replace(/ग्रा\s*म/g, "ग्राम")
    .replace(/पुरु\s*ष/g, "पुरुष")
    .replace(/बड़\s+रांव/g, "बड़रांव")
    .replace(/विश्व\s*कर्मा/g, "विश्वकर्मा")
    .replace(/विश्‍व\s*कर्मा/g, "विश्वकर्मा")
    .replace(/मुन्\s*नी/g, "मुन्नी")
    .replace(/चन्\s*द्र/g, "चन्द्र")
    .replace(/नन्\s*द/g, "नन्द")
    .replace(/सुन्\s*दर/g, "सुन्दर")
    .replace(/धन्\s*य/g, "धन्य")
    .replace(/मन्\s*जू/g, "मन्जू");
  return out;
}

function cleanText(str) {
  return String(str ?? "")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function decodeHtmlEntities(str) {
  return String(str ?? "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#039;|&apos;/gi, "'");
}

function stripTags(html) {
  return decodeHtmlEntities(String(html ?? "").replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

function parsePartNum(val) {
  if (typeof val === "number" && Number.isFinite(val)) return val;
  const m = String(val ?? "").match(/(\d{1,3})/);
  return m ? Number(m[1]) : null;
}

function normalizeGender(val) {
  const s = cleanText(val);
  const low = s.toLowerCase();
  if (!s) return "";
  if (
    /^(f|female|महिला|स्त्री|म\.?)$/.test(low) ||
    low.includes("female") ||
    s.includes("महिला") ||
    s.includes("स्त्री")
  ) {
    return "Female";
  }
  if (
    /^(m|male|पुरुष|पु\.?)$/.test(low) ||
    (low.includes("male") && !low.includes("female")) ||
    s.includes("पुरुष")
  ) {
    return "Male";
  }
  if (low.includes("third") || low.includes("other") || low.includes("trans") || s.includes("अन्य") || s.includes("तृतीय")) {
    return "Other";
  }
  return s;
}

function splitRelative(rawRel, relTypeRaw) {
  const rel = cleanText(rawRel);
  const relType = cleanText(relTypeRaw);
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

function joinLineItems(items) {
  const ordered = [...items].sort((a, b) => a.x - b.x);
  const tokens = [];
  let sawExplicitSpace = false;
  for (const it of ordered) {
    if (it.rawStr.trim().length === 0) {
      if (it.rawStr.includes(" ") && (it.w || 0) >= 0.8) sawExplicitSpace = true;
      continue;
    }
    tokens.push({ ...it, precededBySpace: sawExplicitSpace });
    sawExplicitSpace = false;
  }
  if (!tokens.length) return "";
  let out = tokens[0].rawStr;
  let prevEnd = tokens[0].x + (tokens[0].w || 0);
  for (let i = 1; i < tokens.length; i += 1) {
    const it = tokens[i];
    const gap = it.x - prevEnd;
    if (it.precededBySpace || gap > 1.2) out += " ";
    out += it.rawStr;
    prevEnd = Math.max(prevEnd, it.x + (it.w || 0));
  }
  return cleanText(fixDevanagariVisualOrder(out));
}

function groupItemsIntoLines(items) {
  if (!items.length) return [];
  const sorted = [...items]
    .filter((i) => i.rawStr.trim().length > 0)
    .sort((a, b) => {
      const dy = b.y - a.y;
      if (Math.abs(dy) > 3.5) return dy;
      return a.x - b.x;
    });

  const lines = [];
  for (const item of sorted) {
    const lastLine = lines[lines.length - 1];
    if (lastLine && Math.abs(lastLine.y - item.y) <= 3.5) {
      lastLine.items.push(item);
    } else {
      lines.push({ y: item.y, items: [item] });
    }
  }

  return lines
    .map((line) => ({
      y: line.y,
      text: joinLineItems(line.items),
    }))
    .filter((l) => l.text.length > 0);
}

function detectColumns(items, pageWidth) {
  const colCounts = [0, 0, 0];
  const t1 = pageWidth * 0.34;
  const t2 = pageWidth * 0.67;

  for (const it of items) {
    if (!EPIC_REGEX.test(it.rawStr)) continue;
    if (it.x < t1) colCounts[0] += 1;
    else if (it.x < t2) colCounts[1] += 1;
    else colCounts[2] += 1;
  }

  const activeCols = colCounts.filter((c) => c > 0).length;
  if (activeCols >= 2) {
    const cols = [[], [], []];
    for (const it of items) {
      if (it.x < t1) cols[0].push(it);
      else if (it.x < t2) cols[1].push(it);
      else cols[2].push(it);
    }
    return cols;
  }
  return [items];
}

function splitColumnIntoBlocks(lines) {
  const blocks = [];
  let current = [];

  const isBlockStart = (lineText) => {
    if (EPIC_REGEX.test(lineText)) return true;
    if (/^(?:S\.?\s*No\.?|Serial\s*No\.?)\s*[:\-]?\s*\d+/i.test(lineText)) return true;
    return false;
  };

  for (const line of lines) {
    const txt = line.text;
    if (
      /^(?:Assembly Constituency|Total Pages|Page \d+|Age as on|Date of Publication|Electoral Roll|निर्वाचक नामावली|अनुभाग संख्या|अर्हता\s*दिनांक|प्रकाशन की तिथि|कुल पृष्ठ)/i.test(
        txt
      )
    ) {
      continue;
    }

    if (isBlockStart(txt)) {
      const hasVoterContent = current.some(
        (l) => EPIC_REGEX.test(l) || /(?:Name|नाम|Age|आयु|House|मकान)/i.test(l)
      );
      if (current.length > 0 && hasVoterContent) {
        blocks.push(current);
        current = [txt];
      } else {
        current.push(txt);
      }
    } else if (current.length > 0) {
      if (/^\d{1,4}$/.test(txt) && current.some((l) => /(?:Age|Gender|आयु|लिंग)/i.test(l))) {
        blocks.push(current);
        current = [txt];
      } else {
        current.push(txt);
      }
    }
  }

  if (current.length > 0) blocks.push(current);
  return blocks;
}

function parseVoterBlock(lines, fallbackSerial, defaultAnubhag = "", defaultLocation = "") {
  const cleanedLines = lines
    .map((l) => cleanText(l).replace(/\s*फोटो\s*उपलब्ध\s*है\s*/g, " ").trim())
    .filter(Boolean);
  const joined = cleanedLines.join("\n");
  const flat = normalizeDigits(cleanedLines.join(" | "));

  const epicMatch = flat.match(EPIC_REGEX);
  if (!epicMatch && !/(?:Name|नाम|Age|आयु)/i.test(flat)) return null;

  const epicNo = epicMatch ? epicMatch[1].replace(/\\/g, "/") : "";

  let serialNo = null;
  let boxAnubhag = "";
  for (const line of cleanedLines.slice(0, 2)) {
    const normLine = normalizeDigits(line);
    const twoNumMatch = normLine.match(TWO_NUM_EPIC_REGEX);
    if (twoNumMatch) {
      serialNo = Number(twoNumMatch[1]);
      boxAnubhag = twoNumMatch[2];
      break;
    }
    const m = normLine.match(SERIAL_LOOKAHEAD_REGEX);
    if (m) {
      serialNo = Number(m[1]);
      break;
    }
  }
  if (serialNo === null) serialNo = fallbackSerial;

  let name = "";
  const nameLine = cleanedLines.find((l) =>
    /(?:^|\b)(?:Elector['’]?s?\s*Name|Name|निर्वाचक\s*का\s*नाम|नाम)\s*[:\-]/i.test(l)
  );
  if (nameLine) {
    name = cleanText(
      nameLine
        .replace(/^.*?(?:Elector['’]?s?\s*Name|Name|निर्वाचक\s*का\s*नाम|नाम)\s*[:\-]\s*/i, "")
        .replace(/\s*(?:Photo\s*is\s*Available|Available|फोटो\s*उपलब्ध).*$/i, "")
    );
  }

  let relationType = "";
  let relationName = "";
  const relRegex =
    /(?:Father['’]?s?\s*Name|Husband['’]?s?\s*Name|Mother['’]?s?\s*Name|Other(?:\s*['’]?s?\s*Name)?|Guardian(?:\s*['’]?s?\s*Name)?|पिता\s*का\s*नाम|पति\s*का\s*नाम|माता\s*का\s*नाम|अन्य(?:\s*का\s*नाम)?)\s*[:\-]/i;
  const relIdx = cleanedLines.findIndex((l) => relRegex.test(l));
  if (relIdx !== -1) {
    const relLine = cleanedLines[relIdx];
    const relLabel = relLine.split(/[:\-]/)[0] || "";
    if (/Husband|पति/i.test(relLabel)) relationType = "पति";
    else if (/Mother|माता/i.test(relLabel)) relationType = "माता";
    else if (/Father|पिता/i.test(relLabel)) relationType = "पिता";
    else relationType = "अन्य";

    const parts = [
      relLine
        .replace(
          /^.*?(?:Father['’]?s?\s*Name|Husband['’]?s?\s*Name|Mother['’]?s?\s*Name|Other(?:\s*['’]?s?\s*Name)?|Guardian(?:\s*['’]?s?\s*Name)?|पिता\s*का\s*नाम|पति\s*का\s*नाम|माता\s*का\s*नाम|अन्य(?:\s*का\s*नाम)?)\s*[:\-]\s*/i,
          ""
        )
        .replace(/\s*(?:Photo\s*is\s*Available|Available|फोटो\s*उपलब्ध).*$/i, ""),
    ];
    for (let j = relIdx + 1; j < cleanedLines.length; j += 1) {
      const nextLine = cleanedLines[j];
      if (
        /(?:House\s*(?:Number|No\.?)|मकान\s*(?:संख्या|नं\.?)|Age|आयु|उम्र|Gender|Sex|लिंग|Elector['’]?s?\s*Name|Name|निर्वाचक\s*का\s*नाम|नाम)\s*[:\-]/i.test(
          nextLine
        )
      ) {
        break;
      }
      if (/^(?:Photo\s*is\s*Available|Available|फोटो\s*उपलब्ध|अहर्ता|प्रकाशन|कुल\s*पृष्ठ)/i.test(nextLine)) {
        break;
      }
      parts.push(nextLine);
    }
    relationName = cleanText(parts.join(" "));
  }

  let houseNo = "";
  const houseLine = cleanedLines.find((l) =>
    /(?:House\s*(?:Number|No\.?)|मकान\s*(?:संख्या|नं\.?))\s*[:\-]/i.test(l)
  );
  if (houseLine) {
    houseNo = cleanText(
      normalizeDigits(
        houseLine.replace(
          /^.*?(?:House\s*(?:Number|No\.?)|मकान\s*(?:संख्या|नं\.?))\s*[:\-]\s*/i,
          ""
        )
      ).replace(/\s*(?:Photo|Available|Age|Gender|आयु|लिंग).*$/i, "")
    );
  }

  let age = null;
  const ageMatch = flat.match(/(?:Age|आयु|उम्र)\s*[:\-]?\s*(\d{1,3})/i);
  if (ageMatch) {
    const parsedAge = Number(ageMatch[1]);
    if (parsedAge >= 18 && parsedAge <= 125) age = parsedAge;
  }

  let gender = "";
  const genderMatch = flat.match(
    /(?:Gender|Sex|लिंग)\s*[:\-]?\s*(Male|Female|Other|Third\s*Gender|Transgender|पुरुष|महिला|स्त्री|तृतीय\s*लिंग|अन्य|[MF])(?=\s|$|\|)/i
  );
  if (genderMatch) gender = normalizeGender(genderMatch[1]);

  let status = "Active";
  if (/\b(?:DELETED|SHIFTED|EXPIRED|DISQUALIFIED)\b|विलोपित|मृत|स्थानांतरित/i.test(flat)) {
    status = "Deleted";
  }

  if (!name && !epicNo) return null;

  return {
    serialNo,
    epicNo,
    name,
    relationType,
    relationName,
    location: defaultLocation,
    anubhag: defaultAnubhag || boxAnubhag,
    houseNo,
    age,
    gender,
    mobileNo: "",
    status,
    edited: false,
    rawText: joined,
  };
}

function detectPartNumber(fullText, filename) {
  const norm = normalizeDigits(fullText);
  const m1 = norm.match(/(?:Part\s*(?:No\.?|Number)|भाग\s*संख्या)\s*[:\-\s]+(\d{1,3})\b/i);
  if (m1) return Number(m1[1]);
  const mFile = String(filename || "").match(/(?:part[\s_-]*|^)(\d{1,3})\b/i);
  if (mFile) {
    const n = Number(mFile[1]);
    if (n >= 1 && n <= 454) return n;
  }
  return null;
}

function extractCoverMetadata(page1Lines) {
  const text = page1Lines.map((l) => l.text).join("\n");
  const norm = normalizeDigits(text);
  const getVal = (pattern) => {
    const m = norm.match(pattern);
    const val = m ? cleanText(m[1]) : "";
    if (!val || /^(?:वार्ड|डाकघर|थाना|पंचायत|ब्लॉक|तहसील|जिला|पिन\s*कोड)\s*:/i.test(val)) {
      return "";
    }
    return val;
  };

  const village = getVal(/मुख्य\s*कस्बा\s*अथवा\s*ग्राम\s*:[ \t]*([^\n]+)/);
  const postOffice = getVal(/डाकघर\s*:[ \t]*([^\n]+)/);
  const policeStation = getVal(/थाना\s*:[ \t]*([^\n]+)/);
  const panchayat = getVal(/पंचायत\s*:[ \t]*([^\n]+)/);
  const block = getVal(/ब्लॉक\s*:[ \t]*([^\n]+)/);
  const tehsil = getVal(/तहसील\s*:[ \t]*([^\n]+)/);
  const district = getVal(/जिला\s*:[ \t]*([^\n]+)/);
  const pinCode = getVal(/पिन\s*कोड\s*:[ \t]*(\d{6})/);
  const anubhagRaw = getVal(/अनुभागों\s*की\s*संख्या\s*और\s*नाम\s*:\s*\n\s*(\d+\s*-\s*[^\n]+)/);

  return {
    village,
    postOffice,
    policeStation,
    panchayat,
    block,
    tehsil,
    district,
    pinCode,
    anubhagDefault: anubhagRaw ? anubhagRaw.replace(/\s*-\s*/, " · ") : "",
  };
}

async function parsePdfFile(filePath, fileName) {
  const bytes = fs.readFileSync(filePath);
  const loadingTask = pdfjsLib.getDocument({
    data: new Uint8Array(bytes),
    verbosity: 0,
  });

  const pdf = await loadingTask.promise;
  const totalPages = pdf.numPages;
  const voters = [];
  const samplePages = [];
  let detectedPart = null;
  let coverMeta = null;
  let totalChars = 0;

  for (let pageNum = 1; pageNum <= totalPages; pageNum += 1) {
    const page = await pdf.getPage(pageNum);
    const viewport = page.getViewport({ scale: 1.0 });
    const textContent = await page.getTextContent();

    const items = textContent.items.map((it) => ({
      rawStr: String(it.str ?? ""),
      x: it.transform ? it.transform[4] : 0,
      y: it.transform ? it.transform[5] : 0,
      w: it.width || 0,
    }));

    const fullPageLines = groupItemsIntoLines(items);
    const pageTextAll = fullPageLines.map((l) => l.text).join("\n");
    totalChars += pageTextAll.length;

    if (pageNum === 1) {
      coverMeta = extractCoverMetadata(fullPageLines);
    }

    if (pageNum <= 3) {
      if (detectedPart === null) detectedPart = detectPartNumber(pageTextAll, fileName);
      samplePages.push({ pageNum, text: pageTextAll });
    }

    const anuMatch = pageTextAll.match(/अनुभाग\s*संख्या\s*और\s*नाम\s*:\s*([^\n]+)/);
    const pageAnubhag = anuMatch
      ? cleanText(anuMatch[1]).replace(/\s*-\s*/, " · ")
      : coverMeta?.anubhagDefault || "";
    const defaultLocation = coverMeta?.village
      ? coverMeta.block
        ? `${coverMeta.village} (${coverMeta.block})`
        : coverMeta.village
      : "";

    const columns = detectColumns(items, viewport.width || 595);
    for (const colItems of columns) {
      const lines = groupItemsIntoLines(colItems);
      const blocks = splitColumnIntoBlocks(lines);
      for (const blockLines of blocks) {
        const parsed = parseVoterBlock(blockLines, voters.length + 1, pageAnubhag, defaultLocation);
        if (parsed) {
          voters.push({
            ...parsed,
            partNumber: detectedPart,
            pageNum,
            sourceFile: fileName,
          });
        }
      }
    }
  }

  if (detectedPart === null) {
    detectedPart = detectPartNumber("", fileName);
    voters.forEach((v) => {
      v.partNumber = detectedPart;
    });
  }

  const seen = new Set();
  const uniqueVoters = [];
  for (const v of voters) {
    const key = `${v.epicNo}|${v.serialNo}|${v.name}`;
    if (!seen.has(key)) {
      seen.add(key);
      uniqueVoters.push(v);
    }
  }

  uniqueVoters.sort((a, b) => (a.serialNo ?? 999999) - (b.serialNo ?? 999999));

  return {
    fileName,
    totalPages,
    detectedPart,
    coverMeta,
    voters: uniqueVoters,
    isLikelyScanned: totalChars < 80,
    samplePages,
  };
}

function extractBalancedArray(text, startIdx) {
  let depth = 0;
  let inStr = null;
  let escaped = false;
  for (let i = startIdx; i < text.length; i += 1) {
    const ch = text[i];
    if (inStr) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === inStr) inStr = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") inStr = ch;
    else if (ch === "[") depth += 1;
    else if (ch === "]") {
      depth -= 1;
      if (depth === 0) return text.slice(startIdx, i + 1);
    }
  }
  return null;
}

function parseHtmlFile(filePath, fileName) {
  const html = fs.readFileSync(filePath, "utf-8");

  const scriptMatches = [...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/gi)];
  for (const sm of scriptMatches) {
    const script = sm[1] || "";

    const jsonParseMatches = [...script.matchAll(/JSON\.parse\(\s*(['"`])(\[[\s\S]*?\])\1\s*\)/g)];
    for (const m of jsonParseMatches) {
      try {
        const arr = JSON.parse(m[2].replace(/\\"/g, '"').replace(/\\\\/g, "\\"));
        if (Array.isArray(arr) && arr.length > 0 && typeof arr[0] === "object") {
          const voters = arr
            .map((r, i) => normalizeVoterRecord(r, i, fileName))
            .filter((v) => v.name || v.epicNo);
          return {
            fileName,
            totalPages: 1,
            detectedPart: voters[0]?.partNumber ?? null,
            voters,
            isLikelyScanned: false,
            samplePages: [],
          };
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
          const voters = parsed
            .map((r, i) => normalizeVoterRecord(r, i, fileName))
            .filter((v) => v.name || v.epicNo);
          return {
            fileName,
            totalPages: 1,
            detectedPart: voters[0]?.partNumber ?? null,
            voters,
            isLikelyScanned: false,
            samplePages: [],
          };
        }
      } catch {
        try {
          const fn = new Function(`"use strict"; return (${rawArr});`);
          const evaluated = fn();
          if (Array.isArray(evaluated) && evaluated.length > 0 && typeof evaluated[0] === "object") {
            const voters = evaluated
              .map((r, i) => normalizeVoterRecord(r, i, fileName))
              .filter((v) => v.name || v.epicNo);
            return {
              fileName,
              totalPages: 1,
              detectedPart: voters[0]?.partNumber ?? null,
              voters,
              isLikelyScanned: false,
              samplePages: [],
            };
          }
        } catch {
          // continue
        }
      }
    }
  }

  const tables = [...html.matchAll(/<table[^>]*>([\s\S]*?)<\/table>/gi)];
  for (const tm of tables) {
    const tHtml = tm[1];
    const rows = [...tHtml.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)];
    if (rows.length < 2) continue;
    const headers = [...rows[0][1].matchAll(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/gi)].map((c) =>
      stripTags(c[1]).toLowerCase()
    );
    const findCol = (kws) => headers.findIndex((h) => kws.some((kw) => h.includes(kw)));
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

    const rawRows = [];
    for (const r of rows.slice(1)) {
      const cells = [...r[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((c) => stripTags(c[1]));
      if (cells.length === 0) continue;
      rawRows.push({
        part: iPart >= 0 ? cells[iPart] : "",
        voterId: iId >= 0 ? cells[iId] : "",
        name: iName >= 0 ? cells[iName] : "",
        relative: iRel >= 0 ? cells[iRel] : "",
        location: iLoc >= 0 ? cells[iLoc] : "",
        anubhag: iAnu >= 0 ? cells[iAnu] : "",
        house: iHouse >= 0 ? cells[iHouse] : "",
        age: iAge >= 0 ? cells[iAge] : "",
        gender: iGender >= 0 ? cells[iGender] : "",
      });
    }

    const voters = rawRows
      .map((r, i) => normalizeVoterRecord(r, i, fileName))
      .filter((v) => v.name || v.epicNo);
    if (voters.length > 0) {
      return {
        fileName,
        totalPages: 1,
        detectedPart: voters[0]?.partNumber ?? null,
        voters,
        isLikelyScanned: false,
        samplePages: [],
      };
    }
  }

  return {
    fileName,
    totalPages: 1,
    detectedPart: null,
    voters: [],
    isLikelyScanned: false,
    samplePages: [],
  };
}

function parseJsonFile(filePath, fileName) {
  const parsed = JSON.parse(fs.readFileSync(filePath, "utf-8"));
  const arr = Array.isArray(parsed) ? parsed : Array.isArray(parsed.voters) ? parsed.voters : [];
  const voters = arr
    .map((r, i) => normalizeVoterRecord(r, i, fileName))
    .filter((v) => v.name || v.epicNo);
  return {
    fileName,
    totalPages: 1,
    detectedPart: voters[0]?.partNumber ?? null,
    voters,
    isLikelyScanned: false,
    samplePages: [],
  };
}

export async function parseVoterFileNode(filePath) {
  const fileName = path.basename(filePath);
  const lower = fileName.toLowerCase();
  if (lower.endsWith(".pdf")) return parsePdfFile(filePath, fileName);
  if (lower.endsWith(".html") || lower.endsWith(".htm")) return parseHtmlFile(filePath, fileName);
  if (lower.endsWith(".json")) return parseJsonFile(filePath, fileName);
  throw new Error(`Unsupported file extension: ${fileName}`);
}
