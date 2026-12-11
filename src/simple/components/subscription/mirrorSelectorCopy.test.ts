import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * Сторож расхождения копии `src/simple/components/subscription/MirrorSelector.tsx`
 * с апстримным оригиналом `src/components/connection/MirrorSelector.tsx` (#82).
 *
 * Копия живёт по правилу канона («Заимствование логики из апстримных
 * components/»): пока она здесь, апстрим может поправить оригинал молча —
 * сборка останется зелёной, а простой режим поедет по-старому. Проверка читает
 * ОБА файла текстом и требует, чтобы несущие ветки оригинала стояли и в копии:
 * гейт пустого списка, состав `options` с «Основной» первым, `select(id || null)`,
 * порог поиска `> 8`, галка текущей опции. Легальное отличие копии — только
 * пути импортов (открытые каталоги вместо закрытого `connection/`) и докстринг;
 * строки читаются тем же апстримным `t()` — дубль в `src/simple/locales/`
 * запретил бы `upstreamLocalesDrift.test.ts` (канон, «Локали»).
 */

const ORIGINAL = 'src/components/connection/MirrorSelector.tsx';
const COPY = 'src/simple/components/subscription/MirrorSelector.tsx';

function read(path: string): string {
  return existsSync(path) ? readFileSync(path, 'utf8') : '';
}

const original = read(ORIGINAL);
const copy = read(COPY);

/** Тело компонента: от экспорта до конца файла — докстринги в сверке не участвуют. */
function body(source: string): string {
  const start = source.indexOf('export function MirrorSelector');
  return start < 0 ? '' : source.slice(start);
}

describe('разбор удался', () => {
  it('оба файла прочитаны и это селекторы зеркал', () => {
    expect(original.length).toBeGreaterThan(500);
    expect(copy.length).toBeGreaterThan(500);
    expect(original).toContain('export function MirrorSelector');
    expect(copy).toContain('export function MirrorSelector');
    expect(body(original).length).toBeGreaterThan(500);
    expect(body(copy).length).toBeGreaterThan(500);
  });
});

describe('несущие ветки оригинала на месте в копии', () => {
  it('гейт пустого списка', () => {
    expect(original).toContain('if (!selection.mirrors.length) return null;');
    expect(copy).toContain('if (!selection.mirrors.length) return null;');
  });

  it('опции: «Основная» первой, зеркала за ней', () => {
    expect(original).toContain("{ id: '', label: t('subscription.mirrors.primary') }");
    expect(copy).toContain("{ id: '', label: t('subscription.mirrors.primary') }");
    expect(original).toContain('...selection.mirrors');
    expect(copy).toContain('...selection.mirrors');
  });

  it('триггер показывает подпись выбранной опции', () => {
    const expr =
      "const label = options.find((option) => option.id === (selection.selectedId ?? ''))?.label;";
    expect(original).toContain(expr);
    expect(copy).toContain(expr);
  });

  it('выбор опции: пустой id => null (сброс на основную), закрытие поповера', () => {
    expect(original).toContain('selection.select(option.id || null);');
    expect(copy).toContain('selection.select(option.id || null);');
    expect(original).toContain('setOpen(false);');
    expect(copy).toContain('setOpen(false);');
  });

  it('поиск включается при > 8 опций, галка — у текущей', () => {
    expect(original).toContain('options.length > 8');
    expect(copy).toContain('options.length > 8');
    expect(original).toContain('<CheckIcon className="h-4 w-4" />');
    expect(copy).toContain('<CheckIcon className="h-4 w-4" />');
  });

  it('тело копии совпадает с оригиналом — кроме путей импортов и неймспейса строк', () => {
    // Сильная форма сторожа: после `export function` файлы обязаны совпасть
    // ПОБАЙТОВО — любое расхождение разметки (а не только перечисленные ветки)
    // краснеет. Легальных различия нет ни одного: строки апстримные, примитивы
    // общие, имена одинаковые.
    expect(body(copy)).toBe(body(original));
  });
});

describe('границы', () => {
  it('копия не импортирует закрытый каталог connection и не дублирует строки в simple-локали', () => {
    expect(copy).not.toContain('@/components/connection/');
    expect(copy).not.toMatch(/const \{ t: tSimple \} = useTranslation\(SIMPLE_NS\)/);
    for (const path of ['src/simple/locales/ru.json', 'src/simple/locales/en.json']) {
      const tree = JSON.parse(read(path)) as { subscription?: { mirrors?: unknown } };
      // Дубль апстримной строки в наш неймспейс — то, что краснит
      // upstreamLocalesDrift.test.ts; здесь причина записана у источника копии.
      expect(tree.subscription?.mirrors, `${path}: subscription.mirrors`).toBeUndefined();
    }
  });
});
