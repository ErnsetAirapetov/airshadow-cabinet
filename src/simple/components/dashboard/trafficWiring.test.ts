import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * Сторож managed-проводки простого режима (задача #84).
 *
 * Чистые правила живут в `trafficView.ts` и покрыты поведением в
 * `trafficView.test.ts`; здесь — то, чего чистый модуль не видит: что
 * компоненты ПОЛЬЗУЮТСЯ общей `hasUnknownManagedTraffic` (а не своей копией —
 * второе правило разъехалось бы с апстримом молча), что ветка `unknown` в баре
 * стоит ДО `isUnlimited`, и что сводка вызвана на обоих трафиковых экранах.
 *
 * Компоненты дотягиваются до alias `@/` значение-импортами, тестом не
 * собираются (канон, «Тесты») — разбор ТЕКСТОМ с обязательной парой
 * «разбор удался».
 */

function read(path: string): string {
  return existsSync(path) ? readFileSync(path, 'utf8') : '';
}

/** Комментарии вырезаны — запрет не должен краснеть на прозе. */
function code(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1');
}

const BAR = code(read('src/simple/components/dashboard/TrafficProgressBar.tsx'));
const CARD = code(read('src/simple/components/dashboard/SubscriptionCardActive.tsx'));
const PAGE = code(read('src/simple/pages/Subscription.tsx'));
const DASHBOARD = code(read('src/simple/pages/Dashboard.tsx'));
const SUMMARY = code(read('src/simple/components/subscription/ManagedTrafficSummary.tsx'));
const UPSTREAM_PAGE = code(read('src/pages/Subscription.tsx'));

describe('разбор удался — иначе сторожи ниже сверяли бы пустоту', () => {
  it('все файлы прочитаны и опознаны', () => {
    expect(BAR).toContain('export default function TrafficProgressBar(');
    expect(CARD).toContain('export default function SubscriptionCardActive(');
    expect(PAGE).toContain('export function SimpleSubscription(');
    expect(DASHBOARD.length).toBeGreaterThan(3000);
    expect(SUMMARY).toContain('export default function ManagedTrafficSummary(');
    expect(UPSTREAM_PAGE.length).toBeGreaterThan(8000);
  });

  it('комментарии вырезаны, а код — нет', () => {
    const rawBar = read('src/simple/components/dashboard/TrafficProgressBar.tsx');
    expect(rawBar).toContain('⚠️ Ветка проверена ДО');
    expect(BAR).not.toContain('⚠️ Ветка проверена ДО');
    // Тело unknown-ветки — код, оно обязано остаться.
    expect(BAR).toContain("tSimple('dashboard.trafficUnknown')");
  });
});

describe('unknown managed (#84)', () => {
  it('бар рисует unknown-состояние раньше безлимита', () => {
    const unknownAt = BAR.indexOf('if (unknownTraffic)');
    const unlimitedAt = BAR.indexOf('if (isUnlimited)');

    expect(unknownAt).toBeGreaterThan(-1);
    expect(unlimitedAt).toBeGreaterThan(-1);
    expect(unknownAt).toBeLessThan(unlimitedAt);
  });

  it('признак считает общая функция апстрима, своей копии правила нет', () => {
    for (const source of [CARD, PAGE]) {
      expect(source).toContain("from '@/utils/trafficAccounting'");
      expect(source).toContain('hasUnknownManagedTraffic(subscription, trafficData)');
      // Местной формулы «unknown» (проверка остатка на число/знак в ветке
      // трафика) нет: она один раз в общей утилите.
      expect(source).not.toContain('Number.isFinite(remaining');
      // кроме единственного присваивания из общей функции:
      expect(source.match(/const unknownTraffic = hasUnknownManagedTraffic/g)?.length).toBe(1);
    }
    // Сам бар режим не трактует — только готовый флаг.
    expect(BAR).not.toContain('traffic_accounting_mode');
  });

  it('значение в строке трафика выбирает чистая resolveTrafficValueKind, прочерк — первой веткой', () => {
    for (const source of [CARD, PAGE]) {
      expect(source).toContain('resolveTrafficValueKind(');
      // `unknown` проверяется раньше `unlimited` — тот же порядок, что в баре.
      const unknown = source.indexOf("trafficValueKind === 'unknown'");
      const unlimited = source.indexOf("trafficValueKind === 'unlimited'");

      expect(unknown).toBeGreaterThan(-1);
      expect(unlimited).toBeGreaterThan(unknown);
    }
  });

  it('сводка managed стоит на обоих трафиковых экранах', () => {
    expect(CARD).toContain('<ManagedTrafficSummary subscription={subscription}');
    expect(PAGE).toContain('<ManagedTrafficSummary subscription={subscription}');
    // И не рисуется в legacy — тот же gate, что в апстримной копии.
    expect(SUMMARY).toContain('buildManagedTrafficRows(subscription, refreshed)');
    expect(SUMMARY).toContain('if (rows.length === 0) return null;');
  });

  it('ответ refreshTraffic доезжает до карточки managed-полями (Dashboard и Subscription)', () => {
    for (const source of [DASHBOARD, PAGE]) {
      // Разбор удался: мутация на месте и заполняет поле.
      expect(source).toContain('setTrafficData({');
      for (const field of [
        'traffic_accounting_mode: data.traffic_accounting_mode',
        'traffic_remaining_gb: data.traffic_remaining_gb',
        'base_traffic_remaining_gb: data.base_traffic_remaining_gb',
        'next_traffic_refresh_at: data.next_traffic_refresh_at',
      ]) {
        expect(source, `не перенесено: ${field}`).toContain(field);
      }
    }
    // Пара к вырезанию комментариев: в апстримном Dashboard те же четыре
    // переноса — мы наследуем, а не изобретаем.
    const upstreamDashboard = code(read('src/pages/Dashboard.tsx'));
    expect(upstreamDashboard).toContain('traffic_accounting_mode: data.traffic_accounting_mode');
  });
});

describe('пакеты трафика: remaining_gb по managed-контракту (#84)', () => {
  it('строка остатка печатается только в managed и только числовому значению', () => {
    // Порядок условий внутри gate — как в апстриме; сверка позициями, а не
    // многострочным литералом: форматирование не меняет отступов сам.
    const mode = PAGE.indexOf("subscription.traffic_accounting_mode === 'managed'");
    const isNumber = PAGE.indexOf("typeof purchase.remaining_gb === 'number'");
    const finite = PAGE.indexOf('Number.isFinite(purchase.remaining_gb)');
    const nonNegative = PAGE.indexOf('purchase.remaining_gb >= 0');
    const label = PAGE.indexOf("t('subscription.accounting.packageRemaining'");

    for (const [name, at] of [
      ['mode', mode],
      ['isNumber', isNumber],
      ['finite', finite],
      ['nonNegative', nonNegative],
      ['label', label],
    ] as const) {
      expect(`${name}: ${at}`).not.toBe(`${name}: -1`);
    }

    expect(isNumber).toBeGreaterThan(mode);
    expect(finite).toBeGreaterThan(isNumber);
    expect(nonNegative).toBeGreaterThan(finite);
    expect(label).toBeGreaterThan(nonNegative);
  });

  it('апстримный gate тот же — копия не отстала', () => {
    expect(UPSTREAM_PAGE).toContain("subscription.traffic_accounting_mode === 'managed' &&");
    expect(UPSTREAM_PAGE).toContain("typeof purchase.remaining_gb === 'number' &&");
    expect(UPSTREAM_PAGE).toContain('purchase.remaining_gb >= 0');
  });

  it('подпись срока пакета переехала на ключ апстримного контракта', () => {
    // v1.83: `subscription.accounting.packageExpires` вместо прежней
    // `trafficResetAt` — та же строка, что в апстримном пакете.
    expect(PAGE).toContain("t('subscription.accounting.packageExpires')");
    expect(UPSTREAM_PAGE).toContain("t('subscription.accounting.packageExpires')");
  });
});
