import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { PaymentMethod } from '@/types';
import { resolveEffectiveMinKopeks, resolvePaymentMethodHints } from './paymentMethodsState';

/**
 * Правила метаданных способов оплаты v1.81–v1.83 (#84): эффективный минимум
 * с учётом под-опции и подсказки-требования контакта.
 *
 * ⚠️ Чистый модуль, тест без alias-значений (канон, «Тесты»). Каждое правило —
 * копия апстримного, поэтому рядом стоит текстовый сторож: апстрим поменяет
 * оригинал молча, копия обязана покраснеть (образец — `dashboardState.test.ts`).
 */

function read(path: string): string {
  return existsSync(path) ? readFileSync(path, 'utf8') : '';
}

function method(overrides: Partial<PaymentMethod> = {}): PaymentMethod {
  return {
    id: 'platega',
    name: 'Платега',
    description: null,
    min_amount_kopeks: 10_000,
    max_amount_kopeks: 5_000_000,
    is_available: true,
    ...overrides,
  };
}

describe('resolveEffectiveMinKopeks — минимум метода и под-опции (#84)', () => {
  it('у опции нет своего минимума — работает минимум метода', () => {
    expect(resolveEffectiveMinKopeks(method(), null)).toBe(10_000);
    expect(
      resolveEffectiveMinKopeks(method({ options: [{ id: 'card', name: 'Карта' }] }), 'card'),
    ).toBe(10_000);
  });

  it('минимум опции выше — побеждает опция (CisPay, 4a15274c)', () => {
    const m = method({
      options: [
        { id: 'card', name: 'Карта', min_amount_kopeks: 30_000 },
        { id: 'sbp', name: 'СБП', min_amount_kopeks: 1_000 },
      ],
    });

    expect(resolveEffectiveMinKopeks(m, 'card')).toBe(30_000);
    // Ниже минимума метода опция его не опускает — `Math.max`, а не «взять опцию».
    expect(resolveEffectiveMinKopeks(m, 'sbp')).toBe(10_000);
  });

  it('несуществующая/невыбранная опция — минимум метода', () => {
    const m = method({ options: [{ id: 'card', name: 'Карта', min_amount_kopeks: 30_000 }] });

    expect(resolveEffectiveMinKopeks(m, 'ghost')).toBe(10_000);
    expect(resolveEffectiveMinKopeks(m, undefined)).toBe(10_000);
  });

  it('апстримное правило не разошлось с копией', () => {
    const upstream = read('src/pages/TopUpAmount.tsx');

    // Разбор удался.
    expect(upstream.length).toBeGreaterThan(8000);
    // Те же два составных литерала, из которых собрана копия.
    expect(upstream).toContain('const selectedOptionMinimum =');
    expect(upstream).toContain(
      '.find((option) => option.id === selectedOption)?.min_amount_kopeks ?? 0',
    );
    expect(upstream).toContain(
      'const minRubles = Math.max(method.min_amount_kopeks, selectedOptionMinimum) / 100;',
    );
  });
});

describe('resolvePaymentMethodHints — требования контакта v1.81–v1.83 (#84)', () => {
  it('antilopay — email', () => {
    expect(resolvePaymentMethodHints(method({ id: 'antilopay' }))).toEqual({
      requiresEmail: true,
      requiresSberpayPhone: false,
    });
  });

  it('payhot с опцией sberpay — телефон; без неё — нет', () => {
    expect(
      resolvePaymentMethodHints(
        method({ id: 'payhot', options: [{ id: 'sberpay', name: 'СберПей' }] }),
      ).requiresSberpayPhone,
    ).toBe(true);
    expect(
      resolvePaymentMethodHints(method({ id: 'payhot', options: [{ id: 'card', name: 'Карта' }] }))
        .requiresSberpayPhone,
    ).toBe(false);
    expect(resolvePaymentMethodHints(method({ id: 'payhot' })).requiresSberpayPhone).toBe(false);
  });

  it('чужие способы не получают подсказок', () => {
    expect(resolvePaymentMethodHints(method({ id: 'platega' }))).toEqual({
      requiresEmail: false,
      requiresSberpayPhone: false,
    });
    // `sberpay`-опция у не-payhot способа телефон не требует (правило парное).
    expect(
      resolvePaymentMethodHints(
        method({ id: 'cispay', options: [{ id: 'sberpay', name: 'СберПей' }] }),
      ).requiresSberpayPhone,
    ).toBe(false);
  });

  it('апстримные правила не разошлись с копиями', () => {
    const upstreamPage = read('src/pages/TopUpAmount.tsx');
    const upstreamPhone = read('src/components/PaymentPhoneInput.tsx');

    // Разбор удался.
    expect(upstreamPage.length).toBeGreaterThan(8000);
    expect(upstreamPhone.length).toBeGreaterThan(500);
    // Email: gating по `method.id === 'antilopay'` — тот же литерал.
    expect(upstreamPage).toContain("method.id === 'antilopay'");
    // Телефон: пара `payhot` + `sberpay` жива в апстримном `requiresPaymentPhone`.
    expect(upstreamPhone).toContain("method === 'payhot' && option === 'sberpay'");
    // И экран суммы по-прежнему спрашивает её у того же модуля.
    expect(upstreamPage).toContain('requiresPaymentPhone(method?.id, selectedOption)');
  });
});
