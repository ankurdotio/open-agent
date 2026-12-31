export function ReplyAnnouncer({ message }: { message: string }) {
  return (
    <p aria-live="polite" aria-atomic="true" className="sr-only inset-s-0 top-0 m-0" data-testid="reply-announcer">
      {message}
    </p>
  );
}