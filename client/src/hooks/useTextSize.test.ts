import { describe, it, expect, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useTextSize } from './useTextSize';

describe('useTextSize', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('should use default size initially', () => {
    const { result } = renderHook(() => useTextSize());

    expect(result.current.textSize).toBe('default');
  });

  it('should load saved text size', () => {
    localStorage.setItem('text-size', 'large');

    const { result } = renderHook(() => useTextSize());

    expect(result.current.textSize).toBe('large');
  });

  it('should use default for invalid saved size', () => {
    localStorage.setItem('text-size', 'extra-large');

    const { result } = renderHook(() => useTextSize());

    expect(result.current.textSize).toBe('default');
  });

  it('should change text size', () => {
    const { result } = renderHook(() => useTextSize());

    act(() => {
      result.current.setTextSize('large');
    });

    expect(result.current.textSize).toBe('large');
    expect(localStorage.getItem('text-size')).toBe('large');
  });
});
