export default function OfflineBanner() {
    return (
        <p
            role="status"
            className="mx-auto mb-3 max-w-3xl rounded-card bg-accent-soft px-4 py-3 text-center text-sm font-medium text-accent"
        >
            You're offline. You can keep typing and send when you're back.
        </p>
    );
}