
import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
    vi,
} from 'vitest';

import pypiPackageInfo from './pypiPackageInfo.js';

describe('pypi package info tool', () => {
    const mockFetch = vi.fn();

    beforeEach(() => {
        vi.stubGlobal('fetch', mockFetch);
        mockFetch.mockReset();
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    const mockPackageResponse = {
        info: {
            name: 'requests',
            version: '2.34.2',
            summary: 'Python HTTP for Humans.',
            requires_python: '>=3.10',
            home_page: 'https://requests.readthedocs.io/',
        },
    };

    describe('successful execution', () => {
        it('should return package metadata for a valid package', async () => {
            mockFetch.mockResolvedValue({
                ok: true,
                status: 200,
                json: vi.fn().mockResolvedValue(mockPackageResponse),
            });

            const result = await pypiPackageInfo.invoke({
                packageName: 'requests',
            });

            expect(result).toContain('name: requests');
            expect(result).toContain('latest_version: 2.34.2');
            expect(result).toContain('summary: Python HTTP for Humans.');
            expect(result).toContain('requires_python: >=3.10');
            expect(result).toContain(
                'homepage: https://requests.readthedocs.io/',
            );

            expect(mockFetch).toHaveBeenCalledOnce();
            expect(mockFetch).toHaveBeenCalledWith(
                'https://pypi.org/pypi/requests/json',
                expect.objectContaining({
                    signal: expect.any(AbortSignal),
                }),
            );
        });

        it('should handle missing optional metadata', async () => {
            mockFetch.mockResolvedValue({
                ok: true,
                status: 200,
                json: vi.fn().mockResolvedValue({
                    info: {
                        name: 'example',
                        version: '1.0.0',
                    },
                }),
            });

            const result = await pypiPackageInfo.invoke({
                packageName: 'example',
            });

            expect(result).toContain('name: example');
            expect(result).toContain('latest_version: 1.0.0');
            expect(result).toContain('summary: not specified');
            expect(result).toContain('requires_python: not specified');
            expect(result).not.toContain('homepage:');
        });

        it('should use Homepage from project_urls when home_page is null', async () => {
            mockFetch.mockResolvedValue({
                ok: true,
                status: 200,
                json: vi.fn().mockResolvedValue({
                    info: {
                        name: 'requests',
                        version: '2.34.2',
                        summary: 'Python HTTP for Humans.',
                        requires_python: '>=3.10',
                        home_page: null,
                        project_urls: {
                            Homepage: 'https://requests.readthedocs.io/',
                        },
                    },
                }),
            });

            const result = await pypiPackageInfo.invoke({
                packageName: 'requests',
            });

            expect(result).toContain(
                'homepage: https://requests.readthedocs.io/',
            );
        });

    });

    describe('PyPI API errors', () => {
        it('should throw an error when package does not exist', async () => {
            mockFetch.mockResolvedValue({
                ok: false,
                status: 404,
            });

            await expect(
                pypiPackageInfo.invoke({
                    packageName: 'nonexistent-package-12345',
                }),
            ).rejects.toThrow(
                'PyPI has no package named "nonexistent-package-12345".',
            );
        });

        it('should throw an error for server errors', async () => {
            mockFetch.mockResolvedValue({
                ok: false,
                status: 500,
            });

            await expect(
                pypiPackageInfo.invoke({
                    packageName: 'requests',
                }),
            ).rejects.toThrow('PyPI lookup failed (HTTP 500).');
        });

        it('should throw an error for other unsuccessful HTTP responses', async () => {
            mockFetch.mockResolvedValue({
                ok: false,
                status: 503,
            });

            await expect(
                pypiPackageInfo.invoke({
                    packageName: 'requests',
                }),
            ).rejects.toThrow('PyPI lookup failed (HTTP 503).');
        });
    });

    describe('response validation', () => {
        it('should reject an invalid API response', async () => {
            mockFetch.mockResolvedValue({
                ok: true,
                status: 200,
                json: vi.fn().mockResolvedValue({
                    info: {
                        name: 123,
                        version: '1.0.0',
                    },
                }),
            });

            await expect(
                pypiPackageInfo.invoke({
                    packageName: 'requests',
                }),
            ).rejects.toThrow('Invalid response received from PyPI.');
        });

        it('should reject a response without info', async () => {
            mockFetch.mockResolvedValue({
                ok: true,
                status: 200,
                json: vi.fn().mockResolvedValue({
                    data: {},
                }),
            });

            await expect(
                pypiPackageInfo.invoke({
                    packageName: 'requests',
                }),
            ).rejects.toThrow('Invalid response received from PyPI.');
        });

        it('should reject malformed JSON', async () => {
            mockFetch.mockResolvedValue({
                ok: true,
                status: 200,
                json: vi.fn().mockRejectedValue(
                    new SyntaxError('Unexpected token'),
                ),
            });

            await expect(
                pypiPackageInfo.invoke({
                    packageName: 'requests',
                }),
            ).rejects.toThrow();
        });
    });

    describe('network errors', () => {
        it('should propagate network errors', async () => {
            mockFetch.mockRejectedValue(
                new TypeError('Failed to fetch'),
            );

            await expect(
                pypiPackageInfo.invoke({
                    packageName: 'requests',
                }),
            ).rejects.toThrow('Failed to fetch');
        });

        it('should propagate timeout errors', async () => {
            mockFetch.mockRejectedValue(
                new DOMException('The operation timed out', 'TimeoutError'),
            );

            await expect(
                pypiPackageInfo.invoke({
                    packageName: 'requests',
                }),
            ).rejects.toThrow('The operation timed out');
        });
    });

    describe('input validation', () => {
        it('should reject an empty package name', async () => {
            await expect(
                pypiPackageInfo.invoke({
                    packageName: '',
                }),
            ).rejects.toThrow();

            expect(mockFetch).not.toHaveBeenCalled();
        });

        it('should reject package names exceeding 100 characters', async () => {
            await expect(
                pypiPackageInfo.invoke({
                    packageName: 'a'.repeat(101),
                }),
            ).rejects.toThrow();

            expect(mockFetch).not.toHaveBeenCalled();
        });

        it('should reject package names containing invalid characters', async () => {
            await expect(
                pypiPackageInfo.invoke({
                    packageName: 'requests;malicious',
                }),
            ).rejects.toThrow();

            expect(mockFetch).not.toHaveBeenCalled();
        });
    });
});
