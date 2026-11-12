"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Search } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { api, type SearchResults } from "@/lib/api-client";
import { ORDER_STATUS_LABELS } from "@/lib/order-status";

/** Wait this long after the last keystroke before asking the server. */
const DEBOUNCE_MS = 250;
const MIN_LENGTH = 2;

/** The search box in the top bar: clients (by name or ИНН), orders and products. */
export function GlobalSearch() {
  const { accessToken } = useAuth();
  const router = useRouter();
  const boxRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // Ctrl+K (⌘K on a Mac) jumps to the search from anywhere
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        inputRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const [query, setQuery] = useState("");
  // kept with the query it answers, so a slow reply to an older query is never shown for a newer one
  const [found, setFound] = useState<{ query: string; results: SearchResults } | null>(null);
  const [isOpen, setIsOpen] = useState(false);

  const trimmed = query.trim();

  useEffect(() => {
    if (!accessToken || trimmed.length < MIN_LENGTH) return;
    const timer = setTimeout(() => {
      api
        .search(accessToken, trimmed)
        .then((results) => setFound({ query: trimmed, results }))
        .catch(() => undefined);
    }, DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [accessToken, trimmed]);

  // click anywhere else closes the list
  useEffect(() => {
    function onPointerDown(event: PointerEvent) {
      if (!boxRef.current?.contains(event.target as Node)) setIsOpen(false);
    }
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, []);

  function go(href: string) {
    setIsOpen(false);
    setQuery("");
    router.push(href);
  }

  const results = found?.query === trimmed ? found.results : null;
  const items = results
    ? [
        ...results.clients.map((c) => ({ group: "Клиенты", key: `c${c.id}`, label: c.name, note: c.region, href: `/clients/${c.id}` })),
        ...results.orders.map((o) => ({
          group: "Заказы",
          key: `o${o.id}`,
          label: `${o.orderNumber} · ${o.clientName}`,
          note: ORDER_STATUS_LABELS[o.status],
          href: `/orders/${o.id}`,
        })),
        ...results.products.map((p) => ({ group: "Товары", key: `p${p.id}`, label: p.name, note: p.sku, href: `/products/${p.id}` })),
      ]
    : [];

  return (
    <div className="app-search" ref={boxRef}>
      <Search size={17} aria-hidden />
      <input
        className="input"
        type="search"
        value={query}
        placeholder="Найти клиента, заказ или товар"
        ref={inputRef}
        aria-label="Поиск по клиентам, заказам и товарам"
        onChange={(e) => {
          setQuery(e.target.value);
          setIsOpen(true);
        }}
        onFocus={() => setIsOpen(true)}
        onKeyDown={(e) => {
          if (e.key === "Escape") setIsOpen(false);
          if (e.key === "Enter" && items[0]) go(items[0].href);
        }}
      />
      <kbd aria-hidden>Ctrl K</kbd>
      {isOpen && trimmed.length >= MIN_LENGTH && results && (
        <div className="app-search-results">
          {items.length === 0 && <p className="small" style={{ padding: "8px 10px" }}>Ничего не найдено</p>}
          {items.map((item, index) => (
            <div key={item.key}>
              {(index === 0 || items[index - 1].group !== item.group) && <p className="app-search-group">{item.group}</p>}
              <button type="button" className="app-search-item" onClick={() => go(item.href)}>
                <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{item.label}</span>
                <span className="small" style={{ flexShrink: 0 }}>{item.note}</span>
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
