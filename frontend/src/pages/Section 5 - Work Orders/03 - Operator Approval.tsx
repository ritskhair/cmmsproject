/* eslint-disable react-hooks/set-state-in-effect, react-hooks/exhaustive-deps */
import { useEffect, useState } from "react";
import {
  apiRequest,
  type Component,
  type EwoRequest,
  type Equipment,
  type Section,
} from "../../utils/api";
import { useAutoRefresh } from "../../hooks/useAutoRefresh";
import SyncStatusBar from "../../component/SyncStatusBar";
import PageHeading from "../../component/PageHeading";

export default function OperatorApproval() {
  const [ewos, setEwos] = useState<EwoRequest[]>([]);
  const [equipment, setEquipment] = useState<Equipment[]>([]);
  const [sections, setSections] = useState<Section[]>([]);
  const [sectionFilter, setSectionFilter] = useState("");
  const [selected, setSelected] = useState<EwoRequest | null>(null);
  const [components, setComponents] = useState<Component[]>([]);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  async function loadData() {
    try {
      const [open, sectionOptions] = await Promise.all([
        apiRequest<EwoRequest[]>("/ewo-requests/operator/open"),
        apiRequest<Section[]>("/equipment/sections"),
      ]);
      const machineGroups = await Promise.all(sectionOptions.map((section) =>
        apiRequest<Equipment[]>(`/equipment/operator/equipment?section=${section.code}`),
      ));
      const machines = machineGroups.flat();
      setEwos(open);
      setSections(sectionOptions);
      setEquipment(machines);
      if (selected) {
        const refreshed = open.find((item) => item.id === selected.id);
        setSelected(refreshed ?? null);
      }
      setError("");
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "EWO approval gagal dimuat.");
    }
  }

  useEffect(() => { void loadData(); }, []);
  const { isRefreshing, hasError, refreshNow } = useAutoRefresh(loadData);

  async function selectEwo(ewo: EwoRequest) {
    setSelected(ewo);
    setComponents([]);
    try {
      setComponents(await apiRequest<Component[]>(`/equipment/machines/${ewo.equipment_id}/components`));
      setError("");
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Component gagal dimuat.");
    }
  }

  async function approve() {
    if (!selected) return;
    setSaving(true);
    setError("");
    try {
      await apiRequest(`/ewo-requests/${selected.id}/approve`, { method: "PATCH" });
      setSelected(null);
      await loadData();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Approval EWO gagal.");
    } finally {
      setSaving(false);
    }
  }

  const equipmentNames = new Map(equipment.map((item) => [item.id, item.name]));
  const filteredEwos = ewos.filter((ewo) => !sectionFilter || ewo.section === sectionFilter);
  const selectedComponent = selected?.component_id
    ? components.find((component) => component.id === selected.component_id)?.name ?? selected.component_id
    : selected?.component_other_description || "—";

  return (
    <section className="operator-approval-page work-orders-background">
      <PageHeading
        title="Approve EWO"
        eyebrow="Production Approval"
        description="Periksa informasi request dan setujui EWO yang siap diteruskan ke Maintenance."
        actions={
          <SyncStatusBar
            isRefreshing={isRefreshing}
            hasError={hasError || Boolean(error)}
            onRefresh={() => void refreshNow()}
          />
        }
      />
      {error && <p className="login-error">{error}</p>}
      <div className="operator-approval-grid">
        <div className="operator-approval-list">
          <div className="operator-approval-list-heading">
            <h2>Open EWO</h2>
            <label htmlFor="approval-section-filter">
              Section
              <select
                id="approval-section-filter"
                value={sectionFilter}
                onChange={(event) => {
                  const nextSection = event.target.value;
                  setSectionFilter(nextSection);
                  if (selected && nextSection && selected.section !== nextSection) {
                    setSelected(null);
                    setComponents([]);
                  }
                }}
              >
                <option value="">Semua section</option>
                {sections.map((section) => (
                  <option value={section.code} key={section.code}>{section.name}</option>
                ))}
              </select>
            </label>
          </div>
          {filteredEwos.length === 0 && <p className="empty-history">Tidak ada EWO yang menunggu approval untuk section ini.</p>}
          {filteredEwos.map((ewo) => (
            <button type="button" className={`operator-approval-item${selected?.id === ewo.id ? " active" : ""}`} key={ewo.id} onClick={() => void selectEwo(ewo)}>
              <strong>{ewo.ewo_number}</strong>
              <span>{equipmentNames.get(ewo.equipment_id) ?? ewo.equipment_id}</span>
              <small>{sections.find((section) => section.code === ewo.section)?.name ?? `Section ${ewo.section}`} · {ewo.requestor_name}</small>
            </button>
          ))}
        </div>
        {selected ? (
          <div className="operator-approval-detail">
            <h2>{selected.ewo_number}</h2>
            <p className="operator-detail-muted">
              {equipmentNames.get(selected.equipment_id) ?? selected.equipment_id} · {sections.find((section) => section.code === selected.section)?.name ?? `Section ${selected.section}`}
            </p>
            <div className="operator-detail-grid">
              <div><span>Requestor</span><strong>{selected.requestor_name}</strong></div>
              <div><span>Department</span><strong>{selected.department}</strong></div>
              <div><span>Shift</span><strong>{selected.shift}</strong></div>
              <div><span>Team Leader</span><strong>{selected.team_leader_name}</strong></div>
              <div><span>Component</span><strong>{selectedComponent}</strong></div>
              <div><span>Failure type</span><strong>{selected.failure_type}</strong></div>
              <div><span>Failure category</span><strong>{selected.failure_category ?? "—"}</strong></div>
            </div>
            <div className="operator-approval-readonly-field">
              <span>Failure Catalog / Keterangan Kerusakan</span>
              <p>{selected.failure_description || "—"}</p>
            </div>
            {selected.special_note && (
              <div className="operator-approval-readonly-field">
                <span>Catatan khusus</span>
                <p>{selected.special_note}</p>
              </div>
            )}
            <button type="button" className="operator-choice-button operator-choice-primary" disabled={saving} onClick={() => void approve()}>
              {saving ? "Memproses..." : "Approve EWO"}
            </button>
          </div>
        ) : <div className="operator-approval-detail operator-approval-empty"><p>Pilih EWO untuk melihat detail.</p></div>}
      </div>
    </section>
  );
}
