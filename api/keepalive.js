// GET /api/keepalive  →  mantiene despierto el proyecto de Supabase.
// En el plan gratis, Supabase pausa el proyecto después de 7 días sin actividad y el panel /admin
// deja de funcionar. Vercel Cron llama a esta ruta cada 2 días (ver "crons" en vercel.json) y hace
// una consulta mínima: con eso cuenta como actividad.
//
// Usa la clave secreta (SUPABASE_SECRET_KEY), que solo existe en el servidor; la respuesta no
// devuelve ningún dato de la base. Si está definida CRON_SECRET, Vercel la manda como
// "Authorization: Bearer …" y la ruta exige que coincida.
import { clienteServicio, env, hayServiceRole, responder } from '../server/base.mjs';

const LIMITE_MS = 8000;

export default async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return responder(res, 405, { ok: false, error: 'Método no permitido' }, { Allow: 'GET, HEAD' });

  const secreto = env('CRON_SECRET');
  if (secreto && req.headers.authorization !== `Bearer ${secreto}`) return responder(res, 401, { ok: false, error: 'No autorizado' });
  if (!hayServiceRole()) return responder(res, 500, { ok: false, error: 'Falta configurar VITE_SUPABASE_URL o SUPABASE_SECRET_KEY en el servidor' });

  const inicio = Date.now();
  try {
    const consulta = clienteServicio().from('contenido').select('clave').limit(1);
    const vencido = new Promise((_, rechazar) => setTimeout(() => rechazar(new Error(`Supabase no respondió en ${LIMITE_MS / 1000} s`)), LIMITE_MS));
    const { error } = await Promise.race([consulta, vencido]);
    if (error) throw error;
    return responder(res, 200, { ok: true, ms: Date.now() - inicio, en: new Date().toISOString() });
  } catch (e) {
    // 503: así el cron figura como fallido en Vercel (ej.: el proyecto ya estaba pausado).
    console.error('[keepalive]', e.message);
    return responder(res, 503, { ok: false, error: e.message });
  }
}
