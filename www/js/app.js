/* Círculo Silencioso · app principal
 * Rutas (hash): #/login  #/registro  #/recuperar  #/nueva-clave  #/inicio
 *               #/tema/<id>  #/video/<id>  #/recargar  #/notificaciones
 *               #/perfil  #/sugerencias  #/salas  #/sala/<id>  #/privado/<id>
 *               #/admin/...  (panel en admin.js)
 */
(function () {
  'use strict';

  const sb = window.supabase.createClient(CONFIG.supabaseUrl, CONFIG.supabaseKey, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, flowType: 'pkce' }
  });

  // Los correos de Supabase (confirmar cuenta / recuperar contraseña) llevan
  // un enlace que vuelve a la app por este esquema (ver scripts/configure-native.js)
  const REDIRECCION = 'com.circulosilencioso.aula://auth';

  const estado = { sesion: null, perfil: null, config: null, noLeidas: 0, mensajesNoLeidos: 0, alSalir: null };
  const totalCampana = () => estado.noLeidas + estado.mensajesNoLeidos;
  const $app = document.getElementById('app');
  const $nav = document.getElementById('nav');
  const RUTAS_PUBLICAS = ['login', 'registro', 'recuperar'];
  const Nativo = (window.Capacitor && window.Capacitor.Plugins) || {};

  // ---------------------------------------------------------------- utilidades
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const ICONO = {
    volver: '<svg viewBox="0 0 24 24"><path d="M15 18l-6-6 6-6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    play: '<svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>',
    candado: '<svg viewBox="0 0 24 24"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>',
    campana: '<svg viewBox="0 0 24 24"><path d="M6 16V11a6 6 0 0 1 12 0v5l2 2H4z"/><path d="M10 20a2 2 0 0 0 4 0"/></svg>'
  };

  function ir(ruta) { location.hash = '#/' + ruta; }

  function duracion(seg) {
    if (!seg) return '';
    const h = Math.floor(seg / 3600), m = Math.floor((seg % 3600) / 60);
    return h ? `${h} h ${m} min` : `${m} min`;
  }

  function fecha(iso) {
    return new Date(iso).toLocaleDateString('es-VE', { day: '2-digit', month: 'short', year: 'numeric' });
  }

  const dinero = (n, moneda) =>
    `${Number(n).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${esc(moneda || '')}`;

  let toastTimer;
  function aviso(msg, tipo) {
    const t = document.getElementById('toast');
    t.textContent = msg;
    t.className = 'toast' + (tipo === 'error' ? ' error' : '');
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, 3500);
  }

  function traducirError(err) {
    const m = (err && (err.message || err.error_description)) || String(err || '');
    const tabla = [
      [/invalid login credentials/i, 'Correo o contraseña incorrectos.'],
      [/email not confirmed/i, 'Debes confirmar tu correo: abre el enlace que te enviamos.'],
      [/user already registered|already been registered/i, 'Ese correo ya está registrado. Inicia sesión.'],
      [/password should be at least/i, 'La contraseña debe tener al menos 8 caracteres.'],
      [/weak|pwned|leaked|compromised/i, 'Esa contraseña es muy débil o apareció en filtraciones de internet. Elige otra.'],
      [/rate limit|too many|security purposes/i, 'Demasiados intentos. Espera unos minutos e inténtalo de nuevo.'],
      [/token has expired|otp.*(expired|invalid)|invalid.*otp|link.*(invalid|expired)/i, 'El código o enlace es incorrecto o ya venció.'],
      [/unable to validate email|invalid email/i, 'El correo no es válido.'],
      [/failed to fetch|network|load failed/i, 'Sin conexión. Revisa tu internet.'],
      [/same.*password|should be different/i, 'La nueva contraseña debe ser distinta a la anterior.'],
      [/banned/i, 'Tu cuenta está suspendida. Si crees que es un error, contacta al administrador.']
    ];
    for (const [re, txt] of tabla) if (re.test(m)) return txt;
    return m || 'Ocurrió un error. Inténtalo de nuevo.';
  }

  function cargando() { $app.innerHTML = '<div class="cargando"><div class="giro"></div></div>'; }

  function barra(titulo, opciones) {
    const o = opciones || {};
    const izq = o.volver
      ? `<button class="volver" data-volver aria-label="Volver">${ICONO.volver}</button>`
      : '<img class="mini-logo" src="img/logo.jpg" alt="">';
    const derecha = estado.perfil ? `
      <a class="campana" href="#/notificaciones" aria-label="Notificaciones">${ICONO.campana}
        <span class="punto" ${totalCampana() ? '' : 'hidden'}>${totalCampana()}</span></a>
      <a class="saldo" href="#/recargar" aria-label="Saldo de tokens"><span class="moneda"></span><span data-saldo>${estado.perfil.saldo_tokens}</span></a>` : '';
    return `<header class="barra">${izq}<div class="barra-titulo"><h1>${esc(titulo)}</h1><small class="version">v${esc(CONFIG.version)}</small></div>${derecha}</header>`;
  }

  // Actualiza saldo y contador de notificaciones sin redibujar la pantalla
  function refrescarBarra() {
    document.querySelectorAll('[data-saldo]').forEach((e) => { e.textContent = estado.perfil ? estado.perfil.saldo_tokens : ''; });
    document.querySelectorAll('.campana .punto').forEach((e) => { e.textContent = totalCampana(); e.hidden = !totalCampana(); });
  }

  function enlazarVolver() {
    const b = $app.querySelector('[data-volver]');
    if (b) b.onclick = () => (history.length > 1 ? history.back() : ir('inicio'));
  }

  // Diálogo inferior. "campos" (opcional) es HTML de un formulario; si se pasa,
  // al aceptar devuelve el FormData en lugar de true.
  function dialogo({ titulo, texto, aceptar, cancelar = 'Cancelar', campos, peligro }) {
    return new Promise((resolver) => {
      const fondo = document.createElement('div');
      fondo.className = 'fondo-dialogo';
      fondo.innerHTML = `<form class="dialogo" role="dialog" aria-modal="true" novalidate>
        <h3>${esc(titulo)}</h3>${texto ? `<p>${esc(texto)}</p>` : ''}
        ${campos || ''}
        <div class="acciones">
          ${aceptar ? `<button class="btn${peligro ? ' peligro' : ''}" type="submit">${esc(aceptar)}</button>` : ''}
          <button class="btn sec" type="button" data-no>${esc(cancelar)}</button>
        </div></form>`;
      const form = fondo.querySelector('form');
      const cerrar = (v) => { fondo.remove(); resolver(v); };
      fondo.addEventListener('click', (e) => { if (e.target === fondo) cerrar(false); });
      form.onsubmit = (e) => { e.preventDefault(); cerrar(campos ? new FormData(form) : true); };
      form.querySelector('[data-no]').onclick = () => cerrar(false);
      document.body.appendChild(fondo);
      const primero = form.querySelector('input, textarea, select');
      if (primero) primero.focus();
    });
  }

  // Bloquea el botón mientras corre una acción y muestra errores en el formulario
  async function enviar(form, accion) {
    const btn = form.querySelector('button[type=submit]');
    const err = form.querySelector('.error');
    err.textContent = '';
    btn.disabled = true;
    try { await accion(); }
    catch (e) { err.textContent = traducirError(e); }
    finally { btn.disabled = false; }
  }

  // Reduce una foto (máx. 1600 px, JPEG) antes de subirla
  async function comprimirImagen(archivo) {
    const bmp = await createImageBitmap(archivo);
    const escala = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
    const lienzo = document.createElement('canvas');
    lienzo.width = Math.round(bmp.width * escala);
    lienzo.height = Math.round(bmp.height * escala);
    lienzo.getContext('2d').drawImage(bmp, 0, 0, lienzo.width, lienzo.height);
    return await new Promise((r) => lienzo.toBlob(r, 'image/jpeg', 0.85));
  }

  // ------------------------------------------------------------------ datos
  async function cargarPerfil() {
    if (!estado.sesion) { estado.perfil = null; return; }
    const { data, error } = await sb.from('perfiles').select('*').eq('id', estado.sesion.user.id).single();
    if (error) throw error;
    if (!data.activo) {
      await expulsar(data.suspendido_motivo);
      throw new Error('Tu cuenta está suspendida.');
    }
    estado.perfil = data;
    $nav.querySelector('[data-ruta=admin]').hidden = data.rol !== 'admin';
    refrescarBarra();
  }

  // Cuenta suspendida por el administrador: se cierra la sesión y se explica en el login
  async function expulsar(motivo) {
    if (estado.expulsando) return;
    estado.expulsando = true;
    estado.mensajeSalida = 'Tu cuenta fue suspendida por el administrador' + (motivo ? `. Motivo: ${motivo.replace(/[.\s]+$/, '')}.` : '.') +
      ' Si crees que es un error, contacta al administrador.';
    document.querySelectorAll('.fondo-dialogo').forEach((d) => d.remove());
    try { await sb.auth.signOut({ scope: 'local' }); } catch (e) { /* la sesión ya no existe en el servidor */ }
    estado.expulsando = false;
    estado.perfil = null; estado.sesion = null;
    dejarDeEscuchar();
    if (location.hash !== '#/login') ir('login'); else vistaLogin();
  }

  // Revisión periódica: si el administrador suspende la cuenta, la app sale sola
  setInterval(() => {
    if (estado.sesion && estado.perfil && document.visibilityState === 'visible') cargarPerfil().catch(() => {});
  }, 60000);

  async function cargarConfig() {
    if (estado.config) return estado.config;
    const { data } = await sb.from('configuracion').select('*').eq('id', 1).maybeSingle();
    estado.config = data || { dias_usuario_nuevo: 0 };
    return estado.config;
  }

  function esUsuarioNuevo() {
    if (!estado.perfil || !estado.config) return false;
    const limite = Date.now() - estado.config.dias_usuario_nuevo * 86400000;
    return new Date(estado.perfil.creado_en).getTime() > limite;
  }

  async function copiarTexto(texto, msg) {
    try { await navigator.clipboard.writeText(texto); aviso(msg); }
    catch (e) { aviso('No se pudo copiar. Mantén presionado el texto para copiarlo.', 'error'); }
  }

  const TIPO = { tema: 'Tema', taller: 'Taller', curso: 'Curso' };

  // Países (código ISO de 2 letras): nombre en español y bandera
  const CODIGOS_PAIS = ('AD AE AF AG AI AL AM AO AR AS AT AU AW AZ BA BB BD BE BF BG BH BI BJ BM BN BO BR BS BT BW BY BZ CA CD CF CG ' +
    'CH CI CK CL CM CN CO CR CU CV CW CY CZ DE DJ DK DM DO DZ EC EE EG ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GH GI GL GM GN GP GQ GR ' +
    'GT GU GW GY HK HN HR HT HU ID IE IL IN IQ IR IS IT JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC ' +
    'MD ME MG MH MK ML MM MN MO MQ MR MS MT MU MV MW MX MY MZ NA NC NE NG NI NL NO NP NR NZ OM PA PE PF PG PH PK PL PR PS PT PW PY QA RE ' +
    'RO RS RU RW SA SB SC SD SE SG SI SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TG TH TJ TL TM TN TO TR TT TV TW TZ UA UG US UY UZ VA VC ' +
    'VE VG VI VN VU WS YE ZA ZM ZW').split(' ');
  const nombresRegion = (() => { try { return new Intl.DisplayNames(['es'], { type: 'region' }); } catch (e) { return null; } })();
  const nombrePais = (c) => (c ? (nombresRegion ? nombresRegion.of(c) : c) : '');
  const bandera = (c) => (c && /^[A-Z]{2}$/.test(c) ? String.fromCodePoint(...[...c].map((l) => 0x1F1E6 + l.charCodeAt(0) - 65)) : '');
  const PAISES = CODIGOS_PAIS.map((c) => [c, nombrePais(c)]).sort((a, b) => a[1].localeCompare(b[1], 'es'));

  // Niveles (0 a 7): el contenido puede pedir un nivel mínimo
  const miNivel = () => (estado.perfil && estado.perfil.nivel) || 0;
  const alcanza = (req) => (estado.perfil && estado.perfil.rol === 'admin') || miNivel() >= (req || 0);
  const chipNivel = (req) => (req > 0
    ? `<span class="chip nivel${alcanza(req) ? '' : ' falta'}">${alcanza(req) ? '' : '🔒 '}Nivel ${req}+</span>` : '');
  const estrellas = (n) => n ? '★'.repeat(n) + '☆'.repeat(5 - n) : '';
  const ESTADO_EVAL = { pendiente: ['En revisión', 'tokens'], aprobada: ['Aprobada', 'gratis'], repetir: ['Repetir', 'rechazada'] };

  // Curso: qué videos están bloqueados por evaluaciones aún no aprobadas
  // (misma regla que la base de datos: toda evaluación de un video anterior debe estar aprobada)
  function bloqueados(videos, evals) {
    const ordenDe = Object.fromEntries(videos.map((v) => [v.id, v.orden]));
    const sinAprobar = evals.filter((e) => !e.aprobada && ordenDe[e.video_id] != null);
    return new Set(videos.filter((v) => sinAprobar.some((e) => ordenDe[e.video_id] < v.orden)).map((v) => v.id));
  }

  // Precio que verá el usuario para un video
  function precio(video, tieneAcceso) {
    if (tieneAcceso) return { clase: 'abierto', texto: 'Desbloqueado', costo: 0 };
    if (video.costo_tokens === 0) return { clase: 'gratis', texto: 'Gratis', costo: 0 };
    if (video.gratis_para_nuevos && esUsuarioNuevo()) return { clase: 'gratis', texto: 'Gratis para ti', costo: 0 };
    return { clase: 'tokens', texto: `${video.costo_tokens} tokens`, costo: video.costo_tokens };
  }

  // ---------------------------------------------------------- notificaciones
  let canal = null;
  let buzon = null;
  async function contarNoLeidas() {
    if (!estado.sesion) return;
    const uid = estado.sesion.user.id;
    const [ra, rm] = await Promise.all([
      sb.from('notificaciones').select('id', { count: 'exact', head: true }).eq('usuario_id', uid).eq('leida', false),
      sb.from('mensajes').select('id', { count: 'exact', head: true }).eq('para_usuario', uid).is('leido_en', null)
    ]);
    estado.noLeidas = ra.count || 0;
    estado.mensajesNoLeidos = rm.count || 0;
    refrescarBarra();
  }

  async function escucharNotificaciones() {
    if (canal || !estado.sesion) return;
    const uid = estado.sesion.user.id;
    const LN = Nativo.LocalNotifications;
    if (LN) { try { await LN.requestPermissions(); } catch (e) { /* sin permiso: solo avisos dentro de la app */ } }
    canal = sb.channel('notificaciones-' + uid)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'notificaciones', filter: `usuario_id=eq.${uid}` },
        async ({ new: n }) => {
          estado.noLeidas += 1;
          aviso(n.titulo + (n.cuerpo ? ': ' + n.cuerpo : ''));
          if (LN) {
            LN.schedule({ notifications: [{ id: Math.floor(Math.random() * 2e9), title: n.titulo, body: n.cuerpo || '' }] }).catch(() => {});
          }
          await cargarPerfil().catch(() => {}); // el saldo pudo cambiar (recarga aprobada)
        })
      .subscribe();

    // Buzón personal: invitaciones a chat privado y sus respuestas
    buzon = sb.channel('usuario:' + uid, { config: { private: true } })
      .on('broadcast', { event: 'suspendido' }, ({ payload: p }) => expulsar(p && p.motivo))
      .on('broadcast', { event: 'mensaje' }, ({ payload: m }) => mensajeEntrante(m, LN))
      .on('broadcast', { event: 'invitacion' }, async ({ payload: inv }) => {
        const acepta = await dialogo({
          titulo: 'Invitación a chat privado',
          texto: `${inv.de_alias} quiere conversar contigo en privado. Los mensajes no se guardan.`,
          aceptar: 'Aceptar', cancelar: 'Rechazar'
        });
        responderInvitacion(inv, !!acepta);
      })
      .on('broadcast', { event: 'respuesta' }, async ({ payload: r }) => {
        if (!r.acepta) { aviso(`${r.alias} no aceptó tu invitación.`); return; }
        const abrir = await dialogo({ titulo: 'Invitación aceptada', texto: `${r.alias} aceptó conversar contigo.`, aceptar: 'Abrir chat', cancelar: 'Ahora no' });
        if (abrir) ir('privado/' + r.id);
        else sb.rpc('cerrar_privado', { p_id: r.id }).then(() => {}, () => {});
      })
      .subscribe();
  }

  function dejarDeEscuchar() {
    if (canal) { sb.removeChannel(canal); canal = null; }
    if (buzon) { sb.removeChannel(buzon); buzon = null; }
    estado.noLeidas = 0;
    estado.mensajesNoLeidos = 0;
    estado.novedades = null;
    const pn = $nav.querySelector('.punto-nav'); if (pn) pn.hidden = true;
  }

  // ------------------------------------------------------------ pantallas de acceso
  const LOGO = '<img class="logo" src="img/logo.jpg" alt="Círculo Silencioso">';

  function vistaLogin() {
    $app.innerHTML = `
      <section class="acceso">
        ${LOGO}
        <h1>Bienvenido</h1>
        <p class="sub">Cursos, talleres y documentales</p>
        <form id="f" novalidate>
          <label class="campo"><span>Correo</span>
            <input name="correo" type="email" autocomplete="email" inputmode="email" required></label>
          <label class="campo"><span>Contraseña</span>
            <input name="clave" type="password" autocomplete="current-password" required></label>
          <p class="error"></p>
          <button class="btn" type="submit">Entrar</button>
        </form>
        <div class="enlaces">
          <a href="#/registro">Crear una cuenta</a>
          <a href="#/recuperar">¿Olvidaste tu contraseña?</a>
        </div>
        <p class="version-acceso">Versión ${esc(CONFIG.version)}</p>
      </section>`;
    if (estado.mensajeSalida) {
      $app.querySelector('.sub').insertAdjacentHTML('afterend', `<div class="aviso aviso-error">${esc(estado.mensajeSalida)}</div>`);
    }
    const f = document.getElementById('f');
    f.onsubmit = (e) => {
      e.preventDefault();
      enviar(f, async () => {
        const correo = f.correo.value.trim().toLowerCase();
        if (!correo || !f.clave.value) throw new Error('Escribe tu correo y tu contraseña.');
        const { error } = await sb.auth.signInWithPassword({ email: correo, password: f.clave.value });
        if (error) throw error;
        estado.mensajeSalida = null;
      });
    };
  }

  function vistaRegistro() {
    $app.innerHTML = `
      <section class="acceso">
        ${LOGO}
        <h1>Crear cuenta</h1>
        <p class="sub">Regístrate para ver los contenidos</p>
        <form id="f" novalidate>
          <label class="campo"><span>Nombre</span>
            <input name="nombre" autocomplete="name" required></label>
          <label class="campo"><span>Correo</span>
            <input name="correo" type="email" autocomplete="email" inputmode="email" required></label>
          <label class="campo"><span>Contraseña</span>
            <input name="clave" type="password" autocomplete="new-password" minlength="8" required></label>
          <p class="ayuda">Mínimo 6 caracteres.</p>
          <label class="campo"><span>Repite la contraseña</span>
            <input name="clave2" type="password" autocomplete="new-password" required></label>
          <p class="error"></p>
          <button class="btn" type="submit">Crear cuenta</button>
        </form>
        <div class="enlaces"><a href="#/login">Ya tengo cuenta</a></div>
      </section>`;
    const f = document.getElementById('f');
    f.onsubmit = (e) => {
      e.preventDefault();
      enviar(f, async () => {
        const nombre = f.nombre.value.trim();
        const correo = f.correo.value.trim().toLowerCase();
        if (!nombre || !correo) throw new Error('Completa tu nombre y tu correo.');
        if (f.clave.value.length < 8) throw new Error('La contraseña debe tener al menos 8 caracteres.');
        if (f.clave.value !== f.clave2.value) throw new Error('Las contraseñas no coinciden.');
        const { data, error } = await sb.auth.signUp({
          email: correo, password: f.clave.value,
          options: { data: { nombre }, emailRedirectTo: REDIRECCION }
        });
        if (error) throw error;
        // Supabase no avisa si el correo ya existía: en ese caso no trae identidades
        if (data.user && data.user.identities && data.user.identities.length === 0) {
          throw new Error('Ese correo ya está registrado. Inicia sesión.');
        }
        if (!data.session) vistaRevisaCorreo(correo, 'signup');
      });
    };
  }

  // Tras registrarse o pedir recuperación: el correo trae un enlace que abre la
  // app. Si el correo trae un código (plantillas personalizadas), se escribe aquí.
  function vistaRevisaCorreo(correo, tipo) {
    const recuperar = tipo === 'recovery';
    $app.innerHTML = `
      <section class="acceso">
        ${LOGO}
        <h1>Revisa tu correo</h1>
        <p class="sub">Enviamos un mensaje a<br><strong>${esc(correo)}</strong></p>
        <div class="aviso">Abre el correo <b>en este teléfono</b> y toca el enlace:
          la app se abrirá ${recuperar ? 'para que elijas tu nueva contraseña' : 'con tu cuenta lista'}.
          Si no lo ves, revisa la carpeta de spam.</div>
        <details class="codigo-manual">
          <summary>Mi correo trae un código</summary>
          <form id="f" novalidate>
            <label class="campo"><span>Código del correo</span>
              <input name="codigo" inputmode="numeric" autocomplete="one-time-code" maxlength="10" required></label>
            <p class="error"></p>
            <button class="btn" type="submit">Continuar</button>
          </form>
        </details>
        <div class="enlaces">
          <a href="#" id="reenviar">Reenviar correo</a>
          <a href="#/login">Volver a iniciar sesión</a>
        </div>
      </section>`;
    const f = document.getElementById('f');
    f.onsubmit = (e) => {
      e.preventDefault();
      enviar(f, async () => {
        const token = f.codigo.value.replace(/\D/g, '');
        if (!token) throw new Error('Escribe el código que llegó a tu correo.');
        estado.cambiandoClave = recuperar;
        try {
          const { error } = await sb.auth.verifyOtp({ email: correo, token, type: tipo });
          if (error) throw error;
          if (recuperar) ir('nueva-clave');
        } finally { estado.cambiandoClave = false; }
      });
    };
    document.getElementById('reenviar').onclick = async (e) => {
      e.preventDefault();
      const r = recuperar
        ? await sb.auth.resetPasswordForEmail(correo, { redirectTo: REDIRECCION })
        : await sb.auth.resend({ type: 'signup', email: correo, options: { emailRedirectTo: REDIRECCION } });
      if (r.error) aviso(traducirError(r.error), 'error'); else aviso('Correo reenviado.');
    };
  }

  function vistaRecuperar() {
    $app.innerHTML = `
      <section class="acceso">
        ${LOGO}
        <h1>Recuperar contraseña</h1>
        <p class="sub">Te enviaremos un enlace a tu correo</p>
        <form id="f" novalidate>
          <label class="campo"><span>Correo</span>
            <input name="correo" type="email" autocomplete="email" inputmode="email" required></label>
          <p class="error"></p>
          <button class="btn" type="submit">Enviar enlace</button>
        </form>
        <div class="enlaces"><a href="#/login">Volver a iniciar sesión</a></div>
      </section>`;
    const f = document.getElementById('f');
    f.onsubmit = (e) => {
      e.preventDefault();
      enviar(f, async () => {
        const correo = f.correo.value.trim().toLowerCase();
        if (!correo) throw new Error('Escribe tu correo.');
        const { error } = await sb.auth.resetPasswordForEmail(correo, { redirectTo: REDIRECCION });
        if (error) throw error;
        vistaRevisaCorreo(correo, 'recovery');
      });
    };
  }

  function vistaNuevaClave() {
    $app.innerHTML = `
      <section class="acceso">
        ${LOGO}
        <h1>Nueva contraseña</h1>
        <p class="sub">Elige la contraseña con la que entrarás desde ahora</p>
        <form id="f" novalidate>
          <label class="campo"><span>Nueva contraseña</span>
            <input name="clave" type="password" autocomplete="new-password" minlength="8" required></label>
          <label class="campo"><span>Repite la contraseña</span>
            <input name="clave2" type="password" autocomplete="new-password" required></label>
          <p class="error"></p>
          <button class="btn" type="submit">Guardar contraseña</button>
        </form>
      </section>`;
    const f = document.getElementById('f');
    f.onsubmit = (e) => {
      e.preventDefault();
      enviar(f, async () => {
        if (f.clave.value.length < 8) throw new Error('La contraseña debe tener al menos 8 caracteres.');
        if (f.clave.value !== f.clave2.value) throw new Error('Las contraseñas no coinciden.');
        const { error } = await sb.auth.updateUser({ password: f.clave.value });
        if (error) throw error;
        aviso('Contraseña actualizada.');
        ir('inicio');
      });
    };
  }

  // El enlace del correo abre la app con los datos de sesión en la URL
  async function abrirEnlace(url) {
    if (!url || url.indexOf(REDIRECCION) !== 0) return;
    const p = new URLSearchParams((url.split('#')[1] || '') + '&' + (url.split('?')[1] || '').split('#')[0]);
    if (p.get('error_description') || p.get('error')) {
      aviso(traducirError(p.get('error_description') || p.get('error')), 'error');
      return;
    }
    let recuperar = p.get('type') === 'recovery';
    estado.cambiandoClave = true;
    try {
      let r;
      const codigo = p.get('code');
      if (codigo) {
        // Flujo PKCE: el código solo sirve junto con el verificador guardado en este teléfono,
        // así una app falsa que intercepte el enlace no puede abrir la sesión.
        if (!/^[\w-]{8,200}$/.test(codigo)) return;
        r = await sb.auth.exchangeCodeForSession(codigo);
        if (r.data && r.data.redirectType === 'recovery') recuperar = true;
      } else if (p.get('token_hash')) {
        r = await sb.auth.verifyOtp({ token_hash: p.get('token_hash'), type: p.get('type') || 'signup' });
      } else return; // ya no se aceptan sesiones completas dentro del enlace
      if (r.error) throw r.error;
      if (recuperar) ir('nueva-clave');
      else { aviso('¡Tu cuenta está confirmada!'); ir('inicio'); }
    } catch (e) {
      aviso(traducirError(e), 'error');
    } finally { estado.cambiandoClave = false; }
  }

  // -------------------------------------------------------------- catálogo
  // Pestañas del inicio: cada tipo de estudio y las evaluaciones
  const PESTANAS = [
    { id: 'temas', tipo: 'tema', nombre: 'Temas' },
    { id: 'talleres', tipo: 'taller', nombre: 'Talleres' },
    { id: 'cursos', tipo: 'curso', nombre: 'Cursos' },
    { id: 'evaluaciones', tipo: 'evaluaciones', nombre: 'Evaluaciones' }
  ];
  const NOV_VACIA = { tema: 0, taller: 0, curso: 0, evaluaciones: 0, por_tema: {}, videos: [] };

  // Contenido nuevo sin ver (según el nivel): alimenta las pestañas y el punto rojo de "Inicio"
  async function cargarNovedades() {
    const { data, error } = await sb.rpc('novedades');
    estado.novedades = error || !data ? NOV_VACIA : data;
    pintarPuntoInicio();
    return estado.novedades;
  }
  function pintarPuntoInicio() {
    const n = estado.novedades || NOV_VACIA;
    const total = n.tema + n.taller + n.curso + n.evaluaciones;
    const enlace = $nav.querySelector('[data-ruta=inicio]');
    let punto = enlace.querySelector('.punto-nav');
    if (!punto) { punto = document.createElement('span'); punto.className = 'punto-nav'; enlace.appendChild(punto); }
    punto.textContent = total > 99 ? '99+' : total;
    punto.hidden = !total;
  }
  const marcaNuevo = (n) => (n ? `<span class="marca-nuevo" aria-label="${n} sin ver"><b>*</b>${n > 99 ? '99+' : n}</span>` : '');

  async function vistaInicio(pestana) {
    cargando();
    const pes = PESTANAS.find((p) => p.id === pestana) || PESTANAS.find((p) => p.id === estado.pestanaInicio) || PESTANAS[0];
    estado.pestanaInicio = pes.id;
    const nov = await cargarNovedades();
    const nombre = (estado.perfil.nombre || '').split(' ')[0];
    const cuerpo = pes.id === 'evaluaciones' ? await listaEvaluaciones() : await listaTemas(pes.tipo, nov);
    $app.innerHTML = barra('Círculo Silencioso') + `
      <div class="contenido">
        <div class="saludo"><h2>Hola${nombre ? ', ' + esc(nombre) : ''}</h2>
          <p>¿Qué quieres aprender hoy? <a class="chip nivel" href="#/perfil">Nivel ${miNivel()}</a></p></div>
        <nav class="pestanas-inicio" role="tablist">${PESTANAS.map((p) => `
          <a href="#/inicio/${p.id}" role="tab" aria-selected="${p.id === pes.id}" class="${p.id === pes.id ? 'activa' : ''}">
            ${p.nombre}${marcaNuevo(nov[p.tipo])}</a>`).join('')}</nav>
        ${cuerpo}
      </div>`;
  }

  async function listaTemas(tipo, nov) {
    const [rt, rv, rp] = await Promise.all([
      sb.from('temas_resumen').select('*').eq('activo', true).eq('tipo', tipo).order('orden').order('creado_en'),
      sb.from('videos').select('id, tema_id').eq('activo', true),
      sb.from('progreso').select('video_id').eq('completado', true)
    ]);
    for (const r of [rt, rv, rp]) if (r.error) throw r.error;
    const temas = rt.data;
    const vistos = new Set(rp.data.map((p) => p.video_id));
    const avance = {};
    rv.data.forEach((v) => { if (vistos.has(v.id)) avance[v.tema_id] = (avance[v.tema_id] || 0) + 1; });
    const vacio = { tema: 'Aún no hay temas', taller: 'Aún no hay talleres', curso: 'Aún no hay cursos' }[tipo];
    if (!temas.length) return `<div class="vacio"><img src="img/logo.jpg" alt=""><p>${vacio}. Muy pronto tendremos contenidos para ti.</p></div>`;
    return `<div class="temas">${temas.map((t) => {
      const nuevos = nov.por_tema[t.id] || 0;
      return `<a class="tema" href="#/tema/${t.id}">
        <div class="portada" ${t.portada_url ? `style="background-image:url('${esc(t.portada_url)}')"` : ''}>
          ${t.portada_url ? '' : '<img src="img/logo.jpg" alt="">'}
          ${nuevos ? `<span class="cinta-nuevo">${nuevos} ${nuevos === 1 ? 'nuevo' : 'nuevos'}</span>` : ''}
        </div>
        <div class="cuerpo">
          <h3>${esc(t.nombre)}</h3>
          ${t.descripcion ? `<p>${esc(t.descripcion)}</p>` : ''}
          <div class="chips">
            <span class="chip">${t.cantidad_videos} ${t.cantidad_videos === 1 ? 'video' : 'videos'}</span>
            ${t.tipo === 'curso' ? `<span class="chip">${t.costo_tokens ? t.costo_tokens + ' tokens' : 'Gratis'}</span>` : ''}
            ${chipNivel(t.nivel_minimo)}
          </div>
          ${avance[t.id] ? `<div class="avance-mini"><span class="progreso"><span style="width:${Math.min(100, Math.round(avance[t.id] / Math.max(1, t.cantidad_videos) * 100))}%"></span></span>
            <small>${avance[t.id]} de ${t.cantidad_videos} vistos</small></div>` : ''}
        </div>
      </a>`;
    }).join('')}</div>`;
  }

  async function listaEvaluaciones() {
    const [re, rp] = await Promise.all([sb.rpc('evaluaciones_disponibles'), sb.rpc('mis_pruebas')]);
    for (const r of [re, rp]) if (r.error) throw r.error;
    const evals = re.data || [], pruebas = rp.data || [];
    const EST = { pendiente: ['En revisión', 'tokens'], aprobada: ['Aprobada', 'gratis'], repetir: ['Repetir', 'rechazada'] };
    const EST_P = { asignada: ['Por responder', 'nuevo'], enviada: ['En revisión', 'tokens'] };
    const fila = (href, titulo, sub, et, cl, estrellasN) => `<a class="menu-item eval-item" href="${href}">
      <span><strong>${titulo}</strong><small>${sub}</small>${estrellasN ? `<small class="estrellas">${estrellas(estrellasN)}</small>` : ''}</span>
      <span class="precio ${cl}">${et}</span></a>`;
    const htmlPruebas = pruebas.map((x) => {
      const [et, cl] = x.estado === 'completada'
        ? (x.resultado && x.resultado.estado === 'aprobada' ? ['Aprobada', 'gratis'] : ['No aprobada', 'rechazada']) : EST_P[x.estado];
      return fila(`#/evaluacion/${x.evaluacion_id}`, esc(x.titulo), `Prueba de nivel · sube al nivel ${x.nivel_objetivo}`, et, cl,
        x.estado === 'completada' && x.resultado && x.resultado.estrellas);
    }).join('');
    const htmlEvals = evals.map((e) => {
      const [et, cl] = e.ultima ? EST[e.ultima.estado] : ['Por responder', 'nuevo'];
      return fila(`#/evaluacion/${e.id}`, esc(e.titulo), `${TIPO[e.tema.tipo]} ${esc(e.tema.nombre)} · ${esc(e.video.titulo)}`, et, cl,
        e.ultima && e.ultima.estrellas);
    }).join('');
    if (!htmlPruebas && !htmlEvals) {
      return '<div class="vacio"><p>Aún no tienes evaluaciones. Aparecen aquí cuando ves un video de un taller o curso que tiene evaluación, o cuando el administrador te asigna una prueba de nivel.</p></div>';
    }
    return (htmlPruebas ? `<h3 class="paso">Pruebas de nivel</h3><div class="menu">${htmlPruebas}</div>` : '') +
      (htmlEvals ? `<h3 class="paso">Evaluaciones de talleres y cursos</h3><div class="menu">${htmlEvals}</div>` : '');
  }

  async function vistaTema(id) {
    cargando();
    const [rt, rv, ra, rp, ri, re] = await Promise.all([
      sb.from('temas').select('*').eq('id', id).maybeSingle(),
      sb.from('videos').select('*').eq('tema_id', id).eq('activo', true).order('orden').order('creado_en'),
      sb.from('accesos').select('video_id'),
      sb.from('progreso').select('video_id, completado'),
      sb.from('inscripciones').select('tema_id').eq('tema_id', id),
      sb.rpc('mis_evaluaciones', { p_tema: id }),
      cargarConfig(),
      cargarNovedades()
    ]);
    for (const r of [rt, rv, ra, rp, ri, re]) if (r.error) throw r.error;
    const nuevosIds = new Set(estado.novedades.videos || []);
    if (!rt.data) { aviso('Este contenido no está disponible.', 'error'); ir('inicio'); return; }
    const t = rt.data, videos = rv.data, evals = re.data || [];
    const curso = t.tipo === 'curso';
    const admin = estado.perfil.rol === 'admin';
    const inscrito = ri.data.length > 0 || admin;
    const accesos = new Set(ra.data.map((a) => a.video_id));
    const vistos = new Set(rp.data.filter((p) => p.completado).map((p) => p.video_id));
    const nVistos = videos.filter((v) => vistos.has(v.id)).length;
    const cerrados = curso && !admin ? bloqueados(videos, evals) : new Set();
    const evalDe = Object.fromEntries(evals.map((e) => [e.video_id, e]));
    const pct = videos.length ? Math.round(nVistos / videos.length * 100) : 0;
    const temaSinNivel = !alcanza(t.nivel_minimo);
    const explicacion = {
      tema: '',
      taller: 'Después de algunos videos hay evaluaciones. Puedes avanzar aunque no las hayas respondido.',
      curso: 'Los videos van en orden. Para abrir los siguientes debes aprobar cada evaluación.'
    }[t.tipo];

    $app.innerHTML = barra(t.nombre, { volver: true }) + `
      <div class="contenido">
        <div class="cabecera-tema">
          ${t.portada_url ? `<div class="portada" style="background-image:url('${esc(t.portada_url)}')"></div>` : ''}
          <span class="chip tipo-${t.tipo}">${TIPO[t.tipo]}</span>
          ${t.descripcion ? `<p>${esc(t.descripcion)}</p>` : ''}
          ${explicacion ? `<p class="ayuda" style="margin:6px 0 0">${explicacion}</p>` : ''}
        </div>
        ${temaSinNivel ? `<div class="aviso aviso-nivel">🔒 Este ${TIPO[t.tipo].toLowerCase()} es para usuarios de <b>nivel ${t.nivel_minimo}</b> en adelante. Tu nivel actual es ${miNivel()}.
          <a href="#/perfil">Ver mi nivel</a></div>` : ''}
        ${videos.length ? `<div class="tarjeta avance">
          <div class="fila"><span>Tu avance</span><strong>${nVistos} de ${videos.length} videos · ${pct}%</strong></div>
          <span class="progreso"><span style="width:${pct}%"></span></span>
          ${evals.length ? `<small>${evals.filter((e) => e.aprobada).length} de ${evals.length} evaluaciones aprobadas</small>` : ''}
        </div>` : ''}
        ${curso && !inscrito && !temaSinNivel ? `<div class="tarjeta inscribir">
          <strong>Curso completo: ${t.costo_tokens ? `${t.costo_tokens} tokens` : 'gratis'}</strong>
          <p>Incluye los ${videos.length} videos. Pagas una sola vez y los tienes para siempre.</p>
          <button class="btn" id="inscribirme">${t.costo_tokens ? `Inscribirme por ${t.costo_tokens} tokens` : 'Inscribirme gratis'}</button>
        </div>` : ''}
        ${videos.length ? `<div class="videos">${videos.map((v, i) => {
          const req = Math.max(v.nivel_minimo || 0, t.nivel_minimo || 0);
          const cerrado = cerrados.has(v.id) || !alcanza(req);
          const p = !alcanza(req) ? { clase: 'bloqueado', texto: `🔒 Nivel ${req}+` } : curso
            ? (inscrito ? (cerrado ? { clase: 'bloqueado', texto: '🔒 Aprueba la evaluación anterior' } : { clase: 'abierto', texto: 'Disponible' })
              : { clase: 'tokens', texto: 'Incluido en el curso' })
            : precio(v, accesos.has(v.id));
          const ev = evalDe[v.id];
          return `<a class="video ${cerrado ? 'cerrado' : ''}" href="#/video/${v.id}">
            <div class="mini" ${v.miniatura_url ? `style="background-image:url('${esc(v.miniatura_url)}')"` : ''}>
              ${curso ? `<span class="paso-num">${i + 1}</span>` : ''}${v.miniatura_url ? '' : (cerrado ? ICONO.candado : ICONO.play)}
            </div>
            <div class="info">
              <h3>${esc(v.titulo)}</h3>
              <div class="meta">
                <span class="precio ${p.clase}">${p.texto}</span>
                ${v.duracion_seg ? `<span>${duracion(v.duracion_seg)}</span>` : ''}
                ${vistos.has(v.id) ? '<span class="visto">✓ Visto</span>' : ''}
                ${nuevosIds.has(v.id) ? '<span class="nuevo-chip">Nuevo</span>' : ''}
              </div>
              ${ev ? `<div class="eval-linea">📝 ${esc(ev.titulo)} · ${ev.aprobada ? `<b class="mas">Aprobada</b> <span class="estrellas">${estrellas(ev.ultima && ev.ultima.estrellas)}</span>`
                : ev.ultima ? `<b>${ESTADO_EVAL[ev.ultima.estado][0]}</b>` : 'Por responder'}</div>` : ''}
            </div>
          </a>`;
        }).join('')}</div>`
          : '<div class="vacio"><p>Aún no tiene videos.</p></div>'}
      </div>`;
    enlazarVolver();

    const btn = document.getElementById('inscribirme');
    if (btn) btn.onclick = () => inscribirse(t, btn);
  }

  async function inscribirse(t, btn, alTerminar) {
    const costo = t.costo_tokens || 0;
    if (costo > estado.perfil.saldo_tokens) {
      const recargar = await dialogo({
        titulo: 'Te faltan tokens',
        texto: `El curso cuesta ${costo} tokens y tienes ${estado.perfil.saldo_tokens}. Recarga para inscribirte.`,
        aceptar: 'Recargar tokens'
      });
      if (recargar) ir('recargar');
      return;
    }
    const ok = await dialogo({
      titulo: 'Inscribirme al curso',
      texto: costo ? `Se descontarán ${costo} tokens de tu saldo. Tendrás todos los videos del curso para siempre; se irán abriendo a medida que apruebes las evaluaciones.`
        : 'Este curso es gratis. Los videos se irán abriendo a medida que apruebes las evaluaciones.',
      aceptar: costo ? `Usar ${costo} tokens` : 'Inscribirme'
    });
    if (!ok) return;
    btn.disabled = true;
    const { data, error } = await sb.rpc('inscribirse_curso', { p_tema_id: t.id });
    btn.disabled = false;
    if (error) { aviso(traducirError(error), 'error'); return; }
    if (!data.ok) { aviso('No tienes tokens suficientes.', 'error'); return; }
    estado.perfil.saldo_tokens = data.saldo;
    refrescarBarra();
    aviso('¡Listo! Ya estás inscrito en el curso.');
    if (alTerminar) alTerminar(); else vistaTema(t.id);
  }

  // ------------------------------------------------------------ video
  async function vistaVideo(id) {
    cargando();
    const [rv, ra, rp, rk] = await Promise.all([
      sb.from('videos').select('*, temas(id, nombre, tipo, costo_tokens, nivel_minimo)').eq('id', id).maybeSingle(),
      sb.from('accesos').select('video_id').eq('video_id', id),
      sb.from('progreso').select('*').eq('video_id', id).maybeSingle(),
      sb.rpc('tiene_acceso', { p_video_id: id }),
      cargarConfig()
    ]);
    for (const r of [rv, ra, rp, rk]) if (r.error) throw r.error;
    const v = rv.data;
    if (!v) { aviso('Ese video no está disponible.', 'error'); ir('inicio'); return; }
    sb.rpc('marcar_visto', { p_video: id }).then(() => cargarNovedades(), () => {});
    const tema = v.temas || { tipo: 'tema' };
    const curso = tema.tipo === 'curso';
    const [ri, re] = await Promise.all([
      curso ? sb.from('inscripciones').select('tema_id').eq('tema_id', tema.id) : { data: [] },
      tema.tipo !== 'tema' ? sb.rpc('mis_evaluaciones', { p_tema: tema.id }) : { data: [] }
    ]);
    for (const r of [ri, re]) if (r.error) throw r.error;
    const inscrito = (ri.data || []).length > 0;
    const ev = (re.data || []).find((e) => e.video_id === id) || null;
    const tieneAcceso = rk.data === true;
    const req = Math.max(v.nivel_minimo || 0, tema.nivel_minimo || 0);
    const faltaNivel = !tieneAcceso && !alcanza(req);
    const cerradoCurso = !faltaNivel && curso && inscrito && !tieneAcceso; // inscrito, pero falta aprobar una evaluación anterior
    const p = faltaNivel ? { clase: 'bloqueado', texto: `🔒 Nivel ${req}+`, costo: 0 } : curso
      ? (tieneAcceso ? { clase: 'abierto', texto: 'Disponible', costo: 0 } : inscrito
        ? { clase: 'bloqueado', texto: '🔒 Bloqueado', costo: 0 }
        : { clase: 'tokens', texto: `Curso: ${tema.costo_tokens ? tema.costo_tokens + ' tokens' : 'gratis'}`, costo: tema.costo_tokens || 0 })
      : precio(v, tieneAcceso || ra.data.length > 0);
    const prog = rp.data;
    const fondo = v.miniatura_url ? `style="background-image:linear-gradient(rgba(0,0,0,.5),rgba(0,0,0,.5)),url('${esc(v.miniatura_url)}')"` : '';

    $app.innerHTML = barra(v.temas ? v.temas.nombre : 'Video', { volver: true }) + `
      <div class="contenido detalle">
        <div class="reproductor" id="reproductor" ${fondo}>
          ${tieneAcceso
            ? `<button class="boton-play" id="play" aria-label="Reproducir">${ICONO.play}</button>`
            : `<div><div class="candado">${ICONO.candado}</div><div>${faltaNivel ? `Disponible desde el nivel ${req}` : cerradoCurso ? 'Aprueba la evaluación anterior para ver este video' : 'Contenido bloqueado'}</div></div>`}
        </div>
        <h2>${esc(v.titulo)}</h2>
        <div class="meta">
          <span class="precio ${p.clase}">${p.texto}</span>
          ${v.duracion_seg ? `<span>${duracion(v.duracion_seg)}</span>` : ''}
          ${prog && prog.completado ? '<span class="visto">✓ Visto</span>' : ''}
        </div>
        ${prog && !prog.completado && prog.segundos_vistos > 10 && tieneAcceso
          ? `<div class="aviso">Continuarás desde el minuto ${Math.floor(prog.segundos_vistos / 60)}.</div>` : ''}
        ${v.descripcion ? `<div class="desc">${esc(v.descripcion)}</div>` : ''}
        ${ev && tieneAcceso ? `<div class="tarjeta eval-tarjeta">
          <div class="fila"><strong>📝 ${esc(ev.titulo)}</strong>
            ${ev.aprobada ? `<span class="precio gratis">Aprobada</span>` : ev.ultima ? `<span class="precio ${ESTADO_EVAL[ev.ultima.estado][1]}">${ESTADO_EVAL[ev.ultima.estado][0]}</span>` : ''}</div>
          ${ev.ultima && ev.ultima.estrellas ? `<div class="estrellas grande">${estrellas(ev.ultima.estrellas)}</div>` : ''}
          ${ev.ultima && ev.ultima.comentario ? `<p class="comentario">“${esc(ev.ultima.comentario)}”</p>` : ''}
          <p class="ayuda" style="margin:6px 0 10px">${ev.aprobada ? '¡Bien hecho!' : ev.ultima && ev.ultima.estado === 'pendiente' ? 'Tu evaluación está en revisión. Te avisaremos con el resultado.'
            : curso ? 'Responde al terminar el video. Debes aprobarla para continuar con el curso.' : 'Responde al terminar el video. No es obligatoria para avanzar.'}</p>
          <a class="btn ${ev.aprobada || (ev.ultima && ev.ultima.estado === 'pendiente') ? 'sec' : ''}" href="#/evaluacion/${ev.id}">
            ${ev.aprobada || (ev.ultima && ev.ultima.estado === 'pendiente') ? 'Ver evaluación' : ev.ultima ? 'Responder de nuevo' : 'Responder evaluación'}</a>
        </div>` : ''}
        ${faltaNivel ? `<div class="aviso aviso-nivel">Este video es para usuarios de <b>nivel ${req}</b> en adelante. Tu nivel actual es ${miNivel()}.
          El administrador asigna los niveles y puede proponerte una prueba para subir.</div>` : ''}
        ${tieneAcceso || cerradoCurso || faltaNivel ? '' : `<button class="btn" id="desbloquear">
            ${curso ? (p.costo ? `Inscribirme al curso por ${p.costo} tokens` : 'Inscribirme al curso gratis') : p.costo ? `Desbloquear por ${p.costo} tokens` : 'Ver gratis'}</button>`}
        ${cerradoCurso ? `<a class="btn sec" href="#/tema/${tema.id}">Ver el avance del curso</a>` : ''}
      </div>`;
    enlazarVolver();

    if (tieneAcceso) {
      document.getElementById('play').onclick = () => reproducir(v, prog);
      return;
    }
    if (cerradoCurso || faltaNivel) return;
    if (curso) {
      const b = document.getElementById('desbloquear');
      b.onclick = () => inscribirse(tema, b, () => vistaVideo(id));
      return;
    }

    const btn = document.getElementById('desbloquear');
    btn.onclick = async () => {
      if (p.costo > estado.perfil.saldo_tokens) {
        const recargar = await dialogo({
          titulo: 'Te faltan tokens',
          texto: `Este video cuesta ${p.costo} tokens y tienes ${estado.perfil.saldo_tokens}. Recarga para desbloquearlo.`,
          aceptar: 'Recargar tokens'
        });
        if (recargar) ir('recargar');
        return;
      }
      if (p.costo) {
        const ok = await dialogo({
          titulo: 'Desbloquear video',
          texto: `Se descontarán ${p.costo} tokens de tu saldo. Podrás ver este video siempre que quieras.`,
          aceptar: `Usar ${p.costo} tokens`
        });
        if (!ok) return;
      }
      btn.disabled = true;
      const { data, error } = await sb.rpc('desbloquear_video', { p_video_id: id });
      btn.disabled = false;
      if (error) { aviso(traducirError(error), 'error'); return; }
      if (!data.ok) { aviso('No tienes tokens suficientes.', 'error'); return; }
      estado.perfil.saldo_tokens = data.saldo;
      aviso(data.tokens_consumidos ? `¡Listo! Se usaron ${data.tokens_consumidos} tokens.` : '¡Listo! Ya puedes ver este video.');
      vistaVideo(id);
    };
  }

  async function reproducir(v, prog) {
    const caja = document.getElementById('reproductor');
    caja.innerHTML = '<div class="giro"></div>';
    const { data, error } = await sb.functions.invoke('video', { body: { video_id: v.id } });
    if (error || !data || !data.url) {
      let msg = 'No se pudo cargar el video.';
      try { const j = await error.context.json(); if (j.error) msg = j.error; } catch (e) { /* sin detalle */ }
      caja.innerHTML = `<div><div class="candado">${ICONO.candado}</div><div>${esc(msg)}</div></div>`;
      return;
    }
    caja.innerHTML = `<video id="vid" src="${esc(data.url)}" controls autoplay playsinline preload="metadata"
      controlslist="nodownload noremoteplayback noplaybackrate" disablepictureinpicture disableremoteplayback></video>`;
    caja.classList.add('activo');
    const vid = document.getElementById('vid');
    vid.oncontextmenu = (e) => e.preventDefault();
    vid.onloadedmetadata = () => {
      if (prog && !prog.completado && prog.segundos_vistos > 10 && prog.segundos_vistos < vid.duration - 5) {
        vid.currentTime = prog.segundos_vistos;
      }
    };
    vid.onerror = () => aviso('No se pudo reproducir el video. Revisa tu conexión.', 'error');

    let completado = !!(prog && prog.completado);
    let ultimoGuardado = 0;
    async function guardar(forzar) {
      if (!vid.duration || !isFinite(vid.duration)) return;
      const ahora = Date.now();
      if (!forzar && ahora - ultimoGuardado < 15000) return;
      ultimoGuardado = ahora;
      if (vid.currentTime / vid.duration > 0.9) completado = true;
      await sb.from('progreso').upsert({
        usuario_id: estado.perfil.id, video_id: v.id,
        segundos_vistos: Math.floor(vid.currentTime), completado, actualizado_en: new Date().toISOString()
      });
    }
    vid.ontimeupdate = () => { guardar(false); };
    vid.onpause = () => { guardar(true); };
    vid.onended = () => { completado = true; guardar(true); };
    estado.alSalir = () => { guardar(true); vid.pause(); vid.removeAttribute('src'); vid.load(); };
  }

  // ---------------------------------------------------------- evaluación
  async function vistaEvaluacion(id) {
    cargando();
    const { data: e, error } = await sb.rpc('ver_evaluacion', { p_evaluacion: id });
    if (error) { aviso(traducirError(error), 'error'); history.back(); return; }
    const ultima = e.entregas[0] || null;
    const prueba = !!e.prueba;
    const aprobada = !prueba && e.entregas.some((x) => x.estado === 'aprobada');
    const pendiente = ultima && ultima.estado === 'pendiente';
    const puede = prueba ? e.asignada && !pendiente : !aprobada && !pendiente;
    const curso = !prueba && e.tema.tipo === 'curso';
    if (prueba) return pintarPrueba();

    $app.innerHTML = barra('Evaluación', { volver: true }) + `
      <div class="contenido">
        <div class="tarjeta">
          <h2 style="font-size:1.2rem">${esc(e.titulo)}</h2>
          <p class="ayuda" style="margin:6px 0 0">${TIPO[e.tema.tipo]} ${esc(e.tema.nombre)} · video “${esc(e.video.titulo)}”</p>
          ${e.instrucciones ? `<p style="margin:10px 0 0">${esc(e.instrucciones)}</p>` : ''}
          <p class="ayuda" style="margin:10px 0 0">${curso ? 'Debes aprobarla para continuar con los siguientes videos del curso.' : 'Esta evaluación no bloquea los siguientes videos.'}
            El administrador la revisará y la calificará de 1 a 5 estrellas.</p>
        </div>
        ${e.entregas.length ? `<h3 class="paso">Tus intentos</h3><div class="tarjeta">${e.entregas.map((x) => `
          <div class="fila"><span>Intento ${x.intento} · ${fecha(x.creado_en)}${x.comentario ? `<br><small class="comentario">“${esc(x.comentario)}”</small>` : ''}</span>
            <span style="text-align:right"><span class="precio ${ESTADO_EVAL[x.estado][1]}">${ESTADO_EVAL[x.estado][0]}</span>
              ${x.estrellas ? `<br><span class="estrellas">${estrellas(x.estrellas)}</span>` : ''}</span></div>`).join('')}</div>` : ''}
        ${aprobada ? '<div class="aviso">✓ Aprobaste esta evaluación.</div>'
          : pendiente ? '<div class="aviso">Tu respuesta está en revisión. Te avisaremos con el resultado.</div>' : ''}
        ${puede ? `<form id="f" novalidate>
          ${ultima ? '<div class="aviso">Te pidieron repetirla. Revisa el comentario y vuelve a responder.</div>' : ''}
          ${e.preguntas.map((p, i) => `<div class="tarjeta pregunta">
            <p class="enunciado"><b>${i + 1}.</b> ${esc(p.enunciado)}</p>
            ${p.tipo === 'abierta'
              ? `<textarea name="${p.id}" rows="4" maxlength="4000" placeholder="Escribe tu respuesta"></textarea>`
              : `<div class="opciones-lista">${p.opciones.map((o, k) => `<label class="opcion-resp">
                  <input type="radio" name="${p.id}" value="${k}"><span>${esc(o)}</span></label>`).join('')}</div>`}
          </div>`).join('')}
          <p class="error"></p>
          <button class="btn" type="submit">Enviar respuestas</button>
        </form>` : ''}
        <a class="btn sec" href="#/tema/${e.tema.id}" style="margin-top:12px">Volver al ${TIPO[e.tema.tipo].toLowerCase()}</a>
      </div>`;
    enlazarVolver();
    enlazarFormulario();

    // Prueba de nivel: misma mecánica, otros textos
    function pintarPrueba() {
      const ESTADO_P = { pendiente: ['En revisión', 'tokens'], aprobada: ['Aprobada', 'gratis'], repetir: ['No aprobada', 'rechazada'] };
      $app.innerHTML = barra('Prueba de nivel', { volver: true }) + `
        <div class="contenido">
          <div class="tarjeta">
            <span class="chip nivel">Sube al nivel ${e.nivel_objetivo}</span>
            <h2 style="font-size:1.2rem;margin-top:8px">${esc(e.titulo)}</h2>
            ${e.instrucciones ? `<p style="margin:10px 0 0">${esc(e.instrucciones)}</p>` : ''}
            <p class="ayuda" style="margin:10px 0 0">El administrador revisará tus respuestas y las calificará de 1 a 5 estrellas. Si apruebas, subes al nivel ${e.nivel_objetivo}.</p>
          </div>
          ${e.entregas.length ? `<h3 class="paso">Tus intentos</h3><div class="tarjeta">${e.entregas.map((x) => `
            <div class="fila"><span>Intento ${x.intento} · ${fecha(x.creado_en)}${x.comentario ? `<br><small class="comentario">“${esc(x.comentario)}”</small>` : ''}</span>
              <span style="text-align:right"><span class="precio ${ESTADO_P[x.estado][1]}">${ESTADO_P[x.estado][0]}</span>
                ${x.estrellas ? `<br><span class="estrellas">${estrellas(x.estrellas)}</span>` : ''}</span></div>`).join('')}</div>` : ''}
          ${pendiente ? '<div class="aviso">Tu prueba está en revisión. Te avisaremos con el resultado.</div>'
            : !puede ? '<div class="aviso">Esta prueba ya fue revisada. Si el administrador te la asigna de nuevo, podrás responderla otra vez.</div>' : ''}
          ${puede ? formularioPreguntas() : ''}
          <a class="btn sec" href="#/perfil" style="margin-top:12px">Volver a mi perfil</a>
        </div>`;
      enlazarVolver();
      enlazarFormulario();
    }

    function formularioPreguntas() {
      return `<form id="f" novalidate>
        ${e.preguntas.map((p, i) => `<div class="tarjeta pregunta">
          <p class="enunciado"><b>${i + 1}.</b> ${esc(p.enunciado)}</p>
          ${p.tipo === 'abierta'
            ? `<textarea name="${p.id}" rows="4" maxlength="4000" placeholder="Escribe tu respuesta"></textarea>`
            : `<div class="opciones-lista">${p.opciones.map((o, k) => `<label class="opcion-resp">
                <input type="radio" name="${p.id}" value="${k}"><span>${esc(o)}</span></label>`).join('')}</div>`}
        </div>`).join('')}
        <p class="error"></p>
        <button class="btn" type="submit">Enviar respuestas</button>
      </form>`;
    }

    function enlazarFormulario() {
    const f = document.getElementById('f');
    if (!f) return;
    f.onsubmit = (ev) => {
      ev.preventDefault();
      enviar(f, async () => {
        const respuestas = {};
        for (const p of e.preguntas) {
          if (p.tipo === 'abierta') {
            const t = f.querySelector(`textarea[name="${p.id}"]`).value.trim();
            if (!t) throw new Error('Responde todas las preguntas.');
            respuestas[p.id] = t;
          } else {
            const r = f.querySelector(`input[name="${p.id}"]:checked`);
            if (!r) throw new Error('Responde todas las preguntas.');
            respuestas[p.id] = Number(r.value);
          }
        }
        const ok = await dialogo({ titulo: 'Enviar respuestas', texto: prueba ? 'Después de enviarlas no podrás cambiarlas. El administrador revisará tu prueba.' : 'Después de enviarlas no podrás cambiarlas hasta que sean revisadas.', aceptar: 'Enviar' });
        if (!ok) return;
        const { error: err } = await sb.rpc('enviar_evaluacion', { p_evaluacion: e.id, p_respuestas: respuestas });
        if (err) throw err;
        aviso('¡Respuestas enviadas! Te avisaremos cuando estén revisadas.');
        vistaEvaluacion(id);
      });
    };
    }
  }

  // ------------------------------------------------------------ recargar
  async function vistaRecargar() {
    cargando();
    const [rp, rt, rr, rm, rmp, rvid] = await Promise.all([
      sb.from('paquetes').select('*').eq('activo', true).order('orden').order('precio'),
      sb.from('tabulador').select('*').eq('activo', true),
      sb.from('promociones').select('*').eq('activo', true),
      sb.from('recargas').select('*, paquete:paquetes(nombre), metodo:metodos_pago(nombre)').eq('usuario_id', estado.perfil.id)
        .order('creado_en', { ascending: false }).limit(10),
      sb.from('metodos_pago').select('*').eq('activo', true).order('orden').order('creado_en'),
      sb.from('videos').select('costo_tokens').eq('activo', true).gt('costo_tokens', 0),
      cargarConfig()
    ]);
    for (const r of [rp, rt, rr, rm, rmp]) if (r.error) throw r.error;
    // Precio promedio de un video: sirve para mostrar "≈ N videos" (lo que rinde la recarga)
    const precios = (rvid.data || []).map((v) => v.costo_tokens);
    const promedio = precios.length ? precios.reduce((a, b) => a + b, 0) / precios.length : 0;
    const videosPara = (t) => (promedio ? Math.floor(t / promedio) : 0);
    // Se preselecciona el paquete destacado (ej. "Más elegido"); si no hay, el primero
    const iDefecto = Math.max(0, rp.data.findIndex((p) => p.etiqueta));
    const cfg = estado.config;
    const paquetes = rp.data, tabulador = rt.data, misRecargas = rm.data, metodos = rmp.data;
    const CAMPOS = window.PanelAdmin.CAMPOS_PAGO, NOMBRE_TIPO = window.PanelAdmin.METODOS;
    let metodo = metodos[0] || null;
    const ahora = new Date();
    const promoAuto = rr.data.find((p) => (!p.inicia_en || new Date(p.inicia_en) <= ahora) &&
      (!p.termina_en || new Date(p.termina_en) >= ahora) && (!p.solo_nuevos || esUsuarioNuevo())) || null;
    const monedaBase = cfg.moneda_base || (tabulador[0] && tabulador[0].moneda) || 'VES';
    const tasaDe = (moneda) => tabulador.find((t) => t.moneda === moneda);
    const sel = { paquete: paquetes[0] || null, promo: promoAuto, otroMonto: null };
    const estados = { pendiente: ['Por validar', 'tokens'], aprobada: ['Aprobada', 'gratis'], rechazada: ['Rechazada', 'rechazada'] };

    $app.innerHTML = barra('Recargar tokens') + `
      <div class="contenido">
        <div class="tarjeta saldo-tarjeta">
          <span>Tu saldo</span><div class="saldo-grande"><span data-saldo>${estado.perfil.saldo_tokens}</span> tokens</div>
        </div>

        <h3 class="paso">1. Elige cuántos tokens quieres</h3>
        <div class="paquetes">
          ${paquetes.map((p, i) => {
            const total = p.tokens + p.tokens_bono;
            const tasa = tasaDe(p.moneda);
            const ahorro = tasa && total ? Math.round((1 - Number(p.precio) / (total * Number(tasa.precio_por_token))) * 100) : 0;
            const nVideos = videosPara(total);
            return `
            <label class="paquete${p.etiqueta ? ' destacado' : ''}">
              <input type="radio" name="paquete" value="${p.id}" ${i === iDefecto ? 'checked' : ''}>
              <span class="paquete-caja">
                ${p.etiqueta ? `<span class="paquete-etiqueta">${esc(p.etiqueta)}</span>` : ''}
                <strong>${esc(p.nombre)}</strong>
                <span class="paquete-tokens">${p.tokens}${p.tokens_bono ? ` <small>+${p.tokens_bono} de regalo</small>` : ''} tokens</span>
                <span class="paquete-precio">${dinero(p.precio, p.moneda)}</span>
                <small class="paquete-unidad">1 token = ${dinero(Number(p.precio) / total, p.moneda)}${ahorro >= 5 ? ` · <b>ahorras ${ahorro}%</b>` : ''}</small>
                ${nVideos ? `<small class="paquete-rinde">≈ ${nVideos} videos</small>` : ''}
                ${p.descripcion ? `<small>${esc(p.descripcion)}</small>` : ''}
              </span>
            </label>`;
          }).join('')}
          ${tasaDe(monedaBase) ? `
            <label class="paquete">
              <input type="radio" name="paquete" value="otro" ${paquetes.length ? '' : 'checked'}>
              <span class="paquete-caja">
                <strong>Otro monto</strong>
                <span class="paquete-precio">1 token = ${dinero(tasaDe(monedaBase).precio_por_token, monedaBase)}</span>
                <input id="otro" type="number" min="1" inputmode="numeric" placeholder="¿Cuántos tokens?">
              </span>
            </label>` : ''}
        </div>
        ${!paquetes.length && !tasaDe(monedaBase) ? '<div class="aviso">Aún no hay paquetes disponibles. Vuelve pronto.</div>' : ''}

        ${tabulador.length ? `
        <details class="tarjeta calculadora">
          <summary><strong>🧮 Calculadora: ¿cuánto equivale?</strong></summary>
          <div class="dos-col" style="margin-top:12px">
            <label class="campo"><span>Tokens</span><input id="calc-tokens" type="number" min="0" inputmode="numeric" value="100"></label>
            <label class="campo"><span>Moneda</span><select id="calc-moneda">
              ${tabulador.map((t) => `<option value="${esc(t.moneda)}" ${t.moneda === monedaBase ? 'selected' : ''}>${esc(t.moneda)}</option>`).join('')}
            </select></label>
          </div>
          <label class="campo"><span>Monto</span><input id="calc-monto" type="number" min="0" step="0.01" inputmode="decimal"></label>
          <p class="ayuda" id="calc-nota" style="margin:0"></p>
          <p class="ayuda" style="margin:8px 0 0">Precio base sin paquete. Los paquetes traen tokens de regalo, así que rinden más.</p>
        </details>` : ''}

        <div class="promo">
          <div id="promo-actual"></div>
          <div class="promo-codigo">
            <input id="codigo" placeholder="¿Tienes un código de promoción?" maxlength="30" autocapitalize="characters">
            <button class="btn sec" id="aplicar" type="button">Aplicar</button>
          </div>
        </div>

        <h3 class="paso">2. Elige cómo vas a pagar</h3>
        ${cfg.datos_bancarios ? `<div class="aviso">${esc(cfg.datos_bancarios)}</div>` : ''}
        ${metodos.length ? `<div class="metodos">${metodos.map((m, i) => `
          <label class="metodo">
            <input type="radio" name="metodo" value="${m.id}" ${i === 0 ? 'checked' : ''}>
            <span><strong>${esc(NOMBRE_TIPO[m.tipo])}</strong><small>${esc(m.nombre)} · ${esc(m.moneda)}</small></span>
          </label>`).join('')}</div>
          <div class="tarjeta datos-pago" id="datos-metodo"></div>`
          : '<div class="tarjeta"><p class="ayuda" style="margin:0">El administrador aún no ha publicado las formas de pago. Vuelve pronto.</p></div>'}
        <div class="resumen-pago" id="resumen"></div>

        <h3 class="paso">3. Reporta tu pago</h3>
        <form class="tarjeta" id="f" novalidate>
          <div class="dos-col">
            <label class="campo"><span>Monto pagado</span><input name="monto" type="number" step="0.01" min="0.01" inputmode="decimal" required></label>
            <label class="campo"><span>Moneda</span><input name="moneda" value="${esc(metodo ? metodo.moneda : monedaBase)}" maxlength="10" required></label>
          </div>
          <label class="campo"><span id="banco-etq">Banco desde el que pagaste</span><input name="banco" maxlength="60" placeholder="Ej: Banesco"></label>
          <label class="campo"><span id="ref-etq">Número de referencia</span><input name="referencia" maxlength="60" required></label>
          <label class="campo"><span>Fecha del pago</span><input name="fecha_pago" type="date" value="${new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10)}" required></label>
          <div class="campo"><span>Capture del pago</span>
            <label class="imagen-prev" id="comprobante-caja"><span>Elegir imagen</span>
              <input type="file" name="comprobante" accept="image/*" hidden></label>
          </div>
          <p class="error"></p>
          <button class="btn" type="submit">Enviar pago para validar</button>
          <p class="ayuda" style="margin:10px 0 0;text-align:center">Te avisaremos cuando acreditemos tus tokens.</p>
        </form>

        ${misRecargas.length ? `<h3 class="paso">Mis recargas</h3><div class="tarjeta">
          ${misRecargas.map((r) => `<div class="fila">
            <span>${dinero(r.monto, r.moneda)} · ref. ${esc(r.referencia)}${r.metodo_pago ? ` · ${esc(NOMBRE_TIPO[r.metodo_pago] || '')}` : ''}<br>
              <small style="color:var(--gris)">${fecha(r.creado_en)}${r.paquete ? ' · ' + esc(r.paquete.nombre) : ''}${r.estado === 'rechazada' && r.nota_admin ? ' · ' + esc(r.nota_admin) : ''}</small></span>
            <span class="precio ${estados[r.estado][1]}">${estados[r.estado][0]}${r.estado === 'aprobada' ? ` +${r.tokens_asignados}` : ''}</span>
          </div>`).join('')}</div>` : ''}
      </div>`;

    const f = document.getElementById('f');
    const otro = document.getElementById('otro');

    function calcular() {
      const marcado = $app.querySelector('input[name=paquete]:checked');
      if (!marcado) return null;
      let tokens, montoBase, moneda;
      if (marcado.value === 'otro') {
        const t = tasaDe(monedaBase);
        tokens = parseInt(otro.value, 10) || 0;
        montoBase = tokens * t.precio_por_token;
        moneda = monedaBase;
        sel.paquete = null;
      } else {
        const p = paquetes.find((x) => x.id === marcado.value);
        sel.paquete = p;
        tokens = p.tokens + p.tokens_bono;
        montoBase = Number(p.precio);
        moneda = p.moneda;
      }
      let monto = montoBase;
      let extra = 0;
      if (sel.promo) {
        if (sel.promo.tipo === 'descuento_pct') monto = montoBase * (1 - sel.promo.valor / 100);
        else extra = Math.floor(sel.promo.valor);
      }
      // Si la forma de pago usa otra moneda (ej. USDT), se convierte con el tabulador
      if (metodo && metodo.moneda !== moneda && tasaDe(metodo.moneda) && tasaDe(moneda)) {
        const factor = Number(tasaDe(metodo.moneda).precio_por_token) / Number(tasaDe(moneda).precio_por_token);
        montoBase *= factor; monto *= factor; moneda = metodo.moneda;
      }
      const r2 = (n) => Math.round(n * 100) / 100;
      return { tokens: tokens + extra, extra, monto: r2(monto), montoBase: r2(montoBase), moneda };
    }

    function pintarMetodo() {
      const caja = document.getElementById('datos-metodo');
      if (!caja || !metodo) return;
      const filas = CAMPOS[metodo.tipo].filter(([k]) => metodo.datos[k]);
      caja.innerHTML = `
        <strong>${esc(NOMBRE_TIPO[metodo.tipo])} · ${esc(metodo.nombre)}</strong>
        ${filas.map(([k, t]) => `<div class="fila dato"><span>${t}</span>
          <span><b>${esc(metodo.datos[k])}</b> <button type="button" class="copiar-dato" data-copiar="${esc(metodo.datos[k])}" aria-label="Copiar ${t}">Copiar</button></span></div>`).join('')}
        ${metodo.instrucciones ? `<p class="ayuda" style="margin:8px 0 0">${esc(metodo.instrucciones)}</p>` : ''}
        <button class="btn sec" id="copiar" type="button" style="margin-top:10px">Copiar todos los datos</button>`;
      caja.querySelectorAll('[data-copiar]').forEach((b) => { b.onclick = () => copiarTexto(b.dataset.copiar, 'Copiado.'); });
      document.getElementById('copiar').onclick = () => copiarTexto(filas.map(([k, t]) => `${t}: ${metodo.datos[k]}`).join('\n'), 'Datos copiados.');
      const binance = metodo.tipo === 'binance_pay';
      document.getElementById('banco-etq').textContent = binance ? 'Tu usuario o correo de Binance' : 'Banco desde el que pagaste';
      f.banco.placeholder = binance ? 'Ej: usuario123' : 'Ej: Banesco';
      document.getElementById('ref-etq').textContent = binance ? 'ID de la orden de Binance Pay' : 'Número de referencia';
      f.referencia.inputMode = binance ? 'text' : 'numeric';
    }

    function pintar() {
      const c = calcular();
      document.getElementById('promo-actual').innerHTML = sel.promo
        ? `<div class="aviso">🎁 <b>${esc(sel.promo.nombre)}</b>: ${sel.promo.tipo === 'descuento_pct' ? `${sel.promo.valor}% de descuento` : `${sel.promo.valor} tokens extra`}</div>` : '';
      document.getElementById('resumen').innerHTML = c && c.tokens > 0 ? `
        <div class="fila"><span>Recibirás</span><strong>${c.tokens} tokens</strong></div>
        <div class="fila"><span>Total a pagar</span><strong>${c.monto !== c.montoBase ? `<s>${dinero(c.montoBase, c.moneda)}</s> ` : ''}${dinero(c.monto, c.moneda)}</strong></div>` : '';
      if (c && c.tokens > 0) { f.monto.value = c.monto.toFixed(2); f.moneda.value = c.moneda; }
      else if (metodo) f.moneda.value = metodo.moneda;
    }
    $app.querySelectorAll('input[name=metodo]').forEach((r) => {
      r.onchange = () => { metodo = metodos.find((m) => m.id === r.value); pintarMetodo(); pintar(); };
    });
    pintarMetodo();
    $app.querySelectorAll('input[name=paquete]').forEach((r) => { r.onchange = pintar; });
    if (otro) {
      otro.oninput = pintar;
      otro.onfocus = () => { otro.closest('.paquete').querySelector('input[type=radio]').checked = true; pintar(); };
    }
    pintar();

    // Calculadora tokens ↔ dinero con el tabulador (precio base, sin paquete)
    const ct = document.getElementById('calc-tokens');
    if (ct) {
      const cm = document.getElementById('calc-moneda'), cd = document.getElementById('calc-monto');
      const nota = document.getElementById('calc-nota');
      const tasa = () => Number(tasaDe(cm.value).precio_por_token);
      const notaDe = (t) => {
        const n = videosPara(t);
        nota.innerHTML = t > 0 ? `<b>${t} tokens = ${dinero(t * tasa(), cm.value)}</b>${n ? ` · alcanza para ≈ ${n} videos` : ''}` : '';
      };
      const desdeTokens = () => { const t = parseInt(ct.value, 10) || 0; cd.value = t ? (t * tasa()).toFixed(2) : ''; notaDe(t); };
      const desdeMonto = () => {
        const m = parseFloat(String(cd.value).replace(',', '.')) || 0;
        const t = Math.floor(m / tasa());
        ct.value = m ? t : '';
        notaDe(t);
      };
      ct.oninput = desdeTokens;
      cd.oninput = desdeMonto;
      cm.onchange = desdeTokens;
      desdeTokens();
    }

    document.getElementById('aplicar').onclick = async () => {
      const codigo = document.getElementById('codigo').value.trim();
      if (!codigo) { aviso('Escribe el código.', 'error'); return; }
      const { data, error } = await sb.rpc('validar_promocion', { p_codigo: codigo });
      if (error) { aviso(traducirError(error), 'error'); return; }
      if (!data.ok) { aviso(data.motivo, 'error'); return; }
      sel.promo = data;
      aviso('¡Código aplicado!');
      pintar();
    };

    const archivo = f.querySelector('input[name=comprobante]');
    archivo.onchange = () => {
      if (!archivo.files[0]) return;
      const caja = document.getElementById('comprobante-caja');
      caja.style.backgroundImage = `url('${URL.createObjectURL(archivo.files[0])}')`;
      caja.querySelector('span').textContent = 'Cambiar imagen';
    };

    f.onsubmit = (e) => {
      e.preventDefault();
      enviar(f, async () => {
        const c = calcular();
        if (!c || c.tokens <= 0) throw new Error('Elige un paquete o indica cuántos tokens quieres.');
        if (!metodo) throw new Error('Aún no hay formas de pago disponibles.');
        const monto = parseFloat(String(f.monto.value).replace(',', '.'));
        if (!monto || monto <= 0) throw new Error('Indica el monto que pagaste.');
        if (!f.referencia.value.trim()) throw new Error('Escribe el número de referencia del pago.');
        if (!f.fecha_pago.value) throw new Error('Indica la fecha del pago.');
        if (!archivo.files[0]) throw new Error('Adjunta el capture del pago.');

        const blob = await comprimirImagen(archivo.files[0]);
        const ruta = `${estado.perfil.id}/${crypto.randomUUID()}.jpg`;
        const sub = await sb.storage.from('comprobantes').upload(ruta, blob, { contentType: 'image/jpeg' });
        if (sub.error) throw sub.error;

        const { error } = await sb.from('recargas').insert({
          usuario_id: estado.perfil.id,
          paquete_id: sel.paquete ? sel.paquete.id : null,
          promocion_id: sel.promo ? sel.promo.id : null,
          metodo_pago: metodo.tipo,
          metodo_pago_id: metodo.id,
          monto,
          moneda: f.moneda.value.trim().toUpperCase(),
          banco: f.banco.value.trim() || null,
          referencia: f.referencia.value.trim(),
          fecha_pago: f.fecha_pago.value,
          comprobante_path: ruta,
          tokens_solicitados: c.tokens
        });
        if (error) throw error;
        await dialogo({
          titulo: '¡Pago enviado!',
          texto: 'Validaremos tu pago y te avisaremos cuando tus tokens estén disponibles.',
          cancelar: 'Entendido'
        });
        vistaRecargar();
      });
    };
  }

  // -------------------------------------------------------- notificaciones
  // Pestañas de la campanita: avisos del sistema y mensajes privados
  function pestanasCampana(activa) {
    const n = (x) => (x ? `<span class="marca-nuevo"><b>*</b>${x}</span>` : '');
    return `<nav class="pestanas-inicio dos" role="tablist">
      <a href="#/notificaciones" class="${activa === 'avisos' ? 'activa' : ''}" role="tab">Avisos${n(estado.noLeidas)}</a>
      <a href="#/notificaciones/mensajes" class="${activa === 'mensajes' ? 'activa' : ''}" role="tab">Mensajes${n(estado.mensajesNoLeidos)}</a>
    </nav>`;
  }

  async function vistaNotificaciones(pestana) {
    if (pestana === 'mensajes') return vistaBandeja();
    cargando();
    const { data, error } = await sb.from('notificaciones').select('*')
      .or(`usuario_id.eq.${estado.perfil.id},usuario_id.is.null`)
      .order('creado_en', { ascending: false }).limit(50);
    if (error) throw error;
    $app.innerHTML = barra('Notificaciones', { volver: true }) + `
      <div class="contenido">
        ${pestanasCampana('avisos')}
        ${data.length ? `<div class="menu">${data.map((n) => `
          <div class="menu-item notif ${n.leida || !n.usuario_id ? '' : 'nueva'}">
            <span><strong>${esc(n.titulo)}</strong>${n.cuerpo ? `<small>${esc(n.cuerpo)}</small>` : ''}
            <small>${fecha(n.creado_en)}</small></span>
          </div>`).join('')}</div>`
          : '<div class="vacio"><p>No tienes avisos.</p></div>'}
      </div>`;
    enlazarVolver();
    if (estado.noLeidas) {
      await sb.from('notificaciones').update({ leida: true }).eq('usuario_id', estado.perfil.id).eq('leida', false);
      estado.noLeidas = 0;
      refrescarBarra();
    }
  }

  async function vistaBandeja() {
    cargando();
    const { data, error } = await sb.rpc('mis_conversaciones');
    if (error) throw error;
    estado.mensajesNoLeidos = data.reduce((a, c) => a + c.no_leidos, 0);
    $app.innerHTML = barra('Notificaciones', { volver: true }) + `
      <div class="contenido">
        ${pestanasCampana('mensajes')}
        <div class="acciones-fila" style="margin-bottom:14px">
          <button class="btn" id="nuevo-msg" type="button">✉️ Nuevo mensaje</button>
          ${estado.perfil.rol === 'admin' ? '' : '<button class="btn sec" id="msg-admin" type="button">Al administrador</button>'}
        </div>
        ${data.length ? `<div class="menu">${data.map((c) => `
          <a class="menu-item conversacion ${c.no_leidos ? 'nueva' : ''}" href="#/mensajes/${esc(c.id)}">
            <span><strong>${esc(c.nombre)}${c.admin ? '<span class="etiqueta-admin">Admin</span>' : ''}${c.bloqueado ? ' <small>(bloqueado)</small>' : ''}</strong>
              <small>${c.mio ? 'Tú: ' : ''}${esc(c.texto.length > 70 ? c.texto.slice(0, 70) + '…' : c.texto)}</small>
              <small>${fecha(c.creado_en)}</small></span>
            ${c.no_leidos ? `<span class="contador-msg">${c.no_leidos}</span>` : ''}
          </a>`).join('')}</div>`
          : '<div class="vacio"><p>Aún no tienes mensajes. Escribe a otro miembro del círculo o al administrador.</p></div>'}
        <p class="ayuda" style="text-align:center">Los mensajes se guardan. Nunca compartas contraseñas ni datos bancarios por mensaje:
          el administrador nunca te los pedirá.</p>
      </div>`;
    enlazarVolver();
    refrescarBarra();
    document.getElementById('nuevo-msg').onclick = elegirDestinatario;
    const ma = document.getElementById('msg-admin');
    if (ma) ma.onclick = escribirAdmin;
  }

  // Abre la conversación con el administrador (si hay varios, se elige en la lista)
  async function escribirAdmin() {
    const { data, error } = await sb.rpc('buscar_usuarios', { p_texto: '' });
    if (error) { aviso(traducirError(error), 'error'); return; }
    if (data && data.length === 1) { ir('mensajes/' + data[0].id); return; }
    elegirDestinatario();
  }

  async function elegirDestinatario() {
    const espera = dialogo({
      titulo: 'Nuevo mensaje',
      texto: 'Busca por nombre (mínimo 3 letras). Solo aparecen quienes aceptan mensajes privados.',
      campos: '<label class="campo"><input name="buscar" type="search" autocomplete="off" placeholder="Nombre de la persona"></label><div id="resultados-buscar" class="lista-buscar"></div>',
      aceptar: null, cancelar: 'Cerrar'
    });
    const input = document.querySelector('.dialogo input[name=buscar]');
    const caja = document.getElementById('resultados-buscar');
    let t;
    const pintar = (lista) => {
      caja.innerHTML = lista.length ? lista.map((u) => `<button type="button" class="opcion-usuario" data-id="${esc(u.id)}">
        ${esc(u.nombre)}${u.admin ? '<span class="etiqueta-admin">Admin</span>' : ''}</button>`).join('')
        : '<p class="ayuda">No se encontraron personas con ese nombre.</p>';
      caja.querySelectorAll('[data-id]').forEach((b) => {
        b.onclick = () => { document.querySelectorAll('.fondo-dialogo').forEach((d) => d.remove()); ir('mensajes/' + b.dataset.id); };
      });
    };
    const buscar = async () => {
      const txt = input.value.trim();
      if (txt && txt.length < 3) { caja.innerHTML = '<p class="ayuda">Escribe al menos 3 letras.</p>'; return; }
      const { data, error } = await sb.rpc('buscar_usuarios', { p_texto: txt });
      if (error) { caja.innerHTML = `<p class="error">${esc(traducirError(error))}</p>`; return; }
      pintar(data || []);
    };
    input.oninput = () => { clearTimeout(t); t = setTimeout(buscar, 350); };
    buscar(); // sin texto: muestra a los administradores
    input.focus();
    await espera;
  }

  async function vistaConversacion(otroId) {
    if (!/^[0-9a-f-]{36}$/i.test(otroId || '')) { ir('notificaciones/mensajes'); return; }
    cargando();
    const { data: c, error } = await sb.rpc('ver_conversacion', { p_otro: otroId });
    if (error) throw error;
    contarNoLeidas();
    const puede = c.otro.activo && !c.bloqueado;
    $app.innerHTML = barra(c.otro.nombre, { volver: true }) + `
      <div class="chat">
        <div class="chat-info">
          <span>${c.otro.admin ? 'Administrador' : 'Mensaje privado'}${c.otro.activo ? '' : ' · cuenta no disponible'}</span>
          ${c.otro.admin ? '' : `<button class="btn chico ${c.bloqueado ? 'sec' : 'peligro'}" id="bloquear" type="button">${c.bloqueado ? 'Desbloquear' : 'Bloquear'}</button>`}
        </div>
        <div class="chat-mensajes" id="mensajes">
          <p class="chat-sistema">${c.bloqueado ? 'Bloqueaste a esta persona: no recibirás sus mensajes.' : 'Sé respetuoso. Nunca compartas contraseñas ni datos bancarios.'}</p>
        </div>
        <form class="chat-enviar" id="fm" novalidate>
          <input name="texto" maxlength="1000" autocomplete="off" placeholder="Escribe un mensaje" enterkeyhint="send" ${puede ? '' : 'disabled'}>
          <button class="btn" type="submit" ${puede ? '' : 'disabled'}>Enviar</button>
        </form>
      </div>`;
    enlazarVolver();
    const cont = document.getElementById('mensajes');
    c.mensajes.forEach((m) => burbuja(cont, { alias: c.otro.nombre, texto: m.texto, en: m.creado_en, mio: m.mio }));
    cont.scrollTop = cont.scrollHeight;
    estado.conversacionAbierta = { id: c.otro.id, cont, nombre: c.otro.nombre };
    estado.alSalir = () => { estado.conversacionAbierta = null; };

    const fm = document.getElementById('fm');
    fm.onsubmit = async (e) => {
      e.preventDefault();
      const texto = fm.texto.value.trim();
      if (!texto) return;
      const b = fm.querySelector('button'); b.disabled = true;
      const { data: m, error: err } = await sb.rpc('enviar_mensaje_directo', { p_para: c.otro.id, p_texto: texto });
      b.disabled = false;
      if (err) { aviso(traducirError(err), 'error'); return; }
      fm.texto.value = '';
      burbuja(cont, { alias: '', texto: m.texto, en: m.creado_en, mio: true });
      cont.scrollTop = cont.scrollHeight;
      fm.texto.focus();
    };
    const bb = document.getElementById('bloquear');
    if (bb) bb.onclick = async () => {
      const bloquear = !c.bloqueado;
      const ok = await dialogo({
        titulo: bloquear ? 'Bloquear' : 'Desbloquear',
        texto: bloquear ? `${c.otro.nombre} no podrá enviarte mensajes ni encontrarte en la búsqueda. Si te molesta o te pide datos sospechosos, avísale también al administrador.`
          : `${c.otro.nombre} podrá volver a escribirte.`,
        aceptar: bloquear ? 'Bloquear' : 'Desbloquear', peligro: bloquear
      });
      if (!ok) return;
      const { error: err } = await sb.rpc('bloquear_contacto', { p_otro: c.otro.id, p_bloquear: bloquear });
      if (err) { aviso(traducirError(err), 'error'); return; }
      aviso(bloquear ? 'Persona bloqueada.' : 'Persona desbloqueada.');
      vistaConversacion(c.otro.id);
    };
  }

  // Mensaje privado recibido en tiempo real
  function mensajeEntrante(m, LN) {
    if (!m || !m.de || typeof m.texto !== 'string') return;
    const abierta = estado.conversacionAbierta;
    if (abierta && abierta.id === m.de) {
      burbuja(abierta.cont, { alias: abierta.nombre, texto: m.texto, en: m.creado_en, mio: false });
      sb.rpc('marcar_mensajes_leidos', { p_otro: m.de }).then(() => {}, () => {});
      return;
    }
    estado.mensajesNoLeidos += 1;
    refrescarBarra();
    aviso(`✉️ ${m.nombre}: ${m.texto.length > 60 ? m.texto.slice(0, 60) + '…' : m.texto}`);
    if (LN) LN.schedule({ notifications: [{ id: Math.floor(Math.random() * 2e9), title: 'Mensaje de ' + m.nombre, body: m.texto.slice(0, 120) }] }).catch(() => {});
    if (estado.rutaActual === 'notificaciones/mensajes') vistaBandeja();
  }

  // ------------------------------------------------------------ perfil
  async function vistaPerfil() {
    cargando();
    const [rmov, rpr] = await Promise.all([
      sb.from('movimientos').select('*').eq('usuario_id', estado.perfil.id).order('creado_en', { ascending: false }).limit(20),
      sb.rpc('mis_pruebas')
    ]);
    if (rmov.error) throw rmov.error;
    const movs = rmov.data, pruebas = rpr.data || [];
    const pf = estado.perfil;
    const ESTADO_PRUEBA = { asignada: ['Por responder', 'tokens'], enviada: ['En revisión', 'tokens'] };
    const estadoPrueba = (x) => (x.estado === 'completada'
      ? (x.resultado && x.resultado.estado === 'aprobada' ? ['Aprobada', 'gratis'] : ['No aprobada', 'rechazada'])
      : ESTADO_PRUEBA[x.estado]);
    const etiquetas = { recarga: 'Recarga', consumo: 'Video desbloqueado', bono: 'Bono', ajuste: 'Ajuste' };
    $app.innerHTML = barra('Mi perfil') + `
      <div class="contenido">
        <div class="tarjeta">
          <h3>${esc(pf.nombre || 'Sin nombre')}${pf.rol === 'admin' ? '<span class="etiqueta-admin">Administrador</span>' : ''}</h3>
          <div class="fila"><span>Correo</span><span>${esc(pf.correo)}</span></div>
          <div class="fila"><span>Miembro desde</span><span>${fecha(pf.creado_en)}</span></div>
          <div class="fila"><span>Saldo</span><strong>${pf.saldo_tokens} tokens</strong></div>
        </div>
        <div class="tarjeta nivel-tarjeta">
          <div class="fila"><span>Tu nivel</span><strong class="nivel-grande">${miNivel()} <small>de 7</small></strong></div>
          <div class="niveles">${[1, 2, 3, 4, 5, 6, 7].map((n) => `<span class="${n <= miNivel() ? 'lleno' : ''}"></span>`).join('')}</div>
          <p class="ayuda" style="margin:8px 0 0">Algunos temas y videos se abren a partir de cierto nivel. El administrador asigna los niveles y puede proponerte una prueba para subir.</p>
        </div>
        ${pruebas.length ? `<div class="tarjeta"><h3>Mis pruebas de nivel</h3>${pruebas.map((x) => {
          const [et, cl] = estadoPrueba(x);
          return `<a class="fila prueba-fila" href="#/evaluacion/${x.evaluacion_id}">
            <span><strong>${esc(x.titulo)}</strong><br><small style="color:var(--gris)">Para subir al nivel ${x.nivel_objetivo} · ${fecha(x.creado_en)}${x.nota ? ' · ' + esc(x.nota) : ''}</small>
              ${x.resultado && x.resultado.estrellas && x.estado === 'completada' ? `<br><span class="estrellas">${estrellas(x.resultado.estrellas)}</span>` : ''}</span>
            <span class="precio ${cl}">${et}</span></a>`;
        }).join('')}</div>` : ''}
        ${pf.rol === 'admin' ? '<a class="btn" href="#/admin" style="margin-bottom:14px">Panel de administrador</a>'
          : '<button class="btn sec" id="escribir-admin" type="button" style="margin-bottom:14px">✉️ Escribir al administrador</button>'}
        <div class="tarjeta">
          <label class="campo"><span>País donde te encuentras</span>
            <select id="pais"><option value="">Sin indicar</option>
              ${PAISES.map(([c, n]) => `<option value="${c}" ${pf.pais === c ? 'selected' : ''}>${bandera(c)} ${esc(n)}</option>`).join('')}
            </select></label>
        </div>
        <form class="tarjeta" id="f" novalidate>
          <h3>Cambiar mi nombre</h3>
          <label class="campo"><span>Nombre</span><input name="nombre" value="${esc(pf.nombre || '')}" required></label>
          <p class="error"></p>
          <button class="btn sec" type="submit">Guardar</button>
        </form>
        <form class="tarjeta" id="fc" novalidate>
          <h3>Cambiar mi contraseña</h3>
          <label class="campo"><span>Nueva contraseña</span><input name="clave" type="password" autocomplete="new-password" minlength="8"></label>
          <label class="campo"><span>Repite la contraseña</span><input name="clave2" type="password" autocomplete="new-password"></label>
          <p class="error"></p>
          <button class="btn sec" type="submit">Cambiar contraseña</button>
        </form>
        <div class="tarjeta">
          <h3>Movimientos de tokens</h3>
          ${movs.length ? movs.map((m) => `
            <div class="fila">
              <span>${etiquetas[m.tipo] || m.tipo}<br><small style="color:var(--gris)">${fecha(m.creado_en)}</small></span>
              <span class="${m.cantidad > 0 ? 'mas' : 'menos'}">${m.cantidad > 0 ? '+' : ''}${m.cantidad}</span>
            </div>`).join('') : '<p style="color:var(--gris);margin:0">Aún no tienes movimientos.</p>'}
        </div>
        <div class="tarjeta">
          <label class="casilla"><input type="checkbox" id="acepta-msg" ${pf.acepta_mensajes !== false ? 'checked' : ''}>
            <span>Recibir mensajes privados<small>Si lo desactivas, otros miembros no podrán encontrarte para escribirte (el administrador sí).</small></span></label>
        </div>
        <a class="btn sec" href="#/sugerencias" style="margin-bottom:14px">💡 Sugerencias para la app</a>
        <button class="btn peligro" id="salir">Cerrar sesión</button>
        <p style="text-align:center;color:var(--gris);font-size:.8rem;margin-top:16px">Versión ${CONFIG.version}</p>
      </div>`;
    const f = document.getElementById('f');
    f.onsubmit = (e) => {
      e.preventDefault();
      enviar(f, async () => {
        const nombre = f.nombre.value.trim();
        if (!nombre) throw new Error('Escribe tu nombre.');
        const { error: err } = await sb.from('perfiles').update({ nombre }).eq('id', pf.id);
        if (err) throw err;
        estado.perfil.nombre = nombre;
        aviso('Nombre actualizado.');
      });
    };
    const fc = document.getElementById('fc');
    fc.onsubmit = (e) => {
      e.preventDefault();
      enviar(fc, async () => {
        if (fc.clave.value.length < 8) throw new Error('La contraseña debe tener al menos 8 caracteres.');
        if (fc.clave.value !== fc.clave2.value) throw new Error('Las contraseñas no coinciden.');
        const { error: err } = await sb.auth.updateUser({ password: fc.clave.value });
        if (err) throw err;
        fc.reset();
        aviso('Contraseña actualizada.');
      });
    };
    const ea = document.getElementById('escribir-admin');
    if (ea) ea.onclick = escribirAdmin;
    document.getElementById('pais').onchange = async (e) => {
      const valor = e.target.value || null;
      const { error: err } = await sb.from('perfiles').update({ pais: valor }).eq('id', pf.id);
      if (err) { e.target.value = pf.pais || ''; aviso(traducirError(err), 'error'); return; }
      pf.pais = valor;
      aviso(valor ? `País guardado: ${bandera(valor)} ${nombrePais(valor)}` : 'País quitado.');
    };
    document.getElementById('acepta-msg').onchange = async (e) => {
      const valor = e.target.checked;
      const { error: err } = await sb.from('perfiles').update({ acepta_mensajes: valor }).eq('id', pf.id);
      if (err) { e.target.checked = !valor; aviso(traducirError(err), 'error'); return; }
      pf.acepta_mensajes = valor;
      aviso(valor ? 'Ahora puedes recibir mensajes privados.' : 'Ya no recibirás mensajes de otros miembros.');
    };
    document.getElementById('salir').onclick = async () => {
      const ok = await dialogo({ titulo: 'Cerrar sesión', texto: '¿Quieres salir de tu cuenta?', aceptar: 'Cerrar sesión' });
      if (ok) await sb.auth.signOut();
    };
  }

  // ------------------------------------------------------------ sugerencias
  const CATEGORIAS = {
    idea: '💡 Idea nueva', mejora: '🛠️ Mejora', error: '🐞 Algo no funciona',
    contenido: '🎬 Contenido que quiero ver', otro: '💬 Otro'
  };
  const ESTADO_SUG = {
    nueva: ['Recibida', 'tokens'], revisando: ['En revisión', 'tokens'], planificada: ['Planificada', 'gratis'],
    resuelta: ['Resuelta', 'gratis'], descartada: ['Descartada', 'rechazada']
  };

  async function vistaSugerencias() {
    cargando();
    const { data, error } = await sb.from('sugerencias').select('*').eq('usuario_id', estado.perfil.id)
      .order('creado_en', { ascending: false }).limit(30);
    if (error) throw error;
    $app.innerHTML = barra('Sugerencias', { volver: true }) + `
      <div class="contenido">
        <form class="tarjeta" id="f" novalidate>
          <h3>¿Cómo podemos mejorar?</h3>
          <p class="ayuda" style="margin:0 0 12px">Cuéntanos tus ideas, recomendaciones o lo que no te funciona. Leemos cada mensaje y te avisamos cuando respondamos.</p>
          <div class="campo"><span>¿Sobre qué es?</span>
            <div class="chips-sel">${Object.entries(CATEGORIAS).map(([k, t], i) => `
              <label><input type="radio" name="categoria" value="${k}" ${i === 0 ? 'checked' : ''}><span>${t}</span></label>`).join('')}
            </div></div>
          <label class="campo"><span>Tu mensaje</span>
            <textarea name="mensaje" rows="5" maxlength="2000" placeholder="Escribe aquí tu sugerencia o comentario"></textarea></label>
          <p class="error"></p>
          <button class="btn" type="submit">Enviar sugerencia</button>
        </form>
        ${data.length ? `<h3 class="paso">Mis sugerencias</h3><div class="menu">${data.map((s) => `
          <div class="menu-item sugerencia">
            <span><strong>${CATEGORIAS[s.categoria]}</strong><small>${esc(s.mensaje)}</small>
              ${s.respuesta ? `<small class="respuesta"><b>Respuesta:</b> ${esc(s.respuesta)}</small>` : ''}
              <small>${fecha(s.creado_en)}</small></span>
            <span class="precio ${ESTADO_SUG[s.estado][1]}">${ESTADO_SUG[s.estado][0]}</span>
          </div>`).join('')}</div>` : ''}
      </div>`;
    enlazarVolver();
    const f = document.getElementById('f');
    f.onsubmit = (e) => {
      e.preventDefault();
      enviar(f, async () => {
        const mensaje = f.mensaje.value.trim();
        if (mensaje.length < 5) throw new Error('Escribe tu sugerencia (al menos 5 letras).');
        const { error: err } = await sb.from('sugerencias').insert({ usuario_id: estado.perfil.id, categoria: f.categoria.value, mensaje });
        if (err) throw err;
        aviso('¡Gracias! Recibimos tu sugerencia.');
        vistaSugerencias();
      });
    };
  }

  // ------------------------------------------------- salas de conversación
  // Los mensajes viajan en tiempo real y no se guardan: solo los ve quien
  // está en la sala en ese momento.
  const hora = (iso) => new Date(iso || Date.now()).toLocaleTimeString('es-VE', { hour: '2-digit', minute: '2-digit' });

  function burbuja(cont, { alias, texto, en, mio, clave }) {
    const d = document.createElement('div');
    d.className = 'msg' + (mio ? ' mio' : '');
    d.innerHTML = `${mio ? '' : `<button type="button" class="msg-autor" data-clave="${esc(clave || '')}">${esc(alias)}</button>`}
      <p>${esc(texto)}</p><time>${hora(en)}</time>`;
    agregarAlChat(cont, d);
  }
  function lineaSistema(cont, texto) {
    const p = document.createElement('p');
    p.className = 'chat-sistema';
    p.textContent = texto;
    agregarAlChat(cont, p);
  }
  function agregarAlChat(cont, nodo) {
    const abajo = cont.scrollHeight - cont.scrollTop - cont.clientHeight < 80;
    cont.appendChild(nodo);
    while (cont.children.length > 200) cont.firstElementChild.remove();
    if (abajo) cont.scrollTop = cont.scrollHeight;
  }

  async function elegirModo(sala) {
    const nombre = estado.perfil.nombre || estado.perfil.correo.split('@')[0];
    const datos = await dialogo({
      titulo: `Entrar a ${sala.nombre}`,
      texto: '¿Cómo quieres que te vean los demás?',
      aceptar: 'Entrar',
      campos: `<div class="opciones-entrada">
        <label class="opcion"><input type="radio" name="modo" value="nombre" checked>
          <span><strong>Con mi nombre</strong><small>${esc(nombre)}</small></span></label>
        <label class="opcion"><input type="radio" name="modo" value="anonimo">
          <span><strong>Anónimo</strong><small>Se te asigna un alias al azar</small></span></label>
      </div>`
    });
    return datos ? datos.get('modo') === 'anonimo' : null;
  }

  async function responderInvitacion(inv, acepta) {
    const { error } = await sb.rpc('responder_invitacion', { p_id: inv.id, p_acepta: acepta });
    if (error) { aviso(traducirError(error), 'error'); return false; }
    if (acepta) ir('privado/' + inv.id);
    else aviso('Invitación rechazada.');
    return true;
  }

  async function vistaSalas() {
    cargando();
    const [rs, ri] = await Promise.all([
      sb.from('salas').select('*').eq('activo', true).order('es_general', { ascending: false }).order('orden').order('nombre'),
      sb.rpc('mis_invitaciones')
    ]);
    if (rs.error) throw rs.error;
    const salas = rs.data, invitaciones = ri.data || [];
    $app.innerHTML = barra('Salas') + `
      <div class="contenido">
        ${estado.perfil.chat_bloqueado ? '<div class="aviso">Tu acceso a las salas está suspendido. Si crees que es un error, escríbenos en Sugerencias.</div>' : ''}
        <p class="ayuda" style="margin:0 0 14px">Conversa en vivo con la comunidad. Puedes entrar con tu nombre o de forma anónima.
          <b>Los mensajes no se guardan</b>: solo los ve quien está en la sala en ese momento.</p>
        ${invitaciones.map((i) => `
          <div class="tarjeta invitacion">
            <strong>💬 ${esc(i.de_alias)} te invitó a un chat privado</strong>
            <div class="acciones-fila"><button class="btn" data-aceptar="${i.id}">Aceptar</button>
              <button class="btn sec" data-rechazar="${i.id}">Rechazar</button></div>
          </div>`).join('')}
        ${salas.length ? `<div class="menu">${salas.map((s) => `
          <button class="menu-item sala-item" data-sala="${s.id}" type="button">
            <span><strong>${s.es_general ? '🌐 ' : '#️⃣ '}${esc(s.nombre)}</strong>${s.descripcion ? `<small>${esc(s.descripcion)}</small>` : ''}</span>
            <span class="flecha">›</span></button>`).join('')}</div>`
          : '<div class="vacio"><p>Aún no hay salas abiertas.</p></div>'}
        <a class="btn sec" href="#/sugerencias" style="margin-top:16px">💡 Envíanos una sugerencia</a>
      </div>`;
    $app.querySelectorAll('[data-sala]').forEach((b) => {
      b.onclick = async () => {
        const sala = salas.find((s) => s.id === b.dataset.sala);
        const anonimo = await elegirModo(sala);
        if (anonimo === null) return;
        estado.entradaSala = { sala: sala.id, anonimo };
        ir('sala/' + sala.id);
      };
    });
    $app.querySelectorAll('[data-aceptar],[data-rechazar]').forEach((b) => {
      b.onclick = async () => {
        b.disabled = true;
        const acepta = !!b.dataset.aceptar;
        const ok = await responderInvitacion({ id: b.dataset.aceptar || b.dataset.rechazar }, acepta);
        if (!acepta || !ok) vistaSalas();
      };
    });
  }

  async function vistaSala(id) {
    cargando();
    const { data: sala, error } = await sb.from('salas').select('*').eq('id', id).maybeSingle();
    if (error) throw error;
    if (!sala || !sala.activo) { aviso('Esta sala ya no está disponible.', 'error'); return ir('salas'); }
    let anonimo = estado.entradaSala && estado.entradaSala.sala === id ? estado.entradaSala.anonimo : null;
    estado.entradaSala = null;
    if (anonimo === null) {
      anonimo = await elegirModo(sala);
      if (anonimo === null) return ir('salas');
    }
    const ruta = location.hash;
    const r = await sb.rpc('entrar_sala', { p_sala: id, p_anonimo: anonimo });
    if (r.error) throw r.error;
    const yo = r.data;
    const salir = () => sb.rpc('salir_sala', { p_clave: yo.clave }).then(() => {}, () => {});
    if (location.hash !== ruta) { salir(); return; } // se fue mientras entraba

    const esAdmin = estado.perfil.rol === 'admin';
    $app.innerHTML = barra(sala.nombre, { volver: true }) + `
      <div class="chat">
        <div class="chat-info">
          <span>Estás como <b>${esc(yo.alias)}</b>${anonimo ? ' (anónimo)' : ''}</span>
          <button class="btn chico sec" id="miembros" type="button">👥 <span id="n-miembros">1</span></button>
        </div>
        <div class="chat-mensajes" id="mensajes">
          <p class="chat-sistema">Los mensajes no se guardan: solo ves lo que se escribe mientras estás aquí. Toca el nombre de alguien para invitarle a un chat privado.</p>
        </div>
        <form class="chat-enviar" id="fm" novalidate>
          <input name="texto" maxlength="500" autocomplete="off" placeholder="Escribe un mensaje" enterkeyhint="send">
          <button class="btn" type="submit" aria-label="Enviar">Enviar</button>
        </form>
      </div>`;
    enlazarVolver();
    const cont = document.getElementById('mensajes');
    const fm = document.getElementById('fm');
    let miembros = [];

    async function cargarMiembros() {
      const { data } = await sb.rpc('miembros_sala', { p_sala: id });
      if (data) { miembros = data; document.getElementById('n-miembros').textContent = data.length; }
    }

    async function opcionesPersona(clave) {
      const m = miembros.find((x) => x.clave === clave);
      if (!m || m.yo) return;
      const datos = await dialogo({
        titulo: m.alias + (esAdmin && m.real ? ` · ${m.real}` : ''),
        texto: 'Solo se abrirá el chat privado si la otra persona acepta. Tampoco se guardan esos mensajes.',
        aceptar: 'Continuar',
        campos: `<div class="opciones-entrada">
          <label class="opcion"><input type="radio" name="accion" value="invitar" checked><span><strong>Invitar a chat privado</strong></span></label>
          ${esAdmin ? '<label class="opcion"><input type="radio" name="accion" value="suspender"><span><strong>Suspender del chat</strong><small>Sale de todas las salas y no podrá volver a entrar</small></span></label>' : ''}
        </div>`
      });
      if (!datos) return;
      if (datos.get('accion') === 'suspender') {
        const { data: nombre, error: e } = await sb.rpc('admin_bloquear_chat', { p_bloquear: true, p_clave: clave });
        if (e) return aviso(traducirError(e), 'error');
        aviso(`${nombre} fue suspendido del chat.`);
        return cargarMiembros();
      }
      const { error: e } = await sb.rpc('invitar_privado', { p_mi_clave: yo.clave, p_clave_destino: clave });
      if (e) return aviso(traducirError(e), 'error');
      aviso(`Invitación enviada a ${m.alias}. Te avisaremos si acepta.`);
    }

    cont.addEventListener('click', (e) => {
      const b = e.target.closest('[data-clave]');
      if (b && b.dataset.clave) { cargarMiembros().then(() => opcionesPersona(b.dataset.clave)); }
    });
    document.getElementById('miembros').onclick = async () => {
      await cargarMiembros();
      const otros = miembros.filter((m) => !m.yo);
      const datos = await dialogo({
        titulo: `En la sala ahora (${miembros.length})`,
        texto: otros.length ? 'Elige a alguien para invitarle a un chat privado.' : 'Por ahora solo estás tú.',
        aceptar: otros.length ? 'Continuar' : null,
        cancelar: 'Cerrar',
        campos: `<div class="opciones-entrada lista-miembros">${otros.map((m, i) => `
          <label class="opcion"><input type="radio" name="clave" value="${esc(m.clave)}" ${i === 0 ? 'checked' : ''}>
            <span><strong>${esc(m.alias)}</strong>${esAdmin && m.real ? `<small>${esc(m.real)}</small>` : ''}</span></label>`).join('')}</div>`
      });
      if (datos && datos.get('clave')) opcionesPersona(datos.get('clave'));
    };

    const canalSala = sb.channel('sala:' + id, { config: { private: true } })
      .on('broadcast', { event: 'mensaje' }, ({ payload: m }) => burbuja(cont, { ...m, mio: m.clave === yo.clave }))
      .on('broadcast', { event: 'presencia' }, ({ payload: p }) => {
        if (p.clave === yo.clave) {
          if (p.tipo === 'salida') { lineaSistema(cont, 'Saliste de la sala.'); fm.querySelector('input').disabled = true; }
          return;
        }
        lineaSistema(cont, `${p.alias} ${p.tipo === 'entrada' ? 'entró' : 'salió'}.`);
        cargarMiembros();
      })
      .subscribe((st) => {
        if (st === 'CHANNEL_ERROR' || st === 'TIMED_OUT') lineaSistema(cont, 'No se pudo conectar al chat. Revisa tu internet y vuelve a entrar.');
      });
    cargarMiembros();

    const latido = setInterval(async () => {
      const { data } = await sb.rpc('latido_sala', { p_clave: yo.clave });
      if (!data) { lineaSistema(cont, 'Tu conexión con la sala se cerró. Vuelve a entrar para seguir conversando.'); clearInterval(latido); }
      else cargarMiembros();
    }, 25000);

    estado.alSalir = () => { clearInterval(latido); sb.removeChannel(canalSala); salir(); };

    fm.onsubmit = async (e) => {
      e.preventDefault();
      const inp = fm.texto;
      const texto = inp.value.trim();
      if (!texto) return;
      inp.value = '';
      const { error: err } = await sb.rpc('enviar_mensaje', { p_clave: yo.clave, p_texto: texto });
      if (err) { inp.value = texto; aviso(traducirError(err), 'error'); }
    };
  }

  async function vistaPrivado(id) {
    cargando();
    const { data: c, error } = await sb.rpc('ver_privado', { p_id: id });
    if (error) throw error;
    const abierto = c.estado === 'aceptada';
    $app.innerHTML = barra('Chat con ' + c.otro, { volver: true }) + `
      <div class="chat">
        <div class="chat-info">
          <span id="estado-otro">${abierto ? 'Conectando…' : ''}</span>
          ${abierto ? '<button class="btn chico peligro" id="terminar" type="button">Terminar chat</button>' : ''}
        </div>
        <div class="chat-mensajes" id="mensajes">
          <p class="chat-sistema">${abierto ? `Chat privado con ${esc(c.otro)}. Los mensajes no se guardan: al salir de esta pantalla el chat termina.`
            : c.estado === 'pendiente' ? `Esperando que ${esc(c.otro)} acepte la invitación.` : 'Este chat ya terminó.'}</p>
        </div>
        <form class="chat-enviar" id="fm" novalidate>
          <input name="texto" maxlength="1000" autocomplete="off" placeholder="Escribe un mensaje" enterkeyhint="send" ${abierto ? '' : 'disabled'}>
          <button class="btn" type="submit" ${abierto ? '' : 'disabled'}>Enviar</button>
        </form>
      </div>`;
    enlazarVolver();
    if (!abierto) return;
    const cont = document.getElementById('mensajes');
    const fm = document.getElementById('fm');
    const estadoOtro = document.getElementById('estado-otro');
    let terminado = false;
    let estaba = false;
    const terminar = (texto) => {
      if (terminado) return;
      terminado = true;
      lineaSistema(cont, texto);
      fm.querySelectorAll('input, button').forEach((x) => { x.disabled = true; });
      const t = document.getElementById('terminar'); if (t) t.hidden = true;
      estadoOtro.textContent = 'Chat terminado';
    };

    const canalPriv = sb.channel('privado:' + id, { config: { private: true, presence: { key: c.lado } } })
      .on('broadcast', { event: 'mensaje' }, ({ payload: m }) => burbuja(cont, { alias: c.otro, texto: m.texto, en: m.en, mio: m.lado === c.lado }))
      .on('broadcast', { event: 'cerrado' }, () => terminar('El chat terminó.'))
      .on('presence', { event: 'sync' }, () => {
        const esta = Object.keys(canalPriv.presenceState()).some((k) => k !== c.lado);
        if (terminado) return;
        estadoOtro.textContent = esta ? `🟢 ${c.otro} está en el chat` : `⚪ Esperando a ${c.otro}…`;
        if (esta && !estaba) lineaSistema(cont, `${c.otro} entró al chat.`);
        if (!esta && estaba) lineaSistema(cont, `${c.otro} salió del chat.`);
        estaba = esta;
      })
      .subscribe(async (st) => {
        if (st === 'SUBSCRIBED') await canalPriv.track({ en: new Date().toISOString() });
        if (st === 'CHANNEL_ERROR' || st === 'TIMED_OUT') terminar('No se pudo conectar al chat privado.');
      });

    estado.alSalir = () => {
      sb.removeChannel(canalPriv);
      if (!terminado) sb.rpc('cerrar_privado', { p_id: id }).then(() => {}, () => {});
    };
    document.getElementById('terminar').onclick = async () => {
      const ok = await dialogo({ titulo: 'Terminar chat', texto: `Se cerrará el chat con ${c.otro} para los dos.`, aceptar: 'Terminar', peligro: true });
      if (!ok) return;
      await sb.rpc('cerrar_privado', { p_id: id });
      terminar('Terminaste el chat.');
    };
    fm.onsubmit = async (e) => {
      e.preventDefault();
      const inp = fm.texto;
      const texto = inp.value.trim();
      if (!texto || terminado) return;
      inp.value = '';
      const { error: err } = await sb.rpc('enviar_privado', { p_id: id, p_texto: texto });
      if (err) { inp.value = texto; aviso(traducirError(err), 'error'); if (/termin/i.test(err.message)) terminar('El chat terminó.'); }
    };
  }

  // Herramientas compartidas con el panel de administrador (admin.js)
  const CS = { sb, estado, esc, ICONO, ir, duracion, fecha, aviso, traducirError, cargando,
    barra, enlazarVolver, dialogo, enviar, recargarPerfil: cargarPerfil, $app, bandera, nombrePais };

  // ------------------------------------------------------------------ router
  async function router() {
    if (estado.alSalir) { try { estado.alSalir(); } catch (e) { /* nada */ } estado.alSalir = null; }

    const partes = location.hash.replace(/^#\/?/, '').split('/');
    const ruta = partes[0] || (estado.sesion ? 'inicio' : 'login');
    const id = partes[1];

    if (!estado.sesion && !RUTAS_PUBLICAS.includes(ruta)) { ir('login'); return; }
    if (estado.sesion && RUTAS_PUBLICAS.includes(ruta)) { ir('inicio'); return; }

    const sinNav = RUTAS_PUBLICAS.includes(ruta) || ruta === 'nueva-clave';
    $nav.hidden = sinNav;
    document.body.classList.toggle('sin-nav', sinNav);
    const rutaNav = { sala: 'salas', privado: 'salas' }[ruta] || ruta;
    estado.rutaActual = partes.slice(0, 2).join('/');
    $nav.querySelectorAll('a').forEach((a) => a.classList.toggle('activo', a.dataset.ruta === rutaNav));
    document.body.classList.toggle('en-chat', ruta === 'sala' || ruta === 'privado' || ruta === 'mensajes');
    window.scrollTo(0, 0);

    try {
      if (!sinNav && !estado.perfil) {
        await cargarPerfil();
        contarNoLeidas();
        escucharNotificaciones();
      }
      switch (ruta) {
        case 'login': return vistaLogin();
        case 'registro': return vistaRegistro();
        case 'recuperar': return vistaRecuperar();
        case 'nueva-clave': return vistaNuevaClave();
        case 'inicio': return await vistaInicio(id);
        case 'tema': return await vistaTema(id);
        case 'video': return await vistaVideo(id);
        case 'evaluacion': return await vistaEvaluacion(id);
        case 'recargar': return await vistaRecargar();
        case 'notificaciones': return await vistaNotificaciones(id);
        case 'mensajes': return await vistaConversacion(id);
        case 'perfil': return await vistaPerfil();
        case 'sugerencias': return await vistaSugerencias();
        case 'salas': return await vistaSalas();
        case 'sala': return await vistaSala(id);
        case 'privado': return await vistaPrivado(id);
        case 'admin':
          if (estado.perfil.rol !== 'admin') return ir('inicio');
          return await window.PanelAdmin.mostrar(partes.slice(1), CS);
        default: return ir('inicio');
      }
    } catch (e) {
      if (!estado.sesion) return; // la sesión se cerró (ej. cuenta suspendida): ya se muestra el login
      console.error(e);
      $app.innerHTML = barra('Círculo Silencioso') + `
        <div class="contenido"><div class="vacio"><p>${esc(traducirError(e))}</p>
        <button class="btn sec" id="reintentar">Reintentar</button></div></div>`;
      document.getElementById('reintentar').onclick = router;
    }
  }

  // Botón "atrás", enlaces de correo y regreso a la app (Android)
  const AppNativa = Nativo.App;
  if (AppNativa) {
    AppNativa.addListener('backButton', () => {
      const ruta = location.hash.replace(/^#\/?/, '').split('/')[0];
      const fondo = document.querySelector('.fondo-dialogo');
      if (fondo) { fondo.remove(); return; }
      if (['inicio', 'login', ''].includes(ruta)) AppNativa.exitApp();
      else history.back();
    });
    AppNativa.addListener('appUrlOpen', (e) => abrirEnlace(e.url));
    AppNativa.addListener('resume', () => {
      if (!estado.sesion) return;
      contarNoLeidas();
      cargarPerfil().catch(() => {});
    });
  }

  // ------------------------------------------------------------------ inicio
  sb.auth.onAuthStateChange((evento, sesion) => {
    const antes = estado.sesion;
    estado.sesion = sesion;
    if (evento === 'SIGNED_OUT') { estado.perfil = null; dejarDeEscuchar(); ir('login'); return; }
    if (evento === 'SIGNED_IN' && !antes && !estado.cambiandoClave) { estado.perfil = null; setTimeout(() => ir('inicio'), 0); }
  });

  window.addEventListener('hashchange', router);

  sb.auth.getSession().then(async ({ data }) => {
    estado.sesion = data.session;
    router();
    // App abierta desde el enlace de un correo estando cerrada
    if (AppNativa) {
      const lanzada = await AppNativa.getLaunchUrl().catch(() => null);
      if (lanzada && lanzada.url) abrirEnlace(lanzada.url);
    }
  });
})();
