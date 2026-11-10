import type { OrderStatus } from "./api-client";
import type { BadgeTone } from "@/components/status-badge";

export const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  DRAFT: "Черновик",
  PENDING_APPROVAL: "На согласовании",
  CONFIRMED: "Подтверждён",
  READY_TO_SHIP: "Готов к отгрузке",
  PARTIALLY_SHIPPED: "Частично отгружен",
  CLOSED: "Закрыт",
  REJECTED: "Отклонён",
  CANCELLED: "Отменён",
};

export const ORDER_STATUS_TONES: Record<OrderStatus, BadgeTone> = {
  DRAFT: "neutral",
  PENDING_APPROVAL: "warning",
  CONFIRMED: "info",
  READY_TO_SHIP: "info",
  PARTIALLY_SHIPPED: "info",
  CLOSED: "success",
  REJECTED: "danger",
  CANCELLED: "neutral",
};
