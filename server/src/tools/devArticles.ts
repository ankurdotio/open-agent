    import { tool } from 'langchain';
    import {  z } from 'zod';

    const inputSchema = z.object({
    tag: z.string()
            .min(1)
            .max(30)
            .regex(/^[a-zA-Z0-9]+$/)
            .transform((value) => value.toLowerCase())  
            .describe(
                'DEV.to article tag. Use only letters and numbers, without spaces or symbols. Example: javascript', ),
    days: z.number()
            .min(1)
            .max(30)
            .default(7)
            .describe(
        'Number of past days to search for popular articles. Example: 7',
    ),
    limit: z.number()
            .min(1)
            .max(5)
            .default(3)
            .describe(
        'Maximum number of articles to return, between 1 and 5. Example: 3',
    ),
    });
    const responseSchema = z.array(
        z.object({
            title:z.string(),
            user:z.object({
                name:z.string(),
            }),
            reading_time_minutes:z.number(),
            positive_reactions_count:z.number(),
            url:z.string(),
        }),
    );
    export default tool(
        async({tag,days,limit})=>{
        // Api fetch logic
        const url = `https://dev.to/api/articles?tag=${tag}&top=${days}&per_page=${limit}`;


 let res: Response;
    try {
       res = await fetch(url, {
        signal: AbortSignal.timeout(10_000),
     });}
  catch (error){
     if (error instanceof Error && error.name === 'TimeoutError') {
    throw new Error('DEV.to request timed out after 10 seconds.', {
      cause: error,
    });
  }
  throw error;

  }
        //http response 
        if(!res.ok){
            throw new Error(`DEV.to API Error:${res.status}`);
        }
        //convert response into Json
        const data = await res.json().catch(() => null);;
        //Validate Api response using Zod

    const result = responseSchema.safeParse(data);
    if(!result.success){
        throw new Error("DEV.to API returned an invalid response.");
    }

    // Return a validate data
    const articles =  result.data;
    // when article is empty 
    if(articles.length===0){
  return `No popular DEV articles found for "${tag}" in the last ${days} days.`;
    }

    const formattedArticles = articles.map((article)=>{
        if (!article.url.startsWith('https://dev.to/')) {
    throw new Error('Invalid article URL returned by DEV.to.');
    }
        return {
            title:article.title.slice(0, 120),
            author:article.user.name,
            readingTime :article. reading_time_minutes,
            positiveReaction:article.positive_reactions_count,
            url: article.url,
        }
    
    })
    return JSON.stringify(formattedArticles, null, 2);
        },
        {
            name: 'dev_articles',
            description: 'Fetches popular DEV.to articles by tag and returns article details.',
            schema:inputSchema,
        },
    );