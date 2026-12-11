// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createInstance } from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useSubscriptionMirror } from '@/hooks/useSubscriptionMirror';
import { safeLocal } from '@/utils/safeStorage';
import upstreamRu from '../../../locales/ru.json';
import { MirrorSelector } from './MirrorSelector';

/**
 * Поведение селектора зеркал в простом режиме (задача #82).
 *
 * Проверяется НЕ копия разметки, а контракт, ради которого она заведена:
 * переключение даёт выбранный URL, «Основная» сбрасывает выбор, недействительный
 * идентификатор игнорируется, смена контекста (другая подписка, другой
 * пользователь) возвращает основную ссылку, а без зеркал селектор не рисуется и
 * адрес остаётся прежним. Хук общий с апстримом (`@/hooks/useSubscriptionMirror`),
 * поэтому здесь он стоит как есть — тест доказывает, что simple-компонент с ним
 * работает, а не пересказывает тесты хука.
 *
 * Рендер — `@testing-library/react` при jsdom (образцы: `src/hooks/useSubscriptionMirror.test.tsx`
 * и `src/simple/i18nNamespace.test.tsx`); переводчик — свой инстанс с апстримным
 * `translation` (те же `subscription.mirrors.*`, что читает компонент в
 * приложении), иначе он напечатал бы сырые ключи и сверка подписей ничего бы не
 * увидела.
 */

const auth = vi.hoisted(() => ({ user: { id: 91 } }));
vi.mock('@/store/auth', () => ({
  useAuthStore: (selector: (state: typeof auth) => unknown) => selector(auth),
}));

// jsdom не даёт ResizeObserver, а cmdk (`Command`) заводит его при монтировании —
// тот же стаб, что нужен любому тесту с поповером списка команд.
class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
if (!('ResizeObserver' in globalThis)) {
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = ResizeObserverStub;
}
// cmdk прокручивает активную опцию; в jsdom метода нет.
if (!Element.prototype.scrollIntoView) {
  Element.prototype.scrollIntoView = () => {};
}

const main = 'https://primary.example/sub/secret';
const alternate = {
  id: '0123456789abcdef',
  label: 'Alt',
  url: 'https://mirror.example/sub/secret',
};
const data = { subscription_id: 17, connect_mode: 'guide', hide_link: false, mirrors: [alternate] };

function appLikeI18n() {
  const instance = createInstance();
  instance.init({
    lng: 'ru',
    fallbackLng: 'ru',
    interpolation: { escapeValue: false },
    // Тот же неймспейс и те же строки, что читает компонент в приложении:
    // апстримный `translation` (поддеревo `subscription.mirrors` из v1.81+).
    resources: { ru: { translation: upstreamRu } },
  });
  return instance;
}

type HarnessProps = {
  data?: typeof data;
  main: string | null;
  hidden?: boolean;
};

/** Та же проводка, что на странице: хук → проп selection → селектор. */
function Harness({ data: payload, main: canonical, hidden = false }: HarnessProps) {
  const selection = useSubscriptionMirror(payload, canonical, hidden);
  return (
    <div>
      <span data-testid="url">{selection.url ?? ''}</span>
      <button
        type="button"
        data-testid="select-bogus"
        onClick={() => selection.select('ffffffffffffffff')}
      >
        bogus
      </button>
      <MirrorSelector selection={selection} />
    </div>
  );
}

function renderHarness(props: HarnessProps) {
  const i18n = appLikeI18n();
  return render(
    <I18nextProvider i18n={i18n}>
      <Harness {...props} />
    </I18nextProvider>,
  );
}

/** Открыть поповер селектора (если он отрисован). */
function openSelector() {
  const trigger = screen.getByRole('button', { name: /Адрес подключения/ });
  act(() => fireEvent.click(trigger));
}

afterEach(() => {
  cleanup();
  safeLocal.removeItem(`subscription-mirror:91:17`);
  safeLocal.removeItem(`subscription-mirror:91:18`);
  auth.user.id = 91;
});

describe('зеркала в простом режиме (задача #82)', () => {
  it('без зеркал селектор не рисуется, адрес остаётся основной ссылкой', () => {
    const view = renderHarness({ data: { ...data, mirrors: [] }, main });
    expect(screen.queryByRole('button', { name: /Адрес подключения/ })).toBeNull();
    expect(view.getByTestId('url').textContent).toBe(main);

    // Тот же исход при скрытой ссылке: `hidden` гасит список зеркал, и
    // прежнее поведение страницы не деградирует.
    view.rerender(
      <I18nextProvider i18n={appLikeI18n()}>
        <Harness data={data} main={main} hidden />
      </I18nextProvider>,
    );
    expect(screen.queryByRole('button', { name: /Адрес подключения/ })).toBeNull();
    expect(view.getByTestId('url').textContent).toBe(main);
  });

  it('выбор зеркала меняет адрес, выбор «Основной» сбрасывает его', () => {
    const view = renderHarness({ data, main });
    expect(view.getByTestId('url').textContent).toBe(main);

    openSelector();
    act(() => fireEvent.click(screen.getByText('Alt')));
    expect(view.getByTestId('url').textContent).toBe(alternate.url);
    expect(safeLocal.getItem('subscription-mirror:91:17')).toBe(alternate.id);
    // Подпись триггера следует за выбором.
    expect(screen.getByRole('button', { name: 'Адрес подключения: Alt' })).toBeTruthy();

    openSelector();
    act(() => fireEvent.click(screen.getByText('Основная')));
    expect(view.getByTestId('url').textContent).toBe(main);
    expect(safeLocal.getItem('subscription-mirror:91:17')).toBeNull();
  });

  it('недействительный выбор игнорируется: адрес не уходит в никуда', () => {
    const view = renderHarness({ data, main });
    // Мусорный id в хранилище не поднимает адрес...
    safeLocal.setItem('subscription-mirror:91:17', 'ffffffffffffffff');
    view.rerender(
      <I18nextProvider i18n={appLikeI18n()}>
        <Harness data={data} main={main} />
      </I18nextProvider>,
    );
    expect(view.getByTestId('url').textContent).toBe(main);
    // ...и вызов select() с неизвестным id ничего не меняет.
    act(() => fireEvent.click(view.getByTestId('select-bogus')));
    expect(view.getByTestId('url').textContent).toBe(main);
    expect(safeLocal.getItem('subscription-mirror:91:17')).toBe('ffffffffffffffff');
  });

  it('смена контекста — другая подписка и другой пользователь — возвращает основной адрес', () => {
    const view = renderHarness({ data, main });
    openSelector();
    act(() => fireEvent.click(screen.getByText('Alt')));
    expect(view.getByTestId('url').textContent).toBe(alternate.url);

    // Другая подписка: выбор относится к предыдущей, адрес — основной.
    view.rerender(
      <I18nextProvider i18n={appLikeI18n()}>
        <Harness data={{ ...data, subscription_id: 18 }} main={main} />
      </I18nextProvider>,
    );
    expect(view.getByTestId('url').textContent).toBe(main);

    // Возврат к исходной подписке — выбор того же пользователя сохранён.
    view.rerender(
      <I18nextProvider i18n={appLikeI18n()}>
        <Harness data={data} main={main} />
      </I18nextProvider>,
    );
    expect(view.getByTestId('url').textContent).toBe(alternate.url);

    // Другой пользователь: чужой выбор не действует.
    auth.user.id = 92;
    view.rerender(
      <I18nextProvider i18n={appLikeI18n()}>
        <Harness data={data} main={main} />
      </I18nextProvider>,
    );
    expect(view.getByTestId('url').textContent).toBe(main);
  });
});
