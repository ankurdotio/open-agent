import type { TextSize } from '../hooks/useTextSize';

interface TextSizeControlProps {
  value: TextSize;
  onChange: (size: TextSize) => void;
}

const sizes: TextSize[] = ['small', 'default', 'large'];

function TextSizeControl({ value, onChange }: TextSizeControlProps) {
  return (
    <div role="group" aria-label="Chat text size" className="flex shrink-0 items-center gap-1">
      {sizes.map((size) => (
        <button
          key={size}
          type="button"
          aria-label={`${size} text size`}
          aria-pressed={value === size}
          onClick={() => onChange(size)}
          className={`min-w-8 rounded-lg px-2 py-2 text-xs font-medium transition-colors sm:px-3 sm:text-sm ${
            value === size ? 'bg-accent text-accent-text' : 'text-muted hover:bg-hover'
          }`}
        >
          <span className="sm:hidden">{size === 'small' ? 'S' : size === 'default' ? 'D' : 'L'}</span>
          <span className="hidden sm:inline">{size.charAt(0).toUpperCase() + size.slice(1)}</span>
        </button>
      ))}
    </div>
  );
}

export default TextSizeControl;
