import { describe, expect, it } from 'vitest';
import type { TrafficAccountingSummary } from '@/types';
import { buildManagedTrafficRows, resolveTrafficValueKind } from './trafficView';

/**
 * Чистая логика трафиковых веток простого режима (задача #84): развилка
 * «unknown managed — не безлимит» и строки сводки managed-трафика.
 *
 * Компоненты (`TrafficProgressBar`, `SubscriptionCardActive`, `Subscription`,
 * `ManagedTrafficSummary`) дотягиваются до alias `@/` значение-импортами и
 * тестом не собираются (канон, «Тесты»), поэтому правило живёт здесь, а
 * разметка только читает выдачу.
 *
 * ⚠️ Признак «unknown» считает НЕ этот модуль, а общая апстримная
 * `hasUnknownManagedTraffic` из `@/utils/trafficAccounting` — её поведение
 * покрывает апстримный `src/utils/trafficAccounting.test.ts`, здесь
 * проверяется, что простой режим ПОЛЬЗУЕТСЯ им корректно (тот же признак
 * вручную в тестах ниже = та же формула: режим `managed` и остаток не
 * «конечное число >= 0»).
 */

const sum = (over: Partial<TrafficAccountingSummary> = {}): TrafficAccountingSummary => ({
  traffic_accounting_mode: 'legacy',
  traffic_remaining_gb: null,
  base_traffic_remaining_gb: null,
  next_traffic_refresh_at: null,
  ...over,
});

/** Ручная копия признака неизвестного managed — ровно из `@/utils/trafficAccounting`. */
function unknownManaged(
  subscription: TrafficAccountingSummary,
  refreshed?: TrafficAccountingSummary | null,
) {
  const mode = refreshed?.traffic_accounting_mode ?? subscription.traffic_accounting_mode;
  const remaining =
    refreshed?.traffic_remaining_gb !== undefined
      ? refreshed.traffic_remaining_gb
      : subscription.traffic_remaining_gb;
  return (
    mode === 'managed' &&
    (typeof remaining !== 'number' || !Number.isFinite(remaining) || remaining < 0)
  );
}

describe('resolveTrafficValueKind — unknown managed не выдаётся за безлимит (#84)', () => {
  it('legacy с лимитом — обычная ветка «использовано / лимит»', () => {
    expect(resolveTrafficValueKind({ unknownTraffic: false, isUnlimited: false })).toBe('metered');
  });

  it('legacy безлимитный — ветка unlimited, как раньше', () => {
    expect(resolveTrafficValueKind({ unknownTraffic: false, isUnlimited: true })).toBe('unlimited');
  });

  it('unknown managed — прочерк, а не безлимит (#84, сердце задачи)', () => {
    // У managed-подписки с потерянным остатком `is_unlimited` может быть
    // истинным (`traffic_limit_gb === 0`); без приоритета `unknown` карточка
    // рисовала бы «∞» там, где данных нет.
    expect(resolveTrafficValueKind({ unknownTraffic: true, isUnlimited: true })).toBe('unknown');
  });

  it('unknown managed при лимите — тоже прочерк', () => {
    expect(resolveTrafficValueKind({ unknownTraffic: true, isUnlimited: false })).toBe('unknown');
  });
});

describe('buildManagedTrafficRows — строки сводки по контракту v1.83.0', () => {
  it('legacy — пустой список, карточки сводки нет (поведение не менялось)', () => {
    expect(buildManagedTrafficRows(sum())).toEqual([]);
    expect(buildManagedTrafficRows(sum(), sum({ traffic_accounting_mode: 'legacy' }))).toEqual([]);
  });

  it('managed с остатком — «Всего осталось» числом, без прочерка', () => {
    const rows = buildManagedTrafficRows(
      sum({ traffic_accounting_mode: 'managed', traffic_remaining_gb: 12.5 }),
    );

    expect(rows).toHaveLength(1);
    expect(rows[0]).toEqual({ key: 'available', value: 12.5, prominent: true });
  });

  it('managed без остатка (unknown) — доступное значение null, прочерк в разметке', () => {
    // Проверка «unknown» по общей формуле `hasUnknownManagedTraffic` здесь
    // истинна — и сводка при этом существует (режим managed), именно ей
    // карточка печатает прочерк вместо «∞».
    const subscription = sum({ traffic_accounting_mode: 'managed', traffic_remaining_gb: null });
    expect(unknownManaged(subscription)).toBe(true);

    const rows = buildManagedTrafficRows(subscription);
    expect(rows).toHaveLength(1);
    expect(rows[0].key).toBe('available');
    expect(rows[0].value).toBeNull();
  });

  it('отрицательный остаток managed — unknown, и в сводке прочерк', () => {
    const subscription = sum({ traffic_accounting_mode: 'managed', traffic_remaining_gb: -1 });
    expect(unknownManaged(subscription)).toBe(true);
    expect(buildManagedTrafficRows(subscription)[0].value).toBeNull();
  });

  it('базовый остаток и дата обновления — печатаются только настоящими значениями', () => {
    const rows = buildManagedTrafficRows(
      sum({
        traffic_accounting_mode: 'managed',
        traffic_remaining_gb: 30,
        base_traffic_remaining_gb: 10,
        next_traffic_refresh_at: '2026-12-20T00:00:00Z',
      }),
    );

    expect(rows.map((row) => row.key)).toEqual(['available', 'baseRemaining', 'nextRefresh']);
    expect(rows[1].value).toBe(10);
    expect(rows[2].value).toBe('2026-12-20T00:00:00Z');
  });

  it('базовый остаток null/отрицательный и непарсящаяся дата — строк нет', () => {
    const rows = buildManagedTrafficRows(
      sum({
        traffic_accounting_mode: 'managed',
        traffic_remaining_gb: 5,
        base_traffic_remaining_gb: -2,
        next_traffic_refresh_at: 'не дата',
      }),
    );

    expect(rows.map((row) => row.key)).toEqual(['available']);
  });

  it('refreshed перебивает подписку, а undefined — НЕ перебивает', () => {
    const subscription = sum({
      traffic_accounting_mode: 'managed',
      traffic_remaining_gb: 40,
      base_traffic_remaining_gb: 20,
    });
    // Свежий ответ с потерянными данными: `null` — это «поля есть, они пусты»,
    // он обязан перебить снапшот (прочерк).
    const lost = buildManagedTrafficRows(subscription, { traffic_remaining_gb: null });
    expect(lost[0].value).toBeNull();

    // `undefined` — поля нет в ответе, остаётся значение подписки.
    const absent = buildManagedTrafficRows(subscription, {});
    expect(absent[0].value).toBe(40);
    expect(absent[1].value).toBe(20);
  });

  it('режим из refreshed переключает сводку, как в апстримной формуле unknown', () => {
    const legacy = sum({ traffic_remaining_gb: 10 });
    // Подписка ещё помнит legacy, а refreshed принёс managed — сводка появляется.
    expect(
      buildManagedTrafficRows(legacy, {
        traffic_accounting_mode: 'managed',
        traffic_remaining_gb: 7,
      }),
    ).toEqual([{ key: 'available', value: 7, prominent: true }]);
  });
});

describe('три состояния из задачи: unknown / known / legacy', () => {
  const cases: Array<
    [string, TrafficAccountingSummary, 'unknown' | 'unlimited' | 'metered', boolean]
  > = [
    ['legacy с лимитом', sum(), 'metered', false],
    [
      'managed, остаток потерян',
      sum({ traffic_accounting_mode: 'managed', traffic_remaining_gb: null }),
      'unknown',
      true,
    ],
    [
      'managed, остаток есть',
      sum({ traffic_accounting_mode: 'managed', traffic_remaining_gb: 3 }),
      'metered',
      true,
    ],
  ];

  it.each(cases)('%s', (_name, subscription, expectedKind, expectSummary) => {
    const unknown = unknownManaged(subscription);
    const kind = resolveTrafficValueKind({ unknownTraffic: unknown, isUnlimited: false });

    expect(kind).toBe(expectedKind);
    expect(buildManagedTrafficRows(subscription).length > 0).toBe(expectSummary);
  });

  it('unknown managed с is_unlimited=true всё равно прочерк', () => {
    const subscription = sum({
      traffic_accounting_mode: 'managed',
      traffic_remaining_gb: undefined,
    });
    const unknown = unknownManaged(subscription);
    expect(unknown).toBe(true);
    expect(resolveTrafficValueKind({ unknownTraffic: unknown, isUnlimited: true })).toBe('unknown');
  });
});
