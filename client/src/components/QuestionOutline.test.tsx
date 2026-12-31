import { MemoryRouter } from 'react-router-dom';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Message } from '../api/chats.ts';
import { AppHeader } from './AppHeader.tsx';
import { QuestionOutline } from './QuestionOutline.tsx';
import { ThemeProvider } from '../theme/ThemeProvider.tsx';

class MockIntersectionObserver implements IntersectionObserver {
  readonly root: Element | Document | null;
  readonly rootMargin: string;
  readonly scrollMargin = '0px';
  readonly thresholds: number[];
  static instances: MockIntersectionObserver[] = [];
  static options: IntersectionObserverInit[] = [];
  private readonly callback: IntersectionObserverCallback;
  constructor(callback: IntersectionObserverCallback, options: IntersectionObserverInit = {}) {
    this.callback = callback;
    this.root = options.root ?? null;
    this.rootMargin = options.rootMargin ?? '0px';
    this.thresholds = Array.isArray(options.threshold) ? options.threshold : [options.threshold ?? 0];
    MockIntersectionObserver.options.push(options);
    MockIntersectionObserver.instances.push(this);
  }
  observe = vi.fn();
  unobserve = vi.fn();
  disconnect = vi.fn();
  takeRecords = vi.fn(() => []);

  intersect(target: Element, isIntersecting = true, intersectionRatio = 1) {
    this.notify([{
      target,
      isIntersecting,
      intersectionRatio,
    }]);
  }

  intersectBatch(entries: Array<{ target: Element; isIntersecting: boolean; intersectionRatio?: number }>) {
    this.notify(entries);
  }

  notify(
    entries: Array<{ target: Element; isIntersecting: boolean; intersectionRatio?: number }>,
  ) {
    this.callback(entries.map(({ target, isIntersecting, intersectionRatio = 1 }) => ({
      target,
      isIntersecting,
      intersectionRatio,
    }) as IntersectionObserverEntry), this);
  }
}

class MockResizeObserver implements ResizeObserver {
  static instances: MockResizeObserver[] = [];
  private readonly callback: ResizeObserverCallback;
  private readonly targets = new Set<Element>();
  constructor(callback: ResizeObserverCallback) {
    this.callback = callback;
    MockResizeObserver.instances.push(this);
  }
  observe = vi.fn((target: Element) => {
    this.targets.add(target);
  });
  unobserve = vi.fn((target: Element) => {
    this.targets.delete(target);
  });
  disconnect = vi.fn(() => {
    this.targets.clear();
  });

  trigger() {
    this.callback(Array.from(this.targets, (target) => ({
      target,
      contentRect: target.getBoundingClientRect(),
    }) as ResizeObserverEntry), this);
  }
}

function setMobile(matches: boolean) {
  vi.stubGlobal('matchMedia', vi.fn((query: string) => ({
    matches: query.includes('max-width') ? matches : false,
  })));
}

function renderOutline(messages: Message[], open = true, chatId = 'chat-1', rootHeight?: number) {
  return render(
    <>
      <section
        ref={(element) => {
          if (element && rootHeight !== undefined) {
            Object.defineProperty(element, 'clientHeight', { configurable: true, value: rootHeight });
          }
        }}
        data-chat-scroll-container="true"
      >
        {messages.filter((message) => message.role === 'user').map((message) => (
          <article key={message.id} data-user-message="true" data-message-id={message.id}>{message.content}</article>
        ))}
      </section>
      <QuestionOutline open={open} chatId={chatId} messages={messages} onClose={vi.fn()} />
    </>,
  );
}

function setElementTop(element: HTMLElement, top: number, height = 20) {
  vi.spyOn(element, 'getBoundingClientRect').mockReturnValue({
    x: 0,
    y: top,
    top,
    bottom: top + height,
    left: 0,
    right: 100,
    width: 100,
    height,
    toJSON: () => ({}),
  } as DOMRect);
}

function setChatRootGeometry(root: HTMLElement, top = 0, height = 400) {
  Object.defineProperty(root, 'clientTop', { configurable: true, value: 0 });
  Object.defineProperty(root, 'clientHeight', { configurable: true, value: height });
  setElementTop(root, top);
}

function mockAnimationFrames() {
  let nextId = 0;
  const callbacks = new Map<number, FrameRequestCallback>();
  const cancel = vi.fn((id: number) => callbacks.delete(id));
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    nextId += 1;
    callbacks.set(nextId, callback);
    return nextId;
  });
  vi.stubGlobal('cancelAnimationFrame', cancel);
  const flush = () => {
    const pending = [...callbacks.values()];
    callbacks.clear();
    act(() => pending.forEach((callback) => callback(0)));
  };
  return { cancel, flush };
}

describe('QuestionOutline', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    MockIntersectionObserver.instances = [];
    MockIntersectionObserver.options = [];
    MockResizeObserver.instances = [];
  });

  it('opens through the AppHeader and shows questions in message order', async () => {
    setMobile(false);
    vi.stubGlobal('IntersectionObserver', MockIntersectionObserver);
    const messages: Message[] = [
      { id: 'u1', role: 'user', content: 'First question?' },
      { id: 'a1', role: 'assistant', content: 'Answer' },
      { id: 'u2', role: 'user', content: 'Second question?' },
      { id: 'u3', role: 'user', content: 'Third question?' },
    ];
    render(
      <MemoryRouter><ThemeProvider>
        <AppHeader textSize="default" onTextSizeChange={vi.fn()} onSearchClick={vi.fn()} title="Chat" chatId="chat-1" sidebarCollapsed={false} onMenuClick={vi.fn()} messages={messages} />
      </ThemeProvider></MemoryRouter>,
    );

    await userEvent.click(screen.getByRole('button', { name: 'Questions' }));
    expect(screen.getByRole('dialog', { name: 'Questions' })).toBeInTheDocument();
    const items = screen.getAllByRole('button', { name: /question\?/ });
    expect(items.map((item) => item.textContent)).toEqual(['First question?', 'Second question?', 'Third question?']);
  });

  it('scrolls and moves focus to the selected message, then highlights it', async () => {
    setMobile(false);
    vi.stubGlobal('IntersectionObserver', MockIntersectionObserver);
    const scrollIntoView = vi.fn();
    Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: scrollIntoView });
    const messages: Message[] = [
      { id: 'u1', role: 'user', content: 'First?' },
      { id: 'u2', role: 'user', content: 'Second?' },
    ];
    const onNavigate = vi.fn();

    render(
      <>
        {messages.map((message) => (
          <article key={message.id} tabIndex={-1} data-user-message="true" data-message-id={message.id}>{message.content}</article>
        ))}
        <QuestionOutline open chatId="chat-1" messages={messages} onClose={vi.fn()} onNavigate={onNavigate} />
      </>,
    );

    await userEvent.click(screen.getByRole('button', { name: 'Second?' }));
    const target = document.querySelector('[data-message-id="u2"]');
    expect(onNavigate).toHaveBeenCalledOnce();
    expect(scrollIntoView).toHaveBeenCalledWith({ behavior: 'smooth', block: 'center' });
    expect(document.activeElement).toBe(target);
    expect(target).toHaveClass('question-highlight');
  });

  it('closes with Escape and from the close control', () => {
    setMobile(false);
    vi.stubGlobal('IntersectionObserver', MockIntersectionObserver);
    const onClose = vi.fn();
    const messages: Message[] = [
      { id: 'u1', role: 'user', content: 'First?' },
      { id: 'u2', role: 'user', content: 'Second?' },
    ];
    render(
      <>
        {messages.map((message) => (
          <article key={message.id} data-user-message="true" data-message-id={message.id}>{message.content}</article>
        ))}
        <QuestionOutline open chatId="chat-1" messages={messages} onClose={onClose} />
      </>,
    );
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalled();

    const closeButtons = screen.getAllByRole('button', { name: 'Close questions' });
    fireEvent.click(closeButtons[closeButtons.length - 1]);
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('closes after selection on mobile and stays open on desktop', async () => {
    vi.stubGlobal('IntersectionObserver', MockIntersectionObserver);
    Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });
    const messages: Message[] = [
      { id: 'u1', role: 'user', content: 'First?' },
      { id: 'u2', role: 'user', content: 'Second?' },
    ];

    setMobile(true);
    const mobileClose = vi.fn();
    const { unmount } = render(
      <>
        {messages.map((message) => (
          <article key={message.id} data-user-message="true" data-message-id={message.id}>{message.content}</article>
        ))}
        <QuestionOutline open chatId="chat-1" messages={messages} onClose={mobileClose} />
      </>,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Second?' }));
    expect(mobileClose).toHaveBeenCalledOnce();
    unmount();

    setMobile(false);
    const desktopClose = vi.fn();
    render(
      <>
        {messages.map((message) => (
          <article key={message.id} data-user-message="true" data-message-id={message.id}>{message.content}</article>
        ))}
        <QuestionOutline open chatId="chat-1" messages={messages} onClose={desktopClose} />
      </>,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Second?' }));
    expect(desktopClose).not.toHaveBeenCalled();
  });

  it('shows new questions while open and resets open state for another chat', async () => {
    setMobile(false);
    vi.stubGlobal('IntersectionObserver', MockIntersectionObserver);
    const initial: Message[] = [
      { id: 'u1', role: 'user', content: 'First?' },
    ];
    const { rerender, unmount } = renderOutline(initial);
    rerender(
      <>
        {[
          ...initial,
          { id: 'u2', role: 'user', content: 'New question?' },
        ].filter((message) => message.role === 'user').map((message) => (
          <article key={message.id} data-user-message="true" data-message-id={message.id}>{message.content}</article>
        ))}
        <QuestionOutline open chatId="chat-1" messages={[
          ...initial,
          { id: 'u2', role: 'user', content: 'New question?' },
        ]} onClose={vi.fn()} />
      </>,
    );
    expect(screen.getByRole('button', { name: 'New question?' })).toBeInTheDocument();
    unmount();

    const header = render(
      <MemoryRouter><ThemeProvider>
        <AppHeader textSize="default" onTextSizeChange={vi.fn()} onSearchClick={vi.fn()} title="Chat" chatId="chat-1" sidebarCollapsed={false} onMenuClick={vi.fn()} messages={[
          ...initial,
          { id: 'u2', role: 'user', content: 'New question?' },
          { id: 'u-extra', role: 'user', content: 'Extra question?' },
        ]} />
      </ThemeProvider></MemoryRouter>,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Questions' }));
    expect(screen.getByRole('dialog', { name: 'Questions' })).toBeInTheDocument();

    header.rerender(
      <MemoryRouter><ThemeProvider>
        <AppHeader textSize="default" onTextSizeChange={vi.fn()} onSearchClick={vi.fn()} title="Another chat" chatId="chat-2" sidebarCollapsed={false} onMenuClick={vi.fn()} messages={[
          { id: 'u3', role: 'user', content: 'Different question?' },
          { id: 'u4', role: 'user', content: 'Another question?' },
          { id: 'u5', role: 'user', content: 'Third question?' },
        ]} />
      </ThemeProvider></MemoryRouter>,
    );
    expect(screen.queryByRole('dialog', { name: 'Questions' })).not.toBeInTheDocument();
  });

  it('updates aria-current from IntersectionObserver intersections', async () => {
    setMobile(false);
    vi.stubGlobal('IntersectionObserver', MockIntersectionObserver);
    const messages: Message[] = [
      { id: 'u1', role: 'user', content: 'First?' },
      { id: 'u2', role: 'user', content: 'Second?' },
    ];
    renderOutline(messages);

    const observer = MockIntersectionObserver.instances[0];
    const second = document.querySelector('[data-message-id="u2"]');
    if (!second) throw new Error('Second message missing');
    act(() => observer.intersect(second, true, 0.8));

    expect(await screen.findByRole('button', { name: 'Second?' })).toHaveAttribute('aria-current', 'true');
    expect(screen.getByRole('button', { name: 'First?' })).not.toHaveAttribute('aria-current');
  });

  it('maintains the active question across multiple observer updates', () => {
    setMobile(false);
    vi.stubGlobal('IntersectionObserver', MockIntersectionObserver);
    const messages: Message[] = [
      { id: 'u1', role: 'user', content: 'First?' },
      { id: 'u2', role: 'user', content: 'Second?' },
      { id: 'u3', role: 'user', content: 'Third?' },
    ];
    renderOutline(messages);
    const observer = MockIntersectionObserver.instances[0];
    const root = document.querySelector<HTMLElement>('[data-chat-scroll-container="true"]')!;
    const first = root.querySelector<HTMLElement>('[data-message-id="u1"]')!;
    const second = root.querySelector<HTMLElement>('[data-message-id="u2"]')!;
    setChatRootGeometry(root);
    setElementTop(first, 40, 200);
    setElementTop(second, 40, 80);

    act(() => observer.intersectBatch([
      { target: first, isIntersecting: true, intersectionRatio: 0.4 },
      { target: second, isIntersecting: true, intersectionRatio: 0.9 },
    ]));
    expect(screen.getByRole('button', { name: 'Second?' })).toHaveAttribute('aria-current', 'true');

    setElementTop(second, 500, 80);
    act(() => observer.intersectBatch([{ target: second, isIntersecting: false }]));
    expect(screen.getByRole('button', { name: 'First?' })).toHaveAttribute('aria-current', 'true');
  });

  it('disconnects observers and removes highlights on unmount', () => {
    setMobile(false);
    vi.stubGlobal('IntersectionObserver', MockIntersectionObserver);
    vi.stubGlobal('ResizeObserver', MockResizeObserver);
    const frames = mockAnimationFrames();
    const onClose = vi.fn();
    const messages: Message[] = [
      { id: 'u1', role: 'user', content: 'First?' },
      { id: 'u2', role: 'user', content: 'Second?' },
    ];
    const { unmount } = render(
      <section data-chat-scroll-container="true">
        {messages.map((message) => (
          <article key={message.id} tabIndex={-1} data-user-message="true" data-message-id={message.id}>{message.content}</article>
        ))}
        <QuestionOutline open chatId="chat-1" messages={messages} onClose={onClose} />
      </section>,
    );
    const observer = MockIntersectionObserver.instances[0];
    const resizeObserver = MockResizeObserver.instances[0];
    fireEvent.scroll(document.querySelector('[data-chat-scroll-container="true"]')!);
    unmount();
    expect(observer.disconnect).toHaveBeenCalled();
    expect(resizeObserver.disconnect).toHaveBeenCalled();
    expect(frames.cancel).toHaveBeenCalledOnce();
  });

  it('removes the Escape listener when closed', () => {
    setMobile(false);
    vi.stubGlobal('IntersectionObserver', MockIntersectionObserver);
    const onClose = vi.fn();
    const messages: Message[] = [
      { id: 'u1', role: 'user', content: 'First?' },
      { id: 'u2', role: 'user', content: 'Second?' },
    ];
    const { rerender } = render(
      <QuestionOutline open chatId="chat-1" messages={messages} onClose={onClose} />,
    );
    rerender(<QuestionOutline open={false} chatId="chat-1" messages={messages} onClose={onClose} />);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();
  });

  it('moves only one highlight on repeated question selection', async () => {
    setMobile(false);
    vi.stubGlobal('IntersectionObserver', MockIntersectionObserver);
    Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });
    const messages: Message[] = [
      { id: 'u1', role: 'user', content: 'First?' },
      { id: 'u2', role: 'user', content: 'Second?' },
    ];
    render(
      <>
        {messages.map((message) => (
          <article key={message.id} tabIndex={-1} data-user-message="true" data-message-id={message.id}>{message.content}</article>
        ))}
        <QuestionOutline open chatId="chat-1" messages={messages} onClose={vi.fn()} />
      </>,
    );

    await userEvent.click(screen.getByRole('button', { name: 'First?' }));
    await userEvent.click(screen.getByRole('button', { name: 'Second?' }));
    expect(document.querySelector('[data-message-id="u1"]')).not.toHaveClass('question-highlight');
    expect(document.querySelector('[data-message-id="u2"]')).toHaveClass('question-highlight');
  });

  it('does not request navigation when the selected message is missing', async () => {
    setMobile(false);
    vi.stubGlobal('IntersectionObserver', MockIntersectionObserver);
    const onNavigate = vi.fn();
    render(
      <QuestionOutline
        open
        chatId="chat-1"
        messages={[
          { id: 'missing-1', role: 'user', content: 'First?' },
          { id: 'missing-2', role: 'user', content: 'Second?' },
          { id: 'missing-3', role: 'user', content: 'Third?' },
        ]}
        onClose={vi.fn()}
        onNavigate={onNavigate}
      />,
    );

    await userEvent.click(screen.getByRole('button', { name: 'First?' }));
    expect(onNavigate).not.toHaveBeenCalled();
  });

  it('uses reduced-motion behavior for question scrolling', async () => {
    vi.stubGlobal('IntersectionObserver', MockIntersectionObserver);
    vi.stubGlobal('matchMedia', vi.fn((query: string) => ({
      matches: query.includes('prefers-reduced-motion') ? true : false,
    })));
    const scrollIntoView = vi.fn();
    Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: scrollIntoView });
    const messages: Message[] = [
      { id: 'u1', role: 'user', content: 'First?' },
      { id: 'u2', role: 'user', content: 'Second?' },
    ];
    render(
      <>
        {messages.map((message) => (
          <article key={message.id} tabIndex={-1} data-user-message="true" data-message-id={message.id}>{message.content}</article>
        ))}
        <QuestionOutline open chatId="chat-1" messages={messages} onClose={vi.fn()} />
      </>,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Second?' }));
    expect(scrollIntoView).toHaveBeenCalledWith({ behavior: 'auto', block: 'center' });
  });

  it('falls back to the nearest preceding question when all messages leave the intersection', () => {
    setMobile(false);
    vi.stubGlobal('IntersectionObserver', MockIntersectionObserver);
    renderOutline([
      { id: 'u1', role: 'user', content: 'First?' },
      { id: 'u2', role: 'user', content: 'Second?' },
    ]);
    const observer = MockIntersectionObserver.instances[0];
    const root = document.querySelector<HTMLElement>('[data-chat-scroll-container="true"]')!;
    const first = document.querySelector('[data-message-id="u1"]')!;
    const second = document.querySelector('[data-message-id="u2"]')!;
    setChatRootGeometry(root);
    setElementTop(first as HTMLElement, 80);
    setElementTop(second as HTMLElement, 500);
    act(() => observer.intersect(first, true, 0.8));
    expect(screen.getByRole('button', { name: 'First?' })).toHaveAttribute('aria-current', 'true');

    act(() => observer.intersect(first, false, 0));
    expect(screen.getByRole('button', { name: 'First?' })).toHaveAttribute('aria-current', 'true');
  });

  it('tracks one, multiple and newly visible messages in observer callbacks', () => {
    setMobile(false);
    vi.stubGlobal('IntersectionObserver', MockIntersectionObserver);
    renderOutline([
      { id: 'u1', role: 'user', content: 'First?' },
      { id: 'u2', role: 'user', content: 'Second?' },
      { id: 'u3', role: 'user', content: 'Third?' },
    ]);
    const observer = MockIntersectionObserver.instances[0];
    const root = document.querySelector<HTMLElement>('[data-chat-scroll-container="true"]')!;
    const first = root.querySelector<HTMLElement>('[data-message-id="u1"]')!;
    const second = root.querySelector<HTMLElement>('[data-message-id="u2"]')!;
    const third = root.querySelector<HTMLElement>('[data-message-id="u3"]')!;
    setChatRootGeometry(root);
    setElementTop(first, 130);
    setElementTop(second, 500);
    setElementTop(third as HTMLElement, 500);

    act(() => observer.intersect(first, true, 0.5));
    expect(screen.getByRole('button', { name: 'First?' })).toHaveAttribute('aria-current', 'true');

    setElementTop(first, 500, 200);
    setElementTop(second, 40, 80);
    act(() => observer.intersectBatch([
      { target: second, isIntersecting: true, intersectionRatio: 0.9 },
      { target: third, isIntersecting: true, intersectionRatio: 0.7 },
    ]));
    expect(screen.getByRole('button', { name: 'Second?' })).toHaveAttribute('aria-current', 'true');

    setElementTop(second, 500, 80);
    setElementTop(third, 130);
    act(() => observer.intersect(second, false, 0));
    expect(screen.getByRole('button', { name: 'Third?' })).toHaveAttribute('aria-current', 'true');

    setElementTop(first, -100);
    setElementTop(third as HTMLElement, 500);
    act(() => observer.intersectBatch([
      { target: first, isIntersecting: false, intersectionRatio: 0 },
      { target: third, isIntersecting: false, intersectionRatio: 0 },
    ]));
    expect(screen.getByRole('button', { name: 'First?' })).toHaveAttribute('aria-current', 'true');
    expect(screen.getByRole('button', { name: 'Third?' })).not.toHaveAttribute('aria-current');

    setElementTop(second as HTMLElement, 200);
    act(() => observer.intersect(second, true, 0.6));
    expect(screen.getByRole('button', { name: 'Second?' })).toHaveAttribute('aria-current', 'true');
  });

  it('keeps the question active while reading a long assistant response', () => {
    setMobile(false);
    vi.stubGlobal('IntersectionObserver', MockIntersectionObserver);
    const message = { id: 'q-long', role: 'user', content: 'Explain this fully?' } satisfies Message;
    render(
      <>
        <section data-chat-scroll-container="true">
          <article data-user-message="true" data-message-id={message.id}>{message.content}</article>
          <article data-testid="long-answer">A very long assistant response</article>
        </section>
        <QuestionOutline open chatId="chat-1" messages={[
          message,
          { id: 'a-long', role: 'assistant', content: 'A very long assistant response' },
        ]} onClose={vi.fn()} />
      </>,
    );
    const root = document.querySelector<HTMLElement>('[data-chat-scroll-container="true"]')!;
    const question = document.querySelector<HTMLElement>('[data-message-id="q-long"]')!;
    setChatRootGeometry(root);
    setElementTop(question, -2000);
    setElementTop(screen.getByTestId('long-answer'), -1800);

    act(() => MockIntersectionObserver.instances[0].intersect(question, false, 0));
    expect(screen.getByRole('button', { name: 'Explain this fully?' })).toHaveAttribute('aria-current', 'true');
  });

  it('activates Question 2 at the reading line and refreshes ratios while it remains intersecting', () => {
    setMobile(false);
    vi.stubGlobal('IntersectionObserver', MockIntersectionObserver);
    const frames = mockAnimationFrames();
    renderOutline([
      { id: 'ratio-1', role: 'user', content: 'Question 1?' },
      { id: 'ratio-2', role: 'user', content: 'Question 2?' },
      { id: 'ratio-3', role: 'user', content: 'Question 3?' },
    ]);
    const root = document.querySelector<HTMLElement>('[data-chat-scroll-container="true"]')!;
    const first = root.querySelector<HTMLElement>('[data-message-id="ratio-1"]')!;
    const second = root.querySelector<HTMLElement>('[data-message-id="ratio-2"]')!;
    const third = root.querySelector<HTMLElement>('[data-message-id="ratio-3"]')!;
    setChatRootGeometry(root);
    setElementTop(first, 40);
    setElementTop(second, 130);
    setElementTop(third, 700);

    act(() => MockIntersectionObserver.instances[0].intersectBatch([
      { target: first, isIntersecting: true, intersectionRatio: 1 },
      { target: second, isIntersecting: true, intersectionRatio: 0.2 },
    ]));
    expect(screen.getByRole('button', { name: 'Question 1?' })).toHaveAttribute('aria-current', 'true');

    setElementTop(first, 35);
    setElementTop(second, 40);
    fireEvent.scroll(root);
    frames.flush();

    expect(screen.getByRole('button', { name: 'Question 2?' })).toHaveAttribute('aria-current', 'true');
    expect(screen.getByRole('button', { name: 'Question 1?' })).not.toHaveAttribute('aria-current');
  });

  it('activates the only intersecting tall question in the exact live-browser geometry', () => {
    setMobile(false);
    vi.stubGlobal('IntersectionObserver', MockIntersectionObserver);
    renderOutline([
      { id: '6b336c5c2e8ea5ed0d90abf4', role: 'user', content: 'Question 1?' },
      { id: '6b336c7e2e8ea5ed0d90abfe', role: 'user', content: 'Question 2?' },
      { id: 'da60fab6-2cf8-4022-a4d3-16100a1843e2', role: 'user', content: 'Question 3?' },
    ], true, 'chat-1', 482);
    const root = document.querySelector<HTMLElement>('[data-chat-scroll-container="true"]')!;
    const first = root.querySelector<HTMLElement>('[data-message-id="6b336c5c2e8ea5ed0d90abf4"]')!;
    const second = root.querySelector<HTMLElement>('[data-message-id="6b336c7e2e8ea5ed0d90abfe"]')!;
    const third = root.querySelector<HTMLElement>('[data-message-id="da60fab6-2cf8-4022-a4d3-16100a1843e2"]')!;
    setChatRootGeometry(root, 72, 482);
    setElementTop(first, -802, 324);
    setElementTop(second, 229, 4384);
    setElementTop(third, 5109, 112);

    expect(MockIntersectionObserver.options[0]?.rootMargin).toBe('0px');
    act(() => MockIntersectionObserver.instances[0].intersectBatch([
      { target: first, isIntersecting: false, intersectionRatio: 0 },
      { target: second, isIntersecting: true, intersectionRatio: 0.0246 },
      { target: third, isIntersecting: false, intersectionRatio: 0 },
    ]));

    const questions = screen.getAllByRole('button', { name: /Question [123]\?/ });
    expect(questions.map((question) => question.getAttribute('aria-current'))).toEqual([
      null,
      'true',
      null,
    ]);

    act(() => MockIntersectionObserver.instances[0].notify([
      { target: second, isIntersecting: false, intersectionRatio: 0 },
      { target: third, isIntersecting: true, intersectionRatio: 1 },
    ]));
    expect(screen.getByRole('button', { name: 'Question 2?' })).toHaveAttribute('aria-current', 'true');
  });

  it('does not let a delayed observer callback override a newer scroll calculation', () => {
    setMobile(false);
    vi.stubGlobal('IntersectionObserver', MockIntersectionObserver);
    const frames = mockAnimationFrames();
    renderOutline([
      { id: 'late-1', role: 'user', content: 'Question 1?' },
      { id: 'late-2', role: 'user', content: 'Question 2?' },
      { id: 'late-3', role: 'user', content: 'Question 3?' },
    ]);
    const root = document.querySelector<HTMLElement>('[data-chat-scroll-container="true"]')!;
    const first = root.querySelector<HTMLElement>('[data-message-id="late-1"]')!;
    const second = root.querySelector<HTMLElement>('[data-message-id="late-2"]')!;
    const third = root.querySelector<HTMLElement>('[data-message-id="late-3"]')!;
    setChatRootGeometry(root);
    setElementTop(first, -500);
    setElementTop(second, -300);
    setElementTop(third, 130);

    fireEvent.scroll(root);
    frames.flush();
    expect(screen.getByRole('button', { name: 'Question 3?' })).toHaveAttribute('aria-current', 'true');

    act(() => MockIntersectionObserver.instances[0].notify([
      { target: second, isIntersecting: true, intersectionRatio: 1 },
      { target: third, isIntersecting: false, intersectionRatio: 0 },
    ]));
    expect(screen.getByRole('button', { name: 'Question 3?' })).toHaveAttribute('aria-current', 'true');
    expect(screen.getByRole('button', { name: 'Question 2?' })).not.toHaveAttribute('aria-current');
  });

  it('refreshes active state when chat message layout resizes', () => {
    setMobile(false);
    vi.stubGlobal('IntersectionObserver', MockIntersectionObserver);
    vi.stubGlobal('ResizeObserver', MockResizeObserver);
    const frames = mockAnimationFrames();
    renderOutline([
      { id: 'resize-1', role: 'user', content: 'Question 1?' },
      { id: 'resize-2', role: 'user', content: 'Question 2?' },
    ]);
    const root = document.querySelector<HTMLElement>('[data-chat-scroll-container="true"]')!;
    const first = root.querySelector<HTMLElement>('[data-message-id="resize-1"]')!;
    const second = root.querySelector<HTMLElement>('[data-message-id="resize-2"]')!;
    setChatRootGeometry(root);
    setElementTop(first, -500);
    setElementTop(second, 130);

    act(() => MockResizeObserver.instances[0].trigger());
    frames.flush();

    expect(screen.getByRole('button', { name: 'Question 2?' })).toHaveAttribute('aria-current', 'true');
    expect(screen.getByRole('button', { name: 'Question 1?' })).not.toHaveAttribute('aria-current');
  });

  it('changes active question from Question 1 to Question 2 to Question 3 on scroll', () => {
    setMobile(false);
    vi.stubGlobal('IntersectionObserver', MockIntersectionObserver);
    const frames = mockAnimationFrames();
    renderOutline([
      { id: 'step-1', role: 'user', content: 'Question 1?' },
      { id: 'step-2', role: 'user', content: 'Question 2?' },
      { id: 'step-3', role: 'user', content: 'Question 3?' },
    ]);
    const root = document.querySelector<HTMLElement>('[data-chat-scroll-container="true"]')!;
    const first = root.querySelector<HTMLElement>('[data-message-id="step-1"]')!;
    const second = root.querySelector<HTMLElement>('[data-message-id="step-2"]')!;
    const third = root.querySelector<HTMLElement>('[data-message-id="step-3"]')!;
    setChatRootGeometry(root);
    setElementTop(first, 130);
    setElementTop(second, 700);
    setElementTop(third, 1200);

    act(() => MockIntersectionObserver.instances[0].intersect(first, true, 0.8));
    expect(screen.getByRole('button', { name: 'Question 1?' })).toHaveAttribute('aria-current', 'true');

    setElementTop(first, -500);
    setElementTop(second, 130);
    fireEvent.scroll(root);
    frames.flush();
    expect(screen.getByRole('button', { name: 'Question 2?' })).toHaveAttribute('aria-current', 'true');

    setElementTop(second, -500);
    setElementTop(third, 130);
    fireEvent.scroll(root);
    frames.flush();
    expect(screen.getByRole('button', { name: 'Question 3?' })).toHaveAttribute('aria-current', 'true');
  });

  it('keeps the preceding question active between adjacent questions while scrolling', () => {
    setMobile(false);
    vi.stubGlobal('IntersectionObserver', MockIntersectionObserver);
    const frames = mockAnimationFrames();
    renderOutline([
      { id: 'adjacent-1', role: 'user', content: 'Earlier question?' },
      { id: 'adjacent-2', role: 'user', content: 'Later question?' },
    ]);
    const root = document.querySelector<HTMLElement>('[data-chat-scroll-container="true"]')!;
    const first = root.querySelector<HTMLElement>('[data-message-id="adjacent-1"]')!;
    const second = root.querySelector<HTMLElement>('[data-message-id="adjacent-2"]')!;
    setChatRootGeometry(root);
    setElementTop(first, 50);
    setElementTop(second, 210);
    act(() => MockIntersectionObserver.instances[0].intersectBatch([
      { target: first, isIntersecting: true, intersectionRatio: 1 },
      { target: second, isIntersecting: true, intersectionRatio: 0.5 },
    ]));
    expect(screen.getByRole('button', { name: 'Earlier question?' })).toHaveAttribute('aria-current', 'true');

    setElementTop(first, -50);
    setElementTop(second, 50);
    fireEvent.scroll(root);
    frames.flush();
    expect(screen.getByRole('button', { name: 'Later question?' })).toHaveAttribute('aria-current', 'true');
  });

  it('keeps the latest preceding question active at the bottom when all six questions are above the viewport', () => {
    setMobile(false);
    vi.stubGlobal('IntersectionObserver', MockIntersectionObserver);
    const questions = Array.from({ length: 6 }, (_, index) => ({
      id: `bottom-${index + 1}`,
      role: 'user' as const,
      content: `Bottom question ${index + 1}?`,
    }));
    renderOutline(questions);
    const root = document.querySelector<HTMLElement>('[data-chat-scroll-container="true"]')!;
    const userElements = Array.from(root.querySelectorAll<HTMLElement>('[data-user-message="true"]'));
    setChatRootGeometry(root);
    userElements.forEach((element, index) => setElementTop(element, -1200 + index * 100));

    act(() => MockIntersectionObserver.instances[0].intersectBatch(
      userElements.map((target) => ({ target, isIntersecting: false })),
    ));

    expect(screen.getByRole('button', { name: 'Bottom question 6?' })).toHaveAttribute('aria-current', 'true');
    expect(screen.getAllByRole('button', { name: /Bottom question/ })
      .filter((button) => button.hasAttribute('aria-current'))).toHaveLength(1);
  });

  it('selects the preceding question while scrolling between two user questions', () => {
    setMobile(false);
    vi.stubGlobal('IntersectionObserver', MockIntersectionObserver);
    renderOutline([
      { id: 'between-1', role: 'user', content: 'Before answer?' },
      { id: 'between-2', role: 'user', content: 'After answer?' },
    ]);
    const root = document.querySelector<HTMLElement>('[data-chat-scroll-container="true"]')!;
    const first = root.querySelector<HTMLElement>('[data-message-id="between-1"]')!;
    const second = root.querySelector<HTMLElement>('[data-message-id="between-2"]')!;
    setChatRootGeometry(root);
    setElementTop(first, 80);
    setElementTop(second, 600);
    const observer = MockIntersectionObserver.instances[0];

    act(() => observer.intersectBatch([
      { target: first, isIntersecting: false },
      { target: second, isIntersecting: false },
    ]));
    expect(screen.getByRole('button', { name: 'Before answer?' })).toHaveAttribute('aria-current', 'true');

    setElementTop(first, -600);
    setElementTop(second, 90);
    act(() => observer.intersectBatch([
      { target: first, isIntersecting: false },
      { target: second, isIntersecting: false },
    ]));
    expect(screen.getByRole('button', { name: 'After answer?' })).toHaveAttribute('aria-current', 'true');
  });

  it('clamps the active question to the first question when scrolled above it', () => {
    setMobile(false);
    vi.stubGlobal('IntersectionObserver', MockIntersectionObserver);
    renderOutline([
      { id: 'above-1', role: 'user', content: 'First in history?' },
      { id: 'above-2', role: 'user', content: 'Second in history?' },
    ]);
    const root = document.querySelector<HTMLElement>('[data-chat-scroll-container="true"]')!;
    const first = root.querySelector<HTMLElement>('[data-message-id="above-1"]')!;
    const second = root.querySelector<HTMLElement>('[data-message-id="above-2"]')!;
    setChatRootGeometry(root);
    setElementTop(first, 200);
    setElementTop(second, 600);

    act(() => MockIntersectionObserver.instances[0].intersectBatch([
      { target: first, isIntersecting: false },
      { target: second, isIntersecting: false },
    ]));

    expect(screen.getByRole('button', { name: 'First in history?' })).toHaveAttribute('aria-current', 'true');
    expect(screen.getByRole('button', { name: 'Second in history?' })).not.toHaveAttribute('aria-current');
  });

  it('resets the active question on chat switch and after messages are removed', () => {
    setMobile(false);
    vi.stubGlobal('IntersectionObserver', MockIntersectionObserver);
    const firstChatMessages: Message[] = [
      { id: 'old-1', role: 'user', content: 'Old first?' },
      { id: 'old-2', role: 'user', content: 'Old second?' },
    ];
    const { rerender } = renderOutline(firstChatMessages, true, 'chat-old');
    const oldObserver = MockIntersectionObserver.instances[0];

    rerender(
      <>
        <section data-chat-scroll-container="true">
          <article data-user-message="true" data-message-id="new-1">New first?</article>
          <article data-user-message="true" data-message-id="new-2">New second?</article>
        </section>
        <QuestionOutline open chatId="chat-new" messages={[
          { id: 'new-1', role: 'user', content: 'New first?' },
          { id: 'new-2', role: 'user', content: 'New second?' },
        ]} onClose={vi.fn()} />
      </>,
    );
    expect(oldObserver.disconnect).toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'New second?' })).toHaveAttribute('aria-current', 'true');
    act(() => oldObserver.intersect(document.createElement('article'), true, 1));
    expect(screen.getByRole('button', { name: 'New second?' })).toHaveAttribute('aria-current', 'true');

    rerender(
      <>
        <section data-chat-scroll-container="true">
          <article data-user-message="true" data-message-id="new-1">New first?</article>
        </section>
        <QuestionOutline open chatId="chat-new" messages={[
          { id: 'new-1', role: 'user', content: 'New first?' },
        ]} onClose={vi.fn()} />
      </>,
    );
    expect(screen.queryByRole('button', { name: 'New second?' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'New first?' })).toHaveAttribute('aria-current', 'true');
  });

  it('ignores callbacks from a disconnected observer', () => {
    setMobile(false);
    vi.stubGlobal('IntersectionObserver', MockIntersectionObserver);
    const { unmount } = renderOutline([
      { id: 'u1', role: 'user', content: 'First?' },
      { id: 'u2', role: 'user', content: 'Second?' },
    ]);
    const observer = MockIntersectionObserver.instances[0];
    unmount();

    const second = document.querySelector('[data-message-id="u2"]');
    if (second) act(() => observer.intersect(second, true, 1));
  });

  it('ignores an old observer callback after chat switching', () => {
    setMobile(false);
    vi.stubGlobal('IntersectionObserver', MockIntersectionObserver);
    const messages: Message[] = [
      { id: 'u1', role: 'user', content: 'Old first?' },
      { id: 'u2', role: 'user', content: 'Old second?' },
    ];
    const { rerender } = render(
      <QuestionOutline open chatId="chat-1" messages={messages} onClose={vi.fn()} />,
    );
    const oldObserver = MockIntersectionObserver.instances[0];
    rerender(
      <QuestionOutline open chatId="chat-2" messages={[
        { id: 'u3', role: 'user', content: 'New first?' },
      ]} onClose={vi.fn()} />,
    );
    act(() => {
      oldObserver.intersect(document.createElement('article'), true, 1);
    });
  });

  it('uses desktop keyboard navigation without trapping Tab', () => {
    setMobile(false);
    vi.stubGlobal('IntersectionObserver', MockIntersectionObserver);
    renderOutline([
      { id: 'u1', role: 'user', content: 'First?' },
      { id: 'u2', role: 'user', content: 'Second?' },
    ], true);
    const second = screen.getByRole('button', { name: 'Second?' });
    second.focus();
    fireEvent.keyDown(window, { key: 'Tab' });
    expect(document.activeElement).toBe(second);
  });

  it('contains Tab within the mobile modal', () => {
    setMobile(true);
    vi.stubGlobal('IntersectionObserver', MockIntersectionObserver);
    renderOutline([
      { id: 'u1', role: 'user', content: 'First?' },
      { id: 'u2', role: 'user', content: 'Second?' },
    ], true);
    const last = screen.getByRole('button', { name: 'Second?' });
    last.focus();
    fireEvent.keyDown(window, { key: 'Tab' });
    expect(document.activeElement).toBe(screen.getAllByRole('button', { name: 'Close questions' })[1]);

    const close = screen.getAllByRole('button', { name: 'Close questions' })[1];
    close.focus();
    fireEvent.keyDown(window, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(last);
  });

  it('captures the chat root and observes only current user messages', () => {
    setMobile(false);
    vi.stubGlobal('IntersectionObserver', MockIntersectionObserver);
    render(
      <>
        <article data-user-message="true" data-message-id="outside">Outside</article>
        <section data-chat-scroll-container="true">
          <article data-user-message="true" data-message-id="u1">First?</article>
          <article data-user-message="true" data-message-id="u2">Second?</article>
        </section>
        <QuestionOutline open chatId="chat-1" messages={[
          { id: 'u1', role: 'user', content: 'First?' },
          { id: 'a1', role: 'assistant', content: 'Answer' },
          { id: 'u2', role: 'user', content: 'Second?' },
        ]} onClose={vi.fn()} />
      </>,
    );
    const observer = MockIntersectionObserver.instances[0];
    const root = document.querySelector('[data-chat-scroll-container="true"]');
    expect(observer.root).toBe(root);
    expect(observer.observe).toHaveBeenCalledTimes(2);
  });

  it('restores the mobile Questions trigger after close, Escape and backdrop dismissal', async () => {
    setMobile(true);
    vi.stubGlobal('IntersectionObserver', MockIntersectionObserver);
    const messages: Message[] = [
      { id: 'u1', role: 'user', content: 'First?' },
      { id: 'u2', role: 'user', content: 'Second?' },
      { id: 'u3', role: 'user', content: 'Third?' },
    ];
    render(
      <MemoryRouter><ThemeProvider>
        <AppHeader textSize="default" onTextSizeChange={vi.fn()} onSearchClick={vi.fn()} title="Chat" chatId="chat-1" sidebarCollapsed={false} onMenuClick={vi.fn()} messages={messages} />
      </ThemeProvider></MemoryRouter>,
    );
    const trigger = screen.getByRole('button', { name: 'Questions' });
    await userEvent.click(trigger);
    await userEvent.click(screen.getAllByRole('button', { name: 'Close questions' })[1]);
    await waitFor(() => expect(document.activeElement).toBe(trigger));

    await userEvent.click(trigger);
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => expect(document.activeElement).toBe(trigger));

    await userEvent.click(trigger);
    await userEvent.click(screen.getAllByRole('button', { name: 'Close questions' })[0]);
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });

  it('restores the mobile trigger after question selection', async () => {
    setMobile(true);
    vi.stubGlobal('IntersectionObserver', MockIntersectionObserver);
    Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });
    const messages: Message[] = [
      { id: 'u1', role: 'user', content: 'First?' },
      { id: 'u2', role: 'user', content: 'Second?' },
      { id: 'u3', role: 'user', content: 'Third?' },
    ];
    render(
      <>
        {messages.map((message) => (
          <article key={message.id} tabIndex={-1} data-user-message="true" data-message-id={message.id}>{message.content}</article>
        ))}
        <MemoryRouter><ThemeProvider>
          <AppHeader textSize="default" onTextSizeChange={vi.fn()} onSearchClick={vi.fn()} title="Chat" chatId="chat-1" sidebarCollapsed={false} onMenuClick={vi.fn()} messages={messages} />
        </ThemeProvider></MemoryRouter>
      </>,
    );
    const trigger = screen.getByRole('button', { name: 'Questions' });
    await userEvent.click(trigger);
    await userEvent.click(screen.getByRole('button', { name: 'Second?' }));
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });

  it('restores the mobile trigger after chat switching', async () => {
    setMobile(true);
    vi.stubGlobal('IntersectionObserver', MockIntersectionObserver);
    Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });
    const messages: Message[] = [
      { id: 'u1', role: 'user', content: 'First?' },
      { id: 'u2', role: 'user', content: 'Second?' },
      { id: 'u3', role: 'user', content: 'Third?' },
    ];
    const header = render(
      <MemoryRouter><ThemeProvider>
        <AppHeader textSize="default" onTextSizeChange={vi.fn()} onSearchClick={vi.fn()} title="Chat" chatId="chat-1" sidebarCollapsed={false} onMenuClick={vi.fn()} messages={messages} />
      </ThemeProvider></MemoryRouter>,
    );
    const trigger = screen.getByRole('button', { name: 'Questions' });
    await userEvent.click(trigger);

    header.rerender(
      <MemoryRouter><ThemeProvider>
        <AppHeader textSize="default" onTextSizeChange={vi.fn()} onSearchClick={vi.fn()} title="Another chat" chatId="chat-2" sidebarCollapsed={false} onMenuClick={vi.fn()} messages={[
          { id: 'u4', role: 'user', content: 'Fourth?' },
          { id: 'u5', role: 'user', content: 'Fifth?' },
          { id: 'u6', role: 'user', content: 'Sixth?' },
        ]} />
      </ThemeProvider></MemoryRouter>,
    );
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });
});
vi.mock('../auth/AuthContext.tsx', () => ({ useAuth: () => ({ user: null }) }));
