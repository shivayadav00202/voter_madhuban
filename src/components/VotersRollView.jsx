import { useMemo, useState } from "react";
import { resolveVoterHierarchy } from "../utils/locationHierarchy";

function formatGenderLabel(gender) {
  if (gender === "Female") return "महिला";
  if (gender === "Male") return "पुरुष";
  if (gender === "Other") return "अन्य";
  return gender || "—";
}

function splitRelation(voter) {
  if (!voter.relationName && !voter.relationType) {
    return { label: "Relative · अभिभावक", value: "—" };
  }
  const labelMap = {
    Father: "Father · पिता",
    Husband: "Husband · पति",
    Mother: "Mother · माता",
    Other: "Relative · अन्य",
  };
  return {
    label: labelMap[voter.relationType] || (voter.relationType ? `Relative (${voter.relationType})` : "Relative · अभिभावक"),
    value: voter.relationName || "—",
  };
}

function formatRelation(voter) {
  if (!voter.relationName && !voter.relationType) return "—";
  const prefixMap = {
    Father: "पिता",
    Husband: "पति",
    Mother: "माता",
    Other: "अन्य",
  };
  const prefix = prefixMap[voter.relationType] || voter.relationType;
  return prefix ? `${prefix}: ${voter.relationName}` : voter.relationName;
}

export default function VotersRollView({
  allParts,
  partsByNum,
  blockVillageTree = [],
  voters = [],
  totalCount = 0,
  matchingCount = 0,
  page = 1,
  pageSize = 50,
  totalPages = 1,
  anubhagOptions = [],
  filters,
  setFilters,
  onPageChange,
  onPageSizeChange,
  isLoading = false,
  isFetching = false,
  loadError = "",
  exportCsvUrl = "/api/voters/export?format=csv",
  exportJsonUrl = "/api/voters/export?format=json",
  onRetry,
  onResetFilters,
  onAddVoter,
  onEditVoter,
}) {
  const [showFilters, setShowFilters] = useState(() =>
    typeof window === "undefined" ? true : window.innerWidth > 1100
  );
  const [showDirectory, setShowDirectory] = useState(false);

  const blockOptions = useMemo(
    () => blockVillageTree.filter((b) => !b.isUnassigned),
    [blockVillageTree]
  );

  const partOptions = useMemo(() => {
    return allParts
      .filter((p) => {
        if (filters.block !== "ALL" && (p.block || "") !== filters.block) return false;
        if (filters.village !== "ALL" && (p.village || "") !== filters.village) return false;
        return true;
      })
      .map((p) => {
        const count = Number(p.totalVoters) || 0;
        const locLabel = p.village || p.partName;
        return {
          value: String(p.partNumber),
          label: `Part ${p.partNumber} · ${locLabel}${count > 0 ? ` (${count.toLocaleString()})` : ""}`,
        };
      });
  }, [allParts, filters.block, filters.village]);

  const activeFilterCount = useMemo(() => {
    let n = 0;
    if (filters.block !== "ALL") n += 1;
    if (filters.village !== "ALL") n += 1;
    if (filters.part !== "ALL") n += 1;
    if (filters.anubhag !== "ALL") n += 1;
    if (filters.gender !== "ALL") n += 1;
    if (filters.ageMin !== "") n += 1;
    if (filters.ageMax !== "") n += 1;
    if (filters.houseNo.trim() !== "") n += 1;
    if (filters.mobileNo.trim() !== "") n += 1;
    if (filters.mobileStatus !== "ALL") n += 1;
    return n;
  }, [filters]);

  const updateFilter = (patch) => {
    setFilters((prev) => ({ ...prev, ...patch }));
  };

  const activeChips = useMemo(() => {
    const chips = [];
    if (filters.block !== "ALL") {
      chips.push({
        key: "block",
        label: `Block: ${filters.block}`,
        clear: () => updateFilter({ block: "ALL", village: "ALL" }),
      });
    }
    if (filters.village !== "ALL") {
      chips.push({
        key: "village",
        label: `Village: ${filters.village}`,
        clear: () => updateFilter({ village: "ALL" }),
      });
    }
    if (filters.part !== "ALL") {
      chips.push({
        key: "part",
        label: `Part ${filters.part}`,
        clear: () => updateFilter({ part: "ALL", anubhag: "ALL" }),
      });
    }
    if (filters.anubhag !== "ALL") {
      chips.push({
        key: "anubhag",
        label: `Section: ${filters.anubhag}`,
        clear: () => updateFilter({ anubhag: "ALL" }),
      });
    }
    if (filters.gender !== "ALL") {
      chips.push({
        key: "gender",
        label: `Gender: ${formatGenderLabel(filters.gender)}`,
        clear: () => updateFilter({ gender: "ALL" }),
      });
    }
    if (filters.ageMin !== "" || filters.ageMax !== "") {
      chips.push({
        key: "age",
        label: `Age: ${filters.ageMin || "18"}–${filters.ageMax || "125"}`,
        clear: () => updateFilter({ ageMin: "", ageMax: "" }),
      });
    }
    if (filters.houseNo.trim() !== "") {
      chips.push({
        key: "house",
        label: `House: ${filters.houseNo}`,
        clear: () => updateFilter({ houseNo: "" }),
      });
    }
    if (filters.mobileNo.trim() !== "") {
      chips.push({
        key: "mobileNo",
        label: `Mobile: ${filters.mobileNo}`,
        clear: () => updateFilter({ mobileNo: "" }),
      });
    }
    if (filters.mobileStatus !== "ALL") {
      chips.push({
        key: "mobileStatus",
        label:
          filters.mobileStatus === "HAS" ? "Mobile: Added" : "Mobile: Not added",
        clear: () => updateFilter({ mobileStatus: "ALL" }),
      });
    }
    return chips;
  }, [filters]);

  const handleBlockFilterChange = (nextBlock) => {
    if (nextBlock === "ALL") {
      updateFilter({ block: "ALL", village: "ALL", part: "ALL", anubhag: "ALL" });
      return;
    }
    const blockEntry = blockVillageTree.find((b) => b.block === nextBlock);
    const hasCurrentVillage = blockEntry?.villages.some((v) => v.village === filters.village);
    const hasCurrentPart =
      filters.part !== "ALL" && blockEntry?.partNumbers?.includes(Number(filters.part));
    updateFilter({
      block: nextBlock,
      village: hasCurrentVillage ? filters.village : "ALL",
      part: hasCurrentPart ? filters.part : "ALL",
      anubhag: "ALL",
    });
  };

  const rangeStart = matchingCount === 0 ? 0 : (page - 1) * pageSize + 1;
  const rangeEnd = Math.min(page * pageSize, matchingCount);

  return (
    <div className={`workspace-grid ${showFilters ? "" : "filters-collapsed"}`}>
      {showFilters && (
        <aside className="filter-panel" aria-label="Voter Filters">
          <div className="filter-panel-head">
            <h2 className="filter-panel-title">Filters</h2>
            {activeFilterCount > 0 && (
              <button type="button" className="filter-clear-link" onClick={onResetFilters}>
                Reset ({activeFilterCount})
              </button>
            )}
          </div>

          <div className="filter-stack">
            <div className="field">
              <label className="field-label" htmlFor="flt-block">
                Block · ब्लॉक
              </label>
              <select
                id="flt-block"
                className="select"
                value={filters.block}
                disabled={isLoading}
                onChange={(e) => handleBlockFilterChange(e.target.value)}
              >
                <option value="ALL">All blocks ({blockOptions.length})</option>
                {blockOptions.map((b) => (
                  <option key={b.block} value={b.block}>
                    {b.block} ({b.villages.length} ग्राम)
                  </option>
                ))}
              </select>
            </div>

            <div className="field">
              <label className="field-label" htmlFor="flt-village">
                Village · ग्राम
              </label>
              <select
                id="flt-village"
                className="select"
                value={filters.village}
                disabled={isLoading}
                onChange={(e) => {
                  const chosenVillage = e.target.value;
                  if (chosenVillage === "ALL") {
                    updateFilter({ village: "ALL", part: "ALL", anubhag: "ALL" });
                    return;
                  }
                  const ownerBlock = blockVillageTree.find((b) =>
                    b.villages.some((v) => v.village === chosenVillage)
                  );
                  updateFilter({
                    village: chosenVillage,
                    block:
                      filters.block === "ALL" && ownerBlock && !ownerBlock.isUnassigned
                        ? ownerBlock.block
                        : filters.block,
                    part: "ALL",
                    anubhag: "ALL",
                  });
                }}
              >
                <option value="ALL">
                  {filters.block === "ALL" ? "All villages" : `All in ${filters.block}`}
                </option>
                {blockVillageTree
                  .filter((b) => filters.block === "ALL" || b.block === filters.block)
                  .map((b) => (
                    <optgroup key={b.block} label={`ब्लॉक: ${b.block}`}>
                      {b.villages.map((v) => (
                        <option key={`${b.block}-${v.village}`} value={v.village}>
                          {v.village} ({v.voterCount.toLocaleString()})
                        </option>
                      ))}
                    </optgroup>
                  ))}
              </select>
            </div>

            <div className="field">
              <label className="field-label" htmlFor="flt-part">
                Part · भाग
              </label>
              <select
                id="flt-part"
                className="select"
                value={filters.part}
                disabled={isLoading}
                onChange={(e) => updateFilter({ part: e.target.value, anubhag: "ALL" })}
              >
                <option value="ALL">All parts ({partOptions.length})</option>
                {partOptions.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="field">
              <label className="field-label" htmlFor="flt-anubhag">
                Section · अनुभाग
              </label>
              <select
                id="flt-anubhag"
                className="select"
                value={filters.anubhag}
                disabled={isLoading}
                onChange={(e) => updateFilter({ anubhag: e.target.value })}
              >
                <option value="ALL">All sections</option>
                {anubhagOptions.map((sec) => (
                  <option key={sec} value={sec}>
                    {sec}
                  </option>
                ))}
              </select>
            </div>

            <div className="field">
              <label className="field-label" htmlFor="flt-gender">
                Gender
              </label>
              <select
                id="flt-gender"
                className="select"
                value={filters.gender}
                disabled={isLoading}
                onChange={(e) => updateFilter({ gender: e.target.value })}
              >
                <option value="ALL">All</option>
                <option value="Female">महिला (Female)</option>
                <option value="Male">पुरुष (Male)</option>
                <option value="Other">अन्य (Other)</option>
              </select>
            </div>

            <div className="field-pair">
              <div className="field">
                <label className="field-label" htmlFor="flt-agemin">
                  Age Min
                </label>
                <input
                  id="flt-agemin"
                  className="input"
                  type="number"
                  min="18"
                  max="125"
                  placeholder="18"
                  disabled={isLoading}
                  value={filters.ageMin}
                  onChange={(e) => updateFilter({ ageMin: e.target.value })}
                />
              </div>
              <div className="field">
                <label className="field-label" htmlFor="flt-agemax">
                  Age Max
                </label>
                <input
                  id="flt-agemax"
                  className="input"
                  type="number"
                  min="18"
                  max="125"
                  placeholder="100"
                  disabled={isLoading}
                  value={filters.ageMax}
                  onChange={(e) => updateFilter({ ageMax: e.target.value })}
                />
              </div>
            </div>

            <div className="field-pair">
              <div className="field">
                <label className="field-label" htmlFor="flt-house">
                  House No.
                </label>
                <input
                  id="flt-house"
                  className="input"
                  type="text"
                  disabled={isLoading}
                  value={filters.houseNo}
                  onChange={(e) => updateFilter({ houseNo: e.target.value })}
                  placeholder="e.g. 228"
                  autoComplete="off"
                />
              </div>

              <div className="field">
                <label className="field-label" htmlFor="flt-mobile">
                  Mobile No.
                </label>
                <input
                  id="flt-mobile"
                  className="input"
                  type="tel"
                  inputMode="numeric"
                  disabled={isLoading}
                  value={filters.mobileNo}
                  onChange={(e) => updateFilter({ mobileNo: e.target.value })}
                  placeholder="98765..."
                  autoComplete="off"
                />
              </div>
            </div>

            <div className="field">
              <label className="field-label" htmlFor="flt-mobile-status">
                Mobile Status
              </label>
              <select
                id="flt-mobile-status"
                className="select"
                value={filters.mobileStatus}
                disabled={isLoading}
                onChange={(e) => updateFilter({ mobileStatus: e.target.value })}
              >
                <option value="ALL">All</option>
                <option value="HAS">Has mobile number</option>
                <option value="NONE">No mobile number</option>
              </select>
            </div>
          </div>
        </aside>
      )}

      <div className="content-column">
        {/* Search & Primary Actions */}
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
                id="main-voter-search"
                type="text"
                className="search-input"
                disabled={isLoading}
                value={filters.search}
                onChange={(e) => updateFilter({ search: e.target.value })}
                placeholder="Search by name, relative, Voter ID, village, block, or mobile..."
                autoComplete="off"
              />
              {filters.search && (
                <button
                  type="button"
                  className="search-clear-btn"
                  aria-label="Clear search"
                  onClick={() => updateFilter({ search: "" })}
                >
                  ✕
                </button>
              )}
            </div>

            <div className="toolbar-actions">
              <button
                type="button"
                className={`btn ${showFilters ? "btn-soft" : "btn-secondary"}`}
                onClick={() => setShowFilters((v) => !v)}
              >
                {showFilters ? "Hide Filters" : "Filters"}
                {activeFilterCount > 0 ? ` (${activeFilterCount})` : ""}
              </button>

              {blockVillageTree.length > 0 && (
                <button
                  type="button"
                  className={`btn ${showDirectory ? "btn-soft" : "btn-secondary"}`}
                  onClick={() => setShowDirectory((v) => !v)}
                >
                  Block & Village
                </button>
              )}

              <button type="button" className="btn btn-primary" onClick={onAddVoter}>
                + Add New Person
              </button>
            </div>
          </div>

          {activeChips.length > 0 && (
            <div className="active-chips-row">
              <span className="active-chips-label">Active:</span>
              {activeChips.map((chip) => (
                <button
                  key={chip.key}
                  type="button"
                  className="filter-chip"
                  onClick={chip.clear}
                  title="Click to remove filter"
                >
                  <span>{chip.label}</span>
                  <span aria-hidden="true">×</span>
                </button>
              ))}
              <button type="button" className="btn btn-ghost btn-sm" onClick={onResetFilters}>
                Clear all
              </button>
            </div>
          )}

          {showDirectory && blockVillageTree.length > 0 && (
            <div className="directory-panel">
              <div className="directory-head">
                <div>
                  <span className="directory-title">Block → Village Directory</span>
                  <span className="directory-sub">Click a block or village to filter</span>
                </div>
                {(filters.block !== "ALL" || filters.village !== "ALL") && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() =>
                      updateFilter({ block: "ALL", village: "ALL", part: "ALL", anubhag: "ALL" })
                    }
                  >
                    Show All
                  </button>
                )}
              </div>

              <div className="directory-grid">
                {blockVillageTree
                  .filter((b) => filters.block === "ALL" || b.block === filters.block)
                  .map((b) => {
                    const isBlockActive = filters.block === b.block && filters.village === "ALL";
                    return (
                      <div key={b.block} className="block-card">
                        <button
                          type="button"
                          className={`block-trigger ${isBlockActive ? "active" : ""}`}
                          onClick={(e) => {
                            e.currentTarget.blur();
                            updateFilter({
                              block: isBlockActive ? "ALL" : b.block,
                              village: "ALL",
                              part: "ALL",
                              anubhag: "ALL",
                            });
                          }}
                        >
                          <span>{b.isUnassigned ? b.block : `ब्लॉक: ${b.block}`}</span>
                          <span className="block-count">
                            {b.villages.length} ग्राम · {b.totalVoters.toLocaleString()}
                          </span>
                        </button>

                        <div className="village-list">
                          {b.villages.map((v) => {
                            const isVillageActive =
                              filters.village === v.village &&
                              (filters.block === "ALL" || filters.block === b.block);
                            return (
                              <button
                                key={`${b.block}-${v.village}`}
                                type="button"
                                className={`village-chip ${isVillageActive ? "active" : ""}`}
                                title={`Parts: ${v.partNumbers.map((n) => `P${n}`).join(", ")}`}
                                onClick={(e) => {
                                  e.currentTarget.blur();
                                  updateFilter(
                                    isVillageActive
                                      ? {
                                          block: b.isUnassigned ? "ALL" : b.block,
                                          village: "ALL",
                                          part: "ALL",
                                          anubhag: "ALL",
                                        }
                                      : {
                                          block: b.isUnassigned ? "ALL" : b.block,
                                          village: v.village,
                                          part: "ALL",
                                          anubhag: "ALL",
                                        }
                                  );
                                }}
                              >
                                <span>{v.village}</span>
                                <span className="village-chip-count">
                                  {v.voterCount.toLocaleString()}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
              </div>
            </div>
          )}
        </div>

        {loadError && !isLoading && (
          <div className="banner warn">
            <span>{loadError}</span>
            {onRetry && (
              <button type="button" className="btn btn-secondary btn-sm" onClick={onRetry}>
                Retry
              </button>
            )}
          </div>
        )}

        {isLoading ? (
          <div className="loader-card" role="status" aria-live="polite">
            <div className="loader-header">
              <span className="spinner" aria-hidden="true" />
              <div>
                <h3 className="loader-title">Loading voter records...</h3>
                <p className="loader-subtitle">Fetching constituency data from DB, please wait.</p>
              </div>
            </div>

            <div className="skeleton-list" aria-hidden="true">
              {Array.from({ length: 6 }).map((_, idx) => (
                <div key={idx} className="skeleton-row">
                  <span className="skeleton-box sm" />
                  <span className="skeleton-box lg" />
                  <span className="skeleton-box md" />
                  <span className="skeleton-box md" />
                  <span className="skeleton-box sm" />
                </div>
              ))}
            </div>
          </div>
        ) : totalCount === 0 && !loadError ? (
          <div className="empty-state-card">
            <div className="empty-state-icon">📋</div>
            <h3>No voter records found</h3>
            <p>
              No voters are currently stored in the database. Click below to add a voter manually.
            </p>
            <div className="empty-state-actions">
              <button className="btn btn-primary" type="button" onClick={onAddVoter}>
                + Add New Person
              </button>
            </div>
          </div>
        ) : (
          <div className="data-card">
            <div className="data-card-header">
              <div className="data-summary">
                Showing{" "}
                <strong>
                  {rangeStart.toLocaleString()}–{rangeEnd.toLocaleString()}
                </strong>{" "}
                of <strong>{matchingCount.toLocaleString()}</strong> voters
                {isFetching && <span className="updating-pill">Updating...</span>}
              </div>

              <div className="data-utility-actions">
                <a className="btn btn-secondary btn-sm" href={exportCsvUrl} download>
                  Export CSV
                </a>
                <a className="btn btn-secondary btn-sm" href={exportJsonUrl} download>
                  Export JSON
                </a>
              </div>
            </div>

            {/* Desktop / Tablet Table */}
            <div className="table-scroll desktop-table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Part / Sr.</th>
                    <th>Voter</th>
                    <th>Relative</th>
                    <th>Block → Village</th>
                    <th>Section / House</th>
                    <th>Age / Gender</th>
                    <th>Mobile</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {voters.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="empty-cell">
                        No voters match the selected filters. Try clearing one or more filters.
                      </td>
                    </tr>
                  ) : (
                    voters.map((v, idx) => {
                      const genderClass =
                        v.gender === "Female"
                          ? "female"
                          : v.gender === "Male"
                            ? "male"
                            : "other";
                      const loc = resolveVoterHierarchy(v, partsByNum);
                      return (
                        <tr key={v.id || `${v.sourceFile}-${v.epicNo}-${v.serialNo}-${idx}`}>
                          <td>
                            <button
                              type="button"
                              className="part-pill-btn"
                              title="Filter by this part"
                              onClick={() =>
                                updateFilter({
                                  part: v.partNumber ? String(v.partNumber) : "ALL",
                                  anubhag: "ALL",
                                })
                              }
                            >
                              {v.partNumber ? `P${v.partNumber}` : "—"}
                            </button>
                            {v.serialNo != null && (
                              <span className="serial-sub">#{v.serialNo}</span>
                            )}
                          </td>

                          <td>
                            <div className="voter-name-cell">
                              <span className="voter-name-main">
                                {v.name || "—"}
                                {v.isManual && <span className="new-badge">New</span>}
                              </span>
                              <span className="voter-epic-sub">{v.epicNo || "No EPIC ID"}</span>
                            </div>
                          </td>

                          <td className="muted-text">{formatRelation(v)}</td>

                          <td>
                            <div className="loc-stack">
                              {loc.block && <span className="loc-block">{loc.block}</span>}
                              <span className="loc-village">
                                {loc.village || v.location || "—"}
                              </span>
                            </div>
                          </td>

                          <td>
                            <div className="loc-stack">
                              <span className="loc-village">{v.anubhag || "—"}</span>
                              <span className="loc-meta">
                                {v.houseNo ? `House ${v.houseNo}` : "No house #"}
                              </span>
                            </div>
                          </td>

                          <td>
                            <div className="loc-stack">
                              <span className="loc-village">{v.age ?? "—"} yrs</span>
                              <span className={`gender-badge ${genderClass}`}>
                                {formatGenderLabel(v.gender)}
                              </span>
                            </div>
                          </td>

                          <td className="mono-text">{v.mobileNo || "—"}</td>

                          <td>
                            <button
                              type="button"
                              className="btn-row-action"
                              onClick={() => onEditVoter(v)}
                            >
                              Edit
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            {/* Mobile Card List */}
            <div className="mobile-cards-list">
              {voters.length === 0 ? (
                <div className="empty-cell">No voters match the selected filters.</div>
              ) : (
                voters.map((v, idx) => {
                  const genderClass =
                    v.gender === "Female" ? "female" : v.gender === "Male" ? "male" : "other";
                  const loc = resolveVoterHierarchy(v, partsByNum);
                  const rel = splitRelation(v);
                  return (
                    <div
                      className="voter-mobile-card"
                      key={`m-${v.id || `${v.sourceFile}-${v.epicNo}-${v.serialNo}-${idx}`}`}
                    >
                      <div className="vmc-top">
                        <div className="vmc-identity">
                          <div className="vmc-badges">
                            <button
                              type="button"
                              className="part-pill-btn"
                              onClick={() =>
                                updateFilter({
                                  part: v.partNumber ? String(v.partNumber) : "ALL",
                                  anubhag: "ALL",
                                })
                              }
                            >
                              {v.partNumber ? `Part ${v.partNumber}` : "Part —"}
                              {v.serialNo != null ? ` · #${v.serialNo}` : ""}
                            </button>
                            <span className={`gender-badge ${genderClass}`}>
                              {v.age ?? "—"} yrs · {formatGenderLabel(v.gender)}
                            </span>
                            {v.isManual && <span className="vmc-tag new">New</span>}
                          </div>

                          <div className="vmc-name">{v.name || "—"}</div>
                          <div className="vmc-epic">
                            <span className="vmc-epic-label">Voter ID:</span>{" "}
                            <span className="vmc-epic-code">{v.epicNo || "—"}</span>
                          </div>
                        </div>

                        <button
                          type="button"
                          className="btn-row-action"
                          onClick={() => onEditVoter(v)}
                        >
                          Edit
                        </button>
                      </div>

                      <div className="vmc-details-grid">
                        <div className="vmc-tile span-2">
                          <span className="vmc-label">{rel.label}</span>
                          <span className="vmc-value">{rel.value}</span>
                        </div>

                        <div className="vmc-tile">
                          <span className="vmc-label">Block · ब्लॉक</span>
                          <span className={`vmc-value ${!loc.block ? "muted" : ""}`}>
                            {loc.block || "—"}
                          </span>
                        </div>

                        <div className="vmc-tile">
                          <span className="vmc-label">Village · ग्राम</span>
                          <span className={`vmc-value ${!(loc.village || v.location) ? "muted" : ""}`}>
                            {loc.village || v.location || "—"}
                          </span>
                        </div>

                        <div className="vmc-tile">
                          <span className="vmc-label">House No. · मकान</span>
                          <span className={`vmc-value ${!v.houseNo ? "muted" : ""}`}>
                            {v.houseNo || "—"}
                          </span>
                        </div>

                        <div className="vmc-tile">
                          <span className="vmc-label">Mobile · मोबाइल</span>
                          <span className={`vmc-value mono ${!v.mobileNo ? "muted" : ""}`}>
                            {v.mobileNo || "Not added"}
                          </span>
                        </div>

                        {v.anubhag && (
                          <div className="vmc-tile span-2">
                            <span className="vmc-label">Section · अनुभाग</span>
                            <span className="vmc-value">{v.anubhag}</span>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            <div className="table-footer">
              <div>
                Showing{" "}
                <strong>
                  {rangeStart.toLocaleString()}–{rangeEnd.toLocaleString()}
                </strong>{" "}
                of <strong>{matchingCount.toLocaleString()}</strong> matching records
              </div>
              <div className="pagination-controls">
                <select
                  aria-label="Rows per page"
                  className="select"
                  value={pageSize}
                  onChange={(e) => onPageSizeChange(Number(e.target.value))}
                >
                  <option value={50}>50 / page</option>
                  <option value={100}>100 / page</option>
                  <option value={250}>250 / page</option>
                  <option value={500}>500 / page</option>
                </select>

                {totalPages > 1 && (
                  <>
                    {page > 2 && (
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        disabled={isFetching}
                        onClick={() => onPageChange(1)}
                        title="Back to first page"
                      >
                        « First
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      disabled={page <= 1 || isFetching}
                      onClick={() => onPageChange(page - 1)}
                    >
                      Prev
                    </button>
                    <span className="pager-text">
                      Page {page.toLocaleString()} / {totalPages.toLocaleString()}
                    </span>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      disabled={page >= totalPages || isFetching}
                      onClick={() => onPageChange(page + 1)}
                    >
                      Next
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
