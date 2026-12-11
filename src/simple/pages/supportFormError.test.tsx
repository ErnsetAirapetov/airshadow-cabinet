// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Простой режим (#81): ошибка видна в своей форме, но завершение запроса
 * после смены формы или тикета не должно менять новый контекст.
 */

const ticketsApi = vi.hoisted(() => ({
  getTickets: vi.fn(),
  getTicket: vi.fn(),
  createTicket: vi.fn(),
  addMessage: vi.fn(),
  uploadMedia: vi.fn(),
}));
vi.mock('@/api/tickets', () => ({ ticketsApi }));
vi.mock('@/api/info', () => ({
  infoApi: { getSupportConfig: vi.fn(() => Promise.resolve({ tickets_enabled: true })) },
}));
vi.mock('@/utils/rateLimit', () => ({
  checkRateLimit: () => true,
  getRateLimitResetTime: () => 0,
  RATE_LIMIT_KEYS: { TICKET_CREATE: 'c', TICKET_REPLY: 'r' },
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { language: 'ru', changeLanguage: () => Promise.resolve() },
  }),
  Trans: ({ children }: { children?: unknown }) => children ?? null,
  initReactI18next: { type: '3rdParty', init: () => {} },
}));

import { PlatformProvider } from '@/platform/PlatformProvider';
import { SimpleSupport } from './Support';

const axios409 = Object.assign(new Error('conflict'), {
  isAxiosError: true,
  response: { status: 409, data: { detail: 'You already have an open ticket' } },
});
const axios500 = Object.assign(new Error('boom'), {
  isAxiosError: true,
  response: { status: 500, data: {} },
});

function showSupport() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <PlatformProvider>
        <MemoryRouter>
          <SimpleSupport />
        </MemoryRouter>
      </PlatformProvider>
    </QueryClientProvider>,
  );
  return client;
}

async function submitCreate() {
  fireEvent.click(await screen.findByText('support.newTicket'));
  fireEvent.change(screen.getByLabelText('support.subject'), { target: { value: 'Новая тема' } });
  fireEvent.change(screen.getByLabelText('support.message'), {
    target: { value: 'Текст обращения' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'support.send' }));
}

async function openReply(ticketTitle = 'Тикет1') {
  fireEvent.click(await screen.findByRole('button', { name: new RegExp(ticketTitle) }));
  return screen.findByPlaceholderText<HTMLTextAreaElement>('support.replyPlaceholder');
}

async function submitReply() {
  const reply = await openReply();
  fireEvent.change(reply, { target: { value: 'Ответ в тикет 1' } });
  const submit = reply.form?.querySelector('button[type="submit"]');
  if (!submit) throw new Error('В форме ответа нет кнопки отправки');
  fireEvent.click(submit);
}

function deferredRequest() {
  let resolve!: (data: unknown) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<unknown>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  return { promise, resolve, reject };
}

async function settle(
  client: QueryClient,
  request: ReturnType<typeof deferredRequest>,
  outcome: { error: Error } | { data: unknown },
) {
  const [mutation] = client.getMutationCache().getAll();
  expect(mutation?.state.status).toBe('pending');
  await act(async () => {
    if ('error' in outcome) request.reject(outcome.error);
    else request.resolve(outcome.data);
  });
  // TanStack публикует этот статус ПОСЛЕ выполнения onError/onSuccess.
  await waitFor(() =>
    expect(mutation?.state.status).toBe('error' in outcome ? 'error' : 'success'),
  );
}

beforeEach(() => {
  ticketsApi.getTickets.mockResolvedValue({
    items: [
      {
        id: 1,
        title: 'Тикет1',
        status: 'open',
        updated_at: '2026-12-01T00:00:00Z',
      },
      {
        id: 2,
        title: 'Тикет2',
        status: 'open',
        updated_at: '2026-12-02T00:00:00Z',
      },
    ],
    total: 2,
    page: 1,
    per_page: 20,
    total_pages: 1,
  });
  ticketsApi.getTicket.mockImplementation(async (id: number) => ({
    id,
    title: `Тикет${id}`,
    status: 'open',
    messages: [
      {
        id: 11,
        is_from_admin: false,
        created_at: '2026-12-01T00:00:00Z',
        message_text: 'привет',
      },
    ],
  }));
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('formError не переезжает между формами (#81)', () => {
  it('409 создания виден в форме создания', async () => {
    showSupport();
    ticketsApi.createTicket.mockRejectedValue(axios409);
    await submitCreate();
    expect(await screen.findByText('support.errors.alreadyOpenTicket')).toBeTruthy();
  });

  it('выбор тикета сбрасывает ошибку создания — в форме ответа её нет', async () => {
    showSupport();
    ticketsApi.createTicket.mockRejectedValue(axios409);
    await submitCreate();
    await screen.findByText('support.errors.alreadyOpenTicket');
    fireEvent.click(screen.getByText('Тикет1'));
    await waitFor(() => expect(screen.queryByText('support.errors.alreadyOpenTicket')).toBeNull());
    // форма ответа открыта (есть textarea) — ошибки создания в DOM нет
    fireEvent.change(screen.getByPlaceholderText('support.replyPlaceholder'), {
      target: { value: 'ответ' },
    });
    expect(screen.queryByText('support.errors.alreadyOpenTicket')).toBeNull();
    expect(screen.queryByText('support.errors.createFailed')).toBeNull();
  });

  it('повторная отправка очищает прошлую ошибку до ответа бэка', async () => {
    showSupport();
    ticketsApi.createTicket.mockRejectedValue(axios500);
    await submitCreate();
    await screen.findByText('support.errors.createFailed');
    // submit сбрасывает formError до ответа — на время второго запроса чисто
    fireEvent.click(screen.getByText('support.send'));
    expect(screen.queryByText('support.errors.createFailed')).toBeNull();
  });

  it('отмена формы убирает и форму, и ошибку', async () => {
    showSupport();
    ticketsApi.createTicket.mockRejectedValue(axios409);
    await submitCreate();
    await screen.findByText('support.errors.alreadyOpenTicket');
    fireEvent.click(screen.getByText('common.cancel'));
    expect(screen.queryByText('support.errors.alreadyOpenTicket')).toBeNull();
    expect(screen.queryByText('support.createTicket')).toBeNull();
  });

  it('поздний 409 создания не показывается в форме ответа', async () => {
    const request = deferredRequest();
    ticketsApi.createTicket.mockReturnValueOnce(request.promise);
    const client = showSupport();
    await submitCreate();
    await waitFor(() => expect(ticketsApi.createTicket).toHaveBeenCalledTimes(1));

    await openReply();
    await settle(client, request, { error: axios409 });

    await waitFor(() => expect(ticketsApi.getTickets).toHaveBeenCalledTimes(2));
    expect(screen.getByPlaceholderText('support.replyPlaceholder')).toBeTruthy();
    expect(screen.queryByText('support.errors.alreadyOpenTicket')).toBeNull();
    expect(await screen.findByRole('heading', { name: 'Тикет1' })).toBeTruthy();
  });

  it('поздний 409 не возвращается после отмены и повторного открытия формы создания', async () => {
    const request = deferredRequest();
    ticketsApi.createTicket.mockReturnValueOnce(request.promise);
    const client = showSupport();
    await submitCreate();
    await waitFor(() => expect(ticketsApi.createTicket).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByRole('button', { name: 'common.cancel' }));
    fireEvent.click(screen.getByRole('button', { name: 'support.newTicket' }));
    await settle(client, request, { error: axios409 });

    expect(screen.getByRole('heading', { name: 'support.createTicket' })).toBeTruthy();
    expect(screen.queryByText('support.errors.alreadyOpenTicket')).toBeNull();
  });

  it('поздняя ошибка ответа не заменяет текущий 409 создания', async () => {
    const request = deferredRequest();
    ticketsApi.addMessage.mockReturnValueOnce(request.promise);
    ticketsApi.createTicket.mockRejectedValueOnce(axios409);
    const client = showSupport();
    await submitReply();
    await waitFor(() =>
      expect(ticketsApi.addMessage).toHaveBeenCalledWith(1, 'Ответ в тикет 1', undefined),
    );
    await submitCreate();
    await screen.findByText('support.errors.alreadyOpenTicket');

    await settle(client, request, { error: axios500 });

    expect(screen.queryByText('support.errors.replyFailed')).toBeNull();
    expect(screen.getByText('support.errors.alreadyOpenTicket')).toBeTruthy();
  });

  it('поздняя ошибка ответа не показывается в другом тикете', async () => {
    const request = deferredRequest();
    ticketsApi.addMessage.mockReturnValueOnce(request.promise);
    const client = showSupport();
    await submitReply();
    await waitFor(() => expect(ticketsApi.addMessage).toHaveBeenCalledTimes(1));

    await openReply('Тикет2');
    await settle(client, request, { error: axios500 });

    expect(screen.queryByText('support.errors.replyFailed')).toBeNull();
    expect(screen.getByRole('heading', { name: 'Тикет2' })).toBeTruthy();
  });

  it('позднее успешное создание обновляет список, но не уводит из выбранного тикета', async () => {
    const request = deferredRequest();
    ticketsApi.createTicket.mockReturnValueOnce(request.promise);
    const client = showSupport();
    await submitCreate();
    await waitFor(() => expect(ticketsApi.createTicket).toHaveBeenCalledTimes(1));
    await openReply();

    await settle(client, request, { data: { id: 3, title: 'Созданный тикет', status: 'open' } });

    await waitFor(() => expect(ticketsApi.getTickets).toHaveBeenCalledTimes(2));
    expect(screen.getByRole('heading', { name: 'Тикет1' })).toBeTruthy();
  });

  it('поздний успешный ответ обновляет отправной тикет, но не стирает черновик другого', async () => {
    const request = deferredRequest();
    ticketsApi.addMessage.mockReturnValueOnce(request.promise);
    const client = showSupport();
    await submitReply();
    await waitFor(() => expect(ticketsApi.addMessage).toHaveBeenCalledTimes(1));
    const reply = await openReply('Тикет2');
    fireEvent.change(reply, { target: { value: 'Черновик для тикета 2' } });

    await settle(client, request, { data: undefined });

    expect(client.getQueryState(['ticket', 1])?.isInvalidated).toBe(true);
    expect(client.getQueryState(['ticket', 2])?.isInvalidated).toBe(false);
    expect(reply.value).toBe('Черновик для тикета 2');
  });

  it('ошибка ответа остаётся видимой в тикете, из которого отправили', async () => {
    const request = deferredRequest();
    ticketsApi.addMessage.mockReturnValueOnce(request.promise);
    const client = showSupport();
    await submitReply();
    await waitFor(() => expect(ticketsApi.addMessage).toHaveBeenCalledTimes(1));

    await settle(client, request, { error: axios500 });

    expect(await screen.findByText('support.errors.replyFailed')).toBeTruthy();
  });
});
