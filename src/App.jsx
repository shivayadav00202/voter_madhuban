import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import madhubanData from "./data/madhuban-parts.json";
import {
  createVoterInDb,
  fetchAnubhags,
  fetchConstituency,
  fetchHealth,
  fetchSavedVoters,
  getVotersExportUrl,
  updateVoterInDb,
} from "./utils/api";
import { buildBlockVillageTree } from "./utils/locationHierarchy";
import Header from "./components/Header";
import VotersRollView from "./components/VotersRollView";
import PartsRollView from "./components/PartsRollView";
import EditVoterModal from "./components/EditVoterModal";

const DEFAULT_VOTER_FILTERS = {
  search: "",
  block: "ALL",
  village: "ALL",
  part: "ALL",
  anubhag: "ALL",
  gender: "ALL",
  ageMin: "",
  ageMax: "",
  houseNo: "",
  mobileNo: "",
  mobileStatus: "ALL",
};

export default function App() {
  const [allParts, setAllParts] = useState(() => madhubanData.parts || []);
  const [meta, setMeta] = useState(() => madhubanData.metadata || {});
  const [dbStatus, setDbStatus] = useState({ checking: true, connected: false, dbName: "", error: "" });

  const [isInitialLoading, setIsInitialLoading] = useState(true);
  const [isFetchingPage, setIsFetchingPage] = useState(false);
  const [loadError, setLoadError] = useState("");

  const [activeTab, setActiveTab] = useState("voters");
  const [voters, setVoters] = useState([]);
  const [totalDbVoters, setTotalDbVoters] = useState(0);
  const [matchingCount, setMatchingCount] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const [totalPages, setTotalPages] = useState(1);
  const [anubhagOptions, setAnubhagOptions] = useState([]);

  const [filters, setFilters] = useState(DEFAULT_VOTER_FILTERS);
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [debouncedMobileNo, setDebouncedMobileNo] = useState("");
  const [editingVoter, setEditingVoter] = useState(null);
  const [isAddingVoter, setIsAddingVoter] = useState(false);

  const lastSyncSigRef = useRef("");
  const initializedRef = useRef(false);

  // Debounce text search so typing doesn't hammer the API on every keystroke
  useEffect(() => {
    if (filters.search === "") {
      setDebouncedSearch("");
      return undefined;
    }
    const timer = setTimeout(() => {
      setDebouncedSearch(filters.search);
    }, 250);
    return () => clearTimeout(timer);
  }, [filters.search]);

  useEffect(() => {
    if (filters.mobileNo === "") {
      setDebouncedMobileNo("");
      return undefined;
    }
    const timer = setTimeout(() => {
      setDebouncedMobileNo(filters.mobileNo);
    }, 250);
    return () => clearTimeout(timer);
  }, [filters.mobileNo]);

  const queryParams = useMemo(
    () => ({
      page,
      limit: pageSize,
      search: debouncedSearch,
      block: filters.block,
      village: filters.village,
      part: filters.part,
      anubhag: filters.anubhag,
      gender: filters.gender,
      ageMin: filters.ageMin,
      ageMax: filters.ageMax,
      houseNo: filters.houseNo,
      mobileNo: debouncedMobileNo,
      mobileStatus: filters.mobileStatus,
    }),
    [
      page,
      pageSize,
      debouncedSearch,
      debouncedMobileNo,
      filters.block,
      filters.village,
      filters.part,
      filters.anubhag,
      filters.gender,
      filters.ageMin,
      filters.ageMax,
      filters.houseNo,
      filters.mobileStatus,
    ]
  );

  const loadCurrentPage = useCallback(async (params, signal) => {
    const votersRes = await fetchSavedVoters(params, { signal });
    if (signal?.aborted) return;
    if (Array.isArray(votersRes.voters)) {
      setVoters(votersRes.voters);
    }
    setTotalDbVoters(votersRes.totalCount ?? votersRes.voters?.length ?? 0);
    setMatchingCount(votersRes.matchingCount ?? votersRes.voters?.length ?? 0);
    setTotalPages(votersRes.totalPages ?? 1);
    if (votersRes.page && votersRes.page !== params.page) {
      setPage(votersRes.page);
    }
  }, []);

  const hydrate = useCallback(async () => {
    setIsInitialLoading(true);
    setLoadError("");
    try {
      const [health, constRes, votersRes, anuRes] = await Promise.all([
        fetchHealth(),
        fetchConstituency(),
        fetchSavedVoters({ page: 1, limit: pageSize }),
        fetchAnubhags().catch(() => ({ anubhags: [] })),
      ]);

      setDbStatus({
        checking: false,
        connected: Boolean(health.connected),
        dbName: health.dbName || "",
        error: "",
      });
      lastSyncSigRef.current = `${health.votersCount}:${health.editedCount}:${health.filesCount}`;

      if (Array.isArray(constRes.parts) && constRes.parts.length > 0) {
        setAllParts(constRes.parts);
      }
      if (constRes.metadata) {
        setMeta(constRes.metadata);
      }
      if (Array.isArray(votersRes.voters)) {
        setVoters(votersRes.voters);
      }
      setTotalDbVoters(votersRes.totalCount ?? health.votersCount ?? 0);
      setMatchingCount(votersRes.matchingCount ?? health.votersCount ?? 0);
      setTotalPages(votersRes.totalPages ?? 1);
      if (Array.isArray(anuRes.anubhags)) {
        setAnubhagOptions(anuRes.anubhags);
      }
      initializedRef.current = true;
    } catch (err) {
      setDbStatus({
        checking: false,
        connected: false,
        dbName: "",
        error: err.message || "Backend unavailable",
      });
      setLoadError(err.message || "Failed to fetch voter data from server.");
    } finally {
      setIsInitialLoading(false);
    }
  }, [pageSize]);

  useEffect(() => {
    hydrate();
  }, [hydrate]);

  // Fetch matching paginated page whenever filters/page/pageSize change
  useEffect(() => {
    if (!initializedRef.current || !dbStatus.connected) return undefined;
    const controller = new AbortController();
    setIsFetchingPage(true);
    setLoadError("");

    loadCurrentPage(queryParams, controller.signal)
      .catch((err) => {
        if (err.name === "AbortError") return;
        setLoadError(err.message || "Failed to load matching voters.");
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setIsFetchingPage(false);
        }
      });

    return () => controller.abort();
  }, [queryParams, dbStatus.connected, loadCurrentPage]);

  // Update Section (Anubhag) options whenever Block / Village / Part changes
  useEffect(() => {
    if (!initializedRef.current || !dbStatus.connected) return undefined;
    const controller = new AbortController();
    fetchAnubhags(
      {
        block: filters.block,
        village: filters.village,
        part: filters.part,
      },
      { signal: controller.signal }
    )
      .then((res) => {
        if (!controller.signal.aborted && Array.isArray(res.anubhags)) {
          setAnubhagOptions(res.anubhags);
        }
      })
      .catch(() => {});

    return () => controller.abort();
  }, [filters.block, filters.village, filters.part, dbStatus.connected]);

  // Poll DB health every 15s (when tab visible) so newly imported parts or edits auto-refresh
  useEffect(() => {
    if (!dbStatus.connected) return undefined;
    const timer = setInterval(async () => {
      if (typeof document !== "undefined" && document.hidden) return;
      try {
        const health = await fetchHealth();
        const sig = `${health.votersCount}:${health.editedCount}:${health.filesCount}`;
        if (sig !== lastSyncSigRef.current) {
          lastSyncSigRef.current = sig;
          const constRes = await fetchConstituency().catch(() => null);
          if (constRes && Array.isArray(constRes.parts) && constRes.parts.length > 0) {
            setAllParts(constRes.parts);
          }
          await loadCurrentPage(queryParams);
        }
      } catch {
        // Ignore transient poll error
      }
    }, 15000);
    return () => clearInterval(timer);
  }, [dbStatus.connected, queryParams, loadCurrentPage]);

  const partsByNum = useMemo(() => {
    const map = new Map();
    for (const p of allParts) {
      map.set(Number(p.partNumber), p);
    }
    return map;
  }, [allParts]);

  const blockVillageTree = useMemo(
    () => buildBlockVillageTree(allParts),
    [allParts]
  );

  const voterCountsByPart = useMemo(() => {
    const map = new Map();
    for (const p of allParts) {
      map.set(p.partNumber, Number(p.totalVoters) || 0);
    }
    return map;
  }, [allParts]);

  const handleFiltersChange = useCallback((updater) => {
    setFilters((prev) => (typeof updater === "function" ? updater(prev) : { ...prev, ...updater }));
    setPage(1);
  }, []);

  const handleAddVoter = async (newFields) => {
    const res = await createVoterInDb(newFields);
    if (res?.voter) {
      const [constRes, health] = await Promise.all([
        fetchConstituency().catch(() => null),
        fetchHealth().catch(() => null),
      ]);
      if (constRes && Array.isArray(constRes.parts) && constRes.parts.length > 0) {
        setAllParts(constRes.parts);
      }
      if (health?.ok) {
        lastSyncSigRef.current = `${health.votersCount}:${health.editedCount}:${health.filesCount}`;
      }
      await loadCurrentPage(queryParams);
    }
  };

  const handleSaveEditedVoter = async (originalVoter, updatedFields) => {
    const res = await updateVoterInDb(originalVoter.id, updatedFields);
    const saved = res.voter;
    setVoters((prev) => prev.map((v) => (v.id === originalVoter.id ? saved : v)));
  };

  const exportCsvUrl = useMemo(
    () =>
      getVotersExportUrl("csv", {
        search: debouncedSearch,
        block: filters.block,
        village: filters.village,
        part: filters.part,
        anubhag: filters.anubhag,
        gender: filters.gender,
        ageMin: filters.ageMin,
        ageMax: filters.ageMax,
        houseNo: filters.houseNo,
        mobileNo: debouncedMobileNo,
        mobileStatus: filters.mobileStatus,
      }),
    [
      debouncedSearch,
      debouncedMobileNo,
      filters.block,
      filters.village,
      filters.part,
      filters.anubhag,
      filters.gender,
      filters.ageMin,
      filters.ageMax,
      filters.houseNo,
      filters.mobileStatus,
    ]
  );

  const exportJsonUrl = useMemo(
    () =>
      getVotersExportUrl("json", {
        search: debouncedSearch,
        block: filters.block,
        village: filters.village,
        part: filters.part,
        anubhag: filters.anubhag,
        gender: filters.gender,
        ageMin: filters.ageMin,
        ageMax: filters.ageMax,
        houseNo: filters.houseNo,
        mobileNo: debouncedMobileNo,
        mobileStatus: filters.mobileStatus,
      }),
    [
      debouncedSearch,
      debouncedMobileNo,
      filters.block,
      filters.village,
      filters.part,
      filters.anubhag,
      filters.gender,
      filters.ageMin,
      filters.ageMax,
      filters.houseNo,
      filters.mobileStatus,
    ]
  );

  return (
    <div className="app-shell">
      <Header
        meta={meta}
        dbStatus={dbStatus}
        isLoading={isInitialLoading}
        showingCount={activeTab === "voters" ? matchingCount : allParts.length}
        totalVotersCount={totalDbVoters}
        activeTab={activeTab}
        onSelectTab={setActiveTab}
      />

      <main className="app-main">
        {activeTab === "voters" ? (
          <VotersRollView
            allParts={allParts}
            partsByNum={partsByNum}
            blockVillageTree={blockVillageTree}
            voters={voters}
            totalCount={totalDbVoters}
            matchingCount={matchingCount}
            page={page}
            pageSize={pageSize}
            totalPages={totalPages}
            anubhagOptions={anubhagOptions}
            filters={filters}
            setFilters={handleFiltersChange}
            onPageChange={setPage}
            onPageSizeChange={(sz) => {
              setPageSize(sz);
              setPage(1);
            }}
            isLoading={isInitialLoading}
            isFetching={isFetchingPage}
            loadError={loadError}
            exportCsvUrl={exportCsvUrl}
            exportJsonUrl={exportJsonUrl}
            onRetry={hydrate}
            onResetFilters={() => {
              setFilters(DEFAULT_VOTER_FILTERS);
              setDebouncedSearch("");
              setPage(1);
            }}
            onAddVoter={() => setIsAddingVoter(true)}
            onEditVoter={setEditingVoter}
          />
        ) : (
          <PartsRollView
            allParts={allParts}
            blockVillageTree={blockVillageTree}
            voterCountsByPart={voterCountsByPart}
            isLoading={isInitialLoading}
            onSelectPartVoters={(partNum) => {
              setFilters((prev) => ({ ...prev, part: String(partNum), anubhag: "ALL" }));
              setPage(1);
              setActiveTab("voters");
            }}
            onSelectBlockVillage={(block, village) => {
              setFilters((prev) => ({
                ...prev,
                block: block || "ALL",
                village: village || "ALL",
                part: "ALL",
                anubhag: "ALL",
              }));
              setPage(1);
              setActiveTab("voters");
            }}
          />
        )}
      </main>

      <EditVoterModal
        mode={isAddingVoter ? "create" : "edit"}
        isOpen={isAddingVoter || Boolean(editingVoter)}
        voter={editingVoter}
        allParts={allParts}
        blockVillageTree={blockVillageTree}
        defaultPartNumber={filters.part !== "ALL" ? Number(filters.part) : ""}
        onClose={() => {
          setIsAddingVoter(false);
          setEditingVoter(null);
        }}
        onSave={isAddingVoter ? (_, fields) => handleAddVoter(fields) : handleSaveEditedVoter}
      />
    </div>
  );
}
