import { fireEvent, render, screen } from '@testing-library/react';
import type { FormEvent } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { MessageInput } from './MessageInput.tsx';

describe('MessageInput', () => {
  function renderInput() {
    const onSubmit = vi.fn((event: FormEvent<HTMLFormElement>) => event.preventDefault());
    render(<MessageInput value="Hello" busy={false} onChange={() => undefined} onSubmit={onSubmit} />);
    return { input: screen.getByRole('textbox', { name: 'Message' }), onSubmit };
  }

  it('does not submit Enter while text composition is active', () => {
    const { input, onSubmit } = renderInput();
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('does not submit an IME boundary key reported as 229', () => {
    const { input, onSubmit } = renderInput();
    fireEvent.keyDown(input, { key: 'Enter', keyCode: 229, isComposing: false });
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('submits on Enter after composition ends', () => {
    const { input, onSubmit } = renderInput();
    fireEvent.keyDown(input, { key: 'Enter', isComposing: false });
    expect(onSubmit).toHaveBeenCalledOnce();
  });

  it('does not submit on Shift+Enter', () => {
    const { input, onSubmit } = renderInput();
    fireEvent.keyDown(input, { key: 'Enter', shiftKey: true });
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('hides the mic button when voice input is unsupported', () => {
    render(
      <MessageInput
        value="Hello"
        busy={false}
        voice={{ supported: false, status: 'idle', start: vi.fn(), stop: vi.fn() }}
        onChange={() => undefined}
        onSubmit={(event) => event.preventDefault()}
      />,
    );
    expect(screen.queryByRole('button', { name: /voice input/i })).not.toBeInTheDocument();
  });

  it('starts and stops voice input with accessible labels and disables Send while listening', () => {
    const start = vi.fn();
    const stop = vi.fn();
    const onSubmit = vi.fn((event: FormEvent<HTMLFormElement>) => event.preventDefault());
    const { rerender } = render(
      <MessageInput
        value="Hello"
        busy={false}
        voice={{ supported: true, status: 'idle', start, stop }}
        onChange={() => undefined}
        onSubmit={onSubmit}
      />,
    );

    const startButton = screen.getByRole('button', { name: 'Start voice input' });
    expect(startButton).toHaveAttribute('aria-pressed', 'false');
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(screen.queryByTestId('listening-bars')).not.toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Message' })).not.toHaveAttribute('readonly');
    expect(screen.getByRole('button', { name: 'Send message' })).toBeEnabled();

    fireEvent.click(startButton);
    expect(start).toHaveBeenCalledOnce();
    expect(screen.getByRole('textbox', { name: 'Message' })).toHaveFocus();

    rerender(
      <MessageInput
        value="Hello"
        busy={false}
        voice={{ supported: true, status: 'listening', start, stop }}
        onChange={() => undefined}
        onSubmit={onSubmit}
      />,
    );

    const stopButton = screen.getByRole('button', { name: 'Stop voice input' });
    expect(stopButton).toHaveAttribute('aria-pressed', 'true');
    const bars = screen.getByTestId('listening-bars');
    expect(bars).toHaveAttribute('aria-hidden', 'true');
    const barElements = Array.from(bars.children);
    expect(barElements).toHaveLength(5);
    for (const bar of barElements) {
      expect(bar).toHaveClass('listening-bar', 'motion-reduce:animate-none');
    }
    const delays = barElements.map((bar) => (bar as HTMLElement).style.animationDelay);
    expect(new Set(delays).size).toBe(5);
    const status = screen.getByRole('status');
    expect(status).toHaveTextContent('Listening…');
    expect(status).toHaveAttribute('aria-live', 'polite');
    const textarea = screen.getByRole('textbox', { name: 'Message' });
    expect(textarea).toHaveAttribute('readonly');
    expect(textarea).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Send message' })).toBeDisabled();

    fireEvent.keyDown(textarea, { key: 'Enter' });
    expect(stop).toHaveBeenCalledOnce();
    expect(onSubmit).not.toHaveBeenCalled();

    stop.mockClear();
    fireEvent.click(stopButton);
    expect(stop).toHaveBeenCalledOnce();
  });

  it('shows processing state with readOnly textarea and disabled controls', () => {
    const onSubmit = vi.fn((event: FormEvent<HTMLFormElement>) => event.preventDefault());
    const stop = vi.fn();
    render(
      <MessageInput
        value="Hello"
        busy={false}
        voice={{ supported: true, status: 'processing', start: vi.fn(), stop }}
        onChange={() => undefined}
        onSubmit={onSubmit}
      />,
    );

    const micButton = screen.getByRole('button', { name: 'Processing voice input' });
    expect(micButton).toBeDisabled();
    expect(micButton).toHaveAttribute('aria-busy', 'true');
    expect(screen.queryByTestId('listening-bars')).not.toBeInTheDocument();
    const status = screen.getByRole('status');
    expect(status).toHaveTextContent('Processing…');
    expect(status).toHaveAttribute('aria-live', 'polite');
    const textarea = screen.getByRole('textbox', { name: 'Message' });
    expect(textarea).toHaveAttribute('readonly');
    expect(screen.getByRole('button', { name: 'Send message' })).toBeDisabled();

    fireEvent.keyDown(textarea, { key: 'Enter' });
    expect(stop).not.toHaveBeenCalled();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('restores focus to textarea with caret at end when returning to idle from body or mic button', () => {
    const onSubmit = vi.fn((event: FormEvent<HTMLFormElement>) => event.preventDefault());
    const { rerender } = render(
      <MessageInput
        value="Hello"
        busy={false}
        voice={{ supported: true, status: 'processing', start: vi.fn(), stop: vi.fn() }}
        onChange={() => undefined}
        onSubmit={onSubmit}
      />,
    );

    // Simulate focus lost when the mic button was disabled during processing.
    document.body.focus();
    expect(document.activeElement).toBe(document.body);

    rerender(
      <MessageInput
        value="Hello world"
        busy={false}
        voice={{ supported: true, status: 'idle', start: vi.fn(), stop: vi.fn() }}
        onChange={() => undefined}
        onSubmit={onSubmit}
      />,
    );

    const textarea = screen.getByRole('textbox', { name: 'Message' }) as HTMLTextAreaElement;
    expect(textarea).toHaveFocus();
    expect(textarea.selectionStart).toBe('Hello world'.length);
    expect(textarea.selectionEnd).toBe('Hello world'.length);

    fireEvent.keyDown(textarea, { key: 'Enter' });
    expect(onSubmit).toHaveBeenCalledOnce();
  });

  it('does not steal focus from another control or when aborted by caller', () => {
    const external = document.createElement('button');
    external.textContent = 'Sidebar item';
    document.body.appendChild(external);
    try {
      const { rerender } = render(
        <MessageInput
          value="Hello"
          busy={false}
          voice={{
            supported: true,
            status: 'listening',
            start: vi.fn(),
            stop: vi.fn(),
            abortedByCallerRef: { current: false },
          }}
          onChange={() => undefined}
          onSubmit={(event) => event.preventDefault()}
        />,
      );

      external.focus();
      rerender(
        <MessageInput
          value="Hello world"
          busy={false}
          voice={{
            supported: true,
            status: 'idle',
            start: vi.fn(),
            stop: vi.fn(),
            abortedByCallerRef: { current: false },
          }}
          onChange={() => undefined}
          onSubmit={(event) => event.preventDefault()}
        />,
      );
      expect(external).toHaveFocus();

      // Caller-initiated abort (e.g. chat switch) must not refocus even from body.
      document.body.focus();
      rerender(
        <MessageInput
          value="Hello"
          busy={false}
          voice={{
            supported: true,
            status: 'listening',
            start: vi.fn(),
            stop: vi.fn(),
            abortedByCallerRef: { current: false },
          }}
          onChange={() => undefined}
          onSubmit={(event) => event.preventDefault()}
        />,
      );
      rerender(
        <MessageInput
          value="Hello"
          busy={false}
          voice={{
            supported: true,
            status: 'idle',
            start: vi.fn(),
            stop: vi.fn(),
            abortedByCallerRef: { current: true },
          }}
          onChange={() => undefined}
          onSubmit={(event) => event.preventDefault()}
        />,
      );
      expect(screen.getByRole('textbox', { name: 'Message' })).not.toHaveFocus();
    } finally {
      external.remove();
    }
  });

  it('replaces Send with Stop generating while streaming, does not submit, and returns focus to textarea', () => {
    const onStop = vi.fn();
    const onSubmit = vi.fn((event: FormEvent<HTMLFormElement>) => event.preventDefault());
    const { rerender } = render(
      <MessageInput
        value="Draft"
        busy={true}
        streaming={true}
        onChange={() => undefined}
        onSubmit={onSubmit}
        onStop={onStop}
      />,
    );

    const stopButton = screen.getByRole('button', { name: 'Stop generating' });
    expect(stopButton).toHaveAttribute('type', 'button');
    expect(screen.queryByRole('button', { name: 'Send message' })).not.toBeInTheDocument();

    fireEvent.click(stopButton);
    expect(onStop).toHaveBeenCalledOnce();
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByRole('textbox', { name: 'Message' })).toHaveFocus();

    rerender(
      <MessageInput
        value="Draft"
        busy={false}
        streaming={false}
        onChange={() => undefined}
        onSubmit={onSubmit}
        onStop={onStop}
      />,
    );

    const sendButton = screen.getByRole('button', { name: 'Send message' });
    expect(sendButton).toHaveAttribute('type', 'submit');
    expect(sendButton).not.toBe(stopButton);
    expect(screen.queryByRole('button', { name: 'Stop generating' })).not.toBeInTheDocument();
  });
});
