/**
 * Parse "Village (Block)" location strings when explicit fields are missing.
 */
export function parseLocationParts(locationStr) {
  const raw = String(locationStr || "").trim();
  if (!raw || raw === "-") return { village: "", block: "" };
  const match = raw.match(/^(.+?)\s*\(([^)]+)\)\s*$/);
  if (match) {
    return { village: match[1].trim(), block: match[2].trim() };
  }
  return { village: raw, block: "" };
}

/**
 * Resolve normalized Block -> Village hierarchy metadata for a voter.
 */
export function resolveVoterHierarchy(voter, partsByNum) {
  const part = voter?.partNumber ? partsByNum.get(Number(voter.partNumber)) : null;
  const parsed = parseLocationParts(voter?.location);
  const block = String(voter?.block || part?.block || parsed.block || "").trim();
  const village = String(voter?.village || part?.village || parsed.village || "").trim();
  return {
    block,
    village,
    panchayat: String(part?.panchayat || "").trim(),
    tehsil: String(part?.tehsil || "").trim(),
    pinCode: String(part?.pinCode || "").trim(),
    partName: String(part?.partName || "").trim(),
  };
}

/**
 * Build structured Block -> Village tree across all parts and voters.
 */
export function buildBlockVillageTree(allParts = [], voters = []) {
  const partsByNum = new Map();
  for (const p of allParts) {
    partsByNum.set(Number(p.partNumber), p);
  }

  const blockMap = new Map();

  const ensureEntry = (blockName, villageName) => {
    const bKey = blockName || "अन्य / Unassigned Block";
    if (!blockMap.has(bKey)) {
      blockMap.set(bKey, {
        block: bKey,
        isUnassigned: !blockName,
        totalVoters: 0,
        partNums: new Set(),
        villagesMap: new Map(),
      });
    }
    const bEntry = blockMap.get(bKey);
    if (villageName) {
      if (!bEntry.villagesMap.has(villageName)) {
        bEntry.villagesMap.set(villageName, {
          village: villageName,
          block: bKey,
          voterCount: 0,
          partNums: new Set(),
          panchayats: new Set(),
        });
      }
    }
    return bEntry;
  };

  for (const p of allParts) {
    const bName = String(p.block || "").trim();
    const vName = String(p.village || "").trim();
    if (!bName && !vName) continue;
    const bEntry = ensureEntry(bName, vName);
    const partVoterCount = voters.length === 0 ? Number(p.totalVoters) || 0 : 0;
    bEntry.totalVoters += partVoterCount;
    bEntry.partNums.add(p.partNumber);
    if (vName) {
      const vEntry = bEntry.villagesMap.get(vName);
      vEntry.voterCount += partVoterCount;
      vEntry.partNums.add(p.partNumber);
      if (p.panchayat) vEntry.panchayats.add(p.panchayat);
    }
  }

  for (const v of voters) {
    const { block, village } = resolveVoterHierarchy(v, partsByNum);
    if (!block && !village) continue;
    const bEntry = ensureEntry(block, village);
    bEntry.totalVoters += 1;
    if (v.partNumber) bEntry.partNums.add(Number(v.partNumber));
    if (village) {
      const vEntry = bEntry.villagesMap.get(village);
      vEntry.voterCount += 1;
      if (v.partNumber) vEntry.partNums.add(Number(v.partNumber));
    }
  }

  return [...blockMap.values()]
    .map((b) => ({
      block: b.block,
      isUnassigned: b.isUnassigned,
      totalVoters: b.totalVoters,
      partNumbers: [...b.partNums].sort((a, bNum) => a - bNum),
      villages: [...b.villagesMap.values()]
        .map((v) => ({
          village: v.village,
          block: v.block,
          voterCount: v.voterCount,
          partNumbers: [...v.partNums].sort((a, bNum) => a - bNum),
          panchayats: [...v.panchayats],
        }))
        .sort((a, bV) => a.village.localeCompare(bV.village, "hi")),
    }))
    .sort((a, b) => {
      if (a.isUnassigned !== b.isUnassigned) return a.isUnassigned ? 1 : -1;
      return a.block.localeCompare(b.block, "hi");
    });
}

