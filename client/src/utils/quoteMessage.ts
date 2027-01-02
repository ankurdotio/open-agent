export const MAX_QUOTE_LENGTH=1000;
export const MAX_MESSAGE_LENGTH=4000;

export function truncateQuote(quote:string):string{
  return quote.slice(0,MAX_QUOTE_LENGTH);
}

export function buildQuotedMessage(quote:string,message:string):string{
  const selectedText=truncateQuote(quote);

  if(!selectedText){
    return message;
  }

  const quoteLines=selectedText.replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => `> ${line}`);

    return `${quoteLines.join("\n")}\n\n${message}`
}