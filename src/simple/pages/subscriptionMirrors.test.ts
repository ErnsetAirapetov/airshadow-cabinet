import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * Сторожа зеркальной проводки простой страницы подписки (задача #82).
 *
 * Контракт перенесён с апстримного `src/pages/Subscription.tsx` (v1.81+):
 * отображаемая, копируемая и показываемая ссылка — одна переменная
 * `displayedConnectionUrl`, которую страница больше НЕ считает сама: её отдаёт
 * общий хук `useSubscriptionMirror` (основная ссылка или выбранное зеркало).
 * Ни один из этих пунктов не виден ни сборке, ни типам:
 *
 * - возврат `displayedConnectionUrl = useMemo(...)` — селектор есть, но адрес
 *   страницы всегда основной, переключение «не работает» молча;
 * - потеря `userId` в `queryKey` — кэш ссылки переживает смену аккаунта, и
 *   второму пользователю на короткое время показываются зеркала и ссылка первого;
 * - перенос `<MirrorSelector />` из-под-guard'а `!shouldHideConnectionLink` —
 *   скрытая админом ссылка возвращается на экран через список зеркал.
 *
 * Копирование проверяется здесь же, а не отрисовкой: страница под рендер не
 * собирается (react-query, роутер, стор, `@/api`), а обработчик `copyUrl` —
 * четыре строки, чья несущая часть «копируется ровно `displayedConnectionUrl`»
 * читается только текстом. Поведение выбора, сброса, недействительного id и
 * смены контекста доказано ИСПОЛНЕНИЕМ в `mirrorSelector.test.tsx` — там, куда
 * граф импортов достаёт.
 *
 * Приём — тот же, что у остальных сторожей простого слоя (two-modes, «Тесты»),
 * с парной проверкой «разбор удался» и сверкой с апстримным оригиналом.
 */

const PAGE = 'src/simple/pages/Subscription.tsx';
const UPSTREAM_PAGE = 'src/pages/Subscription.tsx';
const COPY = 'src/simple/components/subscription/MirrorSelector.tsx';

function read(path: string): string {
  return existsSync(path) ? readFileSync(path, 'utf8') : '';
}

const page = read(PAGE);
const upstream = read(UPSTREAM_PAGE);
const copy = read(COPY);

/** Тело обработчика копирования — единственный `copyUrl` на странице. */
function copyHandler(source: string): string {
  return source.match(/const copyUrl = \(\) => \{[\s\S]*?\n {2}\};/)?.[0] ?? '';
}

/** Блок ссылки от guard-строки до его закрывающей ветки. */
function linkBlock(source: string): string {
  const start = source.indexOf('{displayedConnectionUrl && !shouldHideConnectionLink && (');
  if (start < 0) return '';
  const end = source.indexOf('{/* ─── Countdown', start);
  return end < 0 ? source.slice(start) : source.slice(start, end);
}

describe('разбор удался', () => {
  it('страницы и копия прочитаны — сторож не сверяет пустоту', () => {
    expect(page.length).toBeGreaterThan(10_000);
    expect(upstream.length).toBeGreaterThan(10_000);
    expect(copy.length).toBeGreaterThan(500);
    expect(page).toContain('export function SimpleSubscription()');
    expect(upstream).toContain('export default function Subscription()');
  });

  it('обработчик копирования и блок ссылки найдены в обоих страницах', () => {
    // Парные проверки: `match` вернёт undefined при сломанной регулярке, и
    // проверки «внутри есть X» прошли бы на пустой строке.
    expect(copyHandler(page)).toContain('copyUrl');
    expect(copyHandler(upstream)).toContain('copyUrl');
    expect(linkBlock(page)).toContain('<code');
    expect(linkBlock(upstream)).toContain('<code');
  });
});

describe('проводка зеркал на простой странице (контракт v1.81+)', () => {
  it('ключи запросов доскоплены userId — кэш ссылки изолирован по аккаунту', () => {
    expect(page).toContain("queryKey: ['subscription', subscriptionId, userId]");
    expect(page).toContain("queryKey: ['connection-link', subscriptionId, userId]");
    // Тот же контракт в апстриме — иначе сверка ниже пустая.
    expect(upstream).toContain("queryKey: ['connection-link', subscriptionId, userId]");
  });

  it('страница берёт адрес из общего хука, а не считает его сама', () => {
    expect(page).toContain("import { useSubscriptionMirror } from '@/hooks/useSubscriptionMirror'");
    expect(page).toContain('const mirrorSelection = useSubscriptionMirror(');
    expect(page).toContain('const displayedConnectionUrl = mirrorSelection.url;');
    // Каноническая ссылка остаётся отдельной переменной — её хук принимает вторым
    // аргументом; вернуть memo прямо в `displayedConnectionUrl` значит выключить зеркала.
    expect(page).toContain('const canonicalConnectionUrl = useMemo(');
    expect(page).toMatch(
      /useSubscriptionMirror\(\s*connectionLink,\s*canonicalConnectionUrl,\s*Boolean\(subscription\?\.hide_subscription_link\),\s*\)/,
    );
  });

  it('скрытая ссылка не показывается: селектор стоит внутри guard-а блока', () => {
    const block = linkBlock(page);
    expect(block).toContain('{displayedConnectionUrl && !shouldHideConnectionLink && (');
    expect(block).toContain('<MirrorSelector selection={mirrorSelection} />');
    // Единственное использование селектора на странице — то, что внутри блока.
    expect(page.match(/<MirrorSelector /g)).toHaveLength(1);
    // Guard один и он прежний — «сохранить displayedConnectionUrl &&
    // !shouldHideConnectionLink» из постановки. Считается JSX-форма, чтобы
    // упоминание условия в комментарии не удваивало счётчик.
    expect(page.match(/\{displayedConnectionUrl && !shouldHideConnectionLink && \(/g)).toHaveLength(
      1,
    );
  });

  it('отображение и копирование читают одну переменную — выбранный URL', () => {
    const handler = copyHandler(page);
    expect(handler).toContain('if (displayedConnectionUrl)');
    expect(handler).toContain('copyToClipboard(displayedConnectionUrl)');
    const block = linkBlock(page);
    expect(block).toContain('title={displayedConnectionUrl}');
    // Текст ссылки отдельным узлом внутри <code> (не в атрибуте) — его и копируют.
    expect(block).toMatch(/\n\s+\{displayedConnectionUrl\}\n/);
    // Копирующий обработчик апстрима — тот же контракт (пара для сверки).
    expect(copyHandler(upstream)).toContain('copyToClipboard(displayedConnectionUrl)');
  });

  it('соединение со страницы ведёт на /connection, где зеркала уже есть (#82: новых потребителей нет)', () => {
    // ConnectDeviceButton не принимает URL и не правится: он уводит на
    // апстримный `/connection` (сквозной путь), а тот резолвит зеркала сам.
    const tag = page.match(/<ConnectDeviceButton[^>]*\/>/)?.[0] ?? '';
    expect(tag).toContain('ConnectDeviceButton');
    expect(tag).not.toContain('url');
  });
});

describe('границы простого режима не расширены', () => {
  it('simple не импортирует продуктовый MirrorSelector и каталог connection', () => {
    for (const source of [page, copy]) {
      expect(source).not.toContain('@/components/connection/');
      expect(source).not.toContain("from '@/pages/");
    }
  });

  it('копия берёт примитивы из открытых каталогов и читает унаследованные строки через t()', () => {
    // Строки `subscription.mirrors.*` — апстримные (v1.81+), не наши: неймспейс
    // `simple` их не дублирует (канон, «Локали»; сторож — mirrorSelectorCopy.test.ts).
    expect(copy).toContain("from '@/components/primitives/Popover'");
    expect(copy).toContain("from '@/components/primitives/Command'");
    expect(copy).toContain("from '@/components/icons'");
    expect(copy).toContain("t('subscription.mirrors.primary')");
    expect(copy).not.toContain('tSimple');
  });
});
