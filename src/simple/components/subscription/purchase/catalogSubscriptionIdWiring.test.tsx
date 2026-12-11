// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Subscription, Tariff } from '@/types';

/**
 * Прокидка `subscriptionId` в витрину простого режима (задача #81, блокер
 * ревью #1: TariffCatalogSection терял адресата).
 *
 * Решение «что делает кнопка тарифа» живёт в `tariffAction()`, и в multi-режиме
 * ветка «сменить тариф» открывается ТОЛЬКО когда витрина знает, какая
 * подписка целевая (`subscriptionId === subscription.id`). Без пропса
 * активная платная подписка на multi-инсталляции получала обычную покупку
 * вместо листа смены тарифа. Здесь: рендер витрины с адресатом и без него
 * плюс разбор вызывающего компонента — оба берега одной связки.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { language: 'ru', changeLanguage: () => Promise.resolve() },
  }),
  Trans: ({ children }: { children?: unknown }) => children ?? null,
  initReactI18next: { type: '3rdParty', init: () => {} },
}));
vi.mock('@/hooks/useTheme', () => ({ useTheme: () => ({ isDark: true }) }));
vi.mock('@/hooks/useCurrency', () => ({
  useCurrency: () => ({ formatAmount: (n: number) => String(n), currencySymbol: '₽' }),
}));

import { TariffPickerGrid } from './TariffPickerGrid';

const tariff10 = {
  id: 10,
  name: 'Другой',
  periods: [{ days: 30, label: '30 дней', price_kopeks: 30000 }],
  traffic_limit_label: '100 ГБ',
  device_limit: 1,
} as unknown as Tariff;

const activeSub = {
  id: 5,
  tariff_id: 9,
  is_active: true,
  is_trial: false,
  is_daily: false,
} as unknown as Subscription;

function showGrid(withSubscriptionId: boolean) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <TariffPickerGrid
          tariffs={[tariff10]}
          subscription={activeSub}
          purchaseOptions={{} as never}
          isTariffsMode
          isMultiTariff
          {...(withSubscriptionId ? { subscriptionId: 5 } : {})}
          onSelectTariff={() => {}}
          onSwitchTariff={() => {}}
        />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
});

describe('витрина simple: активная платная подписка в multi', () => {
  it('со своим subscriptionId — кнопка «сменить тариф» (лист смены, не покупка)', () => {
    showGrid(true);
    screen.getByText('subscription.switchTariff.switch');
    expect(screen.queryByText('subscription.purchase')).toBeNull();
  });

  it('без subscriptionId — обычная покупка (деградация, которую чинит wiring)', () => {
    showGrid(false);
    screen.getByText('subscription.purchase');
    expect(screen.queryByText('subscription.switchTariff.switch')).toBeNull();
  });

  it('вызывающий компонент передаёт адресата витрине', () => {
    // Разбор текстом: правка одной строки в TariffCatalogSection краснит тест.
    const source = readFileSync(
      'src/simple/components/subscription/purchase/TariffCatalogSection.tsx',
      'utf8',
    );
    const at = source.indexOf('<TariffPickerGrid');
    expect(at).toBeGreaterThan(-1); // разбор удался: вызов на месте
    const call = source.slice(at, source.indexOf('/>', at));
    expect(call).toContain('subscriptionId={subscriptionId}');
  });
});
