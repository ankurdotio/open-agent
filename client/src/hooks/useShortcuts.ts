import { useEffect } from 'react';

type Handlers = {

    onNewChat: () => void;
    onFocusInput: () => void;
    onOpenSwitcher: () => void;
    onOpenHelp: () => void;

}

/** True when the target is a text field other than the message box. */

function isOtherField(target: EventTarget | null, messageBox: HTMLElement | null) {

    if (!(target instanceof HTMLElement) || target === messageBox){
        return false;
    }

    if (target instanceof HTMLInputElement){
        return !['checkbox', 'radio', 'button', 'submit'].includes(target.type);
    }

    const field = target.closest('textarea, select, [contenteditable]');

    return (
        field !== null &&
        (field.matches('textarea, select') ||
            field.getAttribute('contenteditable') !== 'false')
    );

}

export function useShortcuts(
    { onNewChat, onFocusInput, onOpenSwitcher, onOpenHelp }: Handlers,
    messageBox: { readonly current: HTMLElement | null },
    enabled = true,
  ) {
    useEffect(() => {
      function handleKeyDown(event: KeyboardEvent) {
        // Ignore unwanted keyboard events.
        if (
          event.defaultPrevented ||
          event.isComposing ||
          event.keyCode === 229 ||
          event.altKey
        ) {
          return;
        }

        const isModifierPressed = event.ctrlKey || event.metaKey;
        // Keep the browser from taking focus, even when a dialog already owns it.
        if (isModifierPressed && !event.shiftKey && event.key.toLowerCase() === 'k') {
          event.preventDefault();
          if (enabled && !event.repeat) onOpenSwitcher();
          return;
        }

        if (!enabled || event.repeat) return;
        const isOtherInput = isOtherField(event.target, messageBox.current);

        // Shift + Escape: Focus the message input.
        if (event.key === 'Escape' && event.shiftKey && !isModifierPressed) {
          event.preventDefault();
          event.stopPropagation();
          onFocusInput();
          return;
        }

        // Do not trigger shortcuts inside other input fields.
        if (!isModifierPressed || isOtherInput) return;

        // Ctrl/Cmd + Shift + O: Start a new chat.
        if (event.shiftKey && event.key.toLowerCase() === 'o') {
          event.preventDefault();
          event.stopPropagation();
          onNewChat();
          return;
        }

        // Ctrl/Cmd + /: Open help.
        if (event.key === '/') {
          event.preventDefault();
          event.stopPropagation();
          onOpenHelp();
        }
      }

      window.addEventListener('keydown', handleKeyDown, true);

      return () => {
        window.removeEventListener('keydown', handleKeyDown, true);
      };
    });
}
