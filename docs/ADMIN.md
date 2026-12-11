# Panel de administración · NOIR Detailing

El panel está en **`/admin`**. Desde ahí el dueño del local cambia textos, fotos, servicios, precios, promociones y datos de contacto, y atiende las consultas del cotizador, sin tocar código.

## Cómo funciona (en una página)

```
Panel /admin ──(login Supabase Auth)──▶ Supabase
   │  edita el BORRADOR                     ├─ contenido: 'borrador' y 'publicado' (un documento JSON)
   │  "Publicar" ─────────────────────────▶ ├─ contenido_versiones (últimas 30 publicaciones)
   │                                         ├─ consultas + consulta_historial
   │                                         ├─ eventos (visitas y clics en WhatsApp)
   │                                         └─ Storage 'medios' (fotos)
   │
Web pública "/" ──▶ api/pagina.js ──lee 'publicado'──▶ arma el HTML con build/pagina.mjs
Cotizador ──▶ api/consultas.js ──recalcula el precio y guarda──▶ consultas ──▶ abre WhatsApp
```

- **Una sola fuente de verdad.** Todo el contenido es un documento JSON con la forma de `src/config/negocio.json` (que queda como respaldo si Supabase no responde). `src/js/contenido.js` lo normaliza y `src/js/calculo.js` es el **único** lugar donde se calcula un precio. Lo usan la web, la API y el simulador del panel.
- **Borrador y publicado.** El panel guarda en el borrador. **Vista previa** muestra la web con el borrador (incluso con cambios todavía sin guardar). **Publicar** lo copia a la web, que se actualiza en menos de un minuto (caché de 60 s en Vercel) sin volver a desplegar.
- **La web sigue igual.** El HTML se arma en el servidor con el mismo código de siempre, así que se ve sin JavaScript y conserva el diseño, las animaciones y el cotizador. El navegador recibe los datos en `<script id="datos-negocio">`.
- **Precio de tarjeta y precio del cotizador son campos distintos.** El “Desde” de cada servicio (`precio`) no entra en la fórmula. El cotizador usa `precioCotizador`.
- **Consultas.** Antes de abrir WhatsApp, el cotizador manda la selección a `/api/consultas` sin esperar respuesta, así WhatsApp abre al instante. El servidor recalcula el precio con lo publicado (ignora el total que manda el navegador), arma el mensaje con un código de referencia (`N-XXXXXX`) que viaja en el WhatsApp y la guarda.
- **Medición propia.** `/api/evento` registra visitas y clics en WhatsApp sin cookies y sin guardar la IP (solo un hash anónimo que cambia cada día).

## Gestión del negocio: Agenda, Trabajos, Cobros y Finanzas

Además de la web, el panel sirve para llevar el taller: turnos, trabajos, quién pagó y cuánto debe, gastos y resultado.

```
consulta del cotizador ─(Agendar turno)─▶ TURNO ──(Pasar a trabajo)──▶ TRABAJO
                                             │                            │
                                         seña (pago)  ── misma fila ──▶  pagos
                                                                          │
                                gastos ──────────────────────────────▶ FINANZAS
```

- **Cada dato se carga una vez.** Clientes y vehículos se reutilizan (el mismo teléfono en otro formato o la misma patente no crean duplicados). Los servicios no se copian a otra tabla: se eligen del catálogo de la web (Servicios y paquetes) y el turno guarda su id y su nombre.
- **Turno ≠ trabajo.** Un turno es una reserva. Cuando el cliente trae el auto, *Pasar a trabajo* crea el trabajo con el mismo cliente, vehículo, servicio y precio, sin volver a cargarlos. También se pueden crear trabajos sin turno.
- **La seña no se cuenta dos veces.** Un pago es una sola fila en `pagos`. Si se cobró como seña del turno, al pasar a trabajo esa misma fila queda asociada al trabajo: Finanzas la cuenta una vez, desde el día en que se cobró.
- **Saldo y “Pagado” son automáticos.** Se calculan en la base (vista `trabajos_saldo`) a partir de lo acordado y de los pagos no anulados. El estado del trabajo (pendiente, en curso, finalizado, entregado) y el estado de cobro (sin pagos, parcial, pagado) son independientes: un auto puede estar entregado y con saldo.
- **Reglas de cobro (en la base, no solo en la pantalla):** un turno o un presupuesto no son ingresos; un pago no puede superar el saldo; no se puede bajar el importe por debajo de lo cobrado; un pago registrado no se edita (se anula con motivo y queda en el historial); un trabajo o turno cancelado no acepta pagos nuevos. Nada se marca como cobrado solo: el administrador confirma que recibió el dinero (y, en transferencias, que está acreditada).
- **Resultado del período = pagos recibidos − gastos pagados.** Los gastos pendientes se muestran aparte y no restan hasta que se marcan como pagados. Es el resultado de la caja registrada, no una ganancia contable.
- **Agenda.** Vistas día, semana y mes; horarios libres según los días y franjas de atención, la cantidad de autos a la vez y los bloqueos (feriados, vacaciones). Si un turno queda fuera de horario, se superpone o cae en un bloqueo, la base no lo guarda hasta que el administrador lo confirma. La duración y el precio se sugieren al elegir el servicio (el precio con la misma fórmula del cotizador) y se pueden cambiar. Al reprogramar, el historial guarda de qué horario a qué horario se movió.
- **Hora de Argentina.** Fechas y horas se guardan como `timestamptz` y se muestran en `America/Argentina/Buenos_Aires` (UTC−3 todo el año). Importes: `numeric(14,2)`; el navegador trabaja en centavos enteros y las sumas las hace la base.
- **Dónde está cada cosa:** `supabase/migrations/20261125000001_gestion.sql` (tablas, reglas, funciones), `src/admin/gestion.js` y `gestion-ui.jsx` (utilidades y formularios compartidos), `src/admin/paginas/agenda.jsx`, `horarios.jsx`, `trabajos.jsx`, `clientes.jsx` y `finanzas.jsx`.

### Activar la gestión en Supabase (una vez)

Si la base ya tiene el panel instalado, solo hace falta la migración nueva:

1. En Supabase → **SQL Editor** → **New query**, pegá entero [`supabase/migrations/20261125000001_gestion.sql`](../supabase/migrations/20261125000001_gestion.sql) y tocá **Run**. No borra ni modifica nada de lo existente y se puede volver a correr.
2. Para comprobarlo, corré:
   ```sql
   select (select count(*) from public.agenda_config) as config,          -- 1
          (select count(*) from information_schema.tables
            where table_schema = 'public'
              and table_name in ('clientes','vehiculos','turnos','trabajos','pagos','gastos','agenda_bloqueos','gestion_historial')) as tablas;  -- 8
   ```
3. Entrá al panel: Agenda, Trabajos y Finanzas aparecen en el menú. Revisá primero **Agenda → Horarios** (se cargan los mismos horarios que muestra la web).

En una instalación nueva, `supabase/instalar.sql` ya la incluye.

## Seguridad

| Quién | Puede |
|---|---|
| Público (clave *publishable*) | Leer el contenido **publicado**. Nada más. |
| Usuario logueado que no está en `admins` | Lo mismo que el público. |
| Admin (está en la tabla `admins`) | Leer y editar el borrador, publicar, ver versiones, ver y gestionar consultas (**solo estado y notas**: el precio y los datos del cliente no se pueden cambiar) y subir o borrar fotos del bucket `medios`. Todo lo de Agenda, Trabajos, Cobros y Finanzas (clientes, turnos, pagos, gastos): nadie más puede leerlo ni escribirlo. |
| Servidor (clave *secret*, solo en `/api` y scripts) | Insertar consultas y eventos ya validados, leer lo publicado y dar de alta admins. |

- RLS activo en todas las tablas, más permisos explícitos por rol (`20261124000003_permisos.sql`): los proyectos nuevos de Supabase no dan permisos automáticos.
- La clave secreta nunca va con prefijo `VITE_`, así que Vite no la manda al navegador. No hay contraseñas en el código: los admins son usuarios de Supabase Auth.
- `/api/consultas` tiene trampa anti-bots, verifica el origen, acepta como máximo 10 consultas por hora por visitante y valida cada campo.
- `/admin` se sirve con `noindex`, sin caché y sin poder embeberse en otra página (`vercel.json`).

## Configurar Supabase (una sola vez)

1. **Crear el proyecto** en supabase.com.
2. **Base de datos:** en **SQL Editor**, pegar entero [`supabase/instalar.sql`](../supabase/instalar.sql) y tocar **Run**. Se puede volver a correr: no duplica nada ni pisa contenido. Crea tablas, índices, funciones, políticas RLS, permisos, el bucket `medios` y el contenido inicial (el de la demo, marcado como demo).
   - Si cambiás `src/config/negocio.json` o las migraciones, regenerá el archivo con `npm run db:sql`.
3. **Registro público apagado:** en **Authentication → Sign In / Providers**, apagar *Allow new users to sign up*.
4. **Links de recuperación de contraseña:** en **Authentication → URL Configuration**, poner como *Site URL* el dominio de la web y agregar `https://TU-DOMINIO/admin/` en *Redirect URLs*.
5. **Claves:** en **Project Settings → API Keys** están la *publishable* (pública) y una *secret*. Copiá `.env.example` como `.env` y completalo:
   ```
   VITE_SUPABASE_URL=https://xxxx.supabase.co
   VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_…
   SUPABASE_SECRET_KEY=sb_secret_…
   ```

## Crear el primer administrador

Opción A, desde la terminal (recomendada):

```bash
npm run crear-admin -- dueño@sulocal.com "Nombre"
```

Pide la contraseña por consola (mínimo 10 caracteres) y no la guarda en ningún lado. Si el usuario ya existe, solo le da permiso de admin.

Opción B, desde Supabase:
1. **Authentication → Users → Add user** (con contraseña y *Auto confirm*).
2. En el SQL Editor:
   ```sql
   insert into public.admins (user_id, email)
   select id, email from auth.users where email = 'dueño@sulocal.com';
   ```

Para quitar un admin: `delete from public.admins where email = '…';` (el usuario sigue existiendo, pero ya no entra al panel).

## Desarrollo local

```bash
npm install
npm run dev        # web en http://localhost:5173, panel en http://localhost:5173/admin/
npm run build      # genera dist/ (incluye dist/_plantilla.html para el servidor)
```

En desarrollo, `/api/*` corre las mismas funciones que en Vercel (middleware en `vite.config.js`).

## Desplegar en Vercel

1. En el proyecto de Vercel: **Settings → Environment Variables**, cargar `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY` y `SUPABASE_SECRET_KEY` (y opcionalmente `HUELLA_SAL`) para *Production* y *Preview*.
2. Hacer push a la rama conectada. `vercel.json` ya configura el build, la función que arma `/` en cada visita, `/admin` y los encabezados de seguridad.
3. Entrar a `https://TU-DOMINIO/admin/` con el usuario admin.
4. Revisar **Settings → Cron Jobs**: tiene que figurar `/api/keepalive` cada 2 días. Evita que Supabase gratis pause el proyecto por 7 días sin actividad (ver el README). Opcional: definir `CRON_SECRET` (solo *Production*) para que esa ruta solo responda al cron.

`SUPABASE_SECRET_KEY` (y `CRON_SECRET`) van **sin** prefijo `VITE_`: así nunca llegan al navegador. Marcalas como *Sensitive* en Vercel.

Si las variables de Supabase faltan, la web pública sigue funcionando con `src/config/negocio.json`, y el panel muestra un aviso de configuración.

## Pruebas

```bash
npm run dev                                  # en otra terminal
node pruebas/supabase.mjs http://localhost:5173   # 40 pruebas contra Supabase real (RLS, login, fotos, consultas, publicar, vista previa)
node pruebas/cotizador.mjs                   # todas las combinaciones del cotizador (3456 con el contenido de la demo)
```

Sin tocar Supabase (base en memoria, se borra al cerrar):

```bash
npm run test:db      # 81 pruebas de Agenda, Trabajos, Cobros, Finanzas y seguridad (RLS) sobre todas las migraciones
npm run dev:local    # el panel completo con una base local vacía: http://localhost:5196/admin/
                     # usuario admin@local.test · contraseña noir-local-2026 (solo existe en ese modo)
```

`dev:local` sirve para probar el panel con datos inventados sin que lleguen a la base real: `pruebas/supabase-local.mjs` emula el login y las funciones de Supabase sobre la misma base de pruebas, con los mismos permisos y políticas RLS.

`pruebas/supabase.mjs` necesita un admin de prueba en `.env.test` (`NOIR_TEST_EMAIL`, `NOIR_TEST_CLAVE`; el archivo está en `.gitignore`). Borra todo lo que crea y avisa si algo no se pudo borrar. Publica un cambio y lo revierte, así que el contenido publicado queda igual.

## Datos de demostración

El contenido inicial tiene `demo.activo = true`. El número de WhatsApp (`549XXXXXXXXXX`), la dirección, Instagram, los precios, las opiniones y las fotos de trabajos son **de ejemplo**:
- El panel lo avisa arriba de cada pantalla.
- Las opiniones y los trabajos llevan la marca “Ejemplo”, y la web aclara que las opiniones son de ejemplo.
- Al entregar la web: cargar los datos reales, reemplazar o desactivar las opiniones y fotos de ejemplo, y apagar el modo demo en **Datos del negocio**.

## Sumar un módulo nuevo

1. Si guarda contenido de la web: agregar la clave en `normalizar()` (`src/js/contenido.js`) y usarla en `build/pagina.mjs`. Si guarda registros propios (por ejemplo, turnos): crear una migración nueva en `supabase/migrations/` con su tabla, RLS y permisos.
2. Crear la pantalla en `src/admin/paginas/` (las de contenido usan `useEditor([...claves])` y `<BarraGuardar>`; las listas, `<ListaEditable>`).
3. Agregarla a `RUTAS` y `MENU` en `src/admin/rutas.jsx`.
