import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET(request: Request) {
  const backendUrl = process.env.INTERNAL_API_URL || process.env.NEXT_PUBLIC_API_URL;
  const storeDomain = request.headers.get('host');
  if (!backendUrl || !storeDomain) {
    return new Response(null, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3000);
  let res: Response;
  try {
    res = await fetch(`${backendUrl}/customer/store-info`, {
      cache: 'no-store',
      headers: { 'x-store-domain': storeDomain },
      signal: controller.signal,
    });
  } catch (error) {
    console.error('Failed to load store favicon settings:', error);
    return new Response(null, { status: 502, headers: { 'Cache-Control': 'no-store' } });
  } finally {
    clearTimeout(timer);
  }

  if (!res.ok) {
    return new Response(null, {
      status: res.status === 404 ? 404 : 502,
      headers: { 'Cache-Control': 'no-store' },
    });
  }

  let json: { data?: { favicon?: unknown } };
  try {
    json = await res.json();
  } catch (error) {
    console.error('Invalid store favicon response:', error);
    return new Response(null, { status: 502, headers: { 'Cache-Control': 'no-store' } });
  }

  const favicon = json?.data?.favicon;
  if (typeof favicon !== 'string' || !favicon.trim()) {
    return new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store' } });
  }

  const secureUrl = favicon.trim().replace(/^http:\/\//i, 'https://');
  const imgController = new AbortController();
  const imgTimer = setTimeout(() => imgController.abort(), 3000);
  try {
    const imgRes = await fetch(secureUrl, {
      cache: 'no-store',
      signal: imgController.signal,
    });
    if (imgRes.ok) {
      const buffer = await imgRes.arrayBuffer();
      const contentType = imgRes.headers.get('content-type') || 'image/png';
      return new Response(buffer, {
        status: 200,
        headers: {
          'Content-Type': contentType,
          'Cache-Control': 'no-store',
        },
      });
    }
  } catch (error) {
    console.error('Could not proxy configured store favicon; redirecting to its configured URL:', error);
  } finally {
    clearTimeout(imgTimer);
  }

  return NextResponse.redirect(secureUrl, 307);
}
