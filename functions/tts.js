// Cloudflare Pages Function: GET /tts?t=<texto en alemán>
// Requiere: KV binding "AUDIO", secreto "GOOGLE_TTS_KEY" y (opcional) variable "VOICE".
export async function onRequestGet({ request, env }) {
  const q = new URL(request.url).searchParams, t = (q.get('t') || '').trim(), slow = q.get('r') == 'slow';
  if (!t || t.length > 120) return new Response('texto inválido', { status: 400 });

  // Solo se sintetiza lo que existe en data.json: así nadie puede gastar tu cuota con textos al azar
  const d = await (await env.ASSETS.fetch(new URL('/data.json', request.url))).json();
  const words = new Set(d.units.flatMap(u => u.words.map(w => w.split('|')[0])));
  const phrases = new Set(d.phrases.map(p => p.de));
  const m = t.match(/^(Ich bin|Du bist|Er ist|Sie ist|Es ist|Wir sind|Ihr seid|Sie sind) (.+)\.$/);
  if (!(words.has(t) || phrases.has(t) || (m && words.has(m[2])))) {
    return new Response('no permitido', { status: 403 });
  }

  const voice = env.VOICE || 'de-DE-Neural2-F';
  const key = 'v1:' + voice + (slow ? ':slow:' : ':') + t;
  let audio = await env.AUDIO.get(key, 'arrayBuffer');

  if (!audio) {
    // Tope mensual: si se acerca a la cuota gratuita de Google, deja de generar (la página usa la voz del navegador)
    const ukey = 'usage:' + new Date().toISOString().slice(0, 7);
    const used = parseInt((await env.AUDIO.get(ukey)) || '0', 10);
    if (used + t.length > parseInt(env.MAX_CHARS || '900000', 10)) {
      return new Response('límite mensual', { status: 429 });
    }
    const call = rate => fetch('https://texttospeech.googleapis.com/v1/text:synthesize', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': env.GOOGLE_TTS_KEY },
      body: JSON.stringify({ input: { text: t }, voice: { languageCode: 'de-DE', name: voice },
        audioConfig: rate ? { audioEncoding: 'MP3', speakingRate: rate } : { audioEncoding: 'MP3' } })
    });
    let r = await call(slow ? 0.65 : 0.9);
    if (!r.ok) r = await call(0); // algunas voces no aceptan velocidad: reintenta sin ella
    if (!r.ok) return new Response('error de voz', { status: 502 });
    const { audioContent } = await r.json();
    audio = Uint8Array.from(atob(audioContent), c => c.charCodeAt(0)).buffer;
    await env.AUDIO.put(key, audio);
    await env.AUDIO.put(ukey, String(used + t.length), { expirationTtl: 3456000 });
  }

  return new Response(audio, {
    headers: { 'Content-Type': 'audio/mpeg', 'Cache-Control': 'public, max-age=2592000' }
  });
}
