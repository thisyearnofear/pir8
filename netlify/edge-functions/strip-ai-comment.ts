// Strips Netlify's injected `ai-legible` promo HTML comment from document
// responses. The comment is inserted inside <head> ahead of our own tags and
// is an extra DOM node React did not render, which trips hydration (#418)
// intermittently on production only (deploy previews don't get the comment).
export default async function handler(request: Request, context: any) {
  const response = await context.next();
  const contentType = response.headers.get('content-type') || '';
  if (!contentType.includes('text/html')) return response;
  const html = await response.text();
  if (!html.includes('ai-legible')) return response;
  const stripped = html.replace(
    /<!-- This site is hosted on Netlify[\s\S]*?-->/g,
    '',
  );
  const headers = new Headers(response.headers);
  headers.delete('content-length');
  return new Response(stripped, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export const config = { path: '/*' };
