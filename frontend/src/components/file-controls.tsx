"use client";

import { useEffect, useRef, useState } from "react";
import { useAuth } from "@/lib/auth-context";
import { api, ApiError, saveFile } from "@/lib/api-client";
import { compactButtonStyle } from "@/lib/ui-styles";

const smallButtonStyle = compactButtonStyle;

/** A button that opens the file picker and hands the chosen file to `onUpload`. Shows the
 * server's own message when the file is refused (wrong type, too big). */
export function UploadButton({
  label,
  accept,
  onUpload,
}: {
  label: string;
  accept: string;
  onUpload: (file: File) => Promise<void>;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [isUploading, setIsUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleChange(file: File | undefined) {
    if (!file) return;
    setError(null);
    setIsUploading(true);
    try {
      await onUpload(file);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Не удалось загрузить файл");
    } finally {
      setIsUploading(false);
      if (inputRef.current) inputRef.current.value = ""; // so picking the same file again still fires
    }
  }

  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
      <input ref={inputRef} type="file" accept={accept} hidden onChange={(e) => handleChange(e.target.files?.[0])} />
      <button type="button" onClick={() => inputRef.current?.click()} disabled={isUploading} style={smallButtonStyle}>
        {isUploading ? "Загрузка..." : label}
      </button>
      {error && <span style={{ color: "var(--danger)", fontSize: 12 }}>{error}</span>}
    </span>
  );
}

/** Saves a stored file (`/files/<id>`) to the user's computer. A plain link can't be used: the
 * file is only served with the user's access token. */
export function DownloadFileButton({ url, label }: { url: string; label: string }) {
  const { accessToken } = useAuth();
  const [error, setError] = useState<string | null>(null);

  function handleClick() {
    if (!accessToken) return;
    setError(null);
    api
      .downloadFile(accessToken, url)
      .then(saveFile)
      .catch((err) => setError(err instanceof ApiError ? err.message : "Не удалось скачать файл"));
  }

  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
      <button type="button" onClick={handleClick} style={smallButtonStyle}>
        {label}
      </button>
      {error && <span style={{ color: "var(--danger)", fontSize: 12 }}>{error}</span>}
    </span>
  );
}

/** Shows a stored image. Same reason as above: `<img src>` can't send the access token, so the
 * bytes are fetched and shown from memory. */
export function StoredImage({ url, alt, size = 160 }: { url: string; alt: string; size?: number }) {
  const { accessToken } = useAuth();
  // Kept together with the url it was loaded for, so a stale picture is never shown for a new url.
  const [loaded, setLoaded] = useState<{ url: string; objectUrl: string } | null>(null);

  useEffect(() => {
    if (!accessToken) return;
    let cancelled = false;
    let objectUrl: string | null = null;
    api
      .downloadFile(accessToken, url)
      .then((file) => {
        if (cancelled) return;
        objectUrl = URL.createObjectURL(file.blob);
        setLoaded({ url, objectUrl });
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [accessToken, url]);

  const boxStyle = { width: size, height: size, borderRadius: 8, border: "1px solid var(--border-strong)" };
  if (loaded?.url !== url) return <div style={{ ...boxStyle, opacity: 0.4 }} aria-label="Загрузка изображения" />;
  // eslint-disable-next-line @next/next/no-img-element -- an in-memory blob URL; next/image has nothing to optimise
  return <img src={loaded.objectUrl} alt={alt} style={{ ...boxStyle, objectFit: "cover" }} />;
}
