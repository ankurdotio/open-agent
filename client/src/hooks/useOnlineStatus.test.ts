
import { renderHook, act } from "@testing-library/react";
import { describe, it, expect, vi, afterEach } from "vitest";
import useOnlineStatus from "./useOnlineStatus";

describe("useOnlineStatus", () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it("should return false when starting offline", () => {
        vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);

        const { result } = renderHook(() => useOnlineStatus());

        expect(result.current).toBe(false);
    });

    it("should update status when going offline", () => {
        vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);

        const { result } = renderHook(() => useOnlineStatus());

        act(() => {
            window.dispatchEvent(new Event("offline"));
        });

        expect(result.current).toBe(false);
    });

    it("should update status when coming online", () => {
        vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);

        const { result } = renderHook(() => useOnlineStatus());

        act(() => {
            window.dispatchEvent(new Event("online"));
        });

        expect(result.current).toBe(true);
    });


    it("should remove event listeners on unmount", () => {
        const removeSpy = vi.spyOn(window, "removeEventListener");

        const { unmount } = renderHook(() => useOnlineStatus());

        unmount();

        expect(removeSpy).toHaveBeenCalledTimes(2);

        expect(removeSpy).toHaveBeenCalledWith(
            "online",
            expect.any(Function)
        );

        expect(removeSpy).toHaveBeenCalledWith(
            "offline",
            expect.any(Function)
        );
    });

});
