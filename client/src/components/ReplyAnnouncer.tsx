export function ReplyAnnouncer({ message }: { message: string }) {
  return (
    <p aria-live="polite" aria-atomic="true" className="sr-only" data-testid="reply-announcer">
      {message}
    </p>
  );
}