/** Технические ключи операций журнала → короткие подписи для UI. */

export const OPERATION_OPTIONS = [
  "campaign.create",
  "campaign.update",
  "campaign.enable",
  "campaign.disable",
  "stream.create",
  "stream.update",
  "stream.delete",
  "stream.enable",
  "stream.disable",
  "stream.reorder",
  "stream.offers.update",
  "bulk.campaign.create",
  "bulk.campaign.clone",
  "bulk.campaign.enable",
  "bulk.campaign.disable",
  "bulk.campaign.align",
  "bulk.stream.update",
  "bulk.offer.replace",
  "bulk.domain.swap",
  "template.create",
  "template.delete",
  "health.notify",
] as const;

export type OperationKey = (typeof OPERATION_OPTIONS)[number];

/** Короткие формулировки в стиле вкладок «Операции», не канцелярит. */
const OPERATION_LABELS: Record<OperationKey, string> = {
  "campaign.create": "Создать кампанию",
  "campaign.update": "Обновить кампанию",
  "campaign.enable": "Включить кампанию",
  "campaign.disable": "Отключить кампанию",
  "stream.create": "Создать поток",
  "stream.update": "Обновить поток",
  "stream.delete": "Удалить поток",
  "stream.enable": "Включить поток",
  "stream.disable": "Отключить поток",
  "stream.reorder": "Порядок потоков",
  "stream.offers.update": "Офферы потока",
  "bulk.campaign.create": "Массовое создание",
  "bulk.campaign.clone": "Клонировать по GEO",
  "bulk.campaign.enable": "Массово включить",
  "bulk.campaign.disable": "Массово отключить",
  "bulk.campaign.align": "Выровнять кампании",
  "bulk.stream.update": "Фильтры и URL",
  "bulk.offer.replace": "Замена оффера",
  "bulk.domain.swap": "Смена домена",
  "template.create": "Создать шаблон",
  "template.delete": "Удалить шаблон",
  "health.notify": "Health-уведомление",
};

/** Человекочитаемая подпись операции; неизвестный ключ отдаём как есть. */
export function operationLabel(operation?: string | null): string {
  const key = operation?.trim();
  if (!key) return "—";
  return OPERATION_LABELS[key as OperationKey] ?? key;
}
