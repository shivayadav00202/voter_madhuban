import { useEffect, useMemo, useState } from "react";
import { parseLocationParts } from "../utils/locationHierarchy";

export default function EditVoterModal({
  mode = "edit",
  isOpen = false,
  voter,
  allParts,
  blockVillageTree = [],
  defaultPartNumber = "",
  onClose,
  onSave,
}) {
  const isCreate = mode === "create";
  const [form, setForm] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const blockSuggestions = useMemo(
    () => blockVillageTree.filter((b) => !b.isUnassigned).map((b) => b.block),
    [blockVillageTree]
  );

  const villageSuggestions = useMemo(() => {
    const selectedBlock = form?.block?.trim();
    const list = [];
    for (const b of blockVillageTree) {
      if (selectedBlock && b.block !== selectedBlock) continue;
      for (const v of b.villages) {
        if (!list.includes(v.village)) list.push(v.village);
      }
    }
    return list;
  }, [blockVillageTree, form?.block]);

  useEffect(() => {
    if (!isOpen) {
      setForm(null);
      return;
    }

    if (isCreate) {
      const prePart = defaultPartNumber
        ? allParts.find((p) => Number(p.partNumber) === Number(defaultPartNumber))
        : null;
      setForm({
        partNumber: prePart ? String(prePart.partNumber) : "",
        serialNo: "",
        epicNo: "",
        name: "",
        relationType: "पिता",
        relationName: "",
        block: prePart?.block || "",
        village: prePart?.village || "",
        location: prePart?.village && prePart?.block ? `${prePart.village} (${prePart.block})` : "",
        anubhag: prePart?.anubhagDefault || "",
        houseNo: "",
        age: "",
        gender: "Male",
        mobileNo: "",
        status: "Active",
      });
      setError("");
      return;
    }

    if (!voter) {
      setForm(null);
      return;
    }

    const part = voter.partNumber
      ? allParts.find((p) => Number(p.partNumber) === Number(voter.partNumber))
      : null;
    const parsedLoc = parseLocationParts(voter.location);

    setForm({
      partNumber: voter.partNumber ?? "",
      serialNo: voter.serialNo ?? "",
      epicNo: voter.epicNo || "",
      name: voter.name || "",
      relationType: voter.relationType || "",
      relationName: voter.relationName || "",
      block: voter.block || part?.block || parsedLoc.block || "",
      village: voter.village || part?.village || parsedLoc.village || "",
      location: voter.location || "",
      anubhag: voter.anubhag || "",
      houseNo: voter.houseNo || "",
      age: voter.age ?? "",
      gender: voter.gender || "",
      mobileNo: voter.mobileNo || "",
      status: voter.status || "Active",
    });
    setError("");
  }, [isOpen, isCreate, voter, allParts, defaultPartNumber]);

  useEffect(() => {
    if (!isOpen) return undefined;
    const onKey = (e) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isOpen, onClose]);

  if (!isOpen || !form) return null;

  const handlePartChange = (newPartVal) => {
    const matched = newPartVal
      ? allParts.find((p) => String(p.partNumber) === String(newPartVal))
      : null;
    setForm((f) => ({
      ...f,
      partNumber: newPartVal,
      block: matched?.block || f.block,
      village: matched?.village || f.village,
      anubhag: matched?.anubhagDefault || f.anubhag,
    }));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!form.name.trim()) {
      setError("Voter name is required.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      const cleanVillage = form.village.trim();
      const cleanBlock = form.block.trim();
      const computedLocation =
        cleanVillage && cleanBlock
          ? `${cleanVillage} (${cleanBlock})`
          : cleanVillage || cleanBlock || form.location.trim();

      await onSave(voter, {
        partNumber: form.partNumber === "" ? null : Number(form.partNumber),
        serialNo: form.serialNo === "" ? null : Number(form.serialNo),
        epicNo: form.epicNo.trim().toUpperCase(),
        name: form.name.trim(),
        relationType: form.relationType.trim(),
        relationName: form.relationName.trim(),
        block: cleanBlock,
        village: cleanVillage,
        location: computedLocation,
        anubhag: form.anubhag.trim(),
        houseNo: form.houseNo.trim(),
        age: form.age === "" ? null : Number(form.age),
        gender: form.gender,
        mobileNo: form.mobileNo.trim(),
        status: form.status,
      });
      onClose();
    } catch (err) {
      setError(err.message || "Failed to save voter.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="editVoterTitle"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-dialog">
        <div className="modal-head">
          <div>
            <div className="modal-badges">
              <span className="modal-badge primary">
                {form.partNumber ? `Part ${form.partNumber}` : isCreate ? "New Entry" : "Part ?"}
              </span>
              {form.epicNo && <span className="modal-badge">{form.epicNo}</span>}
              {(form.block || form.village) && (
                <span className="modal-badge success">
                  {form.block || "—"} → {form.village || "—"}
                </span>
              )}
            </div>
            <h2 id="editVoterTitle" className="modal-title">
              {isCreate ? "Add New Person · नया मतदाता जोड़ें" : "Edit Voter Details"}
            </h2>
          </div>

          <button className="modal-close-btn" type="button" aria-label="Close modal" onClick={onClose}>
            ✕
          </button>
        </div>

        <form onSubmit={handleSubmit}>
          <div className="modal-form-grid">
            <div className="form-section-label">Personal Information</div>

            <div className="field">
              <label className="field-label" htmlFor="ev-name">
                Full Name · नाम *
              </label>
              <input
                id="ev-name"
                className="input"
                type="text"
                value={form.name}
                onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                placeholder="e.g. रामकुमार यादव"
                required
              />
            </div>

            <div className="field">
              <label className="field-label" htmlFor="ev-epic">
                Voter ID (EPIC)
              </label>
              <input
                id="ev-epic"
                className="input"
                type="text"
                value={form.epicNo}
                onChange={(e) => setForm((f) => ({ ...f, epicNo: e.target.value }))}
                placeholder="e.g. AVX1234567"
              />
            </div>

            <div className="field">
              <label className="field-label" htmlFor="ev-reltype">
                Relation Type
              </label>
              <select
                id="ev-reltype"
                className="select"
                value={form.relationType}
                onChange={(e) => setForm((f) => ({ ...f, relationType: e.target.value }))}
              >
                <option value="">—</option>
                <option value="पिता">पिता (Father)</option>
                <option value="पति">पति (Husband)</option>
                <option value="माता">माता (Mother)</option>
                <option value="अन्य">अन्य (Other)</option>
              </select>
            </div>

            <div className="field">
              <label className="field-label" htmlFor="ev-relname">
                Relative Name
              </label>
              <input
                id="ev-relname"
                className="input"
                type="text"
                value={form.relationName}
                onChange={(e) => setForm((f) => ({ ...f, relationName: e.target.value }))}
                placeholder="Father / Husband name"
              />
            </div>

            <div className="field">
              <label className="field-label" htmlFor="ev-age">
                Age
              </label>
              <input
                id="ev-age"
                className="input"
                type="number"
                min="18"
                max="125"
                value={form.age}
                onChange={(e) => setForm((f) => ({ ...f, age: e.target.value }))}
                placeholder="18+"
              />
            </div>

            <div className="field">
              <label className="field-label" htmlFor="ev-gender">
                Gender
              </label>
              <select
                id="ev-gender"
                className="select"
                value={form.gender}
                onChange={(e) => setForm((f) => ({ ...f, gender: e.target.value }))}
              >
                <option value="">—</option>
                <option value="Female">महिला (Female)</option>
                <option value="Male">पुरुष (Male)</option>
                <option value="Other">अन्य (Other)</option>
              </select>
            </div>

            <div className="form-section-label">Polling Part & Location</div>

            <div className="field">
              <label className="field-label" htmlFor="ev-part">
                Part · भाग
              </label>
              <select
                id="ev-part"
                className="select"
                value={form.partNumber}
                onChange={(e) => handlePartChange(e.target.value)}
              >
                <option value="">Select Part (optional)</option>
                {allParts.map((p) => (
                  <option key={p.partNumber} value={p.partNumber}>
                    Part {p.partNumber} — {p.village ? `${p.village} · ` : ""}
                    {p.partName}
                  </option>
                ))}
              </select>
            </div>

            <div className="field">
              <label className="field-label" htmlFor="ev-serial">
                Serial No. · क्रम संख्या
              </label>
              <input
                id="ev-serial"
                className="input"
                type="number"
                min="1"
                value={form.serialNo}
                onChange={(e) => setForm((f) => ({ ...f, serialNo: e.target.value }))}
                placeholder={isCreate ? "Auto if empty" : ""}
              />
            </div>

            <div className="field">
              <label className="field-label" htmlFor="ev-block">
                Block · ब्लॉक
              </label>
              <input
                id="ev-block"
                className="input"
                type="text"
                list="block-suggestions"
                value={form.block}
                onChange={(e) => setForm((f) => ({ ...f, block: e.target.value }))}
                placeholder="e.g. बड़रांव"
              />
              <datalist id="block-suggestions">
                {blockSuggestions.map((b) => (
                  <option key={b} value={b} />
                ))}
              </datalist>
            </div>

            <div className="field">
              <label className="field-label" htmlFor="ev-village">
                Village · ग्राम
              </label>
              <input
                id="ev-village"
                className="input"
                type="text"
                list="village-suggestions"
                value={form.village}
                onChange={(e) => setForm((f) => ({ ...f, village: e.target.value }))}
                placeholder="e.g. मुहम्मदाबादसिपाह"
              />
              <datalist id="village-suggestions">
                {villageSuggestions.map((v) => (
                  <option key={v} value={v} />
                ))}
              </datalist>
            </div>

            <div className="field">
              <label className="field-label" htmlFor="ev-anubhag">
                Section · अनुभाग
              </label>
              <input
                id="ev-anubhag"
                className="input"
                type="text"
                value={form.anubhag}
                onChange={(e) => setForm((f) => ({ ...f, anubhag: e.target.value }))}
                placeholder="e.g. 1 · मुहम्मदाबाद सिपाह"
              />
            </div>

            <div className="field">
              <label className="field-label" htmlFor="ev-house">
                House No.
              </label>
              <input
                id="ev-house"
                className="input"
                type="text"
                value={form.houseNo}
                onChange={(e) => setForm((f) => ({ ...f, houseNo: e.target.value }))}
                placeholder="e.g. 12"
              />
            </div>

            <div className="form-section-label">Contact</div>

            <div className="field span-2">
              <label className="field-label" htmlFor="ev-mobile">
                Mobile Number
              </label>
              <input
                id="ev-mobile"
                className="input"
                type="tel"
                value={form.mobileNo}
                onChange={(e) => setForm((f) => ({ ...f, mobileNo: e.target.value }))}
                placeholder="Optional (leave empty if unknown)"
              />
            </div>
          </div>

          {error && <div className="modal-error">{error}</div>}

          <div className="modal-actions">
            <button className="btn btn-secondary" type="button" onClick={onClose}>
              Cancel
            </button>
            <button className="btn btn-primary" type="submit" disabled={saving}>
              {saving ? "Saving..." : isCreate ? "Add Person" : "Save Changes"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
