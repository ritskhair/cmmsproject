// The Docker deployment proxies /api to the backend, keeping browser requests
// on the same origin as the frontend.
export const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || "/api";

export type SectionCode = "1" | "2" | "3" | "4" | "5" | "6" | "7";
export type Department = "Production & QC" | "PPIC" | "MFTC" | "Others";
export const departmentOptions: Department[] = ["Production & QC", "PPIC", "MFTC", "Others"];

export function isDepartment(value: string): value is Department {
  return departmentOptions.some((department) => department === value);
}

export class ApiError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const token = sessionStorage.getItem("cmmsSessionToken");
  const headers = new Headers(options.headers);

  // Do not set Content-Type if body is FormData (browser will set boundary automatically)
  if (!(options.body instanceof FormData) && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  if (token) {
    headers.set("X-Session-Token", token);
  }

  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      ...options,
      headers,
    });
  } catch (requestError) {
    const reason = requestError instanceof TypeError
      ? "Periksa alamat API, CORS, dan firewall."
      : requestError instanceof Error
        ? requestError.message
        : "Periksa alamat API, CORS, dan firewall.";
    throw new ApiError(
      0,
      `Backend tidak dapat dihubungi di ${API_BASE_URL}. ${reason}`,
    );
  }

  if (!response.ok) {
    let message = `Request failed with status ${response.status}`;
    try {
      const body = (await response.json()) as { detail?: string };
      message = body.detail || message;
    } catch {
      // Keep the HTTP status message when the response is not JSON.
    }
    throw new ApiError(response.status, message);
  }

  if (response.status === 204) {
    return undefined as T;
  }

  return (await response.json()) as T;
}

export type OperatorLoginResponse = {
  token: string;
  role: "operator";
};

export type AccountLoginResponse = {
  token: string;
  role: string;
  account: {
    id: string;
    username: string;
    role: string;
    created_at: string;
  };
};

export type Equipment = {
  id: string;
  asset_id: string;
  name: string;
  type: string;
  section: SectionCode;
  section_id: string | null;
  status: "Operational" | "Warning" | "Critical";
  priority: "High" | "Medium" | "Low" | null;
  last_pm: string | null;
  created_at: string;
};

export type Section = {
  id: string;
  code: string;
  name: string;
  active: boolean;
};

export type Component = {
  id: string;
  asset_id: string | null;
  name: string;
  type: string;
  status: Equipment["status"];
  machine_id: string;
  created_at: string;
};

export type EquipmentFailureCatalog = {
  id: string;
  equipment_id: string;
  failure_description: string;
  active: boolean;
  review_status: string;
  source: string;
  created_at: string;
};

export type EwoRequest = {
  id: string;
  ewo_number: string;
  requestor_name: string;
  department: string;
  equipment_id: string;
  component_id: string | null;
  component_other_description: string | null;
  failure_catalog_id: string | null;
  section: SectionCode;
  shift: string;
  team_leader_name: string;
  failure_type: "total" | "partial";
  failure_category: "electrical" | "mechanical" | null;
  failure_description: string | null;
  special_note: string | null;
  status: "pending" | "in_progress" | "completed";
  created_at: string;
  approved_at: string | null;
};

export type EwoMaintenance = {
  id: string;
  ewo_request_id: string;
  code_approval: string;
  start_time: string;
  end_time: string;
  condition_after_repair: string;
  root_cause: string | null;
  tools_used: string | null;
  failure_type: "total" | "partial" | null;
  failure_category: "electrical" | "mechanical" | null;
  created_at: string;
};

export type FailureCatalogImportSummary = {
  success: boolean;
  total_created: number;
  errors: string[];
};

export type FailureBySection = {
  section: string;
  total: number;
  percentage: number;
  cumulative_percentage: number;
};

export type EquipmentStatusCount = {
  operational: number;
  warning: number;
  critical: number;
};

export type DashboardSummary = {
  mttr_minutes: number | null;
  total_failures: number;
  open_work_orders: number;
  equipment_status: EquipmentStatusCount;
  failure_by_section: FailureBySection[];
};

export type SiloReading = {
  device_id: string;
  tag: string;
  display_name: string | null;
  equipment: {
    id: string;
    name: string;
    asset_id: string;
  }[];
  level_mm: number | null;
  level_m: number | null;
  capacity_pct: number | null;
  sensor_status: string | null;
  source_created_at: string | null;
  requested_at: string;
  freshness: "fresh" | "stale" | "unavailable";
  error: string | null;
};

export type SiloSensor = {
  device_id: string;
  tag: string;
  sensor_status: string | null;
  source_created_at: string | null;
  has_mapping: boolean;
};

export type SiloSourceStatus = {
  configured: boolean;
  connected: boolean;
  sensor_count: number;
  message: string;
};

export type SiloMapping = {
  id: string;
  device_id: string;
  tag: string;
  equipment_id: string;
  enabled: boolean;
  display_name: string | null;
  created_at: string;
  updated_at: string;
};

export async function fetchSiloReadings(): Promise<SiloReading[]> {
  return apiRequest<SiloReading[]>("/silo-monitoring/readings");
}

export async function fetchSiloSensors(): Promise<SiloSensor[]> {
  return apiRequest<SiloSensor[]>("/silo-monitoring/sensors");
}

export async function fetchSiloSourceStatus(): Promise<SiloSourceStatus> {
  return apiRequest<SiloSourceStatus>("/silo-monitoring/source-status");
}

export async function fetchSiloMappings(): Promise<SiloMapping[]> {
  return apiRequest<SiloMapping[]>("/silo-monitoring/mappings");
}

export async function createSiloMapping(payload: {
  device_id: string;
  tag: string;
  equipment_ids: string[];
  enabled: boolean;
  display_name?: string;
}): Promise<SiloMapping> {
  return apiRequest<SiloMapping>("/silo-monitoring/mappings", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function updateSiloMapping(id: string, payload: {
  equipment_ids: string[];
  enabled?: boolean;
  display_name?: string;
}): Promise<SiloMapping> {
  return apiRequest<SiloMapping>(`/silo-monitoring/mappings/${id}`, {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
}

export async function deleteSiloDependency(deviceId: string, tag: string): Promise<void> {
  const params = new URLSearchParams({ device_id: deviceId, tag });
  return apiRequest<void>(`/silo-monitoring/mappings/sensor?${params.toString()}`, { method: "DELETE" });
}

export async function fetchDashboardSummary(
  dateFrom: string,
  dateTo: string,
  section?: string,
): Promise<DashboardSummary> {
  const params = new URLSearchParams({ date_from: dateFrom, date_to: dateTo });
  if (section) params.set("section", section);
  return apiRequest<DashboardSummary>(`/dashboard/summary?${params.toString()}`);
}

export type EquipmentImportSummary = {
  success: boolean;
  total_equipment_created: number;
  total_equipment_updated: number;
  total_components_added: number;
  errors: string[];
};

export async function downloadApiFile(path: string, defaultFilename = "download.xlsx"): Promise<void> {
  const token = sessionStorage.getItem("cmmsSessionToken");
  const headers = new Headers();
  if (token) {
    headers.set("X-Session-Token", token);
  }

  const response = await fetch(`${API_BASE_URL}${path}`, { headers });
  if (!response.ok) {
    let message = `Gagal mengunduh file (status ${response.status})`;
    try {
      const err = (await response.json()) as { detail?: string };
      if (err.detail) message = err.detail;
    } catch {
      // ignore
    }
    throw new Error(message);
  }

  const blob = await response.blob();
  const url = window.URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = defaultFilename;
  document.body.appendChild(a);
  a.click();
  window.URL.revokeObjectURL(url);
  document.body.removeChild(a);
}
