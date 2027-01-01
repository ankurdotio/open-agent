type Props={
    top:number;
    left:number;
    onQuote:()=>void;
}

export function QuoteButton({top,left,onQuote}:Props){
    return(
        <button
        type="button"
      style={{ top, left }}
      onMouseDown={(event) => event.preventDefault()}
      onClick={onQuote}
      className="fixed z-50 rounded-full bg-surface px-4 py-2 text-sm shadow-lg transition-colors hover:bg-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
    
        >
            Quote
        </button>
    )
}