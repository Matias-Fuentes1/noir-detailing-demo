// Estado compartido del panel: sesión, borrador y lo publicado.
// El borrador es el documento que editan todas las pantallas de contenido; "Publicar" lo copia a la web.
import { useEffect, useState } from 'preact/hooks';
import { supabase, mensajeError } from './supabase.js';
import { normalizar } from '../js/contenido.js';

const oyentes = new Set();
export const estado = {
  sesion: null,
  usuario: null,
  esAdmin: false,
  cargandoSesion: true,
  errorConexion: '',       // el servidor no respondió al abrir el panel (se muestra con "Reintentar")
  borrador: null,          // documento normalizado
  borradorFecha: null,
  publicado: null,
  publicadoFecha: null,
  cargandoContenido: false,
  errorContenido: '',
  hayCambiosSinPublicar: false,
};

const avisar = () => oyentes.forEach((f) => f({ ...estado }));
export function actualizar(parcial) {
  Object.assign(estado, parcial);
  avisar();
}

export function useEstado() {
  const [s, set] = useState({ ...estado });
  useEffect(() => {
    oyentes.add(set);
    return () => oyentes.delete(set);
  }, []);
  return s;
}

const iguales = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// ---------------------------------------------------------------- conexión
// Si Supabase no responde (proyecto pausado, sin internet, URL mal configurada), las llamadas pueden
// quedar colgadas para siempre. Todo lo que se espera al abrir el panel pasa por este límite de 8 s.
export const TIEMPO_LIMITE = 8000;
const TIEMPO_ARRANQUE = 7000;
export const MENSAJE_SIN_SERVIDOR = 'No pudimos conectar con el servidor. Probá de nuevo en unos minutos.';

class ErrorConexion extends Error {}

export function conLimite(promesa, ms = TIEMPO_LIMITE) {
  let t;
  const vencido = new Promise((_, rechazar) => { t = setTimeout(() => rechazar(new ErrorConexion('timeout')), ms); });
  return Promise.race([promesa, vencido]).finally(() => clearTimeout(t));
}

// Errores de red (fetch que no llega, DNS, timeout) contra errores de autenticación (token inválido).
const esDeRed = (e) =>
  e instanceof ErrorConexion ||
  e?.name === 'AuthRetryableFetchError' ||
  e?.status === 0 ||
  /Failed to fetch|NetworkError|network|fetch failed|Load failed|ERR_NAME_NOT_RESOLVED/i.test(String(e?.message ?? e ?? ''));

// ---------------------------------------------------------------- sesión
let escuchando = false;

export async function iniciarSesion() {
  if (!supabase) return actualizar({ cargandoSesion: false });
  actualizar({ cargandoSesion: true, errorConexion: '' });
  try {
    // Un solo límite para todo el arranque (sesión + permiso de admin): contando la carga de la
    // página, la pantalla de error aparece antes de los 8 s.
    await conLimite(
      (async () => {
        const { data, error } = await supabase.auth.getSession();
        if (error) throw error;
        await aplicarSesion(data.session);
      })(),
      TIEMPO_ARRANQUE,
    );
  } catch (e) {
    if (esDeRed(e)) {
      console.warn('[admin] Supabase no respondió al abrir el panel:', e?.message ?? e);
      actualizar({ cargandoSesion: false, errorConexion: MENSAJE_SIN_SERVIDOR });
    } else {
      // El refresh token ya no sirve (vencido o revocado): se cierra la sesión local y se va al login.
      console.warn('[admin] La sesión guardada no es válida, se cierra:', e?.message ?? e);
      await cerrarSesionLocal();
    }
  }
  if (escuchando) return;
  escuchando = true;
  supabase.auth.onAuthStateChange((evento, sesion) => {
    if (evento === 'PASSWORD_RECOVERY') location.hash = '#/nueva-clave';
    if (evento === 'SIGNED_OUT') return actualizar({ sesion: null, usuario: null, esAdmin: false, borrador: null, publicado: null, cargandoSesion: false });
    if (evento === 'TOKEN_REFRESHED' || evento === 'SIGNED_IN') {
      aplicarSesion(sesion).catch((e) => (esDeRed(e) ? actualizar({ errorConexion: MENSAJE_SIN_SERVIDOR }) : cerrarSesionLocal()));
    }
  });
}

// "Reintentar" de la pantalla de error. Recarga la página: el cliente de Supabase puede tener un
// pedido de refresh trabado de antes, y empezar de cero es lo más confiable.
export function reintentarConexion() {
  location.reload();
}

// Borra la sesión guardada en este navegador sin llamar al servidor (funciona aunque esté caído).
async function cerrarSesionLocal() {
  try {
    await conLimite(supabase.auth.signOut({ scope: 'local' }), 3000);
  } catch {
    /* si ni eso responde, igual se limpia el estado del panel */
  }
  actualizar({ sesion: null, usuario: null, esAdmin: false, borrador: null, publicado: null, cargandoSesion: false, errorConexion: '' });
  if (location.hash && location.hash !== '#/nueva-clave') location.hash = '#/';
}

async function aplicarSesion(sesion) {
  if (!sesion) return actualizar({ sesion: null, usuario: null, esAdmin: false, cargandoSesion: false });
  if (estado.sesion?.user?.id === sesion.user.id && estado.esAdmin) return actualizar({ sesion });
  const { data: esAdmin, error } = await conLimite(supabase.rpc('es_admin'));
  if (error) throw error;
  actualizar({ sesion, usuario: sesion.user, esAdmin: esAdmin === true, cargandoSesion: false, errorConexion: '' });
  if (esAdmin === true) cargarContenido();
}

export async function entrar(email, clave) {
  let respuesta;
  try {
    respuesta = await conLimite(supabase.auth.signInWithPassword({ email, password: clave }));
  } catch (e) {
    throw new Error(esDeRed(e) ? MENSAJE_SIN_SERVIDOR : mensajeError(e));
  }
  const { data, error } = respuesta;
  if (error) throw new Error(esDeRed(error) ? MENSAJE_SIN_SERVIDOR : mensajeError(error));
  const { data: esAdmin, error: errAdmin } = await conLimite(supabase.rpc('es_admin')).catch((e) => ({ error: e }));
  if (errAdmin) throw new Error(esDeRed(errAdmin) ? MENSAJE_SIN_SERVIDOR : mensajeError(errAdmin));
  if (esAdmin !== true) {
    await supabase.auth.signOut();
    throw new Error('Esta cuenta existe, pero no tiene acceso al panel. Pedile a quien administra el sitio que te dé permiso.');
  }
  try {
    await aplicarSesion(data.session);
  } catch (e) {
    throw new Error(esDeRed(e) ? MENSAJE_SIN_SERVIDOR : mensajeError(e));
  }
}

export async function salir() {
  try {
    const { error } = await conLimite(supabase.auth.signOut());
    if (error) throw error;
  } catch {
    // Sin servidor no se puede revocar la sesión en Supabase: al menos se borra la de este navegador.
    await cerrarSesionLocal();
  }
  location.hash = '#/';
}

// ---------------------------------------------------------------- contenido
export async function cargarContenido() {
  actualizar({ cargandoContenido: true, errorContenido: '' });
  let respuesta;
  try {
    respuesta = await conLimite(supabase.from('contenido').select('clave, doc, actualizado_en'));
  } catch (e) {
    return actualizar({ cargandoContenido: false, errorContenido: esDeRed(e) ? MENSAJE_SIN_SERVIDOR : mensajeError(e) });
  }
  const { data, error } = respuesta;
  if (error) return actualizar({ cargandoContenido: false, errorContenido: esDeRed(error) ? MENSAJE_SIN_SERVIDOR : mensajeError(error) });
  const b = data.find((x) => x.clave === 'borrador');
  const p = data.find((x) => x.clave === 'publicado');
  if (!b) return actualizar({ cargandoContenido: false, errorContenido: 'La base no tiene contenido inicial. Corré la migración "contenido_inicial" (ver docs/ADMIN.md).' });
  const borrador = normalizar(b.doc);
  const publicado = p ? normalizar(p.doc) : null;
  actualizar({
    borrador,
    borradorFecha: b.actualizado_en,
    publicado,
    publicadoFecha: p?.actualizado_en ?? null,
    cargandoContenido: false,
    hayCambiosSinPublicar: !publicado || !iguales(borrador, publicado),
  });
}

// Guarda claves de primer nivel del documento en el borrador ({ servicios: [...] }).
export async function guardarBorrador(cambios) {
  const { data, error } = await supabase.rpc('guardar_borrador', { cambios });
  if (error) throw new Error(mensajeError(error));
  const borrador = normalizar({ ...estado.borrador, ...cambios });
  actualizar({ borrador, borradorFecha: data, hayCambiosSinPublicar: !estado.publicado || !iguales(borrador, estado.publicado) });
}

export async function publicar(nota) {
  const { data, error } = await supabase.rpc('publicar', { nota: nota || null });
  if (error) throw new Error(mensajeError(error));
  actualizar({ publicado: estado.borrador, publicadoFecha: data, hayCambiosSinPublicar: false });
}

export async function descartarBorrador() {
  const { error } = await supabase.rpc('descartar_borrador');
  if (error) throw new Error(mensajeError(error));
  await cargarContenido();
}

export async function token() {
  const { data } = await supabase.auth.getSession();
  return data.session?.access_token ?? '';
}
