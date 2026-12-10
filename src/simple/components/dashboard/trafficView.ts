import type { TrafficAccountingSummary } from '@/types';

/**
 * Чистая логика трафиковых веток простого режима (задача #84, v1.81–v1.83).
 *
 * ⚠️ Почему отдельный модуль, а не условие в разметке: страницы и карточки
 * дотягиваются до alias `@/` значение-импортами (`@/hooks`, `@/utils`) и тестом
 * не собираются (канон, «Тесты»), а развилка «не выдавать неизвестный managed
 * за безлимит» — именно то, что ломается молча при зелёной сборке.
 *
 * ⚠️ Признак «неизвестный managed» здесь НЕ считается: его считает общая
 * апстримная функция `hasUnknownManagedTraffic` из `@/utils/trafficAccounting`,
 * её вызывают компоненты и передают результат флагом. Вторую копию правила
 * заводить нельзя — она разъехалась бы с апстримом молча.
 *
 * Из `@/types` берётся ТОЛЬКО тип: `import type` стирается при трансформации,
 * поэтому alias `@/`, которого в vitest нет, модулю не нужен.
 */

/**
 * Что печатать в значении трафиковой строки карточки.
 *
 *   - `unknown` — managed-учёт без честного остатка: прочерк, ни «∞», ни
 *     «использовано / лимит». Бар при этом не рисуется (`unknownTraffic` в
 *     `TrafficProgressBar`), а строки остатка показывает `ManagedTrafficSummary`
 *     — та же схема, что в апстримных `SubscriptionCardActive` и
 *     `Subscription` (сторож — `trafficView.test.ts`);
 *   - `unlimited` — безлимит: только использованное;
 *   - `metered` — обычная ветка: «использовано / лимит».
 *
 * ⚠️ Порядок веток значим: `unknown` проверяется ПЕРВЫМ. У managed-подписки с
 * неизвестным остатком `is_unlimited` от бэкенда или `traffic_limit_gb === 0`
 * могут быть истинными — и без этого порядка неизвестный managed выдавался бы
 * за безлимит (главный критерий задачи).
 */
export function resolveTrafficValueKind(input: {
  unknownTraffic: boolean;
  isUnlimited: boolean;
}): 'unknown' | 'unlimited' | 'metered' {
  if (input.unknownTraffic) return 'unknown';
  if (input.isUnlimited) return 'unlimited';
  return 'metered';
}

/** Строка сводки managed-трафика: «всего осталось», «из них по тарифу», дата обновления. */
export interface ManagedTrafficRow {
  /** Ключ подписи в апстримном неймспейсе `subscription.accounting.*`. */
  key: 'available' | 'baseRemaining' | 'nextRefresh';
  /** Байт-независимое значение: ГБ для первых двух (или `null` — прочерк), ISO-дата для третьей. */
  value: number | string | null;
  prominent: boolean;
}

/**
 * Числовой остаток ГБ или `null`, если его нет.
 *
 * Копия признака `isBalance` из апстримного `ManagedTrafficSummary.tsx`:
 * конечное число `>= 0`. Отрицательный остаток — то же «данных нет», что и
 * `null` (канон #84: unknown managed не рисуется цифрой).
 */
function asBalance(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

/**
 * Строки сводки managed-трафика по тем же правилам, что апстримный
 * `ManagedTrafficSummary`:
 *
 *   1. «Всего осталось» — есть всегда у managed; при неизвестном остатке
 *      значение `null` (компонент печатает прочерк);
 *   2. «Из них по тарифу» — только если базовый остаток числовой;
 *   3. «Обновление трафика тарифа» — только если дата парсится.
 *
 * ⚠️ «Свежее перебивает кэш»: значение из `refreshed` (ответ кнопки
 * «Обновить») используется, когда оно НЕ `undefined`, иначе — из подписки.
 * Отличие `undefined` («поля нет в ответе») от `null` («поле есть, но пустое»)
 * значимо: `null` обязано перебивать снапшот подписки, иначе карточка
 * переживает ответ с потерей данных старым числом.
 *
 * Legacy-режим — пустой список: строки касаются только managed-учёта,
 * legacy-картинка (бар «использовано / лимит») остаётся прежней.
 */
export function buildManagedTrafficRows(
  subscription: TrafficAccountingSummary,
  refreshed?: TrafficAccountingSummary | null,
): ManagedTrafficRow[] {
  const latest = <K extends keyof TrafficAccountingSummary>(key: K): TrafficAccountingSummary[K] =>
    refreshed?.[key] !== undefined ? refreshed[key] : subscription[key];

  if (latest('traffic_accounting_mode') !== 'managed') return [];

  const rows: ManagedTrafficRow[] = [
    {
      key: 'available',
      value: asBalance(latest('traffic_remaining_gb')),
      prominent: true,
    },
  ];

  const base = asBalance(latest('base_traffic_remaining_gb'));
  if (base !== null) {
    rows.push({ key: 'baseRemaining', value: base, prominent: false });
  }

  const next = latest('next_traffic_refresh_at');
  if (next) {
    const nextDate = new Date(next);
    if (Number.isFinite(nextDate.getTime())) {
      rows.push({ key: 'nextRefresh', value: next, prominent: false });
    }
  }

  return rows;
}
