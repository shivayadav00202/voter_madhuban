import { useMemo, useState } from "react";
import { exportPartsCsv, exportPartsJson } from "../utils/exportUtils";

export default function PartsRollView({
  allParts,
  blockVillageTree = [],
  voterCountsByPart,
  isLoading = false,
  onSelectPartVoters,
  onSelectBlockVillage,
}) {
  const [search, setSearch] = useState("");
  const [facility, setFacility] = useState("ALL");
  const [blockFilter, setBlockFilter] = useState("ALL");
  const [showDirectory, setShowDirectory] = useState(false);

  const blockOptions = useMemo(
    () => blockVillageTree.filter((b) => !b.isUnassigned),
    [blockVillageTree]
  );

  const facilityOptions = useMemo(() => {
    const counts = new Map();
    for (const p of allParts) {
      counts.set(p.facilityType, (counts.get(p.facilityType) || 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1]);
  }, [allParts]);

  const filteredParts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allParts.filter((p) => {
      if (facility !== "ALL" && p.facilityType !== facility) return false;
      if (blockFilter !== "ALL" && (p.block || "") !== blockFilter) return false;
      if (!q) return true;
      const hay = [
        String(p.partNumber),
        `p${p.partNumber}`,
        `part ${p.partNumber}`,
        p.partName,
        p.village,
        p.block,
        p.panchayat,
        p.tehsil,
        p.pinCode,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }, [allParts, search, facility, blockFilter]);

  return (
    <div className="parts-stack">
      <div className="toolbar-card">
        <div className="toolbar-row">
          <div className="search-box">
            <svg
              className="search-icon"
              viewBox="0 0 20 20"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              aria-hidden="true"
            >
              <circle cx="9" cy="9" r="6" />
              <path d="M13.5 13.5L17 17" strokeLinecap="round" />
            </svg>
            <input
              type="text"
              className="search-input"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search Part # (e.g. 18, P19), polling station, village, or block..."
            />
            {search && (
              <button
                type="button"
                className="search-clear-btn"
                aria-label="Clear parts search"
                onClick={() => setSearch("")}
              >
                ✕
              </button>
            )}
          </div>

          <div className="toolbar-actions">
            {blockOptions.length > 0 && (
              <button
                type="button"
                className={`btn ${showDirectory ? "btn-soft" : "btn-secondary"}`}
                onClick={() => setShowDirectory((v) => !v)}
              >
                Block & Village
              </button>
            )}
            <button
              className="btn btn-secondary"
              type="button"
              onClick={() => exportPartsCsv(filteredParts)}
            >
              Export CSV
            </button>
            <button
              className="btn btn-secondary"
              type="button"
              onClick={() => exportPartsJson(filteredParts)}
            >
              Export JSON
            </button>
          </div>
        </div>

        {showDirectory && blockOptions.length > 0 && (
          <div className="directory-panel">
            <div className="directory-head">
              <div>
                <span className="directory-title">Block → Village Directory</span>
                <span className="directory-sub">
                  Select a block to filter parts or a village to open its voters
                </span>
              </div>
              {blockFilter !== "ALL" && (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => setBlockFilter("ALL")}
                >
                  Show All Blocks
                </button>
              )}
            </div>

            <div className="directory-grid">
              {blockOptions
                .filter((b) => blockFilter === "ALL" || b.block === blockFilter)
                .map((b) => (
                <div key={b.block} className="block-card">
                  <button
                    type="button"
                    className={`block-trigger ${blockFilter === b.block ? "active" : ""}`}
                    onClick={(e) => {
                      e.currentTarget.blur();
                      setBlockFilter((prev) => (prev === b.block ? "ALL" : b.block));
                    }}
                  >
                    <span>ब्लॉक: {b.block}</span>
                    <span className="block-count">
                      {b.villages.length} ग्राम · {b.partNumbers.length} Parts
                    </span>
                  </button>

                  <div className="village-list">
                    {b.villages.map((v) => (
                      <button
                        key={`${b.block}-${v.village}`}
                        type="button"
                        className="village-chip"
                        onClick={() => onSelectBlockVillage?.(b.block, v.village)}
                        title={`View voters in Block ${b.block} → Village ${v.village}`}
                      >
                        <span>{v.village}</span>
                        <span className="village-chip-count">
                          {v.partNumbers.map((n) => `P${n}`).join(", ")}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      <div className="data-card">
        <div className="parts-toolbar">
          <div className="data-summary">
            Showing <strong>{filteredParts.length}</strong> of{" "}
            <strong>{allParts.length}</strong> parts
          </div>

          <div className="toolbar-actions" style={{ marginLeft: "auto" }}>
            <select
              aria-label="Filter by block"
              className="select"
              value={blockFilter}
              onChange={(e) => setBlockFilter(e.target.value)}
            >
              <option value="ALL">All Blocks</option>
              {blockOptions.map((b) => (
                <option key={b.block} value={b.block}>
                  {b.block} ({b.villages.length} ग्राम)
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by facility"
              className="select"
              value={facility}
              onChange={(e) => setFacility(e.target.value)}
            >
              <option value="ALL">All Facilities ({allParts.length})</option>
              {facilityOptions.map(([type, count]) => (
                <option key={type} value={type}>
                  {type} ({count})
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="table-scroll desktop-table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Part</th>
                <th>Polling Station · मतदान केंद्र</th>
                <th>Block → Village</th>
                <th>Facility</th>
                <th>Voters</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {filteredParts.length === 0 ? (
                <tr>
                  <td colSpan={6} className="empty-cell">
                    No parts match your search or filter.
                  </td>
                </tr>
              ) : (
                filteredParts.map((p) => {
                  const vCount = voterCountsByPart.get(p.partNumber) || 0;
                  return (
                    <tr key={p.partNumber}>
                      <td>
                        <button
                          type="button"
                          className="part-pill-btn"
                          onClick={() => onSelectPartVoters(p.partNumber)}
                        >
                          P{p.partNumber}
                        </button>
                      </td>

                      <td>
                        <span className="voter-name-main">{p.partName}</span>
                      </td>

                      <td>
                        {p.block || p.village ? (
                          <div className="loc-stack">
                            {p.block && <span className="loc-block">{p.block}</span>}
                            <span className="loc-village">
                              {p.village || "—"}
                              {p.pinCode ? ` (${p.pinCode})` : ""}
                            </span>
                          </div>
                        ) : (
                          <span className="muted-text">—</span>
                        )}
                      </td>

                      <td>
                        <span className="facility-tag">{p.facilityType}</span>
                      </td>

                      <td>
                        <span className={`voter-count-pill ${vCount === 0 ? "empty" : ""}`}>
                          {isLoading ? "..." : vCount.toLocaleString()}
                        </span>
                      </td>

                      <td>
                        <button
                          type="button"
                          className="btn-row-action"
                          onClick={() => onSelectPartVoters(p.partNumber)}
                        >
                          View Voters
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Mobile Parts Cards */}
        <div className="mobile-cards-list">
          {filteredParts.length === 0 ? (
            <div className="empty-cell">No parts match your search or filter.</div>
          ) : (
            filteredParts.map((p) => {
              const vCount = voterCountsByPart.get(p.partNumber) || 0;
              return (
                <div className="voter-mobile-card" key={`mp-${p.partNumber}`}>
                  <div className="vmc-top">
                    <div className="vmc-identity">
                      <div className="vmc-badges">
                        <button
                          type="button"
                          className="part-pill-btn"
                          onClick={() => onSelectPartVoters(p.partNumber)}
                        >
                          Part {p.partNumber}
                        </button>
                        <span className="facility-tag">{p.facilityType}</span>
                      </div>
                      <div className="vmc-name">{p.partName}</div>
                    </div>

                    <button
                      type="button"
                      className="btn-row-action"
                      onClick={() => onSelectPartVoters(p.partNumber)}
                    >
                      View Voters
                    </button>
                  </div>

                  <div className="vmc-details-grid">
                    <div className="vmc-tile">
                      <span className="vmc-label">Block · ब्लॉक</span>
                      <span className={`vmc-value ${!p.block ? "muted" : ""}`}>
                        {p.block || "—"}
                      </span>
                    </div>
                    <div className="vmc-tile">
                      <span className="vmc-label">Village · ग्राम</span>
                      <span className={`vmc-value ${!p.village ? "muted" : ""}`}>
                        {p.village || "—"}
                        {p.pinCode ? ` (${p.pinCode})` : ""}
                      </span>
                    </div>
                    <div className="vmc-tile span-2">
                      <span className="vmc-label">Total Voters · कुल मतदाता</span>
                      <span className="vmc-value">
                        {isLoading ? "..." : `${vCount.toLocaleString()} voters`}
                      </span>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
