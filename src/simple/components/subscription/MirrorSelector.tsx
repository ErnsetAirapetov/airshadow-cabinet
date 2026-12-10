import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Popover, PopoverTrigger, PopoverContent } from '@/components/primitives/Popover';
import {
  Command,
  CommandInput,
  CommandList,
  CommandItem,
  CommandEmpty,
} from '@/components/primitives/Command';
import { ChevronIcon, CheckIcon } from '@/components/icons';
import type { SubscriptionMirrorSelection } from '@/hooks/useSubscriptionMirror';
import { SIMPLE_NS } from '../../i18n';

/**
 * Селектор зеркал подписки для простого режима (задача #82).
 *
 * ⚠️ Это КОПИЯ апстримного `src/components/connection/MirrorSelector.tsx`
 * (задача #82), а не новый компонент: апстримный оригинал остаётся
 * экспертному режиму нетронутым, простой слой не может импортировать
 * `src/components/**` вне открытых каталогов — `connection/` открытым не является
 * и расширять гейт границ ради него запрещено распоряжением. Различия копии
 * ровно два, оба обязательны:
 *
 * 1. строки читаются из НЕЙМСПЕЙСА `simple` через `tSimple` (канон, «Локали»):
 *    ключи `subscription.mirrors.*` продублированы в `src/simple/locales/{ru,en}.json`
 *    под теми же именами — одно имя ключа может жить в обоих неймспейсах, это
 *    норма, а не дубль;
 * 2. путь импорта примитивов и иконок — из открытых каталогов (`primitives`,
 *    `icons`), они общие для обоих режимов.
 *
 * Разметка, классы и поведение совпадают с оригиналом дословно: дизайн менять
 * нельзя. Сторож расхождения — `mirrorSelectorCopy.test.ts`: он читает апстримный
 * файл текстом и требует, чтобы несущие ветки (состав `options`, гейт пустого
 * списка, `select(option.id || null)`, порог поиска) остались на месте — апстрим
 * может поправить оригинал молча, со сборкой зелёной.
 */
export function MirrorSelector({ selection }: { selection: SubscriptionMirrorSelection }) {
  const { t: tSimple } = useTranslation(SIMPLE_NS);
  const [open, setOpen] = useState(false);
  if (!selection.mirrors.length) return null;
  const options = [
    { id: '', label: tSimple('subscription.mirrors.primary') },
    ...selection.mirrors,
  ];
  const label = options.find((option) => option.id === (selection.selectedId ?? ''))?.label;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="btn-ghost inline-flex max-w-full items-center gap-1 px-2 py-1 text-xs text-dark-400"
          aria-label={tSimple('subscription.mirrors.choose', { label })}
        >
          <span className="truncate">{label}</span>
          <ChevronIcon className="h-3 w-3 shrink-0" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="max-w-[calc(100vw-2rem)] p-1">
        <Command label={tSimple('subscription.mirrors.title')}>
          {options.length > 8 && (
            <CommandInput
              placeholder={tSimple('subscription.mirrors.search')}
              aria-label={tSimple('subscription.mirrors.search')}
            />
          )}
          <CommandList>
            <CommandEmpty>{tSimple('subscription.mirrors.empty')}</CommandEmpty>
            {options.map((option) => (
              <CommandItem
                tabIndex={0}
                key={option.id}
                value={option.id || 'primary'}
                keywords={[option.label]}
                onSelect={() => {
                  selection.select(option.id || null);
                  setOpen(false);
                }}
              >
                <span className="min-w-0 flex-1 truncate">{option.label}</span>
                {option.id === (selection.selectedId ?? '') && <CheckIcon className="h-4 w-4" />}
              </CommandItem>
            ))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
