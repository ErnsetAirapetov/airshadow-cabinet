// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Tariff } from '@/types';
import { PlatformProvider } from '@/platform/PlatformProvider';

/**
 * Поведение котировки устройств в копии формы покупки (задача #83).
 *
 * Рендер настоящий (jsdom + RTL, приём — как в `simpleCheckoutPrice.test.tsx`
 * и апстримном `tariffDeviceCheckout.test.tsx`), api-слой mocked: assertion'ы
 * читают фактические аргументы вызовов. Что сторожится:
 *  1. payload: выбранное число устройств уходит в запрос покупки как
 *     `devices: { selected_device_limit, quote_id }` с `checkout_id` UUIDv4
 *     (#81 не сломан), а регулярные СБП/Lava — с selection из
 *     `previewRecurrentPurchase` (checkout_id серверный или сгенерированный);
 *  2. просроченный котир: покупка не уходит, котир переспрашивается, человек
 *     видит требование пересмотреть цену;
 *  3. запоздалый ответ: на время пересчёта кнопка заблокирована, устаревший
 *     ответ после смены ввода не принимается;
 *  4. retry после потери ответа — тот же checkout_id и тот же devices;
 *  5. тариф без поддержки выбора устройств: прежние цена/checkout и НОЛЬ
 *     лишних preview-запросов, 4xx регулярной кнопки не будит котировку;
 *  6. (доработка ревью Astra, раунд 1) регулярная котировка: совпадение
 *     лимита разрешает payload с точным выбором, несовпадение не отправляет;
 *     непарсящийся expires_at не допускает новую покупку; старый ответ,
 *     доставленный ПОСЛЕ нового при смене ввода, не регрессирует цену,
 *     выбор и quote_id.
 */

const api = vi.hoisted(() => ({
  previewTariffPurchase: vi.fn(),
  purchaseTariff: vi.fn(),
  previewRecurrentPurchase: vi.fn(),
  purchaseWithSbpRecurring: vi.fn(),
  purchaseWithLavaRecurring: vi.fn(),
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
const FUTURE = () => new Date(Date.now() + 300_000).toISOString();
const PAST = () => new Date(Date.now() - 1000).toISOString();

const quote = (limit: number, overrides: Record<string, unknown> = {}) => ({
  quote_id: `quote-${limit}`,
  expires_at: FUTURE(),
  purchase_kind: 'new',
  device_selection: {
    effective_limit: limit,
    included_limit: 1,
    selectable: true,
    min_limit: 1,
    max_limit: 5,
    reason: null,
  },
  tariff_cost_kopeks: 30_000,
  devices_cost_kopeks: (limit - 1) * 10_000,
  traffic_cost_kopeks: 0,
  discount_kopeks: 0,
  total_kopeks: 30_000 + (limit - 1) * 10_000,
  balance_kopeks: 100_000,
  missing_kopeks: 0,
  ...overrides,
});

const tariff = (overrides: Record<string, unknown> = {}): Tariff =>
  ({
    id: 7,
    name: 'Тариф',
    is_daily: false,
    daily_price_kopeks: 0,
    custom_days_enabled: false,
    custom_traffic_enabled: false,
    price_per_day_kopeks: 0,
    device_limit: 1,
    base_device_limit: 1,
    extra_devices_count: 0,
    traffic_limit_gb: 100,
    traffic_limit_label: '100 ГБ',
    purchase_device_selection_supported: true,
    periods: [{ days: 30, label: '30 дней', price_kopeks: 30_000 }],
    ...overrides,
  }) as unknown as Tariff;

function show(
  input: Tariff,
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
            tariff={input}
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

async function pickDevices(count: number) {
  const select = await screen.findByRole('combobox');
  fireEvent.change(select, { target: { value: String(count) } });
}

async function readyToBuy() {
  const buy = screen.getByRole('button', { name: 'subscription.purchase' });
  await waitFor(() => expect((buy as HTMLButtonElement).disabled).toBe(false));
  return buy;
}

const transportError = Object.assign(new Error('Network Error'), { isAxiosError: true });
const statusError = (status: number) =>
  Object.assign(new Error(`HTTP ${status}`), { isAxiosError: true, response: { status } });

beforeEach(() => {
  window.matchMedia = vi
    .fn()
    .mockReturnValue({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() });
  HTMLElement.prototype.scrollIntoView = vi.fn();
  api.previewTariffPurchase.mockImplementation(
    async (request: { selected_device_limit?: number }) =>
      quote(request.selected_device_limit ?? 1),
  );
  // Штатная регулярная котировка применяет ровно запрошенный лимит —
  // несовпадение случается только в отдельных фикстурах ниже.
  api.previewRecurrentPurchase.mockImplementation(
    async (
      _provider: string,
      _tariffId: number,
      _subscriptionId: number | undefined,
      deviceLimit?: number,
    ) => ({
      amount_kopeks: 50_000,
      charge_days: 30,
      interval: 30,
      selected_device_limit: deviceLimit ?? 1,
      quote_id: 'recurrent-quote',
      expires_at: FUTURE(),
    }),
  );
  api.purchaseTariff.mockResolvedValue({ success: true });
  api.purchaseWithSbpRecurring.mockResolvedValue({
    status: 'ok',
    redirect_url: null,
    subscription_id: 8,
  });
  api.purchaseWithLavaRecurring.mockResolvedValue({
    status: 'ok',
    redirect_url: null,
    subscription_id: 8,
  });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('payload: выбранные devices и quote уходят в запрос покупки (#83)', () => {
  it('покупка с баланса: devices из котировки + checkout_id UUIDv4 (#81 сохранён)', async () => {
    show(tariff(), { subscriptionId: undefined });
    await pickDevices(3);
    const buy = await readyToBuy();
    fireEvent.click(buy);
    await waitFor(() => expect(api.purchaseTariff).toHaveBeenCalledTimes(1));
    const args = api.purchaseTariff.mock.calls[0];
    expect(args.slice(0, 4)).toEqual([7, 30, undefined, undefined]);
    expect(String(args[4])).toMatch(UUIDV4);
    expect(args[5]).toEqual({ selected_device_limit: 3, quote_id: 'quote-3' });
    // последний preview — уже с выбранным лимитом и текущим сроком
    expect(api.previewTariffPurchase.mock.lastCall?.[0]).toMatchObject({
      tariff_id: 7,
      period_days: 30,
      selected_device_limit: 3,
    });
  });

  it('актуальная цена для выбранного срока/лимита — из котировки, а не с полок формы', async () => {
    show(tariff(), {});
    await pickDevices(3);
    await readyToBuy();
    // total_kopeks = 30000 + 2*10000 = 500 ₽; devices_cost = 200 ₽
    expect(screen.getByTestId('tariff-purchase-total').textContent).toContain('500');
    expect(screen.getByTestId('tariff-price-breakdown').textContent).toContain('200');
  });

  it('без серверного checkout_id регулярная покупка генерирует UUIDv4', async () => {
    show(tariff(), { subscriptionId: 9, sbp: true });
    await readyToBuy();
    const sbp = screen.getByRole('button', { name: 'subscription.sbpRecurring.purchaseButton' });
    await waitFor(() => expect((sbp as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(sbp);
    await waitFor(() => expect(api.purchaseWithSbpRecurring).toHaveBeenCalledTimes(1));
    expect(String(api.purchaseWithSbpRecurring.mock.calls[0][2].checkout_id)).toMatch(UUIDV4);
  });

  it('СБП и Lava уходят с selection из регулярной котировки: точный выбор + серверный checkout_id, retry — тот же payload', async () => {
    api.previewRecurrentPurchase.mockImplementation(
      async (
        _provider: string,
        _tariffId: number,
        _subscriptionId: number | undefined,
        deviceLimit?: number,
      ) => ({
        amount_kopeks: 50_000,
        charge_days: 30,
        interval: 30,
        selected_device_limit: deviceLimit ?? 1,
        quote_id: 'recurrent-quote',
        checkout_id: 'server-checkout',
        expires_at: FUTURE(),
      }),
    );
    show(tariff(), { subscriptionId: 9, sbp: true, lava: true });
    await pickDevices(3);
    await readyToBuy();
    const sbp = screen.getByRole('button', { name: 'subscription.sbpRecurring.purchaseButton' });
    await waitFor(() => expect((sbp as HTMLButtonElement).disabled).toBe(false));
    // котировка запрошена с текущим выбором пользователя
    expect(api.previewRecurrentPurchase).toHaveBeenCalledWith('platega', 7, 9, 3);
    api.purchaseWithSbpRecurring.mockRejectedValueOnce(transportError);
    fireEvent.click(sbp);
    await waitFor(() => expect(api.purchaseWithSbpRecurring).toHaveBeenCalledTimes(1));
    expect(api.purchaseWithSbpRecurring.mock.calls[0]).toEqual([
      7,
      9,
      {
        selected_device_limit: 3,
        quote_id: 'recurrent-quote',
        checkout_id: 'server-checkout',
      },
    ]);
    // неопределённая уже отправленная попытка: повтор — точный payload и UUID/checkout прежней
    await waitFor(() => expect((sbp as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(sbp);
    await waitFor(() => expect(api.purchaseWithSbpRecurring).toHaveBeenCalledTimes(2));
    expect(api.purchaseWithSbpRecurring.mock.calls[1]).toEqual(
      api.purchaseWithSbpRecurring.mock.calls[0],
    );
    const lava = screen.getByRole('button', { name: 'subscription.lavaRecurring.purchaseButton' });
    await waitFor(() => expect((lava as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(lava);
    await waitFor(() => expect(api.purchaseWithLavaRecurring).toHaveBeenCalledTimes(1));
    expect(api.purchaseWithLavaRecurring.mock.calls[0]).toEqual([
      7,
      9,
      {
        selected_device_limit: 3,
        quote_id: 'recurrent-quote',
        checkout_id: 'server-checkout',
      },
    ]);
  });

  it('несовпадение лимита в регулярной котировке: СБП и Lava заблокированы и не отправляют', async () => {
    // сервер применяет другой лимит (3) при выборе пользователя 1 — котировка
    // невалидна для текущей выборки, первая отправка запрещена
    api.previewRecurrentPurchase.mockImplementation(async () => ({
      amount_kopeks: 50_000,
      charge_days: 30,
      interval: 30,
      selected_device_limit: 3,
      quote_id: 'recurrent-quote',
      expires_at: FUTURE(),
    }));
    show(tariff(), { subscriptionId: 9, sbp: true, lava: true });
    await readyToBuy();
    const sbp = screen.getByRole('button', { name: 'subscription.sbpRecurring.purchaseButton' });
    const lava = screen.getByRole('button', { name: 'subscription.lavaRecurring.purchaseButton' });
    await waitFor(() => expect(sbp).toBeTruthy());
    expect((sbp as HTMLButtonElement).disabled).toBe(true);
    expect((lava as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(sbp);
    fireEvent.click(lava);
    expect(api.purchaseWithSbpRecurring).not.toHaveBeenCalled();
    expect(api.purchaseWithLavaRecurring).not.toHaveBeenCalled();
  });
});

describe('expires_at и запоздалые ответы (#83)', () => {
  it('просроченный котир: покупка не уходит, цена переспрашивается', async () => {
    api.previewTariffPurchase.mockImplementation(
      async (request: { selected_device_limit?: number }) =>
        quote(request.selected_device_limit ?? 1, { expires_at: PAST() }),
    );
    show(tariff(), {});
    const buy = await readyToBuy();
    const callsBeforeClick = api.previewTariffPurchase.mock.calls.length;
    fireEvent.click(buy);
    await waitFor(() =>
      expect(screen.getByText('subscription.purchaseDevices.reviewPrice')).toBeTruthy(),
    );
    expect(api.purchaseTariff).not.toHaveBeenCalled();
    expect(api.previewTariffPurchase.mock.calls.length).toBeGreaterThan(callsBeforeClick);
  });

  it('смена ввода: до валидного котира кнопка заблокирована, устаревший ответ не принимается', async () => {
    show(tariff(), {});
    await pickDevices(3);
    const buy = await readyToBuy();
    // пересчёт на новый лимит завис — котир 3 устарел как ответ на другой ввод
    api.previewTariffPurchase.mockImplementation(() => new Promise(() => {}));
    await pickDevices(4);
    expect((buy as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(buy);
    expect(api.purchaseTariff).not.toHaveBeenCalled();
  });

  it('непарсящийся expires_at: котир невалиден, новая покупка не допускается', async () => {
    api.previewTariffPurchase.mockImplementation(
      async (request: { selected_device_limit?: number }) =>
        quote(request.selected_device_limit ?? 1, { expires_at: 'не-дата' }),
    );
    show(tariff(), {});
    const buy = await readyToBuy();
    fireEvent.click(buy);
    await waitFor(() =>
      expect(screen.getByText('subscription.purchaseDevices.waitForPrice')).toBeTruthy(),
    );
    expect(api.purchaseTariff).not.toHaveBeenCalled();
  });

  it('старый ответ после смены ввода приходит позже нового — цена, выбор и quote_id не регрессируют', async () => {
    const pending = new Map<number | undefined, (value: unknown) => void>();
    api.previewTariffPurchase.mockImplementation(
      (request: { selected_device_limit?: number }) =>
        new Promise((resolve) => {
          pending.set(request.selected_device_limit, resolve as (value: unknown) => void);
        }),
    );
    show(tariff(), {});
    // старт: запрос без лимита → эффект применяет effective_limit=1 → новый запрос
    const resolveStart = pending.get(undefined);
    expect(resolveStart).toBeTruthy();
    resolveStart?.(quote(1));
    await waitFor(() => expect(pending.has(1)).toBe(true));
    pending.get(1)?.(quote(1));
    const buy = await readyToBuy();
    // два изменения ввода подряд: запрос на 4 завис, ответ на 5 доставлен первым
    await pickDevices(4);
    await waitFor(() => expect(pending.has(4)).toBe(true));
    await pickDevices(5);
    await waitFor(() => expect(pending.has(5)).toBe(true));
    pending.get(5)?.(quote(5));
    await waitFor(() =>
      expect(screen.getByTestId('tariff-purchase-total').textContent).toContain('700'),
    );
    // старый ответ доставлен ПОСЛЕ нового — он не должен ничего перечеркнуть
    pending.get(4)?.(quote(4));
    expect(screen.getByTestId('tariff-purchase-total').textContent).toContain('700');
    expect((screen.getByRole('combobox') as HTMLSelectElement).value).toBe('5');
    fireEvent.click(buy);
    await waitFor(() => expect(api.purchaseTariff).toHaveBeenCalledTimes(1));
    expect(api.purchaseTariff.mock.calls[0][5]).toEqual({
      selected_device_limit: 5,
      quote_id: 'quote-5',
    });
  });
});

describe('retry (#81 поверх #83)', () => {
  it('повтор после потери ответа — тот же checkout_id и тот же devices', async () => {
    api.purchaseTariff.mockRejectedValueOnce(transportError);
    show(tariff(), { subscriptionId: 9 });
    await pickDevices(3);
    const buy = await readyToBuy();
    fireEvent.click(buy);
    await waitFor(() => expect(api.purchaseTariff).toHaveBeenCalledTimes(1));
    await waitFor(() => expect((buy as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(buy);
    await waitFor(() => expect(api.purchaseTariff).toHaveBeenCalledTimes(2));
    expect(api.purchaseTariff.mock.calls[1][4]).toBe(api.purchaseTariff.mock.calls[0][4]);
    expect(api.purchaseTariff.mock.calls[1][5]).toEqual({
      selected_device_limit: 3,
      quote_id: 'quote-3',
    });
  });

  it('4xx после котировки: идентичность покупки сохраняется', async () => {
    api.purchaseTariff.mockRejectedValueOnce(
      Object.assign(new Error('HTTP 400'), { isAxiosError: true, response: { status: 400 } }),
    );
    show(tariff(), { subscriptionId: 9 });
    await pickDevices(2);
    const buy = await readyToBuy();
    fireEvent.click(buy);
    await waitFor(() => expect(api.purchaseTariff).toHaveBeenCalledTimes(1));
    await waitFor(() => expect((buy as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(buy);
    await waitFor(() => expect(api.purchaseTariff).toHaveBeenCalledTimes(2));
    expect(api.purchaseTariff.mock.calls[1][4]).toBe(api.purchaseTariff.mock.calls[0][4]);
    expect(api.purchaseTariff.mock.calls[1][5]).toEqual(api.purchaseTariff.mock.calls[0][5]);
  });
});

describe('тариф без выбора устройств (#83 не трогает #81)', () => {
  it('прежние цена/checkout, ноль лишних preview, devices undefined', async () => {
    show(tariff({ purchase_device_selection_supported: false }), { subscriptionId: 9 });
    expect(screen.queryByRole('combobox')).toBeNull();
    const buy = await readyToBuy();
    fireEvent.click(buy);
    await waitFor(() => expect(api.purchaseTariff).toHaveBeenCalledTimes(1));
    const args = api.purchaseTariff.mock.calls[0];
    expect(args.slice(0, 4)).toEqual([7, 30, undefined, 9]);
    expect(String(args[4])).toMatch(UUIDV4);
    expect(args[5]).toBeUndefined();
    expect(api.previewTariffPurchase).not.toHaveBeenCalled();
    expect(api.previewRecurrentPurchase).not.toHaveBeenCalled();
  });

  it('4xx СБП на обычном тарифе не порождает запросов котировки', async () => {
    api.purchaseWithSbpRecurring.mockRejectedValueOnce(statusError(400));
    show(tariff({ purchase_device_selection_supported: false }), {
      subscriptionId: 9,
      sbp: true,
      lava: true,
    });
    const sbp = screen.getByRole('button', { name: 'subscription.sbpRecurring.purchaseButton' });
    await waitFor(() => expect((sbp as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(sbp);
    await waitFor(() => expect(api.purchaseWithSbpRecurring).toHaveBeenCalledTimes(1));
    expect(api.previewRecurrentPurchase).not.toHaveBeenCalled();
    expect(api.previewTariffPurchase).not.toHaveBeenCalled();
  });

  it('4xx Lava на обычном тарифе не порождает запросов котировки', async () => {
    api.purchaseWithLavaRecurring.mockRejectedValueOnce(statusError(400));
    show(tariff({ purchase_device_selection_supported: false }), {
      subscriptionId: 9,
      sbp: true,
      lava: true,
    });
    const lava = screen.getByRole('button', { name: 'subscription.lavaRecurring.purchaseButton' });
    await waitFor(() => expect((lava as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(lava);
    await waitFor(() => expect(api.purchaseWithLavaRecurring).toHaveBeenCalledTimes(1));
    expect(api.previewRecurrentPurchase).not.toHaveBeenCalled();
    expect(api.previewTariffPurchase).not.toHaveBeenCalled();
  });
});
