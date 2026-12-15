import { useRef, useState } from "react";
import { apiRequest, downloadApiFile, type FailureCatalogImportSummary } from "../../utils/api";

type Props = {
  isOpen: boolean;
  onClose: () => void;
};

export default function FailureCatalogImportModal({ isOpen, onClose }: Props) {
  const [file, setFile] = useState<File | null>(null);
  const [result, setResult] = useState<FailureCatalogImportSummary | null>(null);
  const [error, setError] = useState("");
  const [uploading, setUploading] = useState(false);
  const [downloadingTemplate, setDownloadingTemplate] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  if (!isOpen) return null;

  const close = () => {
    setFile(null);
    setResult(null);
    setError("");
    onClose();
  };

  const upload = async () => {
    if (!file) return;
    setUploading(true);
    setError("");
    try {
      const body = new FormData();
      body.append("file", file);
      setResult(await apiRequest<FailureCatalogImportSummary>("/equipment/failure-catalog/import", {
        method: "POST",
        body,
      }));
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Import Failure Catalog gagal.");
    } finally {
      setUploading(false);
    }
  };

  const downloadTemplate = async () => {
    setDownloadingTemplate(true);
    setError("");
    try {
      await downloadApiFile("/equipment/import-template", "template_import_equipment.xlsx");
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Gagal mengunduh template.");
    } finally {
      setDownloadingTemplate(false);
    }
  };

  return (
    <div className="modal-overlay" onClick={close}>
      <div className="import-modal" onClick={(event) => event.stopPropagation()}>
        <div className="modal-header">
          <h2>Import Failure Catalog</h2>
          <button type="button" className="modal-close-button" onClick={close}>×</button>
        </div>
        <p style={{ fontSize: "12px", color: "#5C5954" }}>
          Upload template import equipment dan isi sheet <strong>Failure Catalog</strong> dengan header <strong>Asset ID</strong> dan <strong>Failure Catalog</strong>.
        </p>
        <button
          type="button"
          className="secondary-button"
          onClick={() => void downloadTemplate()}
          disabled={downloadingTemplate}
        >
          {downloadingTemplate ? "Mengunduh..." : "Download Template Excel"}
        </button>
        <input
          ref={inputRef}
          type="file"
          accept=".xlsx"
          style={{ display: "none" }}
          onChange={(event) => setFile(event.target.files?.[0] ?? null)}
        />
        <button type="button" className="secondary-button" onClick={() => inputRef.current?.click()}>
          {file ? file.name : "Pilih file Excel"}
        </button>
        {error && <p className="login-error">{error}</p>}
        {result && (
          <div style={{ marginTop: "12px", fontSize: "12px" }}>
            <strong>{result.total_created} Failure Catalog berhasil diimport.</strong>
            {result.errors.length > 0 && (
              <ul>{result.errors.map((item) => <li key={item}>{item}</li>)}</ul>
            )}
          </div>
        )}
        <div className="modal-actions" style={{ marginTop: "18px" }}>
          <button type="button" className="secondary-button" onClick={close}>Tutup</button>
          <button type="button" className="primary-button" disabled={!file || uploading} onClick={() => void upload()}>
            {uploading ? "Mengimport..." : "Import Failure Catalog"}
          </button>
        </div>
      </div>
    </div>
  );
}
