import { beforeEach, describe, expect, it, vi } from 'vitest';
import { registerSW } from 'virtual:pwa-register';
import { registerServiceWorker } from './registerSW';

vi.mock('virtual:pwa-register', () => ({
  registerSW: vi.fn(),
}));

describe('registerServiceWorker', () => {
  const onNeedRefresh = vi.fn();
  const onOfflineReady = vi.fn();
  const onRegistered = vi.fn();

  const updateSWMock = vi.fn() as ReturnType<typeof registerSW>;

  const mockedRegisterSW = vi.mocked(registerSW);

  beforeEach(() => {
    vi.clearAllMocks();
    mockedRegisterSW.mockReturnValue(updateSWMock);
  });

  it('should register the service worker immediately', () => {
    registerServiceWorker({
      onNeedRefresh,
      onOfflineReady,
    });

    expect(mockedRegisterSW).toHaveBeenCalledWith(
      expect.objectContaining({
        immediate: true,
      }),
    );
  });

  it('should pass the onNeedRefresh callback', () => {
    registerServiceWorker({
      onNeedRefresh,
      onOfflineReady,
    });

    expect(mockedRegisterSW).toHaveBeenCalledWith(
      expect.objectContaining({
        onNeedRefresh,
      }),
    );
  });

  it('should pass the onOfflineReady callback', () => {
    registerServiceWorker({
      onNeedRefresh,
      onOfflineReady,
    });

    expect(mockedRegisterSW).toHaveBeenCalledWith(
      expect.objectContaining({
        onOfflineReady,
      }),
    );
  });

  it('should pass the onRegistered callback', () => {
    registerServiceWorker({
      onNeedRefresh,
      onOfflineReady,
      onRegistered,
    });

    expect(mockedRegisterSW).toHaveBeenCalledWith(
      expect.objectContaining({
        onRegistered,
      }),
    );
  });

  it('should return the updateSW function', () => {
    const result = registerServiceWorker({
      onNeedRefresh,
      onOfflineReady,
    });

    expect(result).toBe(updateSWMock);
  });

  it('should log registration errors', () => {
    const consoleErrorSpy = vi
      .spyOn(console, 'error')
      .mockImplementation(() => {});

    const error = new Error('Registration failed');

    try {
      registerServiceWorker({
        onNeedRefresh,
        onOfflineReady,
      });

      const registrationOptions =
        mockedRegisterSW.mock.calls[0]?.[0];

      expect(registrationOptions).toBeDefined();

      registrationOptions?.onRegisterError?.(error);

      expect(consoleErrorSpy).toHaveBeenCalledWith(
        'Service worker registration failed:',
        error,
      );
    } finally {
      consoleErrorSpy.mockRestore();
    }
  });
});
