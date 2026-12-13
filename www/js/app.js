/* Círculo Silencioso · app principal
 * Rutas (hash): #/login  #/registro  #/recuperar  #/nueva-clave  #/inicio
 *               #/tema/<id>  #/video/<id>  #/recargar  #/notificaciones
 *               #/perfil  #/admin/...  (panel en admin.js)
 */
(function () {
  'use strict';

  const sb = window.supabase.createClient(CONFIG.supabaseUrl, CONFIG.supabaseKey, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false }
  });

  // Los correos de Supabase (confirmar cuenta / recuperar contraseña) llevan
  // un enlace que vuelve a la app por este esquema (ver scripts/configure-native.js)
  const REDIRECCION = 'com.circulosilencioso.aula://auth';

  const estado = { sesion: null, perfil: null, config: null, noLeidas: 0, alSalir: null };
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
      [/password should be at least/i, 'La contraseña debe tener al menos 6 caracteres.'],
      [/rate limit|too many|security purposes/i, 'Demasiados intentos. Espera unos minutos e inténtalo de nuevo.'],
      [/token has expired|otp.*(expired|invalid)|invalid.*otp|link.*(invalid|expired)/i, 'El código o enlace es incorrecto o ya venció.'],
      [/unable to validate email|invalid email/i, 'El correo no es válido.'],
      [/failed to fetch|network|load failed/i, 'Sin conexión. Revisa tu internet.'],
      [/same.*password|should be different/i, 'La nueva contraseña debe ser distinta a la anterior.']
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
        <span class="punto" ${estado.noLeidas ? '' : 'hidden'}>${estado.noLeidas}</span></a>
      <a class="saldo" href="#/recargar" aria-label="Saldo de tokens"><span class="moneda"></span><span data-saldo>${estado.perfil.saldo_tokens}</span></a>` : '';
    return `<header class="barra">${izq}<h1>${esc(titulo)}</h1>${derecha}</header>`;
  }

  // Actualiza saldo y contador de notificaciones sin redibujar la pantalla
  function refrescarBarra() {
    document.querySelectorAll('[data-saldo]').forEach((e) => { e.textContent = estado.perfil ? estado.perfil.saldo_tokens : ''; });
    document.querySelectorAll('.campana .punto').forEach((e) => { e.textContent = estado.noLeidas; e.hidden = !estado.noLeidas; });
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
      aviso('Tu cuenta está desactivada. Contacta al administrador.', 'error');
      await sb.auth.signOut();
      throw new Error('Tu cuenta está desactivada. Contacta al administrador.');
    }
    estado.perfil = data;
    $nav.querySelector('[data-ruta=admin]').hidden = data.rol !== 'admin';
    refrescarBarra();
  }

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

  // Precio que verá el usuario para un video
  function precio(video, tieneAcceso) {
    if (tieneAcceso) return { clase: 'abierto', texto: 'Desbloqueado', costo: 0 };
    if (video.costo_tokens === 0) return { clase: 'gratis', texto: 'Gratis', costo: 0 };
    if (video.gratis_para_nuevos && esUsuarioNuevo()) return { clase: 'gratis', texto: 'Gratis para ti', costo: 0 };
    return { clase: 'tokens', texto: `${video.costo_tokens} tokens`, costo: video.costo_tokens };
  }

  // ---------------------------------------------------------- notificaciones
  let canal = null;
  async function contarNoLeidas() {
    if (!estado.sesion) return;
    const { count } = await sb.from('notificaciones').select('id', { count: 'exact', head: true })
      .eq('usuario_id', estado.sesion.user.id).eq('leida', false);
    estado.noLeidas = count || 0;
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
  }

  function dejarDeEscuchar() {
    if (canal) { sb.removeChannel(canal); canal = null; }
    estado.noLeidas = 0;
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
      </section>`;
    const f = document.getElementById('f');
    f.onsubmit = (e) => {
      e.preventDefault();
      enviar(f, async () => {
        const correo = f.correo.value.trim().toLowerCase();
        if (!correo || !f.clave.value) throw new Error('Escribe tu correo y tu contraseña.');
        const { error } = await sb.auth.signInWithPassword({ email: correo, password: f.clave.value });
        if (error) throw error;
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
            <input name="clave" type="password" autocomplete="new-password" minlength="6" required></label>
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
        if (f.clave.value.length < 6) throw new Error('La contraseña debe tener al menos 6 caracteres.');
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
            <input name="clave" type="password" autocomplete="new-password" minlength="6" required></label>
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
        if (f.clave.value.length < 6) throw new Error('La contraseña debe tener al menos 6 caracteres.');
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
    const recuperar = p.get('type') === 'recovery';
    estado.cambiandoClave = recuperar;
    try {
      let r;
      if (p.get('access_token') && p.get('refresh_token')) {
        r = await sb.auth.setSession({ access_token: p.get('access_token'), refresh_token: p.get('refresh_token') });
      } else if (p.get('token_hash')) {
        r = await sb.auth.verifyOtp({ token_hash: p.get('token_hash'), type: p.get('type') || 'signup' });
      } else return;
      if (r.error) throw r.error;
      if (recuperar) ir('nueva-clave');
      else { aviso('¡Tu cuenta está confirmada!'); ir('inicio'); }
    } catch (e) {
      aviso(traducirError(e), 'error');
    } finally { estado.cambiandoClave = false; }
  }

  // -------------------------------------------------------------- catálogo
  async function vistaInicio() {
    cargando();
    const { data: temas, error } = await sb.from('temas_resumen').select('*')
      .eq('activo', true).order('orden').order('creado_en');
    if (error) throw error;
    const nombre = (estado.perfil.nombre || '').split(' ')[0];
    $app.innerHTML = barra('Círculo Silencioso') + `
      <div class="contenido">
        <div class="saludo"><h2>Hola${nombre ? ', ' + esc(nombre) : ''}</h2><p>¿Qué quieres aprender hoy?</p></div>
        ${temas.length ? `<div class="temas">${temas.map((t) => `
          <a class="tema" href="#/tema/${t.id}">
            <div class="portada" ${t.portada_url ? `style="background-image:url('${esc(t.portada_url)}')"` : ''}>
              ${t.portada_url ? '' : '<img src="img/logo.jpg" alt="">'}
            </div>
            <div class="cuerpo">
              <h3>${esc(t.nombre)}</h3>
              ${t.descripcion ? `<p>${esc(t.descripcion)}</p>` : ''}
              <span class="chip">${t.cantidad_videos} ${t.cantidad_videos === 1 ? 'video' : 'videos'}</span>
            </div>
          </a>`).join('')}</div>`
          : `<div class="vacio"><img src="img/logo.jpg" alt=""><p>Muy pronto tendremos contenidos para ti.</p></div>`}
      </div>`;
  }

  async function vistaTema(id) {
    cargando();
    const [rt, rv, ra, rp] = await Promise.all([
      sb.from('temas').select('*').eq('id', id).maybeSingle(),
      sb.from('videos').select('*').eq('tema_id', id).eq('activo', true).order('orden').order('creado_en'),
      sb.from('accesos').select('video_id'),
      sb.from('progreso').select('video_id, completado'),
      cargarConfig()
    ]);
    for (const r of [rt, rv, ra, rp]) if (r.error) throw r.error;
    if (!rt.data) { aviso('Ese tema no está disponible.', 'error'); ir('inicio'); return; }
    const t = rt.data;
    const accesos = new Set(ra.data.map((a) => a.video_id));
    const vistos = new Set(rp.data.filter((p) => p.completado).map((p) => p.video_id));

    $app.innerHTML = barra(t.nombre, { volver: true }) + `
      <div class="contenido">
        <div class="cabecera-tema">
          ${t.portada_url ? `<div class="portada" style="background-image:url('${esc(t.portada_url)}')"></div>` : ''}
          ${t.descripcion ? `<p>${esc(t.descripcion)}</p>` : ''}
        </div>
        ${rv.data.length ? `<div class="videos">${rv.data.map((v) => {
          const p = precio(v, accesos.has(v.id));
          return `<a class="video" href="#/video/${v.id}">
            <div class="mini" ${v.miniatura_url ? `style="background-image:url('${esc(v.miniatura_url)}')"` : ''}>
              ${v.miniatura_url ? '' : ICONO.play}
            </div>
            <div class="info">
              <h3>${esc(v.titulo)}</h3>
              <div class="meta">
                <span class="precio ${p.clase}">${p.texto}</span>
                ${v.duracion_seg ? `<span>${duracion(v.duracion_seg)}</span>` : ''}
                ${vistos.has(v.id) ? '<span class="visto">✓ Visto</span>' : ''}
              </div>
            </div>
          </a>`;
        }).join('')}</div>`
          : '<div class="vacio"><p>Este tema aún no tiene videos.</p></div>'}
      </div>`;
    enlazarVolver();
  }

  // ------------------------------------------------------------ video
  async function vistaVideo(id) {
    cargando();
    const [rv, ra, rp] = await Promise.all([
      sb.from('videos').select('*, temas(nombre)').eq('id', id).maybeSingle(),
      sb.from('accesos').select('video_id').eq('video_id', id),
      sb.from('progreso').select('*').eq('video_id', id).maybeSingle(),
      cargarConfig()
    ]);
    for (const r of [rv, ra, rp]) if (r.error) throw r.error;
    const v = rv.data;
    if (!v) { aviso('Ese video no está disponible.', 'error'); ir('inicio'); return; }
    const tieneAcceso = ra.data.length > 0 || estado.perfil.rol === 'admin';
    const p = precio(v, tieneAcceso);
    const prog = rp.data;
    const fondo = v.miniatura_url ? `style="background-image:linear-gradient(rgba(0,0,0,.5),rgba(0,0,0,.5)),url('${esc(v.miniatura_url)}')"` : '';

    $app.innerHTML = barra(v.temas ? v.temas.nombre : 'Video', { volver: true }) + `
      <div class="contenido detalle">
        <div class="reproductor" id="reproductor" ${fondo}>
          ${tieneAcceso
            ? `<button class="boton-play" id="play" aria-label="Reproducir">${ICONO.play}</button>`
            : `<div><div class="candado">${ICONO.candado}</div><div>Contenido bloqueado</div></div>`}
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
        ${tieneAcceso ? '' : `<button class="btn" id="desbloquear">
            ${p.costo ? `Desbloquear por ${p.costo} tokens` : 'Ver gratis'}</button>`}
      </div>`;
    enlazarVolver();

    if (tieneAcceso) {
      document.getElementById('play').onclick = () => reproducir(v, prog);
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

  // ------------------------------------------------------------ recargar
  async function vistaRecargar() {
    cargando();
    const [rp, rt, rr, rm] = await Promise.all([
      sb.from('paquetes').select('*').eq('activo', true).order('orden').order('precio'),
      sb.from('tabulador').select('*').eq('activo', true),
      sb.from('promociones').select('*').eq('activo', true),
      sb.from('recargas').select('*, paquete:paquetes(nombre)').eq('usuario_id', estado.perfil.id)
        .order('creado_en', { ascending: false }).limit(10),
      cargarConfig()
    ]);
    for (const r of [rp, rt, rr, rm]) if (r.error) throw r.error;
    const cfg = estado.config;
    const paquetes = rp.data, tabulador = rt.data, misRecargas = rm.data;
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
          ${paquetes.map((p, i) => `
            <label class="paquete">
              <input type="radio" name="paquete" value="${p.id}" ${i === 0 ? 'checked' : ''}>
              <span class="paquete-caja">
                <strong>${esc(p.nombre)}</strong>
                <span class="paquete-tokens">${p.tokens}${p.tokens_bono ? ` <small>+${p.tokens_bono} de regalo</small>` : ''} tokens</span>
                <span class="paquete-precio">${dinero(p.precio, p.moneda)}</span>
                ${p.descripcion ? `<small>${esc(p.descripcion)}</small>` : ''}
              </span>
            </label>`).join('')}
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

        <div class="promo">
          <div id="promo-actual"></div>
          <div class="promo-codigo">
            <input id="codigo" placeholder="¿Tienes un código de promoción?" maxlength="30" autocapitalize="characters">
            <button class="btn sec" id="aplicar" type="button">Aplicar</button>
          </div>
        </div>

        <div class="resumen-pago" id="resumen"></div>

        <h3 class="paso">2. Paga con estos datos</h3>
        <div class="tarjeta datos-pago">
          ${cfg.datos_bancarios ? `<pre>${esc(cfg.datos_bancarios)}</pre>
            <button class="btn sec" id="copiar" type="button">Copiar datos</button>`
            : '<p class="ayuda" style="margin:0">El administrador aún no ha publicado los datos de pago.</p>'}
        </div>

        <h3 class="paso">3. Reporta tu pago</h3>
        <form class="tarjeta" id="f" novalidate>
          <div class="campo"><span>¿Cómo pagaste?</span>
            <div class="opciones">
              <label><input type="radio" name="metodo_pago" value="pago_movil"><span>Pago móvil</span></label>
              <label><input type="radio" name="metodo_pago" value="transferencia"><span>Transferencia</span></label>
            </div>
          </div>
          <div class="dos-col">
            <label class="campo"><span>Monto pagado</span><input name="monto" type="number" step="0.01" min="0.01" inputmode="decimal" required></label>
            <label class="campo"><span>Moneda</span><input name="moneda" value="${esc(monedaBase)}" maxlength="10" required></label>
          </div>
          <label class="campo"><span>Banco desde el que pagaste</span><input name="banco" maxlength="60" placeholder="Ej: Banesco"></label>
          <label class="campo"><span>Número de referencia</span><input name="referencia" maxlength="40" inputmode="numeric" required></label>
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
            <span>${dinero(r.monto, r.moneda)} · ref. ${esc(r.referencia)}<br>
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
      return { tokens: tokens + extra, extra, monto: Math.round(monto * 100) / 100, montoBase, moneda };
    }

    function pintar() {
      const c = calcular();
      document.getElementById('promo-actual').innerHTML = sel.promo
        ? `<div class="aviso">🎁 <b>${esc(sel.promo.nombre)}</b>: ${sel.promo.tipo === 'descuento_pct' ? `${sel.promo.valor}% de descuento` : `${sel.promo.valor} tokens extra`}</div>` : '';
      document.getElementById('resumen').innerHTML = c && c.tokens > 0 ? `
        <div class="fila"><span>Recibirás</span><strong>${c.tokens} tokens</strong></div>
        <div class="fila"><span>Total a pagar</span><strong>${c.monto !== c.montoBase ? `<s>${dinero(c.montoBase, c.moneda)}</s> ` : ''}${dinero(c.monto, c.moneda)}</strong></div>` : '';
      if (c && c.tokens > 0) { f.monto.value = c.monto.toFixed(2); f.moneda.value = c.moneda; }
    }
    $app.querySelectorAll('input[name=paquete]').forEach((r) => { r.onchange = pintar; });
    if (otro) {
      otro.oninput = pintar;
      otro.onfocus = () => { otro.closest('.paquete').querySelector('input[type=radio]').checked = true; pintar(); };
    }
    pintar();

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

    const copiar = document.getElementById('copiar');
    if (copiar) copiar.onclick = async () => {
      try { await navigator.clipboard.writeText(cfg.datos_bancarios); aviso('Datos copiados.'); }
      catch (e) { aviso('No se pudo copiar. Mantén presionado el texto para copiarlo.', 'error'); }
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
        const metodo = f.querySelector('input[name=metodo_pago]:checked');
        if (!metodo) throw new Error('Indica si pagaste por pago móvil o transferencia.');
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
          metodo_pago: metodo.value,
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
  async function vistaNotificaciones() {
    cargando();
    const { data, error } = await sb.from('notificaciones').select('*')
      .or(`usuario_id.eq.${estado.perfil.id},usuario_id.is.null`)
      .order('creado_en', { ascending: false }).limit(50);
    if (error) throw error;
    $app.innerHTML = barra('Notificaciones', { volver: true }) + `
      <div class="contenido">
        ${data.length ? `<div class="menu">${data.map((n) => `
          <div class="menu-item notif ${n.leida || !n.usuario_id ? '' : 'nueva'}">
            <span><strong>${esc(n.titulo)}</strong>${n.cuerpo ? `<small>${esc(n.cuerpo)}</small>` : ''}
            <small>${fecha(n.creado_en)}</small></span>
          </div>`).join('')}</div>`
          : '<div class="vacio"><p>No tienes notificaciones.</p></div>'}
      </div>`;
    enlazarVolver();
    if (estado.noLeidas) {
      await sb.from('notificaciones').update({ leida: true }).eq('usuario_id', estado.perfil.id).eq('leida', false);
      estado.noLeidas = 0;
      refrescarBarra();
    }
  }

  // ------------------------------------------------------------ perfil
  async function vistaPerfil() {
    cargando();
    const { data: movs, error } = await sb.from('movimientos').select('*')
      .eq('usuario_id', estado.perfil.id).order('creado_en', { ascending: false }).limit(20);
    if (error) throw error;
    const pf = estado.perfil;
    const etiquetas = { recarga: 'Recarga', consumo: 'Video desbloqueado', bono: 'Bono', ajuste: 'Ajuste' };
    $app.innerHTML = barra('Mi perfil') + `
      <div class="contenido">
        <div class="tarjeta">
          <h3>${esc(pf.nombre || 'Sin nombre')}${pf.rol === 'admin' ? '<span class="etiqueta-admin">Administrador</span>' : ''}</h3>
          <div class="fila"><span>Correo</span><span>${esc(pf.correo)}</span></div>
          <div class="fila"><span>Miembro desde</span><span>${fecha(pf.creado_en)}</span></div>
          <div class="fila"><span>Saldo</span><strong>${pf.saldo_tokens} tokens</strong></div>
        </div>
        ${pf.rol === 'admin' ? '<a class="btn" href="#/admin" style="margin-bottom:14px">Panel de administrador</a>' : ''}
        <form class="tarjeta" id="f" novalidate>
          <h3>Cambiar mi nombre</h3>
          <label class="campo"><span>Nombre</span><input name="nombre" value="${esc(pf.nombre || '')}" required></label>
          <p class="error"></p>
          <button class="btn sec" type="submit">Guardar</button>
        </form>
        <form class="tarjeta" id="fc" novalidate>
          <h3>Cambiar mi contraseña</h3>
          <label class="campo"><span>Nueva contraseña</span><input name="clave" type="password" autocomplete="new-password" minlength="6"></label>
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
        if (fc.clave.value.length < 6) throw new Error('La contraseña debe tener al menos 6 caracteres.');
        if (fc.clave.value !== fc.clave2.value) throw new Error('Las contraseñas no coinciden.');
        const { error: err } = await sb.auth.updateUser({ password: fc.clave.value });
        if (err) throw err;
        fc.reset();
        aviso('Contraseña actualizada.');
      });
    };
    document.getElementById('salir').onclick = async () => {
      const ok = await dialogo({ titulo: 'Cerrar sesión', texto: '¿Quieres salir de tu cuenta?', aceptar: 'Cerrar sesión' });
      if (ok) await sb.auth.signOut();
    };
  }

  // Herramientas compartidas con el panel de administrador (admin.js)
  const CS = { sb, estado, esc, ICONO, ir, duracion, fecha, aviso, traducirError, cargando,
    barra, enlazarVolver, dialogo, enviar, recargarPerfil: cargarPerfil, $app };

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
    $nav.querySelectorAll('a').forEach((a) => a.classList.toggle('activo', a.dataset.ruta === ruta));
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
        case 'inicio': return await vistaInicio();
        case 'tema': return await vistaTema(id);
        case 'video': return await vistaVideo(id);
        case 'recargar': return await vistaRecargar();
        case 'notificaciones': return await vistaNotificaciones();
        case 'perfil': return await vistaPerfil();
        case 'admin':
          if (estado.perfil.rol !== 'admin') return ir('inicio');
          return await window.PanelAdmin.mostrar(partes.slice(1), CS);
        default: return ir('inicio');
      }
    } catch (e) {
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
