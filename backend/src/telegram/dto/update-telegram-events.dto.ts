import { IsArray, IsIn } from 'class-validator';
import { TELEGRAM_EVENT_KEYS } from '../telegram-events.js';

export class UpdateTelegramEventsDto {
  /** Keys from GET /telegram/status → availableEvents. An empty list turns Telegram copies off. */
  @IsArray()
  @IsIn(TELEGRAM_EVENT_KEYS, { each: true })
  events: string[];
}
