import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";

import { apiRequest, type Equipment, type Section } from "../../utils/api";
import { getAuthSession, isOperatorRole } from "../../utils/auth";
import ImportEquipmentModal from "./ImportEquipmentModal";
import FailureCatalogImportModal from "./FailureCatalogImportModal";
import { useAutoRefresh } from "../../hooks/useAutoRefresh";
import SyncStatusBar from "../../component/SyncStatusBar";
import PageHeading from "../../component/PageHeading";

const statuses = ["Operational", "Warning", "Critical"] as const;

type EquipmentForm = {
  asset_id: string;
  name: string;
  type: string;
  section: string;
  priority: Equipment["priority"];
};

function getStatusClass(status: Equipment["status"]) {
  return `status-${status.toLowerCase()}`;
}

export default function EquipmentList() {
  const [equipment, setEquipment] = useState<Equipment[]>([]);
  const [sections, setSections] = useState<Section[]>([]);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [sectionFilter, setSectionFilter] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [sectionError, setSectionError] = useState("");
  const [showForm, setShowForm] = useState(false);
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  const [isFailureCatalogModalOpen, setIsFailureCatalogModalOpen] = useState(false);
  const [form, setForm] = useState<EquipmentForm>({
    asset_id: "",
    name: "",
    type: "",
    section: "1",
    priority: null,
  });

  const authSession = getAuthSession();
  const isSuperAdmin = authSession?.role === "super_admin";


  useEffect(() => {
    void apiRequest<Section[]>("/equipment/sections")
      .then(setSections)
      .catch((requestError) => {
        setSectionError(requestError instanceof Error ? requestError.message : "Section gagal dimuat.");
      });
  }, []);

  const loadEquipment = useCallback(async () => {
    try {
      const params = new URLSearchParams();
      if (statusFilter) params.set("status", statusFilter);
      if (sectionFilter) params.set("section", sectionFilter);
      setEquipment(await apiRequest<Equipment[]>(`/equipment?${params}`));
      setError("");
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Equipment gagal dimuat.");
    } finally {
      setLoading(false);
    }
  }, [sectionFilter, statusFilter]);

  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    void loadEquipment();
  }, [loadEquipment]);
  const { isRefreshing, hasError, refreshNow } = useAutoRefresh(loadEquipment);
  /* eslint-enable react-hooks/set-state-in-effect */

  const filteredEquipment = useMemo(() => {
    const value = search.toLowerCase();
    return equipment.filter((item) => `${item.asset_id} ${item.name} ${item.type}`.toLowerCase().includes(value));
  }, [equipment, search]);

  async function addEquipment() {
    try {
      await apiRequest<Equipment>("/equipment", { method: "POST", body: JSON.stringify({ ...form, status: "Operational" }) });
      setForm({ asset_id: "", name: "", type: "", section: "1", priority: null });
      setShowForm(false);
      await loadEquipment();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Equipment gagal dibuat.");
    }
  }

  return (
    <div className="page-container">
      <PageHeading
        title="Equipment"
        description="Asset registry, condition and maintenance readiness"
        actions={
          <SyncStatusBar
            isRefreshing={isRefreshing || loading}
            hasError={hasError || Boolean(error) || Boolean(sectionError)}
            onRefresh={() => void refreshNow()}
          />
        }
      />
      {sectionError && <p className="login-error" role="alert">{sectionError}</p>}
      <section className="equipment-filters">
        <div className="filter-group search-filter"><label htmlFor="equipment-search">Search equipment</label><input id="equipment-search" placeholder="Asset ID / name" value={search} onChange={(event) => setSearch(event.target.value)} /></div>
        <div className="filter-group"><label htmlFor="status-filter">Status</label><select id="status-filter" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}><option value="">All statuses</option>{statuses.map((status) => <option key={status}>{status}</option>)}</select></div>
        <div className="filter-group"><label htmlFor="area-filter">Section</label><select id="area-filter" value={sectionFilter} onChange={(event) => setSectionFilter(event.target.value)}><option value="">All sections</option>{sections.map((section) => <option key={section.code} value={section.code}>{section.name}</option>)}</select></div>
        {isSuperAdmin && (
          <button
            type="button"
            className="import-excel-button"
            onClick={() => setIsImportModalOpen(true)}
            title="Import data equipment dan komponen dari Excel (.xlsx)"
          >
            Import Excel
          </button>
        )}
        {!isOperatorRole(authSession?.role) && (
          <button
            type="button"
            className="secondary-button"
            onClick={() => setIsFailureCatalogModalOpen(true)}
          >
            Import Failure Catalog
          </button>
        )}
        <button type="button" className="primary-button" onClick={() => setShowForm((value) => !value)}>Add Equipment</button>
      </section>
      {showForm && <section className="equipment-form-card"><div className="equipment-form-header"><div><h2>Add Equipment</h2><p>Register a machine under a section.</p></div><button type="button" className="secondary-button" onClick={() => setShowForm(false)}>Cancel</button></div><div className="equipment-form-grid"><div className="filter-group"><label htmlFor="add-equipment-asset-id">Asset ID</label><input id="add-equipment-asset-id" placeholder="e.g. MCH-001" value={form.asset_id} onChange={(event) => setForm({ ...form, asset_id: event.target.value })} /></div><div className="filter-group"><label htmlFor="add-equipment-name">Machine name</label><input id="add-equipment-name" placeholder="e.g. Pellet Mill 01" value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} /></div><div className="filter-group"><label htmlFor="add-equipment-type">Machine type</label><input id="add-equipment-type" placeholder="e.g. Motor" value={form.type} onChange={(event) => setForm({ ...form, type: event.target.value })} /></div><div className="filter-group"><label htmlFor="add-equipment-section">Section</label><select id="add-equipment-section" value={form.section} onChange={(event) => setForm({ ...form, section: event.target.value })}>{sections.map((section) => <option key={section.code} value={section.code}>{section.name}</option>)}</select></div><div className="filter-group"><label htmlFor="add-equipment-priority">Priority</label><select id="add-equipment-priority" value={form.priority ?? ""} onChange={(event) => setForm({ ...form, priority: event.target.value === "" ? null : event.target.value as Equipment["priority"] })}><option value="">Belum diisi</option><option value="High">High</option><option value="Medium">Medium</option><option value="Low">Low</option></select></div></div><div className="equipment-form-actions"><button type="button" className="primary-button" onClick={() => void addEquipment()}>Save Equipment</button></div></section>}
      {error && <p className="login-error">{error}</p>}
      <section className="equipment-summary"><div><span>Total Assets</span><strong>{equipment.length}</strong></div><div><span>Operational</span><strong className="text-green">{equipment.filter((item) => item.status === "Operational").length}</strong></div><div><span>Warning</span><strong className="text-orange">{equipment.filter((item) => item.status === "Warning").length}</strong></div><div><span>Critical</span><strong className="text-red">{equipment.filter((item) => item.status === "Critical").length}</strong></div></section>
      <section className="equipment-hierarchy"><div className="table-card" aria-busy={loading && equipment.length === 0}><div className="table-scroll"><table><thead><tr><th>Asset ID</th><th>Machine</th><th>Section</th><th>Type</th><th>Priority</th><th>Status</th><th>Last PM</th></tr></thead><tbody>{loading && equipment.length === 0 ? Array.from({ length: 5 }).map((_, index) => <tr key={`skeleton-${index}`}>{Array.from({ length: 7 }).map((__, cellIndex) => <td key={cellIndex}><div className="skeleton-block" style={{ height: "16px", width: cellIndex === 1 ? "85%" : "65%" }} /></td>)}</tr>) : filteredEquipment.map((item) => <tr key={item.id}><td><Link to={`/equipment/${item.id}`} className="equipment-link">{item.asset_id}</Link></td><td><Link to={`/equipment/${item.id}`} className="equipment-name-link">{item.name}</Link></td><td>{sections.find((section) => section.code === item.section)?.name ?? `Section ${item.section}`}</td><td>{item.type}</td><td><span className={item.priority ? `priority-badge priority-${item.priority.toLowerCase()}` : ""}>{item.priority ?? "-"}</span></td><td><span className={`status-text ${getStatusClass(item.status)}`}>{item.status}</span></td><td>{item.last_pm ? new Date(item.last_pm).toLocaleString() : "-"}</td></tr>)}</tbody></table></div>{!loading && filteredEquipment.length === 0 && <p className="empty-state">Equipment tidak ditemukan.</p>}</div>
      </section>

      {/* Super Admin Import Equipment Modal */}
      <ImportEquipmentModal
        isOpen={isImportModalOpen}
        onClose={() => setIsImportModalOpen(false)}
        onSuccess={() => void loadEquipment()}
      />
      <FailureCatalogImportModal
        isOpen={isFailureCatalogModalOpen}
        onClose={() => setIsFailureCatalogModalOpen(false)}
      />
    </div>
  );
}
