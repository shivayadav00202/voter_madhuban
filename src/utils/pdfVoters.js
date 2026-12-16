import * as pdfjsLib from "pdfjs-dist";

const EPIC_REGEX = /\b([A-Z]{2,4}\/?[0-9]{6,8}|[A-Z]{2}\/?\d{1,3}\/\d{1,4}\/\d{4,8})\b/;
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
  out = out.replace(/\u094D\s+/g, "\u094D");
  out = out.replace(/\s+([\u093E-\u094C\u0901-\u0903\u093C])/g, "$1");
  out = out.replace(
    /\u093F([\u0915-\u0939\u0958-\u095F](?:\u094D[\u0915-\u0939\u0958-\u095F])*)/g,
    "$1\u093F"
  );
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

function normalizeGender(raw) {
  const g = cleanText(raw).toLowerCase();
  if (!g) return "";
  if (/^(m|male|पुरुष|पु\.?)$/.test(g) || (g.includes("male") && !g.includes("female")) || g.includes("पुरुष")) {
    return "Male";
  }
  if (/^(f|female|महिला|स्त्री|म\.?)$/.test(g) || g.includes("female") || g.includes("महिला") || g.includes("स्त्री")) {
    return "Female";
  }
  if (g.includes("third") || g.includes("other") || g.includes("trans") || g.includes("अन्य") || g.includes("तृतीय")) {
    return "Other";
  }
  return cleanText(raw);
}

function parseVoterBlock(lines, fallbackSerial, defaultAnubhag = "", defaultLocation = "") {
  const cleanedLines = lines
    .map((l) => cleanText(l).replace(/\s*फोटो\s*उपलब्ध\s*है\s*/g, " ").trim())
    .filter(Boolean);
  const joined = cleanedLines.join("\n");
  const flat = normalizeDigits(cleanedLines.join(" | "));

  const epicMatch = flat.match(EPIC_REGEX);
  if (!epicMatch && !/(?:Name|नाम|Age|आयु)/i.test(flat)) return null;

  const epicNo = epicMatch ? epicMatch[1] : "";

  let serialNo = null;
  let boxAnubhag = "";
  for (const line of cleanedLines.slice(0, 2)) {
    const normLine = normalizeDigits(line);
    const twoNumMatch = normLine.match(
      /(?:^|\b)(\d{1,4})\s+(\d{1,3})\s+(?=[A-Z]{2,4}\/?[0-9]{6,8}|[A-Z]{2}\/?\d+\/)/
    );
    if (twoNumMatch) {
      serialNo = Number(twoNumMatch[1]);
      boxAnubhag = twoNumMatch[2];
      break;
    }
    const m = normLine.match(/(?:^|\b)(\d{1,4})(?=\s+(?:[A-Z]{2,4}\/?[0-9]{6,8}|[A-Z]{2}\/?\d+\/)|\s*$)/);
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
  const relLine = cleanedLines.find((l) => relRegex.test(l));
  if (relLine) {
    const relLabel = relLine.split(/[:\-]/)[0] || "";
    if (/Husband|पति/i.test(relLabel)) relationType = "पति";
    else if (/Mother|माता/i.test(relLabel)) relationType = "माता";
    else if (/Father|पिता/i.test(relLabel)) relationType = "पिता";
    else relationType = "अन्य";

    relationName = cleanText(
      relLine
        .replace(
          /^.*?(?:Father['’]?s?\s*Name|Husband['’]?s?\s*Name|Mother['’]?s?\s*Name|Other(?:\s*['’]?s?\s*Name)?|Guardian(?:\s*['’]?s?\s*Name)?|पिता\s*का\s*नाम|पति\s*का\s*नाम|माता\s*का\s*नाम|अन्य(?:\s*का\s*नाम)?)\s*[:\-]\s*/i,
          ""
        )
        .replace(/\s*(?:Photo\s*is\s*Available|Available|फोटो\s*उपलब्ध).*$/i, "")
    );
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
    /(?:Gender|Sex|लिंग)\s*[:\-]?\s*(Male|Female|Other|Third\s*Gender|Transgender|पुरुष|महिला|स्त्री|अन्य|[MF])(?=\s|$|\|)/i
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
    return m ? cleanText(m[1]) : "";
  };

  const village = getVal(/मुख्य\s*कस्बा\s*अथवा\s*ग्राम\s*:\s*([^\n]+)/);
  const postOffice = getVal(/डाकघर\s*:\s*([^\n]+)/);
  const policeStation = getVal(/थाना\s*:\s*([^\n]+)/);
  const panchayat = getVal(/पंचायत\s*:\s*([^\n]+)/);
  const block = getVal(/ब्लॉक\s*:\s*([^\n]+)/);
  const tehsil = getVal(/तहसील\s*:\s*([^\n]+)/);
  const district = getVal(/जिला\s*:\s*([^\n]+)/);
  const pinCode = getVal(/पिन\s*कोड\s*:\s*(\d{6})/);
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

export async function parseVoterPdfFile(file, onProgress) {
  pdfjsLib.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.js";

  const buffer = await file.arrayBuffer();
  const loadingTask = pdfjsLib.getDocument({
    data: new Uint8Array(buffer),
  });

  const pdf = await loadingTask.promise;
  const totalPages = pdf.numPages;
  const voters = [];
  const samplePages = [];
  let detectedPart = null;
  let coverMeta = null;
  let totalChars = 0;

  for (let pageNum = 1; pageNum <= totalPages; pageNum += 1) {
    if (typeof onProgress === "function") onProgress(pageNum, totalPages);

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
      if (detectedPart === null) detectedPart = detectPartNumber(pageTextAll, file.name);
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
            sourceFile: file.name,
          });
        }
      }
    }
  }

  if (detectedPart === null) {
    detectedPart = detectPartNumber("", file.name);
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
    fileName: file.name,
    fileSize: file.size,
    totalPages,
    totalChars,
    detectedPart,
    coverMeta,
    voters: uniqueVoters,
    samplePages,
    isLikelyScanned: totalChars < 80,
  };
}
