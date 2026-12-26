interface OfflineBannerProps {
    isOffline?: boolean;
}

const OfflineBanner = ({ isOffline = true }: OfflineBannerProps) => {
    if (!isOffline) return null;

    return (
        <div className="flex justify-center items-center">
            <div
                role="status"
                aria-live="assertive"
                className="flex w-1/2 items-center gap-3 rounded-lg border border-hover px-4 py-3 text-sm  justify-center bg-accent font-medium text-accent-text "
            >
                <span className="">You're offline. You can keep typing and send when you're back.</span>
            </div>
        </div>
    );
};

export default OfflineBanner;


