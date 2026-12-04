"use client";

import { useState } from "react";
import { useAuth } from "@/lib/auth-context";
import { api, ApiError, saveFile } from "@/lib/api-client";

/** §46 "Экспорт учитывает текущие фильтры и права пользователя": pass the filters the list is
 * showing right now. Renders nothing when the user lacks any of `requires` (the backend checks
 * the same permissions again). */
export function ExportButton({
  type,
  filters,
  requires,
  label = "Скачать Excel",
}: {
  type: string;
  filters?: Record<string, string | boolean | undefined>;
  requires: string[];
  label?: string;
}) {
  const { accessToken, can } = useAuth();
  const [isExporting, setIsExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!requires.every(can)) return null;

  async function handleExport() {
    if (!accessToken) return;
    setError(null);
    setIsExporting(true);
    try {
      const created = await api.createExport(accessToken, { type, format: "xlsx", filters });
      saveFile(await api.downloadExport(accessToken, created.id));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Не удалось сформировать файл");
    } finally {
      setIsExporting(false);
    }
  }

  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
      {error && <span style={{ color: "var(--danger)", fontSize: 13 }}>{error}</span>}
      <button type="button" className="btn export-btn" onClick={handleExport} disabled={isExporting}>
        {isExporting ? "Формируем файл..." : label}
      </button>
    </span>
  );
}
