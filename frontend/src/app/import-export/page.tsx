"use client";

import { useCallback, useEffect, useState, type CSSProperties, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth-context";
import {
  api,
  ApiError,
  saveFile,
  type ExportRecord,
  type ExportTypeInfo,
  type FileFormat,
  type ImportErrorRecord,
  type ImportRecord,
  type ImportTypeInfo,
  type ImportUploadResult,
} from "@/lib/api-client";
import { AppHeader } from "@/components/app-header";
import { formatDateTime } from "@/lib/format";
import { cellStyle, compactButtonStyle, inputStyle, labelStyle, primaryButtonStyle, secondaryButtonStyle } from "@/lib/ui-styles";

const IMPORT_STATUS_LABELS: Record<ImportRecord["status"], string> = {
  VALIDATED: "Ждёт подтверждения",
  PROCESSING: "Загружается",
  COMPLETED: "Завершён",
  CANCELLED: "Отменён",
  INTERRUPTED: "Прерван — загружен не весь",
};

/** While an import is being written, how often the screen asks how far it has got. */
const PROGRESS_POLL_MS = 2000;

const sectionStyle: CSSProperties = { marginBottom: 40 };
const stepStyle: CSSProperties = {
  padding: 16,
  marginBottom: 12,
  border: "1px solid var(--border-strong)",
  borderRadius: 8,
};
const stepTitleStyle: CSSProperties = { fontSize: 14, fontWeight: 600, marginBottom: 10 };
const tableStyle: CSSProperties = { width: "100%", borderCollapse: "collapse", fontSize: 13 };
const headRowStyle: CSSProperties = { textAlign: "left", borderBottom: "1px solid var(--border-strong)" };
const bodyRowStyle: CSSProperties = { borderBottom: "1px solid var(--border)" };

const errorMessage = (err: unknown, fallback: string) => (err instanceof ApiError ? err.message : fallback);

/** One error's source row as "Колонка: значение; …" — only the cells that were filled in. */
function describeRow(rawData: Record<string, string>): string {
  return Object.entries(rawData)
    .filter(([, value]) => value !== "")
    .map(([header, value]) => `${header.replace(/\s*\*$/, "")}: ${value}`)
    .join("; ");
}

function ErrorsTable({ errors }: { errors: ImportErrorRecord[] }) {
  return (
    <table style={tableStyle}>
      <thead>
        <tr style={headRowStyle}>
          <th style={cellStyle}>Строка</th>
          <th style={cellStyle}>Причина</th>
          <th style={cellStyle}>Что было в строке</th>
        </tr>
      </thead>
      <tbody>
        {errors.map((e, index) => (
          <tr key={`${e.rowNumber}-${index}`} style={bodyRowStyle}>
            <td style={cellStyle}>{e.rowNumber}</td>
            <td style={{ ...cellStyle, color: "var(--danger)" }}>{e.reason}</td>
            <td style={{ ...cellStyle, opacity: 0.75, overflowWrap: "anywhere" }}>{describeRow(e.rawData)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export default function ImportExportPage() {
  const { user, accessToken, isLoading } = useAuth();
  const router = useRouter();

  // --- import
  const [importTypes, setImportTypes] = useState<ImportTypeInfo[]>([]);
  const [importType, setImportType] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [fileInputKey, setFileInputKey] = useState(0);
  const [isChecking, setIsChecking] = useState(false);
  const [checked, setChecked] = useState<ImportUploadResult | null>(null);
  const [isConfirming, setIsConfirming] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [limits, setLimits] = useState<{ maxRows: number; maxFileMb: number } | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [importDone, setImportDone] = useState<string | null>(null);

  const [history, setHistory] = useState<ImportRecord[]>([]);
  const [openErrorsFor, setOpenErrorsFor] = useState<string | null>(null);
  const [historyErrors, setHistoryErrors] = useState<ImportErrorRecord[]>([]);

  // --- export
  const [exportTypes, setExportTypes] = useState<ExportTypeInfo[]>([]);
  const [exportType, setExportType] = useState("");
  const [exportFormat, setExportFormat] = useState<FileFormat>("xlsx");
  const [isExporting, setIsExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [exports, setExports] = useState<ExportRecord[]>([]);

  useEffect(() => {
    if (!isLoading && !user) router.replace("/login");
  }, [isLoading, user, router]);

  useEffect(() => {
    if (!accessToken) return;
    api
      .listImportTypes(accessToken)
      .then((types) => {
        setImportTypes(types);
        // a link like /import-export?type=production_use opens with that type chosen
        const wanted = new URLSearchParams(window.location.search).get("type");
        setImportType((current) => current || (types.find((t) => t.type === wanted)?.type ?? types[0]?.type ?? ""));
      })
      .catch(() => undefined);
    api
      .listExportTypes(accessToken)
      .then((types) => {
        setExportTypes(types);
        setExportType((current) => current || (types[0]?.type ?? ""));
      })
      .catch(() => undefined);
    api.getImportLimits(accessToken).then(setLimits).catch(() => undefined);
  }, [accessToken]);

  const loadHistory = useCallback(() => {
    if (!accessToken) return;
    api.listImports(accessToken).then(setHistory).catch(() => undefined);
  }, [accessToken]);

  const loadExports = useCallback(() => {
    if (!accessToken) return;
    api.listExports(accessToken).then(setExports).catch(() => undefined);
  }, [accessToken]);

  useEffect(loadHistory, [loadHistory]);
  useEffect(loadExports, [loadExports]);

  function resetImportForm() {
    setFile(null);
    setFileInputKey((k) => k + 1);
    setChecked(null);
  }

  function downloadTemplate(format: FileFormat) {
    if (!accessToken || !importType) return;
    setImportError(null);
    api
      .downloadImportTemplate(accessToken, importType, format)
      .then(saveFile)
      .catch((err) => setImportError(errorMessage(err, "Не удалось скачать шаблон")));
  }

  async function handleCheck(e: FormEvent) {
    e.preventDefault();
    if (!accessToken || !importType || !file) return;
    setImportError(null);
    setImportDone(null);
    setChecked(null);
    setIsChecking(true);
    try {
      setChecked(await api.uploadImport(accessToken, importType, file));
      loadHistory();
    } catch (err) {
      setImportError(errorMessage(err, "Не удалось проверить файл"));
    } finally {
      setIsChecking(false);
    }
  }

  async function handleConfirm() {
    if (!accessToken || !checked) return;
    setImportError(null);
    setIsConfirming(true);
    setProgress(0);

    // The confirm request only answers when every row is written — minutes for a big file. Ask
    // on the side how far it has got, so the screen shows movement instead of a frozen button.
    const importId = checked.import.id;
    const validationErrors = checked.import.errorCount;
    const poll = setInterval(() => {
      api
        .getImport(accessToken, importId)
        .then((current) => setProgress(current.successCount + current.errorCount - validationErrors))
        .catch(() => undefined);
    }, PROGRESS_POLL_MS);

    try {
      const done = await api.confirmImport(accessToken, importId);
      setImportDone(`Загружено строк: ${done.successCount}. С ошибками: ${done.errorCount}.`);
      resetImportForm();
    } catch (err) {
      setImportError(errorMessage(err, "Не удалось загрузить данные"));
    } finally {
      clearInterval(poll);
      setIsConfirming(false);
      setProgress(null);
      loadHistory();
    }
  }

  async function handleCancel() {
    if (!accessToken || !checked) return;
    await api.cancelImport(accessToken, checked.import.id).catch(() => undefined);
    resetImportForm();
    loadHistory();
  }

  function toggleHistoryErrors(id: string) {
    if (openErrorsFor === id) {
      setOpenErrorsFor(null);
      return;
    }
    if (!accessToken) return;
    api
      .listImportErrors(accessToken, id)
      .then((errors) => {
        setHistoryErrors(errors);
        setOpenErrorsFor(id);
      })
      .catch(() => undefined);
  }

  async function handleExport(e: FormEvent) {
    e.preventDefault();
    if (!accessToken || !exportType) return;
    setExportError(null);
    setIsExporting(true);
    try {
      const created = await api.createExport(accessToken, { type: exportType, format: exportFormat });
      saveFile(await api.downloadExport(accessToken, created.id));
    } catch (err) {
      setExportError(errorMessage(err, "Не удалось сформировать файл"));
    } finally {
      setIsExporting(false);
      loadExports();
    }
  }

  function downloadAgain(id: string) {
    if (!accessToken) return;
    setExportError(null);
    api
      .downloadExport(accessToken, id)
      .then(saveFile)
      .catch((err) => setExportError(errorMessage(err, "Не удалось скачать файл")));
  }

  if (isLoading || !user) {
    return (
      <main style={{ padding: 32 }}>
        <p>Загрузка...</p>
      </main>
    );
  }

  const selectedImportType = importTypes.find((t) => t.type === importType);
  const typeLabel = (type: string) => importTypes.find((t) => t.type === type)?.label ?? type;
  const exportLabel = (type: string) => exportTypes.find((t) => t.type === type)?.label ?? type;

  return (
    <main>
      <AppHeader title="Настройки" hint="1. Скачайте шаблон. 2. Заполните его. 3. Загрузите файл — система покажет ошибки до сохранения." />

      <section style={sectionStyle}>
        <h2 style={{ fontSize: 18, marginBottom: 12 }}>Импорт из Excel или CSV</h2>

        {importTypes.length === 0 ? (
          <p style={{ fontSize: 14, opacity: 0.8 }}>С вашими правами импорт недоступен.</p>
        ) : (
          <>
            <div style={stepStyle}>
              <p style={stepTitleStyle}>1. Что загружаем</p>
              <label style={{ ...labelStyle, maxWidth: 320 }}>
                Тип данных
                <select
                  value={importType}
                  onChange={(e) => {
                    setImportType(e.target.value);
                    resetImportForm();
                    setImportError(null);
                    setImportDone(null);
                  }}
                  style={inputStyle}
                >
                  {importTypes.map((t) => (
                    <option key={t.type} value={t.type}>
                      {t.label}
                    </option>
                  ))}
                </select>
              </label>
              <p style={{ fontSize: 12, opacity: 0.65, marginTop: 8 }}>
                При первой загрузке соблюдайте порядок: клиенты → юрлица → торговые точки → товары → остатки → задолженность, лимиты,
                бонусы. Юрлицо нельзя загрузить раньше его клиента.
              </p>
            </div>

            <div style={stepStyle}>
              <p style={stepTitleStyle}>2. Скачайте шаблон и заполните его</p>
              <div style={{ display: "flex", gap: 8, marginBottom: 12 }}>
                <button type="button" onClick={() => downloadTemplate("xlsx")} style={secondaryButtonStyle}>
                  Шаблон Excel (.xlsx)
                </button>
                <button type="button" onClick={() => downloadTemplate("csv")} style={secondaryButtonStyle}>
                  Шаблон CSV
                </button>
              </div>
              {selectedImportType && (
                <table style={tableStyle}>
                  <thead>
                    <tr style={headRowStyle}>
                      <th style={cellStyle}>Колонка</th>
                      <th style={cellStyle}>Обязательная</th>
                      <th style={cellStyle}>Что писать</th>
                      <th style={cellStyle}>Пример</th>
                    </tr>
                  </thead>
                  <tbody>
                    {selectedImportType.columns.map((c) => (
                      <tr key={c.header} style={bodyRowStyle}>
                        <td style={cellStyle}>{c.header}</td>
                        <td style={cellStyle}>{c.required ? "да" : "—"}</td>
                        <td style={{ ...cellStyle, opacity: 0.8 }}>{c.hint}</td>
                        <td style={{ ...cellStyle, opacity: 0.8 }}>{c.example}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            <form onSubmit={handleCheck} style={stepStyle}>
              <p style={stepTitleStyle}>3. Загрузите заполненный файл</p>
              <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
                <input
                  key={fileInputKey}
                  type="file"
                  accept=".xlsx,.csv"
                  onChange={(e) => {
                    setFile(e.target.files?.[0] ?? null);
                    setChecked(null);
                  }}
                  style={{ fontSize: 14 }}
                />
                <button type="submit" disabled={!file || isChecking} style={{ ...primaryButtonStyle, opacity: !file || isChecking ? 0.6 : 1 }}>
                  {isChecking ? "Проверяем..." : "Проверить файл"}
                </button>
              </div>
              <p style={{ fontSize: 12, opacity: 0.65, marginTop: 8 }}>
                На этом шаге в CRM ничего не записывается — сначала вы увидите, что будет загружено и какие строки с ошибками.
                {limits && ` В одном файле — до ${limits.maxRows.toLocaleString("ru-RU")} строк и ${limits.maxFileMb} МБ.`}
              </p>
            </form>

            {importError && <p style={{ color: "var(--danger)", marginBottom: 12 }}>{importError}</p>}
            {importDone && <p style={{ color: "var(--success)", marginBottom: 12 }}>{importDone}</p>}

            {checked && (
              <div style={stepStyle}>
                <p style={stepTitleStyle}>4. Результат проверки</p>
                <p style={{ fontSize: 14, marginBottom: 12 }}>
                  Строк в файле: <strong>{checked.import.totalRows}</strong> · готовы к загрузке: <strong>{checked.validCount}</strong> · с
                  ошибками: <strong style={{ color: checked.errors.length > 0 ? "var(--danger)" : "inherit" }}>{checked.import.errorCount}</strong>
                </p>

                {checked.errors.length > 0 && (
                  <div style={{ marginBottom: 16, overflowX: "auto" }}>
                    <p style={{ fontSize: 13, fontWeight: 600, marginBottom: 6 }}>
                      Строки с ошибками (не будут загружены)
                      {checked.import.errorCount > checked.errors.length &&
                        ` — показаны первые ${checked.errors.length}, полный список будет в истории импортов`}
                    </p>
                    <ErrorsTable errors={checked.errors} />
                  </div>
                )}

                {checked.preview.rows.length > 0 && (
                  <div style={{ marginBottom: 16, overflowX: "auto" }}>
                    <p style={{ fontSize: 13, fontWeight: 600, marginBottom: 6 }}>
                      Будет загружено{checked.validCount > checked.preview.rows.length ? ` (первые ${checked.preview.rows.length} строк)` : ""}
                    </p>
                    <table style={tableStyle}>
                      <thead>
                        <tr style={headRowStyle}>
                          <th style={cellStyle}>Строка</th>
                          {checked.preview.headers.map((h) => (
                            <th key={h} style={cellStyle}>
                              {h}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {checked.preview.rows.map((row) => (
                          <tr key={row.rowNumber} style={bodyRowStyle}>
                            <td style={cellStyle}>{row.rowNumber}</td>
                            {checked.preview.headers.map((h) => (
                              <td key={h} style={cellStyle}>
                                {row.cells[h]}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {checked.validCount > 0 ? (
                  <>
                    <div style={{ display: "flex", gap: 8 }}>
                      <button onClick={handleConfirm} disabled={isConfirming} style={primaryButtonStyle}>
                        {isConfirming ? "Загружаем..." : `Загрузить в CRM строк: ${checked.validCount}`}
                      </button>
                      <button onClick={handleCancel} disabled={isConfirming} style={secondaryButtonStyle}>
                        Отменить
                      </button>
                    </div>
                    {isConfirming && progress !== null && (
                      <div style={{ marginTop: 12 }}>
                        <div style={{ height: 6, borderRadius: 3, background: "var(--border-strong)" }}>
                          <div
                            style={{
                              width: `${Math.min((progress / checked.validCount) * 100, 100)}%`,
                              height: "100%",
                              borderRadius: 3,
                              background: "var(--accent)",
                              transition: "width 0.4s",
                            }}
                          />
                        </div>
                        <p style={{ fontSize: 13, opacity: 0.8, marginTop: 6 }}>
                          Обработано {progress.toLocaleString("ru-RU")} из {checked.validCount.toLocaleString("ru-RU")}. Большой файл
                          загружается несколько минут. Страницу можно закрыть — загрузка продолжится, результат появится в истории
                          импортов.
                        </p>
                      </div>
                    )}
                  </>
                ) : (
                  <p style={{ fontSize: 14 }}>Загружать нечего — исправьте ошибки в файле и проверьте его ещё раз.</p>
                )}
              </div>
            )}
          </>
        )}

        <h3 style={{ fontSize: 16, margin: "24px 0 8px" }}>История импортов</h3>
        <div style={{ overflowX: "auto" }}>
          <table style={tableStyle}>
            <thead>
              <tr style={headRowStyle}>
                <th style={cellStyle}>Дата</th>
                <th style={cellStyle}>Тип</th>
                <th style={cellStyle}>Файл</th>
                <th style={cellStyle}>Пользователь</th>
                <th style={cellStyle}>Строк</th>
                <th style={cellStyle}>Загружено</th>
                <th style={cellStyle}>Ошибок</th>
                <th style={cellStyle}>Статус</th>
              </tr>
            </thead>
            <tbody>
              {history.map((item) => (
                <ImportHistoryRow
                  key={item.id}
                  item={item}
                  typeLabel={typeLabel(item.type)}
                  isOpen={openErrorsFor === item.id}
                  errors={openErrorsFor === item.id ? historyErrors : []}
                  onToggle={() => toggleHistoryErrors(item.id)}
                />
              ))}
              {history.length === 0 && (
                <tr>
                  <td style={cellStyle} colSpan={8}>
                    Импортов пока не было
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section style={sectionStyle}>
        <h2 style={{ fontSize: 18, marginBottom: 12 }}>Экспорт</h2>

        {exportTypes.length === 0 ? (
          <p style={{ fontSize: 14, opacity: 0.8 }}>С вашими правами экспорт недоступен.</p>
        ) : (
          <form onSubmit={handleExport} style={{ ...stepStyle, display: "flex", gap: 8, alignItems: "flex-end", flexWrap: "wrap" }}>
            <label style={labelStyle}>
              Что выгружаем
              <select value={exportType} onChange={(e) => setExportType(e.target.value)} style={inputStyle}>
                {exportTypes.map((t) => (
                  <option key={t.type} value={t.type}>
                    {t.label}
                  </option>
                ))}
              </select>
            </label>
            <label style={labelStyle}>
              Формат
              <select value={exportFormat} onChange={(e) => setExportFormat(e.target.value as FileFormat)} style={inputStyle}>
                <option value="xlsx">Excel (.xlsx)</option>
                <option value="csv">CSV</option>
              </select>
            </label>
            <button type="submit" disabled={isExporting} style={primaryButtonStyle}>
              {isExporting ? "Формируем файл..." : "Выгрузить"}
            </button>
            <p style={{ fontSize: 12, opacity: 0.65, width: "100%" }}>
              В файл попадут только те данные, которые вы видите в CRM по своим правам. Выгрузку с учётом фильтров можно сделать кнопкой
              «Экспорт в Excel» на экранах «Клиенты», «Заказы» и «Задолженность».
            </p>
          </form>
        )}

        {exportError && <p style={{ color: "var(--danger)", marginBottom: 12 }}>{exportError}</p>}

        {exports.length > 0 && (
          <>
            <h3 style={{ fontSize: 16, margin: "24px 0 8px" }}>Мои последние выгрузки</h3>
            <table style={tableStyle}>
              <thead>
                <tr style={headRowStyle}>
                  <th style={cellStyle}>Дата</th>
                  <th style={cellStyle}>Что</th>
                  <th style={cellStyle}>Файл</th>
                  <th style={cellStyle}>Строк</th>
                  <th style={cellStyle} />
                </tr>
              </thead>
              <tbody>
                {exports.map((item) => (
                  <tr key={item.id} style={bodyRowStyle}>
                    <td style={cellStyle}>{formatDateTime(item.createdAt)}</td>
                    <td style={cellStyle}>{exportLabel(item.type)}</td>
                    <td style={cellStyle}>{item.fileName}</td>
                    <td style={cellStyle}>{item.rowCount}</td>
                    <td style={cellStyle}>
                      {item.status === "COMPLETED" ? (
                        <button onClick={() => downloadAgain(item.id)} style={secondaryButtonStyle}>
                          Скачать
                        </button>
                      ) : (
                        <span style={{ color: "var(--danger)" }}>{item.error ?? "Не сформирован"}</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </section>
    </main>
  );
}

function ImportHistoryRow({
  item,
  typeLabel,
  isOpen,
  errors,
  onToggle,
}: {
  item: ImportRecord;
  typeLabel: string;
  isOpen: boolean;
  errors: ImportErrorRecord[];
  onToggle: () => void;
}) {
  return (
    <>
      <tr style={bodyRowStyle}>
        <td style={cellStyle}>{formatDateTime(item.createdAt)}</td>
        <td style={cellStyle}>{typeLabel}</td>
        <td style={{ ...cellStyle, overflowWrap: "anywhere" }}>{item.fileName}</td>
        <td style={cellStyle}>{item.createdBy.fullName}</td>
        <td style={cellStyle}>{item.totalRows}</td>
        <td style={cellStyle}>{item.successCount}</td>
        <td style={cellStyle}>
          {item.errorCount > 0 ? (
            <button onClick={onToggle} style={compactButtonStyle}>
              {item.errorCount} {isOpen ? "▲" : "▼"}
            </button>
          ) : (
            0
          )}
        </td>
        <td style={cellStyle}>{IMPORT_STATUS_LABELS[item.status]}</td>
      </tr>
      {isOpen && (
        <tr>
          <td colSpan={8} style={{ padding: "8px 8px 16px 24px", background: "var(--surface-2)" }}>
            <ErrorsTable errors={errors} />
          </td>
        </tr>
      )}
    </>
  );
}
