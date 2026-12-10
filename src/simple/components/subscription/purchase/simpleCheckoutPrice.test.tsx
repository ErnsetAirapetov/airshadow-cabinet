// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Tariff } from '@/types';
import { PlatformProvider } from '@/platform/PlatformProvider';

/**
 * Поведение копии формы покупки простого режима (задача #81, доработка после
 * ревью #1): идемпотентность покупки, адресаты recurring-кнопок и точные цены
 * суточного/произвольного срока.
 *
 * Компонент рендерится по-настоящему (jsdom + RTL пришли в репу с апстримом
 * v1.81+; приём — как в `tariffDeviceCheckout.test.tsx`), api-слой mocked:
 * assertion'ы читают фактические аргументы вызовов, а не пересказ кода.
 *
 * Что сторожится:
 *  1. непосуточная покупка уходит с `checkout_id` — UUIDv4 (upstream v1.82);
 *  2. повтор ПОСЛЕ потери ответа (транспорт/5xx) — с тем же ключом, другая
 *     покупка (другой срок) — с новым; 4xx ключ не запоминает;
 *  3. суточная покупка ключа не несёт — ровно как upstream-ветка без превью;
 *  4. `purchaseWithSbpRecurring`/`purchaseWithLavaRecurring` получают второй
 *     аргумент `subscriptionId` (upstream-контракт адресата продления);
 *  5. цена суточного тарифа и строка «N дней × …» считаются общими функциями
 *     `dailyPriceQuote`/`customDaysPrice` (9fa8bece, a80828e3), а не старым
 *     `days × price_per_day_kopeks`;
 *  6. для тарифов БЕЗ поддержки выбора устройств (`purchase_device_selection_
 *     supported`) форма не дёргает `previewTariffPurchase` вовсе: прежние
 *     цена и checkout (#81) сохраняются, шестым аргументом покупки уходит
 *     `undefined` — devices-котир (#83) включается только поддерживаемым
 *     тарифам.
 */

const api = vi.hoisted(() => ({
  purchaseTariff: vi.fn(),
  purchaseWithSbpRecurring: vi.fn(),
  purchaseWithLavaRecurring: vi.fn(),
  previewTariffPurchase: vi.fn(),
}));
vi.mock('@/api/subscription', () => ({ subscriptionApi: api }));

const promo = vi.hoisted(() => ({
  applyPromoDiscount: vi.fn(
    (
      price: number,
      original?: number | null,
    ): {
      price: number;
      original: number | undefined;
      percent: number | null;
      isPromoGroup: boolean;
    } => ({ price, original: original ?? undefined, percent: null, isPromoGroup: false }),
  ),
}));
vi.mock('@/hooks/usePromoDiscount', () => ({ usePromoDiscount: () => promo }));
vi.mock('@/hooks/useCurrency', () => ({
  useCurrency: () => ({ formatAmount: (n: number) => String(n), currencySymbol: '₽' }),
}));
vi.mock('@/hooks/useTheme', () => ({ useTheme: () => ({ isDark: true }) }));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values && Object.keys(values).length > 0 ? `${key}:${JSON.stringify(values)}` : key,
    i18n: { language: 'ru', changeLanguage: () => Promise.resolve() },
  }),
  Trans: ({ children }: { children?: unknown }) => children ?? null,
  initReactI18next: { type: '3rdParty', init: () => {} },
}));

import { TariffPurchaseForm } from './TariffPurchaseForm';

const UUIDV4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const period = (days: number, priceKopeks: number, isHighlighted?: boolean) => ({
  days,
  label: `${days} дней`,
  months: Math.round(days / 30),
  price_kopeks: priceKopeks,
  is_highlighted: isHighlighted,
});

const baseTariff = (overrides: Record<string, unknown> = {}): Tariff =>
  ({
    id: 1,
    name: 'Тариф',
    is_daily: false,
    daily_price_kopeks: 0,
    custom_days_enabled: false,
    custom_traffic_enabled: false,
    price_per_day_kopeks: 0,
    device_limit: 1,
    extra_devices_count: 0,
    traffic_limit_gb: 100,
    traffic_limit_label: '100 ГБ',
    periods: [period(30, 30000), period(90, 81000)],
    ...overrides,
  }) as unknown as Tariff;

function show(
  tariff: Tariff,
  props: { subscriptionId?: number; sbp?: boolean; lava?: boolean } = {},
) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <PlatformProvider>
        <MemoryRouter>
          <TariffPurchaseForm
            tariff={tariff}
            subscriptionId={props.subscriptionId}
            balanceKopeks={10_000_000}
            sbpPurchaseEnabled={props.sbp ?? false}
            lavaPurchaseEnabled={props.lava ?? false}
            onBack={() => {}}
          />
        </MemoryRouter>
      </PlatformProvider>
    </QueryClientProvider>,
  );
}

const transportError = Object.assign(new Error('Network Error'), { isAxiosError: true });
const statusError = (status: number) =>
  Object.assign(new Error(`HTTP ${status}`), { isAxiosError: true, response: { status } });

async function clickPurchase() {
  fireEvent.click(screen.getByText('subscription.purchase'));
}

function displayedTotal() {
  return screen.getByText('subscription.total').parentElement?.textContent;
}

beforeEach(() => {
  HTMLElement.prototype.scrollIntoView = vi.fn();
  promo.applyPromoDiscount.mockReset();
  promo.applyPromoDiscount.mockImplementation((price: number, original?: number | null) => ({
    price,
    original: original ?? undefined,
    percent: null,
    isPromoGroup: false,
  }));
  api.purchaseTariff.mockResolvedValue({ success: true });
  api.purchaseWithSbpRecurring.mockResolvedValue({
    status: 'ok',
    redirect_url: null,
    subscription_id: 7,
  });
  api.purchaseWithLavaRecurring.mockResolvedValue({
    status: 'ok',
    redirect_url: null,
    subscription_id: 7,
  });
  api.previewTariffPurchase.mockResolvedValue({});
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('идемпотентность покупки (upstream v1.82, без #83-котировки)', () => {
  it('непосуточная покупка уходит с UUIDv4 checkout_id, адресат — subscriptionId', async () => {
    show(baseTariff(), { subscriptionId: 7 });
    await clickPurchase();
    await waitFor(() => expect(api.purchaseTariff).toHaveBeenCalledTimes(1));
    const args = api.purchaseTariff.mock.calls[0];
    expect(args.slice(0, 4)).toEqual([1, 30, undefined, 7]);
    expect(String(args[4])).toMatch(UUIDV4);
    // devices-котир (#83) у тарифа без выбора устройств — undefined шестым
    // аргументом (вызов upstream-формы), preview не дёргается.
    expect(args.length).toBe(6);
    expect(args[5]).toBeUndefined();
    expect(api.previewTariffPurchase).not.toHaveBeenCalled();
  });

  it('повтор после потери ответа — тот же checkout_id', async () => {
    api.purchaseTariff.mockRejectedValueOnce(transportError);
    show(baseTariff(), { subscriptionId: 7 });
    await clickPurchase();
    await waitFor(() => expect(api.purchaseTariff).toHaveBeenCalledTimes(1));
    const firstId = api.purchaseTariff.mock.calls[0][4];
    await clickPurchase();
    await waitFor(() => expect(api.purchaseTariff).toHaveBeenCalledTimes(2));
    expect(api.purchaseTariff.mock.calls[1][4]).toBe(firstId);
  });

  it('5xx — ключ тоже сохраняется, транспортный повтор легален', async () => {
    api.purchaseTariff.mockRejectedValueOnce(statusError(503));
    show(baseTariff(), { subscriptionId: undefined });
    await clickPurchase();
    await waitFor(() => expect(api.purchaseTariff).toHaveBeenCalledTimes(1));
    const firstId = api.purchaseTariff.mock.calls[0][4];
    await clickPurchase();
    await waitFor(() => expect(api.purchaseTariff).toHaveBeenCalledTimes(2));
    expect(api.purchaseTariff.mock.calls[1][4]).toBe(firstId);
  });

  it('4xx — та же покупка сохраняет идентичность ключа (upstream: «a retry keeps its identity»)', async () => {
    api.purchaseTariff.mockRejectedValueOnce(statusError(400));
    show(baseTariff(), { subscriptionId: undefined });
    await clickPurchase();
    await waitFor(() => expect(api.purchaseTariff).toHaveBeenCalledTimes(1));
    const firstId = api.purchaseTariff.mock.calls[0][4];
    await clickPurchase();
    await waitFor(() => expect(api.purchaseTariff).toHaveBeenCalledTimes(2));
    expect(api.purchaseTariff.mock.calls[1][4]).toBe(firstId);
  });

  it('другая покупка (другой срок) — другой checkout_id', async () => {
    api.purchaseTariff.mockRejectedValueOnce(transportError);
    show(baseTariff(), { subscriptionId: undefined });
    await clickPurchase();
    await waitFor(() => expect(api.purchaseTariff).toHaveBeenCalledTimes(1));
    const firstId = api.purchaseTariff.mock.calls[0][4];
    const days90 = screen.getByText('subscription.days:{"count":90}').closest('button');
    fireEvent.click(days90 as HTMLElement);
    await clickPurchase();
    await waitFor(() => expect(api.purchaseTariff).toHaveBeenCalledTimes(2));
    expect(api.purchaseTariff.mock.calls[1][0]).toBe(1);
    expect(api.purchaseTariff.mock.calls[1][1]).toBe(90);
    expect(api.purchaseTariff.mock.calls[1][4]).not.toBe(firstId);
  });

  it('суточная покупка ключа не несёт — как upstream-ветка без превью', async () => {
    show(baseTariff({ is_daily: true, daily_price_kopeks: 1000 }), { subscriptionId: 7 });
    fireEvent.click(screen.getByText(/^subscription.dailyPurchase.activate/));
    await waitFor(() => expect(api.purchaseTariff).toHaveBeenCalledTimes(1));
    const args = api.purchaseTariff.mock.calls[0];
    expect(args.slice(0, 4)).toEqual([1, 1, undefined, 7]);
    expect(args.length).toBe(4);
  });
});

describe('адресаты регулярных кнопок (upstream-контракт)', () => {
  it('СБП и Lava передают известный subscriptionId вторым аргументом', async () => {
    show(baseTariff(), { subscriptionId: 7, sbp: true, lava: true });
    fireEvent.click(screen.getByText('subscription.sbpRecurring.purchaseButton'));
    await waitFor(() => expect(api.purchaseWithSbpRecurring).toHaveBeenCalledTimes(1));
    expect(api.purchaseWithSbpRecurring.mock.calls[0]).toEqual([1, 7]);
    fireEvent.click(screen.getByText('subscription.lavaRecurring.purchaseButton'));
    await waitFor(() => expect(api.purchaseWithLavaRecurring).toHaveBeenCalledTimes(1));
    expect(api.purchaseWithLavaRecurring.mock.calls[0]).toEqual([1, 7]);
  });
});

describe('точные цены срока (9fa8bece + a80828e3)', () => {
  it('суточная цена и скидка идут из dailyPriceQuote, а не из сырого daily_price_kopeks', async () => {
    promo.applyPromoDiscount.mockImplementation((price: number, original?: number | null) => ({
      price: Math.floor(price / 2),
      original: original ?? undefined,
      percent: original ? 50 : null,
      isPromoGroup: true,
    }));
    show(
      baseTariff({
        is_daily: true,
        daily_price_kopeks: 100_000,
        original_daily_price_kopeks: 200_000,
      }),
    );
    // крупная цифра — цена после промо (500 ₽), не сырая 1000 ₽
    expect(screen.getAllByText('500 ₽').length).toBeGreaterThan(0);
    // строка старой цены из котировки (2000 ₽) — почин 9fa8bece «одна функция
    // на карточку и экран активации»
    expect(screen.getAllByText('2000 ₽').length).toBeGreaterThan(0);
    // activate подписан ценой из котировки
    expect(screen.getByText(/^subscription.dailyPurchase.activate/).textContent).toContain('500');
  });

  it('произвольный срок считается customDaysPrice (точная серверная сетка), а не days × price_per_day', async () => {
    const tariff = baseTariff({
      custom_days_enabled: true,
      price_per_day_kopeks: 1000, // старая формула дала бы 45 × 1000 = 45 000
      custom_days_pricing: {
        price_per_day_kopeks: 900,
        period_prices: { '45': 300000 },
        discounts_by_days: { '45': { period: 10, devices: 0 } },
        default_device_discount_percent: 0,
        device_price_kopeks: 0,
      },
      min_days: 1,
      max_days: 365,
    });
    show(tariff, { subscriptionId: undefined });
    fireEvent.click(
      screen.getByRole('switch', { name: 'subscription.customDays.title' }) as HTMLElement,
    );
    fireEvent.change(screen.getByRole('spinbutton'), { target: { value: '45' } });
    // customDaysPrice(tariff, 45): база 300 000, скидка срока 10 % → 270 000
    expect(screen.getAllByText('2700 ₽').length).toBeGreaterThan(0);
    // старая формула (days × price_per_day_kopeks) не оставила следа: 45 000 нет
    expect(screen.queryByText('450 ₽')).toBeNull();
    // покупка уходит с 45 днями
    await clickPurchase();
    await waitFor(() => expect(api.purchaseTariff).toHaveBeenCalled());
    expect(api.purchaseTariff.mock.calls[0][1]).toBe(45);
  });

  it('положительная серверная цена открывает произвольный срок при нулевом fallback и без фиксированных сроков', async () => {
    show(
      baseTariff({
        periods: [],
        custom_days_enabled: true,
        price_per_day_kopeks: 0,
        custom_days_pricing: {
          price_per_day_kopeks: 900,
          period_prices: { '45': 300000 },
          discounts_by_days: { '45': { period: 10, devices: 0 } },
          default_device_discount_percent: 0,
          device_price_kopeks: 0,
        },
      }),
      { subscriptionId: 7 },
    );
    expect(screen.queryByText('subscription.noPeriodsAvailable')).toBeNull();
    fireEvent.click(screen.getByRole('switch', { name: 'subscription.customDays.title' }));
    fireEvent.change(screen.getByRole('spinbutton'), { target: { value: '45' } });
    expect(screen.getByText('9 ₽subscription.customDays.perDay')).toBeTruthy();
    expect(displayedTotal()).toContain('2700\u00a0₽');

    await clickPurchase();
    await waitFor(() => expect(api.purchaseTariff).toHaveBeenCalledTimes(1));
    expect(api.purchaseTariff).toHaveBeenCalledWith(
      1,
      45,
      undefined,
      7,
      expect.stringMatching(UUIDV4),
      undefined,
    );
    expect(api.previewTariffPurchase).not.toHaveBeenCalled();
  });
});

describe('предвыбор срока при покупке', () => {
  it.each([
    [true, 90, 810],
    [undefined, 30, 300],
  ])(
    'is_highlighted=%s у второго срока: итог и запрос за %i дней',
    async (highlighted, days, price) => {
      show(baseTariff({ periods: [period(30, 30000), period(90, 81000, highlighted)] }));
      expect(displayedTotal()).toContain(`${price}\u00a0₽`);

      await clickPurchase();
      await waitFor(() => expect(api.purchaseTariff).toHaveBeenCalledTimes(1));
      expect(api.purchaseTariff).toHaveBeenCalledWith(
        1,
        days,
        undefined,
        undefined,
        expect.stringMatching(UUIDV4),
        undefined,
      );
      expect(api.previewTariffPurchase).not.toHaveBeenCalled();
    },
  );
});
