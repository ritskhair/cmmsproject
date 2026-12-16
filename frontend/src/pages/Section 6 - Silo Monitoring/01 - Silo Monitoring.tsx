import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useOutletContext } from "react-router-dom";
import {
  apiRequest,
  createSiloMapping,
  createReadinessGroup,
  deleteSiloDependency,
  deleteReadinessGroup,
  fetchSiloMappings,
  fetchSiloReadings,
  fetchSiloSensors,
  fetchSiloSourceStatus,
  fetchReadinessGroups,
  updateSiloMapping,
  updateReadinessGroup,
  type Equipment,
  type ReadinessGroup,
  type ReadinessGroupPayload,
  type SiloMapping,
  type SiloReading,
  type SiloSensor,
  type SiloSourceStatus,
} from "../../utils/api";
import { getAuthSession } from "../../utils/auth";
import PageHeading from "../../component/PageHeading";
import SyncStatusBar from "../../component/SyncStatusBar";
import type { EnginePreviewOutletContext } from "../../component/DashboardLayout";

function formatTime(value: string | null) {
  return value ? new Date(value).toLocaleString("id-ID") : "Belum tersedia";
}

export default function SiloMonitoring() {
  const [readings, setReadings] = useState<SiloReading[]>([]);
  const [sensors, setSensors] = useState<SiloSensor[]>([]);
  const [mappings, setMappings] = useState<SiloMapping[]>([]);
  const [equipment, setEquipment] = useState<Equipment[]>([]);
  const [readinessGroups, setReadinessGroups] = useState<ReadinessGroup[]>([]);
  const [sourceStatus, setSourceStatus] = useState<SiloSourceStatus | null>(null);
  const [siloError, setSiloError] = useState("");
  const [loading, setLoading] = useState(false);
  const isAdmin = getAuthSession()?.role === "super_admin";
  const { enginePreviewEnabled, setEnginePreviewEnabled } = useOutletContext<EnginePreviewOutletContext>();
  const [groupName, setGroupName] = useState("");
  const [requiredUnits, setRequiredUnits] = useState("1");
  const [selectedEquipmentIds, setSelectedEquipmentIds] = useState<string[]>([]);
  const [editingGroupId, setEditingGroupId] = useState<string | null>(null);
  const [memberSearch, setMemberSearch] = useState("");
  const [equipmentListOpen, setEquipmentListOpen] = useState(false);
  const [groupErrors, setGroupErrors] = useState<{ name?: string; equipment_ids?: string; required_units?: string }>({});
  const [groupError, setGroupError] = useState("");
  const [savingGroup, setSavingGroup] = useState(false);
  const [groupSaveMessage, setGroupSaveMessage] = useState("");
  const equipmentListRef = useRef<HTMLDivElement>(null);
  const equipmentListButtonRef = useRef<HTMLButtonElement>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setSiloError("");
    setGroupError("");
    const [statusResult, equipmentResult, groupsResult, mappingsResult] = await Promise.allSettled([
      fetchSiloSourceStatus(),
      apiRequest<Equipment[]>("/equipment"),
      fetchReadinessGroups(),
      isAdmin ? fetchSiloMappings() : Promise.resolve([]),
    ]);

    const siloErrors: string[] = [];
    const currentStatus = statusResult.status === "fulfilled" ? statusResult.value : null;
    setSourceStatus(currentStatus);
    if (statusResult.status === "rejected") {
      siloErrors.push(statusResult.reason instanceof Error ? statusResult.reason.message : "Status silo gagal dimuat");
    }

    if (equipmentResult.status === "fulfilled") {
      setEquipment(equipmentResult.value);
    } else {
      setEquipment([]);
    }

    if (groupsResult.status === "fulfilled") {
      setReadinessGroups(groupsResult.value);
    } else {
      setGroupError(groupsResult.reason instanceof Error ? groupsResult.reason.message : "Readiness Group gagal dimuat");
      setReadinessGroups([]);
    }

    if (mappingsResult.status === "fulfilled") {
      setMappings(mappingsResult.value);
    } else {
      siloErrors.push(mappingsResult.reason instanceof Error ? mappingsResult.reason.message : "Pemetaan silo gagal dimuat");
      setMappings([]);
    }

    if (!currentStatus?.connected) {
      setReadings([]);
      setSensors([]);
      setSiloError(siloErrors.join(". "));
      setLoading(false);
      return;
    }

    const [readingsResult, sensorsResult] = await Promise.allSettled([
      fetchSiloReadings(),
      isAdmin ? fetchSiloSensors() : Promise.resolve([]),
    ]);
    if (readingsResult.status === "fulfilled") {
      setReadings(readingsResult.value);
    } else {
      siloErrors.push(readingsResult.reason instanceof Error ? readingsResult.reason.message : "Pembacaan silo gagal");
      setReadings([]);
    }
    if (sensorsResult.status === "fulfilled") {
      setSensors(sensorsResult.value);
    } else {
      siloErrors.push(sensorsResult.reason instanceof Error ? sensorsResult.reason.message : "Sensor silo gagal dimuat");
      setSensors([]);
    }
    setSiloError(siloErrors.join(". "));
    setLoading(false);
  }, [isAdmin]);

  const equipmentGroupNames = new Map(
    readinessGroups.flatMap((group) => group.members.map((member) => [member.equipment_id, group.name] as const)),
  );
  const selectedEquipment = equipment.filter((item) => selectedEquipmentIds.includes(item.id));
  const filteredMemberOptions = equipment.filter((item) =>
    `${item.asset_id} ${item.name} ${item.type}`.toLowerCase().includes(memberSearch.toLowerCase()),
  );

  function resetGroupForm() {
    setGroupName("");
    setRequiredUnits("1");
    setSelectedEquipmentIds([]);
    setEditingGroupId(null);
    setMemberSearch("");
    setEquipmentListOpen(false);
    setGroupErrors({});
    setGroupError("");
    setGroupSaveMessage("");
  }

  function startEditingGroup(group: ReadinessGroup) {
    setEditingGroupId(group.id);
    setGroupName(group.name);
    setRequiredUnits(String(group.required_units));
    setSelectedEquipmentIds(group.members.map((member) => member.equipment_id));
    setMemberSearch("");
    setEquipmentListOpen(false);
    setGroupErrors({});
    setGroupError("");
    setGroupSaveMessage("");
  }

  function toggleGroupMember(equipmentId: string) {
    setSelectedEquipmentIds((current) => current.includes(equipmentId)
      ? current.filter((id) => id !== equipmentId)
      : [...current, equipmentId]);
    setGroupErrors((current) => ({ ...current, equipment_ids: undefined, required_units: undefined }));
    setGroupError("");
    setGroupSaveMessage("");
  }

  async function saveGroup() {
    const errors: typeof groupErrors = {};
    const rValue = Number(requiredUnits);
    if (!groupName.trim()) errors.name = "Masukkan nama grup.";
    if (selectedEquipmentIds.length < 2) errors.equipment_ids = "Pilih minimal dua equipment.";
    if (!Number.isInteger(rValue) || rValue < 1 || rValue > selectedEquipmentIds.length) {
      errors.required_units = "Jumlah minimal harus bilangan bulat dari 1 sampai jumlah equipment terpilih.";
    }
    if (new Set(selectedEquipment.map((item) => item.type)).size > 1) {
      errors.equipment_ids = "Pilih equipment dengan tipe yang sama.";
    }
    setGroupErrors(errors);
    setGroupError("");
    setGroupSaveMessage("");
    if (Object.keys(errors).length) return;

    const payload: ReadinessGroupPayload = {
      name: groupName.trim(),
      required_units: rValue,
      equipment_ids: selectedEquipmentIds,
    };
    setSavingGroup(true);
    try {
      const saved = editingGroupId
        ? await updateReadinessGroup(editingGroupId, payload)
        : await createReadinessGroup(payload);
      setReadinessGroups((current) => editingGroupId
        ? current.map((group) => group.id === saved.id ? saved : group)
        : [...current, saved].sort((a, b) => a.name.localeCompare(b.name)));
      resetGroupForm();
      setGroupSaveMessage(editingGroupId ? "Perubahan grup tersimpan." : "Readiness Group tersimpan.");
    } catch (reason) {
      setGroupError(reason instanceof Error ? reason.message : "Readiness Group gagal disimpan.");
    } finally {
      setSavingGroup(false);
    }
  }

  async function removeGroup(group: ReadinessGroup) {
    if (!window.confirm(`Hapus Readiness Group "${group.name}"? Equipment anggotanya akan tersedia untuk grup lain.`)) return;
    try {
      await deleteReadinessGroup(group.id);
      setReadinessGroups((current) => current.filter((item) => item.id !== group.id));
      if (editingGroupId === group.id) resetGroupForm();
      setGroupSaveMessage(`Readiness Group "${group.name}" dihapus.`);
    } catch (reason) {
      setGroupError(reason instanceof Error ? reason.message : "Readiness Group gagal dihapus.");
    }
  }

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  useEffect(() => {
    if (!equipmentListOpen) return;
    const closeOnOutsideClick = (event: PointerEvent) => {
      if (event.target instanceof Node && !equipmentListRef.current?.contains(event.target)) {
        setEquipmentListOpen(false);
      }
    };
    const closeOnFocusOutside = (event: FocusEvent) => {
      if (event.target instanceof Node && !equipmentListRef.current?.contains(event.target)) {
        setEquipmentListOpen(false);
      }
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setEquipmentListOpen(false);
        equipmentListButtonRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", closeOnOutsideClick);
    document.addEventListener("focusin", closeOnFocusOutside);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutsideClick);
      document.removeEventListener("focusin", closeOnFocusOutside);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [equipmentListOpen]);

  return (
    <section className="main-dashboard">
      <PageHeading
        title="MCDM Engine"
        eyebrow="Maintenance / Decision Support"
        description="Konfigurasi Priority Class, Readiness Group, dan pemetaan silo."
      />
      <section className="mcdm-ranking-status" aria-label="Status engine dan ranking EWO">
        <div>
          <strong>Ranking EWO — Belum dihitung</strong>
          <span>Switch hanya mengubah tampilan Open EWO. Kalkulasi belum tersedia.</span>
        </div>
        <div className="mcdm-engine-control">
          <span>Engine</span>
          <button
            type="button"
            className={`mcdm-engine-switch${enginePreviewEnabled ? " is-on" : ""}`}
            role="switch"
            aria-checked={enginePreviewEnabled}
            aria-label="Engine, ubah pratinjau tampilan Open EWO"
            onClick={() => setEnginePreviewEnabled(!enginePreviewEnabled)}
          >
            <span className="mcdm-engine-switch-thumb" />
          </button>
          <strong className={enginePreviewEnabled ? "is-on" : ""}>
            {enginePreviewEnabled ? "Pratinjau ON" : "Pratinjau OFF"}
          </strong>
        </div>
      </section>

      <section className="mcdm-criteria-section" aria-labelledby="equipment-priority-title">
        <div className="mcdm-section-heading">
          <div>
            <span className="mcdm-section-kicker">Kriteria 1</span>
            <h2 id="equipment-priority-title">Priority Class</h2>
          </div>
        </div>
        <Link className="mcdm-equipment-link" to="/equipment">
          <span className="mcdm-equipment-link-mark" aria-hidden="true">
            <svg viewBox="0 0 24 24"><path d="M4 7h16M6 4h12v16H6V4Zm3 7h6m-6 4h4" /></svg>
          </span>
          <span className="mcdm-equipment-link-copy">
            <strong>Kelola class equipment</strong>
            <span>Class tiap equipment sudah tercantum di Equipment Management.</span>
          </span>
          <span className="mcdm-equipment-link-action">
            Buka Equipment Management
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14m-6-6 6 6-6 6" /></svg>
          </span>
        </Link>
      </section>

      <section className="mcdm-readiness-card" aria-labelledby="readiness-group-title">
        <div className="mcdm-section-heading">
          <div>
            <span className="mcdm-section-kicker">Kriteria 2</span>
            <h2 id="readiness-group-title">Readiness Group</h2>
          </div>
        </div>
        <div className="mcdm-readiness-intro">
          <p>Kelompokkan equipment sejenis yang dapat menjadi unit cadangan satu sama lain.</p>
        </div>
        {isAdmin ? (
          <div className="mcdm-readiness-layout">
            <form
              className="mcdm-group-form"
              onSubmit={(event) => { event.preventDefault(); void saveGroup(); }}
              aria-labelledby="readiness-form-title"
            >
              <div className="mcdm-form-title-row">
                <h3 id="readiness-form-title">{editingGroupId ? "Ubah Readiness Group" : "Buat Readiness Group"}</h3>
                {editingGroupId && <button className="mcdm-text-button" type="button" onClick={resetGroupForm}>Batal mengubah</button>}
              </div>
              <label className="mcdm-field" htmlFor="readiness-group-name">
                <span>Nama grup</span>
                <input
                  id="readiness-group-name"
                  value={groupName}
                  maxLength={150}
                  aria-invalid={Boolean(groupErrors.name)}
                  aria-describedby={groupErrors.name ? "readiness-name-error" : undefined}
                  onChange={(event) => { setGroupName(event.target.value); setGroupErrors((current) => ({ ...current, name: undefined })); }}
                />
                {groupErrors.name && <span id="readiness-name-error" className="mcdm-field-error" role="alert">{groupErrors.name}</span>}
              </label>
              <label className="mcdm-field mcdm-r-field" htmlFor="readiness-required-units">
                <span>Jumlah minimal</span>
                <input
                  id="readiness-required-units"
                  type="number"
                  inputMode="numeric"
                  min="1"
                  max={Math.max(selectedEquipmentIds.length, 1)}
                  step="1"
                  value={requiredUnits}
                  aria-describedby={groupErrors.required_units ? "readiness-r-error" : "readiness-r-help"}
                  aria-invalid={Boolean(groupErrors.required_units)}
                  onChange={(event) => { setRequiredUnits(event.target.value); setGroupErrors((current) => ({ ...current, required_units: undefined })); }}
                />
                {groupErrors.required_units
                  ? <span id="readiness-r-error" className="mcdm-field-error" role="alert">{groupErrors.required_units}</span>
                  : <span id="readiness-r-help" className="mcdm-field-help">Unit minimum yang dibutuhkan dari {selectedEquipmentIds.length} equipment</span>}
              </label>
              <fieldset className="mcdm-member-picker" aria-describedby={groupErrors.equipment_ids ? "readiness-members-error" : "readiness-members-help"}>
                <legend>Equipment list</legend>
                <div className="mcdm-equipment-dropdown" ref={equipmentListRef}>
                  <button
                    ref={equipmentListButtonRef}
                    className="mcdm-equipment-dropdown-trigger"
                    type="button"
                    aria-expanded={equipmentListOpen}
                    aria-controls="readiness-members-list"
                    onClick={() => setEquipmentListOpen((open) => !open)}
                  >
                    <span>{selectedEquipmentIds.length ? `${selectedEquipmentIds.length} equipment dipilih` : "Pilih equipment"}</span>
                    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
                  </button>
                  <div
                    className="mcdm-equipment-dropdown-menu"
                    id="readiness-members-list"
                    hidden={!equipmentListOpen}
                  >
                    <label className="mcdm-field" htmlFor="readiness-member-search">
                      <span className="mcdm-visually-hidden">Cari equipment</span>
                      <input
                        id="readiness-member-search"
                        type="search"
                        placeholder="Cari asset, nama, atau tipe"
                        value={memberSearch}
                        onChange={(event) => setMemberSearch(event.target.value)}
                      />
                    </label>
                    <div className="mcdm-member-options" role="group" aria-label="Pilihan equipment">
                      {filteredMemberOptions.map((item) => {
                        const usedByGroup = equipmentGroupNames.get(item.id);
                        const belongsToEditingGroup = readinessGroups.find((group) => group.id === editingGroupId)?.members.some((member) => member.equipment_id === item.id);
                        const disabled = Boolean(usedByGroup && !belongsToEditingGroup);
                        return (
                          <label className={`mcdm-member-option${disabled ? " is-used" : ""}`} key={item.id}>
                            <input
                              type="checkbox"
                              checked={selectedEquipmentIds.includes(item.id)}
                              disabled={disabled}
                              onChange={() => toggleGroupMember(item.id)}
                            />
                            <span className="mcdm-member-details">
                              <strong>{item.asset_id} · {item.name}</strong>
                              <span>{item.type} · <span className={`mcdm-member-status status-${item.status.toLowerCase()}`}>{item.status}</span></span>
                            </span>
                            {disabled && <span className="mcdm-used-label">Sudah digunakan · {usedByGroup}</span>}
                          </label>
                        );
                      })}
                      {!filteredMemberOptions.length && <p className="mcdm-empty-cell">Equipment tidak ditemukan.</p>}
                    </div>
                  </div>
                </div>
                {groupErrors.equipment_ids
                  ? <span id="readiness-members-error" className="mcdm-field-error" role="alert">{groupErrors.equipment_ids}</span>
                  : <span id="readiness-members-help" className="mcdm-field-help">Pilih minimal dua equipment dengan tipe yang sama. Equipment dalam grup lain tidak dapat dipilih; keluarkan dari grup sebelumnya terlebih dahulu.</span>}
              </fieldset>
              {groupError && <p className="mcdm-field-error mcdm-form-error" role="alert">{groupError}</p>}
              {groupSaveMessage && <p className="mcdm-save-success" role="status">{groupSaveMessage}</p>}
              <button className="primary-button mcdm-group-submit" type="submit" disabled={savingGroup}>
                {savingGroup ? "Menyimpan..." : editingGroupId ? "Simpan perubahan" : "Buat grup"}
              </button>
            </form>

            <div className="mcdm-group-list" aria-label="Daftar Readiness Group">
              <div className="mcdm-group-list-heading">
                <h3>Grup tersimpan</h3>
                <span>{readinessGroups.length} grup</span>
              </div>
              {readinessGroups.map((group) => (
                <article className="mcdm-group-card" key={group.id}>
                  <div className="mcdm-group-card-heading">
                    <div><h4>{group.name}</h4><span>{group.equipment_type} · Jumlah minimal {group.required_units}</span></div>
                    <div className="mcdm-group-actions">
                      <button className="secondary-button" type="button" onClick={() => startEditingGroup(group)}>Ubah</button>
                      <button className="delete-history-button" type="button" onClick={() => void removeGroup(group)}>Hapus</button>
                    </div>
                  </div>
                  <ul className="mcdm-group-members">
                    {group.members.map((member) => (
                      <li key={member.id}>
                        <span><strong>{member.asset_id}</strong> · {member.name}</span>
                        <span className={`mcdm-member-status status-${member.status.toLowerCase()}`}>{member.status}</span>
                      </li>
                    ))}
                  </ul>
                </article>
              ))}
              {!readinessGroups.length && <p className="mcdm-empty-groups">Belum ada grup. Buat grup dari equipment bertipe sama.</p>}
            </div>
          </div>
        ) : (
          <ReadinessGroupList groups={readinessGroups} />
        )}
      </section>

      <section className="mcdm-silo-section" aria-labelledby="silo-dependency-title">
        <div className="mcdm-section-heading mcdm-silo-heading">
          <div>
            <span className="mcdm-section-kicker">Kriteria 3</span>
            <h2 id="silo-dependency-title">Silo Dependency</h2>
          </div>
          <SyncStatusBar
            isRefreshing={loading}
            hasError={Boolean(siloError)}
            onRefresh={() => void load()}
          />
        </div>
        {sourceStatus && (
          <div className={`silo-source-banner ${sourceStatus.connected ? "connected" : "disconnected"}`} role="status">
            <span className="silo-source-dot" aria-hidden="true" />
            <div>
              <strong>{sourceStatus.connected ? "ExecuSys terhubung" : "ExecuSys belum terhubung"}</strong>
              <span>{sourceStatus.message}</span>
            </div>
          </div>
        )}
        {siloError && <p role="alert" className="form-error silo-error">{siloError}</p>}
        {sourceStatus?.connected && (
          <div className="silo-summary-grid">
            <div className="silo-summary-card"><span>Sensor tersedia</span><strong>{sourceStatus.sensor_count}</strong></div>
            <div className="silo-summary-card"><span>Silo terhubung</span><strong>{new Set(mappings.filter((item) => item.enabled).map((item) => `${item.device_id}:${item.tag}`)).size}</strong></div>
            <div className="silo-summary-card"><span>Status pembacaan</span><strong>{readings.filter((item) => item.freshness === "fresh").length} fresh</strong></div>
          </div>
        )}
        <div className="silo-card-grid">
          {readings.map((reading) => (
            <article className="silo-card" key={`${reading.device_id}:${reading.tag}`}>
              <div className="silo-card-heading">
                <h2>{reading.display_name || reading.tag}</h2>
                <span className={`silo-badge ${reading.freshness}`}>{reading.freshness}</span>
              </div>
              <p className="silo-muted">{reading.device_id} / {reading.tag}</p>
              <strong className="silo-capacity">
                {reading.capacity_pct === null ? "Unavailable" : `${reading.capacity_pct.toFixed(1)}%`}
              </strong>
              <p>Level: {reading.level_mm === null ? "Unavailable" : `${reading.level_mm.toFixed(1)} mm (${reading.level_m?.toFixed(2)} m)`}</p>
              <div className="silo-affected-equipment">
                <span className="silo-muted">Equipment terdampak</span>
                {reading.equipment.map((item) => (
                  <span key={item.id}>{item.asset_id} - {item.name}</span>
                ))}
              </div>
              <p>Status sensor: {reading.sensor_status || "Unavailable"}</p>
              <p className="silo-muted">Last updated: {formatTime(reading.source_created_at)}</p>
              {reading.error && <p className="form-error">{reading.error}</p>}
            </article>
          ))}
          {!readings.length && sourceStatus?.connected && (
            <div className="silo-empty-state">
              <strong>Belum ada silo dependency</strong>
              <span>Pilih sensor dari database ExecuSys lalu hubungkan dengan satu atau beberapa equipment CMMS.</span>
            </div>
          )}
        </div>
        {isAdmin && (
          <MappingAdmin
            sensors={sensors}
            mappings={mappings}
            equipment={equipment}
            onChanged={() => void load()}
          />
        )}
      </section>
    </section>
  );
}

function ReadinessGroupList({ groups }: { groups: ReadinessGroup[] }) {
  return (
    <div className="mcdm-group-list" aria-label="Daftar Readiness Group">
      {groups.map((group) => (
        <article className="mcdm-group-card" key={group.id}>
          <div className="mcdm-group-card-heading">
            <div><h4>{group.name}</h4><span>{group.equipment_type} · Jumlah minimal {group.required_units}</span></div>
          </div>
          <ul className="mcdm-group-members">
            {group.members.map((member) => (
              <li key={member.id}>
                <span><strong>{member.asset_id}</strong> · {member.name}</span>
                <span className={`mcdm-member-status status-${member.status.toLowerCase()}`}>{member.status}</span>
              </li>
            ))}
          </ul>
        </article>
      ))}
      {!groups.length && <p className="mcdm-empty-groups">Belum ada Readiness Group.</p>}
    </div>
  );
}

function MappingAdmin({
  sensors,
  mappings,
  equipment,
  onChanged,
}: {
  sensors: SiloSensor[];
  mappings: SiloMapping[];
  equipment: Equipment[];
  onChanged: () => void;
}) {
  const [sensorKey, setSensorKey] = useState("");
  const [equipmentIds, setEquipmentIds] = useState<string[]>([]);
  const [displayName, setDisplayName] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [pickerResetKey, setPickerResetKey] = useState(0);
  const groupedMappings = Array.from(
    mappings.reduce((groups, mapping) => {
      const key = `${mapping.device_id}\u0000${mapping.tag}`;
      const group = groups.get(key) || { ...mapping, equipment_ids: [] as string[] };
      group.equipment_ids.push(mapping.equipment_id);
      groups.set(key, group);
      return groups;
    }, new Map<string, SiloMapping & { equipment_ids: string[] }>())
      .values(),
  );

  async function save() {
    const [device_id, tag] = sensorKey.split("\u0000");
    if (!device_id || !tag || !equipmentIds.length) {
      setError("Sensor dan minimal satu equipment wajib dipilih.");
      return;
    }
    try {
      if (editingId) {
        await updateSiloMapping(editingId, { equipment_ids: equipmentIds, enabled: true, display_name: displayName || undefined });
      } else {
        await createSiloMapping({ device_id, tag, equipment_ids: equipmentIds, enabled: true, display_name: displayName || undefined });
      }
      setSensorKey("");
      setEquipmentIds([]);
      setDisplayName("");
      setEditingId(null);
      setError("");
      setPickerResetKey((key) => key + 1);
      onChanged();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Mapping gagal disimpan");
    }
  }

  async function remove(deviceId: string, tag: string) {
    if (!window.confirm("Hapus dependency silo ini? Tindakan ini tidak dapat dibatalkan.")) return;
    try {
      await deleteSiloDependency(deviceId, tag);
      onChanged();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Mapping gagal dihapus");
    }
  }

  function edit(group: SiloMapping & { equipment_ids: string[] }) {
    setEditingId(group.id);
    setSensorKey(`${group.device_id}\u0000${group.tag}`);
    setEquipmentIds(group.equipment_ids);
    setDisplayName(group.display_name || "");
    setError("");
    setPickerResetKey((key) => key + 1);
  }

  function cancelEdit() {
    setEditingId(null);
    setSensorKey("");
    setEquipmentIds([]);
    setDisplayName("");
    setError("");
    setPickerResetKey((key) => key + 1);
  }

  return (
    <section className="silo-mapping-panel">
      <div className="silo-panel-heading">
        <div>
          <span className="silo-section-kicker">Pengaturan</span>
          <h2>Pemetaan Silo</h2>
        </div>
        <span className="silo-count-badge">{groupedMappings.length} silo terhubung</span>
      </div>
      <p className="silo-muted">Satu sensor silo dapat memengaruhi beberapa equipment sekaligus.</p>
      <div className="silo-mapping-form">
        <SearchablePicker
          key={`sensor-${pickerResetKey}`}
          label="Sensor silo"
          placeholder="Cari device atau tag..."
          value={sensorKey}
          options={sensors.filter((sensor) => !sensor.has_mapping || sensorKey === `${sensor.device_id}\u0000${sensor.tag}`).map((sensor) => ({
            value: `${sensor.device_id}\u0000${sensor.tag}`,
            label: `${sensor.device_id} / ${sensor.tag}`,
          }))}
          onChange={setSensorKey}
        />
        <MultiSearchablePicker
          key={`equipment-${pickerResetKey}`}
          label="Equipment CMMS"
          placeholder="Cari asset atau nama equipment..."
          values={equipmentIds}
          options={equipment.map((item) => ({ value: item.id, label: `${item.asset_id} - ${item.name}` }))}
          onChange={setEquipmentIds}
        />
        <label className="silo-field">
          <span>Display name <em>optional</em></span>
          <input value={displayName} onChange={(event) => setDisplayName(event.target.value)} placeholder="Contoh: Silo Kayu 01" />
        </label>
        <div className="silo-form-actions">
          <button className="silo-primary-button" type="button" onClick={() => void save()}>{editingId ? "Simpan perubahan" : "Tambah dependency"}</button>
          {editingId && <button className="delete-history-button" type="button" onClick={cancelEdit}>Batal</button>}
        </div>
      </div>
      {error && <p role="alert" className="form-error">{error}</p>}
      <ul className="silo-mapping-list">
        {groupedMappings.map((mapping) => (
          <li key={`${mapping.device_id}:${mapping.tag}`}>
            <div>
              <strong>{mapping.display_name || mapping.tag}</strong>
              <span>{mapping.device_id} / {mapping.tag}</span>
              <small>{mapping.equipment_ids.length} equipment terdampak</small>
            </div>
            <div className="silo-list-actions">
              <button type="button" className="silo-edit-button" onClick={() => edit(mapping)}>Edit</button>
              <button type="button" className="delete-history-button" onClick={() => void remove(mapping.device_id, mapping.tag)}>Hapus</button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

function MultiSearchablePicker({
  label,
  placeholder,
  values,
  options,
  onChange,
}: {
  label: string;
  placeholder: string;
  values: string[];
  options: { value: string; label: string }[];
  onChange: (values: string[]) => void;
}) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const pickerRef = useCloseOnOutsideClick<HTMLLabelElement>(open, setOpen);
  const inputRef = useRef<HTMLInputElement>(null);
  const selected = options.filter((option) => values.includes(option.value));
  const filtered = options.filter((option) =>
    !values.includes(option.value) && option.label.toLowerCase().includes(query.toLowerCase()),
  );

  return (
    <label className="silo-field silo-picker" ref={pickerRef}>
      <span>{label}</span>
      <div className="silo-multi-picker-input" onClick={() => { setOpen(true); inputRef.current?.focus(); }}>
        {selected.map((option) => (
          <button
            type="button"
            className="silo-selected-chip"
            key={option.value}
            onClick={(event) => {
              event.stopPropagation();
              onChange(values.filter((value) => value !== option.value));
            }}
          >
            {option.label} <span aria-hidden="true">×</span>
          </button>
        ))}
        <input
          ref={inputRef}
          role="combobox"
          aria-expanded={open}
          aria-controls={`${label}-options`}
          value={query}
          placeholder={selected.length ? "Tambah equipment..." : placeholder}
          onFocus={() => setOpen(true)}
          onChange={(event) => { setQuery(event.target.value); setOpen(true); }}
          onKeyDown={(event) => { if (event.key === "Escape") setOpen(false); }}
        />
      </div>
      {open && (
        <div className="silo-picker-options" id={`${label}-options`} role="listbox">
          {filtered.length ? filtered.map((option) => (
            <button
              type="button"
              role="option"
              key={option.value}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => { onChange([...values, option.value]); setQuery(""); }}
            >
              {option.label}
            </button>
          )) : <span className="silo-picker-empty">Tidak ada equipment lain</span>}
        </div>
      )}
    </label>
  );
}

function SearchablePicker({
  label,
  placeholder,
  value,
  options,
  onChange,
}: {
  label: string;
  placeholder: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (value: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const pickerRef = useCloseOnOutsideClick<HTMLLabelElement>(open, setOpen);
  const selected = options.find((option) => option.value === value);
  const filtered = options.filter((option) => option.label.toLowerCase().includes(query.toLowerCase())).slice(0, 30);

  return (
    <label className="silo-field silo-picker" ref={pickerRef}>
      <span>{label}</span>
      <input
        role="combobox"
        aria-expanded={open}
        aria-controls={`${label}-options`}
        value={selected && !open ? selected.label : query}
        placeholder={selected ? selected.label : placeholder}
        onFocus={() => setOpen(true)}
        onChange={(event) => { setQuery(event.target.value); setOpen(true); onChange(""); }}
        onKeyDown={(event) => { if (event.key === "Escape") setOpen(false); }}
      />
      {open && (
        <div className="silo-picker-options" id={`${label}-options`} role="listbox">
          {filtered.length ? filtered.map((option) => (
            <button
              type="button"
              role="option"
              aria-selected={option.value === value}
              key={option.value}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => { onChange(option.value); setQuery(""); setOpen(false); }}
            >
              {option.label}
            </button>
          )) : <span className="silo-picker-empty">Tidak ada hasil</span>}
        </div>
      )}
    </label>
  );
}

function useCloseOnOutsideClick<T extends HTMLElement>(
  open: boolean,
  setOpen: (open: boolean) => void,
) {
  const pickerRef = useRef<T>(null);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && !pickerRef.current?.contains(event.target)) {
        setOpen(false);
      }
    };
    document.addEventListener("pointerdown", handlePointerDown);
    return () => document.removeEventListener("pointerdown", handlePointerDown);
  }, [open, setOpen]);

  return pickerRef;
}
