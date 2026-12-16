export default function Header({
  meta,
  dbStatus,
  isLoading = false,
  showingCount,
  totalVotersCount,
  editedCount,
  activeTab,
  onSelectTab,
}) {
  const acNo = meta.assemblyNo || 353;
  const acLocal = meta.assemblyNameLocal || "मधुबन";
  const parliamentEn = meta.parliamentNameEn || "Ghosi";
  const districtName = meta.districtName || "Mau";

  return (
    <header className="app-header">
      <div className="header-inner">
        <div className="brand-group">
          <div className="ac-badge">{acNo}</div>
          <div className="brand-text">
            <div className="brand-title-row">
              <h1 className="brand-title">{meta.assemblyName || "Madhuban"} Voter Roll</h1>
              <span
                className={`status-pill ${dbStatus.connected ? "online" : "offline"}`}
                title={dbStatus.error || "Database connection status"}
              >
                {isLoading || dbStatus.checking
                  ? "Loading..."
                  : dbStatus.connected
                    ? "Connected"
                    : "Offline"}
              </span>
            </div>
            <p className="brand-subtitle">
              {acLocal} · {parliamentEn} PC 70 · {districtName}
            </p>
          </div>
        </div>

        <div className="header-controls">
          <nav className="nav-tabs" role="tablist" aria-label="Primary Views">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "voters"}
              className={`nav-tab ${activeTab === "voters" ? "active" : ""}`}
              onClick={() => onSelectTab("voters")}
            >
              Voters · मतदाता
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "parts"}
              className={`nav-tab ${activeTab === "parts" ? "active" : ""}`}
              onClick={() => onSelectTab("parts")}
            >
              Parts · भाग
            </button>
          </nav>

          <div className="header-stats">
            <div className="stat-chip accent">
              <span>Showing</span>
              <strong>{isLoading && activeTab === "voters" ? "..." : showingCount.toLocaleString()}</strong>
            </div>
            <div className="stat-chip">
              <span>Total</span>
              <strong>{isLoading ? "..." : totalVotersCount.toLocaleString()}</strong>
            </div>
            {editedCount > 0 && (
              <div className="stat-chip">
                <span>Edited</span>
                <strong>{editedCount.toLocaleString()}</strong>
              </div>
            )}
          </div>
        </div>
      </div>
    </header>
  );
}
