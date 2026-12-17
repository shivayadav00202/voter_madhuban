async function requestJson(url, options = {}) {
  const res = await fetch(url, {
    headers: {
      "Content-Type": "application/json",
      ...(options.headers || {}),
    },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.ok === false) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

export function buildVoterQueryString(params = {}) {
  const sp = new URLSearchParams();
  if (params.page != null) sp.set("page", String(params.page));
  if (params.limit != null) sp.set("limit", String(params.limit));
  if (params.search && params.search.trim()) sp.set("search", params.search.trim());
  if (params.block && params.block !== "ALL") sp.set("block", params.block);
  if (params.village && params.village !== "ALL") sp.set("village", params.village);
  if (params.part && params.part !== "ALL") sp.set("partNumber", params.part);
  if (params.partNumber && params.partNumber !== "ALL") sp.set("partNumber", String(params.partNumber));
  if (params.anubhag && params.anubhag !== "ALL") sp.set("anubhag", params.anubhag);
  if (params.gender && params.gender !== "ALL") sp.set("gender", params.gender);
  if (params.ageMin !== undefined && params.ageMin !== "") sp.set("ageMin", String(params.ageMin));
  if (params.ageMax !== undefined && params.ageMax !== "") sp.set("ageMax", String(params.ageMax));
  if (params.houseNo && params.houseNo.trim()) sp.set("houseNo", params.houseNo.trim());
  if (params.mobileNo && params.mobileNo.trim()) sp.set("mobileNo", params.mobileNo.trim());
  if (params.mobileStatus && params.mobileStatus !== "ALL") {
    sp.set("mobileStatus", params.mobileStatus);
  }
  return sp.toString();
}

export function fetchHealth() {
  return requestJson("/api/health");
}

export function fetchConstituency() {
  return requestJson("/api/constituency");
}

export function fetchSavedVoters(params = {}, options = {}) {
  const qs = buildVoterQueryString({ page: 1, limit: 50, ...params });
  return requestJson(`/api/voters?${qs}`, options);
}

export function fetchAnubhags(params = {}, options = {}) {
  const qs = buildVoterQueryString(params);
  return requestJson(`/api/anubhags${qs ? `?${qs}` : ""}`, options);
}

export function getVotersExportUrl(format = "csv", params = {}) {
  const qs = buildVoterQueryString(params);
  return `/api/voters/export?format=${encodeURIComponent(format)}${qs ? `&${qs}` : ""}`;
}

export function saveVotersBatch(files, voters) {
  return requestJson("/api/voters/batch", {
    method: "POST",
    body: JSON.stringify({ files, voters }),
  });
}

export function createVoterInDb(payload) {
  return requestJson("/api/voters", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function updateVoterInDb(id, payload) {
  return requestJson(`/api/voters/${encodeURIComponent(id)}`, {
    method: "PUT",
    body: JSON.stringify(payload),
  });
}

export function deleteAllSavedVoters() {
  return requestJson("/api/voters", {
    method: "DELETE",
  });
}
